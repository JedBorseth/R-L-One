import { expect } from "@effect/vitest";
import type { SpecKit } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { boardIntoStock, intoStock, newSpec, orderItem, shipLines } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  update,
  zz,
} from "./support.ts";

/** A hand-assembly step: 30 min set-up, 250 kits an hour, a crew of 4. */
const ASSEMBLY = { setupMinutes: 30, runSpeed: 250, operators: 4 };

/**
 * A customer with a box (A) and a partition (B), both approved and costed by the fixture's
 * breaks (500 at 1.30 each, 1000 at 1.00 each), and a pending kit spec (K) of one A and two
 * Bs with a hand-assembly step: 30 min set-up, 250 kits an hour, a crew of 4 at 80 an hour.
 */
const kitSpecs = Effect.gen(function* () {
  const box = yield* newSpec();
  const { customerCode } = box;
  const partition = yield* newSpec({ customerCode });
  const kit = yield* fixtures.spec(customerCode, { status: "pending" });
  const machine = yield* fixtures.machine();
  yield* insert("spec_route_ops", {
    specVersionId: kit.specVersionId,
    seq: 10,
    machineCode: machine,
    ...ASSEMBLY,
  });
  const crewLead = yield* fixtures.referenceCode("operator", zz("O"));
  return { customerCode, box, partition, kit, machine, crewLead };
});

type Spec = Effect.Success<ReturnType<typeof fixtures.spec>>;
type Components = Parameters<typeof rpc.setSpecComponents>[0]["components"];

const setStatus = (spec: Spec, status: string) =>
  update("spec_versions", { id: spec.specVersionId }, { status });

/** Enters a kit's components and approves it. */
const approveKit = (kit: Spec, components: Components) =>
  Effect.gen(function* () {
    yield* rpc.setSpecComponents({ specNo: kit.specNo, components });
    yield* setStatus(kit, "approved");
  });

/** Kit K entered and approved. */
const approvedKit = Effect.gen(function* () {
  const setup = yield* kitSpecs;
  yield* approveKit(setup.kit, [
    { componentSpecNo: setup.box.specNo, qtyPerKit: 1 },
    { componentSpecNo: setup.partition.specNo, qtyPerKit: 2, notes: "Long and short" },
  ]);
  const inStock = (spec: Spec) =>
    Effect.gen(function* () {
      const partId = yield* fixtures.finishedPart(spec.specVersionId, setup.customerCode);
      return { ...spec, partId };
    });
  return {
    ...setup,
    box: yield* inStock(setup.box),
    partition: yield* inStock(setup.partition),
  };
});

/** An order of kits, 100 unless given, due 1 April 2033, and how far along its job is. */
const orderKit = (kit: Spec, more: Parameters<typeof orderItem>[1] = {}) =>
  Effect.gen(function* () {
    const ordered = yield* orderItem(kit.specNo, {
      quantity: 100,
      price: 9,
      dueOn: day("2033-04-01"),
      ...more,
    });
    const progress = Effect.map(rpc.getKitProgress({ woNo: ordered.woNo }), (kitJob) => kitJob!);
    return { ...ordered, progress };
  });

/** Free and held stock of a part, smallest first. */
const stockOf = (partId: number) =>
  sql`
    SELECT works_order_no AS "worksOrderNo", sum(quantity)::float8 AS quantity FROM pallets
    WHERE part_id = ${partId} AND quantity > 0 GROUP BY works_order_no ORDER BY quantity
  `;

/** A bought-in part, such as a foam insert, and who sells it. */
const boughtInPart = Effect.gen(function* () {
  const partNo = zz("P");
  const partId = yield* insert("parts", { partNo, kind: "other", description: "ZZ foam insert" });
  return { partId, partNo, supplierCode: yield* fixtures.supplier() };
});

/** What is proposed to buy for the kits of a job. */
const proposalsFor = (woNo: number) =>
  Effect.map(rpc.listKitPartProposals({}), (all) => all.filter((p) => p.kitWoNo === woNo));

suite("kit RPCs", (it) => {
  it("enters a kit's components on its item and costs components plus labour", function* () {
    const { box, partition, kit, machine } = yield* kitSpecs;
    const entered = yield* rpc.setSpecComponents({
      specNo: kit.specNo,
      components: [
        { componentSpecNo: box.specNo, qtyPerKit: 1 },
        { componentSpecNo: partition.specNo, qtyPerKit: 2, notes: "Long and short" },
      ],
    });
    expect(entered.components).toMatchObject([
      { seq: 1, specNo: box.specNo, qtyPerKit: 1, notes: "" },
      { seq: 2, specNo: partition.specNo, qtyPerKit: 2, notes: "Long and short" },
    ]);
    // 500 kits: one box at the 500 break (1.30) and two partitions at the 1000 break
    // (2 x 1.00); labour (0.5 h + 500 / 250 h) x 4 x 80 = 800, or 1.60 a kit.
    expect(entered.costs.find((c) => c.quantity === 500)).toMatchObject({
      componentsEach: 3.3,
      labourEach: 1.6,
      totalEach: 4.9,
      uncostedSpecNos: [],
    });
    expect(entered.unratedMachines).toEqual([]);

    // A machine with no labour rate is named, not passed off as free labour.
    yield* update("machines", { code: machine }, { labourRate: 0, description: "ZZ Labour" });
    const unrated = yield* rpc.getSpecKit({ specNo: kit.specNo });
    expect(unrated.costs.find((c) => c.quantity === 500)?.labourEach).toBe(0);
    expect(unrated.unratedMachines).toEqual(["ZZ Labour"]);
    const used = yield* rpc.getSpecKit({ specNo: box.specNo });
    expect(used).toMatchObject({ components: [], usedIn: [{ specNo: kit.specNo, qtyPerKit: 1 }] });

    // Kits do not nest, and a kit is not its own component.
    yield* rpc
      .setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentSpecNo: kit.specNo, qtyPerKit: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* setStatus(box, "pending");
    yield* rpc
      .setSpecComponents({
        specNo: box.specNo,
        components: [{ componentSpecNo: partition.specNo, qtyPerKit: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // An approved kit's components are fixed.
    yield* setStatus(kit, "approved");
    yield* rpc
      .setSpecComponents({ specNo: kit.specNo, components: [] })
      .pipe(refusedAs("InvalidState"));
  });

  it("costs a kit's own steps, and names a machine with no rate only for one of them", function* () {
    const { kit, machine } = yield* approvedKit;
    // A second step, done by a supplier, on a machine nobody has put a rate on.
    const supplierStep = yield* fixtures.machine();
    const rate = (labourRate: number) => update("machines", { code: supplierStep }, { labourRate });
    yield* rate(0);
    yield* insert("spec_route_ops", {
      specVersionId: kit.specVersionId,
      seq: 20,
      machineCode: supplierStep,
      ...ASSEMBLY,
      outsideProcessCode: "PRINT",
    });
    const labourOf = (spec: SpecKit) => spec.costs.find((c) => c.quantity === 500)?.labourEach;
    const rated = yield* rpc.getSpecKit({ specNo: kit.specNo });
    expect(labourOf(rated)).toBe(1.6);
    expect(rated.unratedMachines).toEqual([]);
    // With a rate on its machine, the supplier's step is still no labour of ours.
    yield* rate(80);
    expect(labourOf(yield* rpc.getSpecKit({ specNo: kit.specNo }))).toBe(1.6);
    yield* rate(0);

    // The kit's job says the same.
    const { progress } = yield* orderKit(kit, { quantity: 500 });
    expect(yield* progress).toMatchObject({ labourEach: 1.6, unratedMachines: [] });
    yield* update("machines", { code: machine }, { labourRate: 0, description: "ZZ Labour" });
    expect(yield* progress).toMatchObject({ labourEach: 0, unratedMachines: ["ZZ Labour"] });
    expect(yield* progress.pipe(asRoles(["shopfloor"]))).toMatchObject({
      labourEach: null,
      unratedMachines: [],
    });
  });

  it("orders a kit, makes its components, assembles and despatches it as one item", function* () {
    const { customerCode, box, kit, crewLead } = yield* approvedKit;
    // 300 boxes already in stock.
    yield* intoStock(box.partId, 300, { unitCost: 1.2 });

    const ordered = yield* orderKit(kit, { quantity: 500 });
    const { orderNo, line, lineId, woNo: kitWoNo } = ordered;
    const progress = yield* ordered.progress;
    expect(progress).toMatchObject({
      woNo: kitWoNo,
      orderNo,
      quantity: 500,
      assembledQty: 0,
      readyQty: 0,
      assemblySteps: 1,
      labourEach: 1.6,
    });
    // The assembly labour is a cost; how many kits there are is not.
    for (const role of ["shopfloor", "sales", "production", "readonly"] as const) {
      const seen = yield* ordered.progress.pipe(asRoles([role]));
      expect(seen, role).toEqual({ ...progress, labourEach: null });
      const [listed] = yield* rpc.listOrderKits({ orderNo }).pipe(asRoles([role]));
      expect(listed, role).toMatchObject({ woNo: kitWoNo, quantity: 500, labourEach: null });
    }
    for (const role of ["manager", "estimating", "purchasing", "accounts"] as const) {
      const seen = yield* ordered.progress.pipe(asRoles([role]));
      expect(seen.labourEach, role).toBe(1.6);
      const [listed] = yield* rpc.listOrderKits({ orderNo }).pipe(asRoles([role]));
      expect(listed?.labourEach, role).toBe(1.6);
    }
    const [boxes, partitions] = progress.components;
    // The 300 in stock are held for the kit; 200 more are made on a job of their own.
    expect(boxes).toMatchObject({ requiredQty: 500, onHandQty: 300, toMakeQty: 200, shortQty: 0 });
    expect(boxes!.jobs).toMatchObject([{ quantity: 200, status: "open", dueOn: "2033-04-01" }]);
    expect(partitions).toMatchObject({ requiredQty: 1000, onHandQty: 0, toMakeQty: 1000 });
    const boxJob = boxes!.jobs[0]!.woNo;
    const partitionJob = partitions!.jobs[0]!.woNo;
    expect(boxJob).toBeGreaterThan(kitWoNo);
    expect(yield* rpc.getWorksOrder({ woNo: boxJob })).toMatchObject({ kitWoNo });
    expect((yield* rpc.getKitProgress({ woNo: boxJob }))!.woNo).toBe(kitWoNo);

    // The kit's docket lists what goes in it and where from; a component's names its kit.
    const kitSheet = yield* rpc.getJobSheet({ woNo: kitWoNo });
    expect(kitSheet.kitOf).toBeNull();
    expect(kitSheet.kitComponents).toMatchObject([
      { qtyPerKit: 1, requiredQty: 500, onHandQty: 300, woNos: [boxJob], poNos: [] },
      { qtyPerKit: 2, requiredQty: 1000, onHandQty: 0, woNos: [partitionJob], poNos: [] },
    ]);
    const boxSheet = yield* rpc.getJobSheet({ woNo: boxJob });
    expect(boxSheet.kitComponents).toEqual([]);
    expect(boxSheet.kitOf).toMatchObject({ woNo: kitWoNo, quantity: 500, dueOn: "2033-04-01" });
    // A component is rush when its kit is, whichever job says so.
    yield* rpc.updateWorksOrder({ woNo: boxJob, rush: true });
    expect((yield* rpc.getWorksOrder({ woNo: partitionJob })).rush).toBe(true);
    expect((yield* rpc.getWorksOrder({ woNo: kitWoNo })).rush).toBe(true);

    // Kits reach stock only by assembling them, and only from components on hand.
    yield* rpc.bookToStock({ woNo: kitWoNo, quantity: 10 }).pipe(refusedAs("InvalidState"));
    // Nor are its steps booked on their own: the last would complete the job with no kits.
    const step = (yield* rpc.getWorksOrder({ woNo: kitWoNo })).operations[0]!;
    yield* rpc
      .bookProduction({ operationId: step.id, goodQty: 500, operatorCode: crewLead })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.completeOperation({ operationId: step.id }).pipe(refusedAs("InvalidState"));
    yield* rpc
      .assembleKits({ woNo: kitWoNo, quantity: 10, crewLeadCode: crewLead, crewSize: 2 })
      .pipe(refusedAs("InsufficientStock"));

    // The component jobs book to stock at their spec's cost (200 boxes: the 500 break).
    const boxReceipt = yield* rpc.bookToStock({ woNo: boxJob, quantity: 200 });
    expect(boxReceipt.unitCost).toBe(1.3);
    yield* rpc.bookToStock({ woNo: partitionJob, quantity: 1000 });
    expect((yield* ordered.progress).readyQty).toBe(500);

    // Every booking names its operator: a crew's is its lead.
    yield* rpc
      .assembleKits({ woNo: kitWoNo, quantity: 500, crewLeadCode: zz("X"), crewSize: 3 })
      .pipe(refusedAs("UnknownReference"));

    const some = yield* rpc
      .assembleKits({ woNo: kitWoNo, quantity: 200, crewLeadCode: crewLead, crewSize: 4 })
      .pipe(asRoles(["shopfloor"]));
    expect(some).toMatchObject({ labourEach: null, status: "in_progress" });
    const assemble = rpc.assembleKits({
      woNo: kitWoNo,
      quantity: 300,
      crewLeadCode: crewLead,
      crewSize: 3,
      idempotencyKey: `kit-${kitWoNo}`,
    });
    expect(yield* assemble).toMatchObject({
      assembledQty: 500,
      labourEach: 1.6,
      status: "complete",
      components: [
        { usedQty: 500, onHandQty: 0 },
        { usedQty: 1000, onHandQty: 0 },
      ],
    });
    // Sent again, it assembles nothing more.
    expect((yield* assemble).assembledQty).toBe(500);
    const kitJob = yield* rpc.getWorksOrder({ woNo: kitWoNo });
    // A kit job is made from its components, so it needs no board issued.
    expect(kitJob.needsBoard).toBe(false);
    expect(kitJob).toMatchObject({
      bookings: [
        { goodQty: 200, crewSize: 4, operatorCode: crewLead },
        { goodQty: 300, crewSize: 3, operatorCode: crewLead },
      ],
      // Components at what each pallet cost (the 1.20 boxes held for the kit first, then the
      // 1.30 ones; two partitions at 1.00) + 1.60 labour.
      receipts: [{ unitCost: 4.8 }, { unitCost: 4.8667 }],
      // The last kits complete the steps and the job; its order line waits for despatch.
      status: "complete",
      orderLineStatus: "open",
    });
    expect(kitJob.operations.every((o) => o.completedAt !== null)).toBe(true);

    // The kit line ships and invoices as one item.
    const despatch = yield* shipLines(customerCode, [[lineId, 500]]);
    expect(despatch.lines).toMatchObject([{ partNo: line.partNo, quantity: 500 }]);
    expect((yield* rpc.listOrderKits({ orderNo })).length).toBe(1);
  });

  it("assembles kits onto the pallets staff enter, full pallets and a part one", function* () {
    const { box, partition, kit, crewLead } = yield* approvedKit;
    yield* update("spec_versions", { id: kit.specVersionId }, { palletQty: 300 });
    yield* intoStock(box.partId, 1000);
    yield* intoStock(partition.partId, 2000);
    const { woNo, progress } = yield* orderKit(kit, { quantity: 1000 });
    // The dialog fills 300, 300, 300 and 100 from the kit's pallet quantity.
    expect(yield* progress).toMatchObject({
      palletQty: 300,
      palletTypeCode: null,
      readyQty: 1000,
    });

    // The pallets must add up to the kits assembled.
    const thousand = { woNo, quantity: 1000, crewLeadCode: crewLead, crewSize: 2 };
    yield* rpc
      .assembleKits({ ...thousand, pallets: [{ quantity: 300 }, { quantity: 300 }] })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc.assembleKits({
      ...thousand,
      pallets: [{ quantity: 300 }, { quantity: 300 }, { quantity: 300 }, { quantity: 100 }],
    });
    const pallets = yield* sql`
      SELECT pl.quantity::float8 AS quantity FROM pallets pl
      JOIN job_receipts r ON r.id = pl.source_job_receipt_id
      WHERE r.wo_no = ${woNo} ORDER BY pl.id
    `;
    expect(pallets.map((p) => p.quantity)).toEqual([300, 300, 300, 100]);
  });

  it("frees the board of a component job cancelled with its kit", function* () {
    const { kit } = yield* approvedKit;
    const board = yield* fixtures.boardPart();
    const { lineId, progress } = yield* orderKit(kit, { useComponentStock: false });
    const worksOrderNo = (yield* progress).components[0]!.jobs[0]!.woNo;
    yield* boardIntoStock(board.partId, 25, { worksOrderNo });

    yield* rpc.cancelOrderLine({ lineId });
    expect(yield* stockOf(board.partId)).toEqual([{ worksOrderNo: null, quantity: 25 }]);
  });

  it("makes every component new when told not to use stock, and cancels cleanly", function* () {
    const { box, kit } = yield* approvedKit;
    yield* intoStock(box.partId, 800);

    const fresh = yield* orderKit(kit, { useComponentStock: false });
    const freshKit = yield* fresh.progress;
    expect(freshKit.components[0]).toMatchObject({ onHandQty: 0, toMakeQty: 100 });
    expect(freshKit.useComponentStock).toBe(false);

    // Using stock splits the 800 pallet: 100 held for the kit, 700 stay free.
    const held = yield* orderKit(kit);
    const heldKit = yield* held.progress;
    expect(heldKit.components[0]).toMatchObject({ onHandQty: 100, toMakeQty: 0, jobs: [] });

    // Cancelling the line frees the stock and cancels the unstarted component jobs.
    yield* rpc.cancelOrderLine({ lineId: held.lineId });
    yield* rpc.cancelOrderLine({ lineId: fresh.lineId });
    const pallets = yield* sql`
      SELECT works_order_no AS "worksOrderNo", quantity::float8 AS quantity FROM pallets
      WHERE part_id = ${box.partId} AND quantity > 0 ORDER BY quantity
    `;
    expect(pallets).toEqual([
      { worksOrderNo: null, quantity: 100 },
      { worksOrderNo: null, quantity: 700 },
    ]);
    expect(yield* fresh.progress).toMatchObject({
      status: "cancelled",
      components: [{ jobs: [{ status: "cancelled" }] }, { jobs: [{ status: "cancelled" }] }],
    });
  });

  it("amending a kit line resizes and re-dates its component jobs and held stock", function* () {
    const { box, kit } = yield* approvedKit;
    yield* intoStock(box.partId, 300);
    const { lineId, woNo: kitWoNo, progress } = yield* orderKit(kit, { quantity: 500 });
    const before = yield* progress;
    const boxJob = before.components[0]!.jobs[0]!.woNo;
    const partitionJob = before.components[1]!.jobs[0]!.woNo;

    // More kits: the 100 boxes free since are held first, then the unstarted jobs grow.
    yield* intoStock(box.partId, 100);
    const change = { lineId, quantity: 800, dueOn: day("2033-04-08") };
    const preview = yield* rpc.previewOrderLineAmendment(change);
    expect(preview.jobQuantityCanFollow).toBe(true);
    expect(preview.kitChanges).toMatchObject([
      { kind: "stock", worksOrderNo: null, quantityFrom: 300, quantityTo: 400 },
      { kind: "job", worksOrderNo: boxJob, quantityFrom: 200, quantityTo: 400 },
      { kind: "job", worksOrderNo: partitionJob, quantityFrom: 1000, quantityTo: 1600 },
    ]);
    const raised = yield* rpc.amendOrderLine(change);
    expect(raised.amendments[0]!.kitChanges).toEqual(preview.kitChanges);
    expect(raised.amendments[0]!.kitChanges[1]).toMatchObject({
      dueFrom: "2033-04-01",
      dueTo: "2033-04-08",
    });
    const jobs = [{ dueOn: "2033-04-08" }];
    expect(yield* progress).toMatchObject({
      quantity: 800,
      components: [
        { requiredQty: 800, onHandQty: 400, toMakeQty: 400, shortQty: 0, jobs },
        { requiredQty: 1600, onHandQty: 0, toMakeQty: 1600, shortQty: 0, jobs },
      ],
    });

    // Fewer: the box job goes (nothing left to make on it), then stock back to free.
    const cut = yield* rpc.amendOrderLine({ lineId, quantity: 350 });
    expect(cut.amendments[0]!.kitChanges).toMatchObject([
      { kind: "stock", worksOrderNo: null, quantityFrom: 400, quantityTo: 350 },
      { kind: "job", worksOrderNo: boxJob, quantityFrom: 400, quantityTo: 0 },
      { kind: "job", worksOrderNo: partitionJob, quantityFrom: 1600, quantityTo: 700 },
    ]);
    expect((yield* progress).components).toMatchObject([
      { onHandQty: 350, toMakeQty: 0, shortQty: 0, jobs: [{ status: "cancelled" }] },
      { onHandQty: 0, toMakeQty: 700, shortQty: 0 },
    ]);
    expect(yield* stockOf(box.partId)).toEqual([
      { worksOrderNo: null, quantity: 50 },
      { worksOrderNo: kitWoNo, quantity: 350 },
    ]);
  });

  it("protects a started component job when a kit line is amended", function* () {
    const { kit } = yield* approvedKit;
    const { lineId, progress } = yield* orderKit(kit, { quantity: 500 });
    const boxJob = (yield* progress).components[0]!.jobs[0]!.woNo;
    yield* rpc.bookToStock({ woNo: boxJob, quantity: 100 });

    // 400 boxes are still to come off a started job: 300 kits would leave 200 too many.
    const preview = yield* rpc.previewOrderLineAmendment({ lineId, quantity: 300 });
    expect(preview).toMatchObject({ jobQuantityCanFollow: false, kitChanges: [] });
    expect(preview.jobNotes.join(" ")).toContain(`job ${boxJob}, which has started`);
    yield* rpc.amendOrderLine({ lineId, quantity: 300 }).pipe(refusedAs("InvalidState"));

    // The line alone can still change, and so can the plain edit, which leaves the jobs.
    const alone = yield* rpc.amendOrderLine({ lineId, quantity: 300, adjustJobQuantity: false });
    expect(alone.amendments[0]).toMatchObject({ jobQuantityTo: null, kitChanges: [] });
    yield* rpc.updateOrderLine({ lineId, quantity: 250 });
    expect((yield* progress).quantity).toBe(500);

    // More kits than the job was for: the started job keeps its quantity, another is raised.
    const more = yield* rpc.amendOrderLine({ lineId, quantity: 600 });
    const added = more.amendments[0]!.kitChanges.find((c) => c.kind === "new_job")!;
    expect(added).toMatchObject({ quantityFrom: 0, quantityTo: 100 });
    expect((yield* progress).components[0]).toMatchObject({
      jobs: [
        { woNo: boxJob, quantity: 500 },
        { woNo: added.worksOrderNo, quantity: 100 },
      ],
      shortQty: 0,
    });
  });

  it("keeps making every component new when the line is amended", function* () {
    const { box, kit } = yield* approvedKit;
    yield* intoStock(box.partId, 800);
    const { lineId, progress } = yield* orderKit(kit, { useComponentStock: false });
    yield* rpc.amendOrderLine({ lineId, quantity: 150 });
    expect((yield* progress).components[0]).toMatchObject({ onHandQty: 0, toMakeQty: 150 });
    expect(yield* stockOf(box.partId)).toEqual([{ worksOrderNo: null, quantity: 800 }]);
  });

  it("buys a bought-in component in, and frees what the kits leave over", function* () {
    const { customerCode, box, kit, crewLead } = yield* kitSpecs;
    const foam = yield* boughtInPart;
    const { supplierCode } = foam;
    const entered = yield* rpc.setSpecComponents({
      specNo: kit.specNo,
      components: [
        { componentSpecNo: box.specNo, qtyPerKit: 1 },
        { componentPartId: foam.partId, qtyPerKit: 2, supplierCode, unitCost: 0.25 },
      ],
    });
    expect(entered.components[1]).toMatchObject({
      specNo: null,
      partNo: foam.partNo,
      boughtIn: true,
      supplierCode,
      unitCost: 0.25,
    });
    // One box at the 500 break (1.30) and two foam inserts at 0.25.
    expect(entered.costs.find((c) => c.quantity === 500)).toMatchObject({
      componentsEach: 1.8,
      uncostedPartNos: [],
    });
    // Only a bought-in part: a spec's own finished part is made, so it goes in as the spec.
    const finished = yield* fixtures.finishedPart(box.specVersionId, customerCode);
    yield* rpc
      .setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentPartId: finished, qtyPerKit: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* setStatus(kit, "approved");

    yield* intoStock(foam.partId, 60);
    const { orderNo, lineId, woNo: kitWoNo, progress } = yield* orderKit(kit);
    const ordered = yield* progress;
    // 60 held, 140 to order, and no job for it.
    expect(ordered.components[1]).toMatchObject({
      boughtIn: true,
      onHandQty: 60,
      onOrderQty: 0,
      shortQty: 140,
      jobs: [],
    });
    expect(yield* proposalsFor(kitWoNo)).toMatchObject([
      {
        salesOrderNo: orderNo,
        partId: foam.partId,
        requiredQty: 200,
        quantity: 140,
        // The kit job's first step is planned the working day before it is due.
        requiredBy: "2033-03-31",
        supplierCode,
        unitCost: 0.25,
      },
    ]);
    // It is not board to order.
    expect(
      (yield* rpc.listJobBoardProposals({})).filter((p) => p.worksOrderNo === kitWoNo),
    ).toEqual([]);

    // The buyer rounds up to what the supplier sells; a second confirmation is refused.
    const confirm = { kitWoNo, partId: foam.partId, supplierCode, quantity: 150 };
    const [po] = yield* rpc.raiseKitPartPurchaseOrders({ lines: [confirm] });
    expect(po).toMatchObject({
      type: "sundry",
      category: "bought_in",
      supplierCode,
      lines: [{ quantity: 150, price: 0.25, worksOrderNo: kitWoNo, dueOn: "2033-03-31" }],
    });
    yield* rpc.raiseKitPartPurchaseOrders({ lines: [confirm] }).pipe(refusedAs("InvalidState"));
    expect((yield* progress).components[1]).toMatchObject({
      onOrderQty: 150,
      shortQty: 0,
      purchases: [{ poNo: po!.poNo, quantity: 150, receivedQty: 0 }],
    });

    // Amending up leaves the rest to order; nothing is ordered or changed on its own.
    const amended = yield* rpc.amendOrderLine({ lineId, quantity: 110 });
    expect(amended.amendments[0]!.kitChanges.at(-1)).toMatchObject({
      kind: "to_order",
      quantityFrom: 0,
      quantityTo: 10,
    });
    expect(yield* proposalsFor(kitWoNo)).toMatchObject([{ quantity: 10 }]);
    yield* rpc.amendOrderLine({ lineId, quantity: 100 });
    expect(yield* proposalsFor(kitWoNo)).toEqual([]);

    // Goods-in holds the parts for the kit, so the kits can be assembled.
    yield* rpc.receiveGoods({
      poNo: po!.poNo,
      lines: [{ poLineId: po!.lines[0]!.id, quantity: 150 }],
    });
    const boxJob = ordered.components[0]!.jobs[0]!.woNo;
    yield* rpc.bookToStock({ woNo: boxJob, quantity: 100 });
    expect(yield* progress).toMatchObject({
      components: [{}, { onHandQty: 210, onOrderQty: 0 }],
      readyQty: 100,
    });
    yield* rpc.assembleKits({ woNo: kitWoNo, quantity: 100, crewLeadCode: crewLead, crewSize: 2 });

    // The kits are all assembled, so the job is complete and the 10 left over are free.
    expect((yield* rpc.getWorksOrder({ woNo: kitWoNo })).status).toBe("complete");
    expect(yield* stockOf(foam.partId)).toEqual([{ worksOrderNo: null, quantity: 10 }]);
  });

  it("keeps a kit job open when a supplier's step comes back, until it is assembled", function* () {
    const { box, partition, kit, crewLead } = yield* approvedKit;
    const { woNo, progress } = yield* orderKit(kit);
    const operationId = (yield* rpc.getWorksOrder({ woNo })).operations[0]!.id;
    const po = yield* rpc.raiseOutworkOrder({
      operationId,
      outsideProcessCode: "ASSY",
      supplierCode: yield* fixtures.supplier(),
      quantity: 100,
      price: 0.5,
      dueOn: day("2033-03-20"),
    });
    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: po.lines[0]!.id, quantity: 100 }],
    });
    // The kit's only step is done, but no kits are in stock yet.
    const back = yield* rpc.getWorksOrder({ woNo });
    expect(back.operations[0]!.completedAt).not.toBeNull();
    expect(back.status).toBe("in_progress");

    const { components } = yield* progress;
    for (const [index, spec] of [box, partition].entries()) {
      const component = components[index]!;
      expect(component.specNo).toBe(spec.specNo);
      yield* rpc.bookToStock({ woNo: component.jobs[0]!.woNo, quantity: component.requiredQty });
    }
    yield* rpc.assembleKits({ woNo, quantity: 100, crewLeadCode: crewLead, crewSize: 2 });
    expect((yield* rpc.getWorksOrder({ woNo })).status).toBe("complete");
  });

  it("leaves a component job that is with a supplier as it was ordered", function* () {
    const { customerCode, kit } = yield* kitSpecs;
    const sleeve = yield* fixtures.spec(customerCode, { machines: 1 });
    yield* approveKit(kit, [{ componentSpecNo: sleeve.specNo, qtyPerKit: 1 }]);
    const { lineId, progress } = yield* orderKit(kit);
    const sleeveJob = (yield* progress).components[0]!.jobs[0]!.woNo;
    const job = rpc.getWorksOrder({ woNo: sleeveJob });
    const po = yield* rpc.raiseOutworkOrder({
      operationId: (yield* job).operations[0]!.id,
      outsideProcessCode: "PRINT",
      supplierCode: yield* fixtures.supplier(),
      quantity: 100,
      price: 0.2,
      dueOn: day("2033-03-20"),
    });

    yield* rpc
      .amendOrderLine({ lineId, quantity: 80 })
      .pipe(
        refusedAs("InvalidState", `job ${sleeveJob}, which is with a supplier on PO ${po.poNo}`),
      );

    // Cancelling the kit line leaves it to carry on as a stock job.
    yield* rpc.cancelOrderLine({ lineId });
    expect((yield* job).status).toBe("open");
  });

  it("leaves a component job alone while the shop floor is timing it", function* () {
    const { customerCode, kit, crewLead } = yield* kitSpecs;
    const sleeve = yield* fixtures.spec(customerCode, { machines: 1 });
    yield* approveKit(kit, [{ componentSpecNo: sleeve.specNo, qtyPerKit: 1 }]);
    const { lineId, progress } = yield* orderKit(kit);
    const sleeveJob = (yield* progress).components[0]!.jobs[0]!.woNo;
    const job = rpc.getWorksOrder({ woNo: sleeveJob });
    // Nothing is booked until the timer stops.
    yield* insert("production_timers", {
      machineCode: sleeve.m1,
      jobOperationId: (yield* job).operations[0]!.id,
      kind: "run",
      operatorCode: crewLead,
    });
    yield* rpc
      .amendOrderLine({ lineId, quantity: 80 })
      .pipe(refusedAs("InvalidState", `job ${sleeveJob}, which has started`));
    yield* rpc.cancelOrderLine({ lineId });
    expect((yield* job).status).toBe("open");
  });

  it("buys a bought-in item at the version the kit was ordered with", function* () {
    const { customerCode, kit } = yield* kitSpecs;
    const supplierCode = yield* fixtures.supplier();
    const tray = yield* fixtures.spec(customerCode, { boughtIn: true });
    yield* approveKit(kit, [{ componentSpecNo: tray.specNo, qtyPerKit: 1 }]);
    const { woNo: kitWoNo } = yield* orderKit(kit);
    yield* update("kit_job_components", { kitWoNo }, { supplierCode });
    const proposal = Effect.map(proposalsFor(kitWoNo), ([proposed]) => proposed!);
    const { partId } = yield* proposal;

    // The supplier's price on file is proposed, and a later version does not stop the order.
    yield* rpc.upsertSupplierPartPrice({ supplierCode, partId, price: 0.85 });
    yield* insert("spec_versions", {
      specId: tray.specId,
      versionNo: 2,
      status: "approved",
      description: "ZZ tray v2",
      boughtIn: true,
      boughtInType: "receive_to_stock",
    });
    yield* update("specs", { id: tray.specId }, { latestVersion: 2 });
    expect(yield* proposal).toMatchObject({ supplierCode, unitCost: 0.85, quantity: 100 });
    const [po] = yield* rpc.raiseKitPartPurchaseOrders({
      lines: [{ kitWoNo, partId, supplierCode, quantity: 100 }],
    });
    expect(po).toMatchObject({
      type: "stocked_product",
      category: "bought_in",
      lines: [{ partId, price: 0.85, worksOrderNo: kitWoNo }],
    });
  });

  it("leaves the buyer's PO alone when a kit with bought-in parts is cancelled", function* () {
    const { customerCode, crewLead } = yield* kitSpecs;
    const foam = yield* boughtInPart;
    // A kit with no assembly step, whose part has neither a supplier nor a cost yet.
    const pack = yield* fixtures.spec(customerCode, { status: "pending" });
    const entered = yield* rpc.setSpecComponents({
      specNo: pack.specNo,
      components: [{ componentPartId: foam.partId, qtyPerKit: 1 }],
    });
    expect(entered.costs[0]!.uncostedPartNos).toEqual([foam.partNo]);
    yield* setStatus(pack, "approved");
    const { lineId, woNo: kitWoNo } = yield* orderKit(pack, { quantity: 50 });
    const { partId, supplierCode } = foam;
    const toBuy = { kitWoNo, partId, supplierCode, quantity: 50 };
    yield* rpc.raiseKitPartPurchaseOrders({ lines: [toBuy] }).pipe(refusedAs("ValidationFailed"));
    const [po] = yield* rpc.raiseKitPartPurchaseOrders({ lines: [{ ...toBuy, price: 0.4 }] });
    yield* rpc.cancelOrderLine({ lineId });
    const kept = yield* rpc.getPurchaseOrder({ poNo: po!.poNo });
    expect(kept.lines).toMatchObject([{ status: "open", worksOrderNo: null }]);
    yield* rpc.receiveGoods({
      poNo: po!.poNo,
      lines: [{ poLineId: po!.lines[0]!.id, quantity: 50 }],
    });
    expect(yield* stockOf(partId)).toEqual([{ worksOrderNo: null, quantity: 50 }]);

    // The next kit takes them from stock. Packed together with no step to book, its crew is
    // kept on the stock receipt.
    const { woNo } = yield* orderKit(pack, { quantity: 50 });
    yield* rpc.assembleKits({ woNo, quantity: 50, crewLeadCode: crewLead, crewSize: 2 });
    expect(yield* rpc.getWorksOrder({ woNo })).toMatchObject({
      bookings: [],
      receipts: [{ operatorCode: crewLead, crewSize: 2 }],
    });
  });

  it("orders a kit only of approved and live components, and makes them live", function* () {
    const { box, kit, partition } = yield* approvedKit;
    const order = orderKit(kit);
    const statuses = sql<{ status: string }>`
      SELECT status FROM spec_versions
      WHERE id IN (${box.specVersionId}, ${partition.specVersionId}) ORDER BY id
    `.pipe(Effect.map((found) => found.map((v) => v.status)));
    for (const status of ["pending", "unapproved", "dead"]) {
      yield* setStatus(partition, status);
      yield* order.pipe(refusedAs("InvalidState"));
    }
    // A refused order leaves nothing behind: the approved box has not gone live.
    expect(yield* statuses).toEqual(["approved", "dead"]);

    yield* setStatus(partition, "approved");
    yield* order;
    expect(yield* statuses).toEqual(["live", "live"]);
  });

  it("frees what a started component job made when its kit is cancelled", function* () {
    const { box, kit } = yield* approvedKit;
    const { lineId, progress } = yield* orderKit(kit);
    const boxJob = (yield* progress).components[0]!.jobs[0]!.woNo;
    yield* rpc.bookToStock({ woNo: boxJob, quantity: 40 });
    expect(yield* stockOf(box.partId)).toEqual([{ worksOrderNo: boxJob, quantity: 40 }]);

    yield* rpc.cancelOrderLine({ lineId });
    expect(yield* stockOf(box.partId)).toEqual([{ worksOrderNo: null, quantity: 40 }]);
    // The started job carries on as a stock job: the rest is free stock too.
    yield* rpc.bookToStock({ woNo: boxJob, quantity: 60 });
    expect(yield* stockOf(box.partId)).toEqual([{ worksOrderNo: null, quantity: 100 }]);
  });
  it("costs a bought-in part per break from its minimum, overs and set-up", function* () {
    const { partId, supplierCode } = yield* boughtInPart;
    // The kit's breaks are the fixture's, 500 and 1000 kits.
    const pack = yield* newSpec({ status: "pending" });
    const entered = yield* rpc.setSpecComponents({
      specNo: pack.specNo,
      components: [
        {
          componentPartId: partId,
          qtyPerKit: 2,
          supplierCode,
          unitCost: 0.25,
          moq: 1500,
          oversPct: 5,
          setupCost: 50,
        },
      ],
    });
    // 500 kits need 1,000 (1,050 with overs), so the minimum of 1,500 is bought:
    // (1,500 x 0.25 + 50) / 500. 1,000 kits buy 2,100: (2,100 x 0.25 + 50) / 1,000.
    expect(entered.costs).toMatchObject([
      { quantity: 500, componentsEach: 0.85 },
      { quantity: 1000, componentsEach: 0.575 },
    ]);

    // Someone who may not see costs sees no set-up, and saving keeps it.
    const hidden = yield* rpc.getSpecKit({ specNo: pack.specNo }).pipe(asRoles(["sales"]));
    expect(hidden.components[0]).toMatchObject({ unitCost: null, setupCost: null, moq: 1500 });
    yield* rpc
      .setSpecComponents({
        specNo: pack.specNo,
        components: [{ componentPartId: partId, qtyPerKit: 2, moq: 1500, oversPct: 5 }],
      })
      .pipe(asRoles(["sales"]));
    const kept = yield* rpc.getSpecKit({ specNo: pack.specNo });
    expect(kept.components[0]).toMatchObject({ unitCost: 0.25, setupCost: 50 });
  });

  it("proposes a bought-in part's PO on its minimum, overs and set-up", function* () {
    const { partId, partNo, supplierCode } = yield* boughtInPart;
    const pack = yield* newSpec({ status: "pending" });
    yield* approveKit(pack, [
      {
        componentPartId: partId,
        qtyPerKit: 2,
        supplierCode,
        unitCost: 0.25,
        moq: 1500,
        oversPct: 5,
        setupCost: 60,
      },
    ]);

    // 500 kits need 1,000 (1,050 with overs): the minimum of 1,500 is proposed.
    const { woNo: kitWoNo } = yield* orderKit(pack, { quantity: 500 });
    expect(yield* proposalsFor(kitWoNo)).toMatchObject([{ requiredQty: 1000, quantity: 1500 }]);
    // The set-up is spread over the line: 0.25 + 60 / 1,500 = 0.29 each.
    const [po] = yield* rpc.raiseKitPartPurchaseOrders({
      lines: [{ kitWoNo, partId, supplierCode, quantity: 1500 }],
    });
    expect(po!.lines).toMatchObject([{ quantity: 1500, price: 0.29 }]);
    expect(po!.notes).toContain(`${partNo}'s price includes its one-time set-up of $60.00`);
    expect(yield* proposalsFor(kitWoNo)).toEqual([]);

    // 1,000 kits need 2,000: with 5% overs, 2,100.
    const large = yield* orderKit(pack, { quantity: 1000 });
    expect(yield* proposalsFor(large.woNo)).toMatchObject([{ requiredQty: 2000, quantity: 2100 }]);
  });
});
