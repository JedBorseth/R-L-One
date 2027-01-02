import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  KitRpcs,
  OutworkRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  SalesOrderRpcs,
  type SpecKit,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { KitHandlers } from "../src/kits/handlers.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ worksOrderNo: Schema.NullOr(Schema.Int), quantity: Schema.Number })),
);

/**
 * A customer with a box (A) and a partition (B), both approved and costed by the fixture's
 * breaks (500 at 1.30 each, 1000 at 1.00 each), and a pending kit spec (K) of one A and two
 * Bs with a hand-assembly step: 30 min set-up, 250 kits an hour, a crew of 4 at 80 an hour.
 */
const kitSpecs = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const customerCode = yield* fixtures.customer();
  const box = yield* fixtures.spec(customerCode);
  const partition = yield* fixtures.spec(customerCode);
  const kit = yield* fixtures.spec(customerCode, { status: "pending" });
  const machine = yield* fixtures.machine();
  yield* sql`
    INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed, operators)
    VALUES (${kit.specVersionId}, 10, ${machine}, 30, 250, 4)
  `;
  const crewLead = yield* fixtures.referenceCode("operator", zz("O"));
  const kits = yield* RpcTest.makeClient(KitRpcs);
  return { sql, customerCode, box, partition, kit, machine, crewLead, kits };
}).pipe(Effect.orDie);

/** Kit K entered and approved. */
const approvedKit = Effect.gen(function* () {
  const setup = yield* kitSpecs;
  yield* setup.kits.setSpecComponents({
    specNo: setup.kit.specNo,
    components: [
      { componentSpecNo: setup.box.specNo, qtyPerKit: 1 },
      { componentSpecNo: setup.partition.specNo, qtyPerKit: 2, notes: "Long and short" },
    ],
  });
  yield* setup.sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${setup.kit.specVersionId}`;
  return setup;
}).pipe(Effect.orDie);

/** Free and held stock of a part, smallest first. */
const stockOf = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* sql`
      SELECT works_order_no AS "worksOrderNo", sum(quantity)::float8 AS quantity FROM pallets
      WHERE part_id = ${partId} AND quantity > 0 GROUP BY works_order_no ORDER BY quantity
    `.pipe(Effect.flatMap(decodePallets));
  }).pipe(Effect.orDie);

const receiveStock = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    const ledger = yield* StockLedger;
    yield* ledger.receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 1.2,
      reference: "test stock",
    });
  });

/** A bought-in part, such as a foam insert. */
const boughtInPart = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const partNo = zz("P");
  const [part] = yield* sql<{ id: number }>`
    INSERT INTO parts (part_no, kind, description) VALUES (${partNo}, 'other', 'ZZ foam insert')
    RETURNING id
  `;
  return { partId: part!.id, partNo };
}).pipe(Effect.orDie);

const TestLive = testLayer(
  Layer.mergeAll(
    KitHandlers,
    OutworkHandlers,
    SalesOrderHandlers,
    ProductionHandlers,
    PurchasingHandlers,
    DespatchHandlers,
  ),
);

layer(TestLive)("kit RPCs", (it) => {
  it.effect("enters a kit's components on its item and costs components plus labour", () =>
    Effect.gen(function* () {
      const { sql, box, partition, kit, kits, machine } = yield* kitSpecs;
      const entered = yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [
          { componentSpecNo: box.specNo, qtyPerKit: 1 },
          { componentSpecNo: partition.specNo, qtyPerKit: 2, notes: "Long and short" },
        ],
      });
      expect(entered.components.map((c) => [c.seq, c.specNo, c.qtyPerKit, c.notes])).toEqual([
        [1, box.specNo, 1, ""],
        [2, partition.specNo, 2, "Long and short"],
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
      yield* sql`UPDATE machines SET labour_rate = 0, description = 'ZZ Labour' WHERE code = ${machine}`;
      const unrated = yield* kits.getSpecKit({ specNo: kit.specNo });
      expect(unrated.costs.find((c) => c.quantity === 500)?.labourEach).toBe(0);
      expect(unrated.unratedMachines).toEqual(["ZZ Labour"]);
      const used = yield* kits.getSpecKit({ specNo: box.specNo });
      expect(used.components).toEqual([]);
      expect(used.usedIn.map((u) => [u.specNo, u.qtyPerKit])).toEqual([[kit.specNo, 1]]);

      // Kits do not nest, and a kit is not its own component.
      const self = yield* kits
        .setSpecComponents({
          specNo: kit.specNo,
          components: [{ componentSpecNo: kit.specNo, qtyPerKit: 1 }],
        })
        .pipe(Effect.flip);
      expect(self._tag).toBe("ValidationFailed");
      yield* sql`UPDATE spec_versions SET status = 'pending' WHERE id = ${box.specVersionId}`;
      const nested = yield* kits
        .setSpecComponents({
          specNo: box.specNo,
          components: [{ componentSpecNo: partition.specNo, qtyPerKit: 1 }],
        })
        .pipe(Effect.flip);
      expect(nested._tag).toBe("ValidationFailed");

      // An approved kit's components are fixed.
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
      const frozen = yield* kits
        .setSpecComponents({ specNo: kit.specNo, components: [] })
        .pipe(Effect.flip);
      expect(frozen._tag).toBe("InvalidState");
    }),
  );

  it.effect("costs a kit's own steps, and names a machine with no rate only for one of them", () =>
    Effect.gen(function* () {
      const { sql, kit, kits, machine } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      // A second step, done by a supplier, on a machine nobody has put a rate on.
      const supplierStep = yield* fixtures.machine();
      yield* sql`UPDATE machines SET labour_rate = 0 WHERE code = ${supplierStep}`;
      yield* sql`
        INSERT INTO spec_route_ops
          (spec_version_id, seq, machine_code, setup_minutes, run_speed, operators, outside_process_code)
        VALUES (${kit.specVersionId}, 20, ${supplierStep}, 30, 250, 4, 'PRINT')
      `;
      const labourOf = (spec: SpecKit) => spec.costs.find((c) => c.quantity === 500)?.labourEach;
      const rated = yield* kits.getSpecKit({ specNo: kit.specNo });
      expect(labourOf(rated)).toBe(1.6);
      expect(rated.unratedMachines).toEqual([]);
      // With a rate on its machine, the supplier's step is still no labour of ours.
      yield* sql`UPDATE machines SET labour_rate = 80 WHERE code = ${supplierStep}`;
      expect(labourOf(yield* kits.getSpecKit({ specNo: kit.specNo }))).toBe(1.6);
      yield* sql`UPDATE machines SET labour_rate = 0 WHERE code = ${supplierStep}`;

      // The kit's job says the same.
      const created = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const woNo = created.line.worksOrderNo!;
      expect(yield* kits.getKitProgress({ woNo })).toMatchObject({
        labourEach: 1.6,
        unratedMachines: [],
      });
      yield* sql`UPDATE machines SET labour_rate = 0, description = 'ZZ Labour' WHERE code = ${machine}`;
      expect(yield* kits.getKitProgress({ woNo })).toMatchObject({
        labourEach: 0,
        unratedMachines: ["ZZ Labour"],
      });
      expect(yield* kits.getKitProgress({ woNo }).pipe(asRoles(["shopfloor"]))).toMatchObject({
        labourEach: null,
        unratedMachines: [],
      });
    }),
  );

  it.effect("orders a kit, makes its components, assembles and despatches it as one item", () =>
    Effect.gen(function* () {
      const { customerCode, box, kit, crewLead, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const ledger = yield* StockLedger;
      // 300 boxes already in stock, 100 of them held for another job.
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* ledger.receive({
        type: "production_receipt",
        partId: boxPart,
        quantity: 300,
        unitCost: 1.2,
        reference: "test stock",
      });

      const created = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = created.line.worksOrderNo!;
      const progress = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(progress).toMatchObject({
        woNo: kitWoNo,
        orderNo: created.order.orderNo,
        quantity: 500,
        assembledQty: 0,
        readyQty: 0,
        assemblySteps: 1,
        labourEach: 1.6,
      });
      // The assembly labour is a cost; how many kits there are is not.
      for (const role of ["shopfloor", "sales", "production", "readonly"] as const) {
        const seen = yield* kits.getKitProgress({ woNo: kitWoNo }).pipe(asRoles([role]));
        expect(seen, role).toEqual({ ...progress, labourEach: null });
        const [listed] = yield* kits
          .listOrderKits({ orderNo: created.order.orderNo })
          .pipe(asRoles([role]));
        expect(listed, role).toMatchObject({ woNo: kitWoNo, quantity: 500, labourEach: null });
      }
      for (const role of ["manager", "estimating", "purchasing", "accounts"] as const) {
        const seen = yield* kits.getKitProgress({ woNo: kitWoNo }).pipe(asRoles([role]));
        expect(seen?.labourEach, role).toBe(1.6);
        const [listed] = yield* kits
          .listOrderKits({ orderNo: created.order.orderNo })
          .pipe(asRoles([role]));
        expect(listed?.labourEach, role).toBe(1.6);
      }
      const [boxes, partitions] = progress.components;
      // The 300 in stock are held for the kit; 200 more are made on a job of their own.
      expect(boxes).toMatchObject({
        requiredQty: 500,
        onHandQty: 300,
        toMakeQty: 200,
        shortQty: 0,
      });
      expect(boxes!.jobs.map((j) => [j.quantity, j.status, j.dueOn])).toEqual([
        [200, "open", "2033-04-01"],
      ]);
      expect(partitions).toMatchObject({ requiredQty: 1000, onHandQty: 0, toMakeQty: 1000 });
      const boxJob = boxes!.jobs[0]!.woNo;
      const partitionJob = partitions!.jobs[0]!.woNo;
      expect(boxJob).toBeGreaterThan(kitWoNo);
      const job = yield* production.getWorksOrder({ woNo: boxJob });
      expect(job.kitWoNo).toBe(kitWoNo);
      expect((yield* kits.getKitProgress({ woNo: boxJob }))!.woNo).toBe(kitWoNo);

      // The kit's docket lists what goes in it and where from; a component's names its kit.
      const kitSheet = yield* production.getJobSheet({ woNo: kitWoNo });
      expect(kitSheet.kitOf).toBeNull();
      expect(kitSheet.kitComponents).toMatchObject([
        { qtyPerKit: 1, requiredQty: 500, onHandQty: 300, woNos: [boxJob], poNos: [] },
        { qtyPerKit: 2, requiredQty: 1000, onHandQty: 0, woNos: [partitionJob], poNos: [] },
      ]);
      const boxSheet = yield* production.getJobSheet({ woNo: boxJob });
      expect(boxSheet.kitComponents).toEqual([]);
      expect(boxSheet.kitOf).toMatchObject({ woNo: kitWoNo, quantity: 500, dueOn: "2033-04-01" });
      // A component is rush when its kit is, whichever job says so.
      yield* production.updateWorksOrder({ woNo: boxJob, rush: true });
      expect((yield* production.getWorksOrder({ woNo: partitionJob })).rush).toBe(true);
      expect((yield* production.getWorksOrder({ woNo: kitWoNo })).rush).toBe(true);

      // Kits reach stock only by assembling them, and only from components on hand.
      const direct = yield* production
        .bookToStock({ woNo: kitWoNo, quantity: 10 })
        .pipe(Effect.flip);
      expect(direct._tag).toBe("InvalidState");
      // Nor are its steps booked on their own: the last would complete the job with no kits.
      const step = (yield* production.getWorksOrder({ woNo: kitWoNo })).operations[0]!;
      const booked = yield* production
        .bookProduction({ operationId: step.id, goodQty: 500, operatorCode: crewLead })
        .pipe(Effect.flip);
      expect(booked._tag).toBe("InvalidState");
      const ticked = yield* production
        .completeOperation({ operationId: step.id })
        .pipe(Effect.flip);
      expect(ticked._tag).toBe("InvalidState");
      const early = yield* kits
        .assembleKits({ woNo: kitWoNo, quantity: 10, crewLeadCode: crewLead, crewSize: 2 })
        .pipe(Effect.flip);
      expect(early._tag).toBe("InsufficientStock");

      // The component jobs book to stock at their spec's cost (200 boxes: the 500 break).
      const boxReceipt = yield* production.bookToStock({ woNo: boxJob, quantity: 200 });
      expect(boxReceipt.unitCost).toBe(1.3);
      yield* production.bookToStock({ woNo: partitionJob, quantity: 1000 });
      const ready = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(ready.readyQty).toBe(500);

      // Every booking names its operator: a crew's is its lead.
      const nobody = yield* kits
        .assembleKits({ woNo: kitWoNo, quantity: 500, crewLeadCode: zz("X"), crewSize: 3 })
        .pipe(Effect.flip);
      expect(nobody._tag).toBe("UnknownReference");

      const some = yield* kits
        .assembleKits({ woNo: kitWoNo, quantity: 200, crewLeadCode: crewLead, crewSize: 4 })
        .pipe(asRoles(["shopfloor"]));
      expect(some.labourEach).toBeNull();
      expect(some.status).toBe("in_progress");
      const assembled = yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 300,
        crewLeadCode: crewLead,
        crewSize: 3,
        idempotencyKey: `kit-${kitWoNo}`,
      });
      expect(assembled.assembledQty).toBe(500);
      expect(assembled.labourEach).toBe(1.6);
      expect(assembled.status).toBe("complete");
      expect(assembled.components.map((c) => [c.usedQty, c.onHandQty])).toEqual([
        [500, 0],
        [1000, 0],
      ]);
      const again = yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 300,
        crewLeadCode: crewLead,
        crewSize: 3,
        idempotencyKey: `kit-${kitWoNo}`,
      });
      expect(again.assembledQty).toBe(500);
      const kitJob = yield* production.getWorksOrder({ woNo: kitWoNo });
      // A kit job is made from its components, so it needs no board issued.
      expect(kitJob.needsBoard).toBe(false);
      expect(kitJob.bookings.map((b) => [b.goodQty, b.crewSize, b.operatorCode])).toEqual([
        [200, 4, crewLead],
        [300, 3, crewLead],
      ]);
      // Components at what each pallet cost (the 1.20 boxes held for the kit first, then the
      // 1.30 ones; two partitions at 1.00) + 1.60 labour.
      expect(kitJob.receipts.map((r) => r.unitCost)).toEqual([4.8, 4.8667]);
      // The last kits complete the steps and the job; its order line waits for despatch.
      expect(kitJob.status).toBe("complete");
      expect(kitJob.operations.every((o) => o.completedAt !== null)).toBe(true);
      expect(kitJob.orderLineStatus).toBe("open");

      // The kit line ships and invoices as one item.
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const despatch = yield* despatches.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: created.line.id, quantity: 500 }],
      });
      expect(despatch.lines.map((l) => [l.partNo, l.quantity])).toEqual([
        [created.line.partNo, 500],
      ]);
      expect((yield* kits.listOrderKits({ orderNo: created.order.orderNo })).length).toBe(1);
    }),
  );

  it.effect("assembles kits onto the pallets staff enter, full pallets and a part one", () =>
    Effect.gen(function* () {
      const { sql, customerCode, box, partition, kit, crewLead, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      yield* sql`
        UPDATE spec_versions SET pallet_qty = 300, pallet_type_code = NULL
        WHERE id = ${kit.specVersionId}
      `;
      yield* receiveStock(yield* fixtures.finishedPart(box.specVersionId, customerCode), 1000);
      yield* receiveStock(
        yield* fixtures.finishedPart(partition.specVersionId, customerCode),
        2000,
      );
      const created = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 1000,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = created.line.worksOrderNo!;
      const progress = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      // The dialog fills 300, 300, 300 and 100 from the kit's pallet quantity.
      expect(progress).toMatchObject({ palletQty: 300, palletTypeCode: null, readyQty: 1000 });

      // The pallets must add up to the kits assembled.
      const short = yield* kits
        .assembleKits({
          woNo: kitWoNo,
          quantity: 1000,
          crewLeadCode: crewLead,
          crewSize: 2,
          pallets: [{ quantity: 300 }, { quantity: 300 }],
        })
        .pipe(Effect.flip);
      expect(short._tag).toBe("ValidationFailed");

      yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 1000,
        crewLeadCode: crewLead,
        crewSize: 2,
        pallets: [{ quantity: 300 }, { quantity: 300 }, { quantity: 300 }, { quantity: 100 }],
      });
      const pallets = yield* sql<{ quantity: number }>`
        SELECT pl.quantity::float8 AS quantity FROM pallets pl
        JOIN job_receipts r ON r.id = pl.source_job_receipt_id
        WHERE r.wo_no = ${kitWoNo} ORDER BY pl.id
      `;
      expect(pallets.map((p) => p.quantity)).toEqual([300, 300, 300, 100]);
    }),
  );

  it.effect("frees the board of a component job cancelled with its kit", () =>
    Effect.gen(function* () {
      const { sql, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const ledger = yield* StockLedger;
      const board = yield* fixtures.boardPart();
      const created = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
        useComponentStock: false,
      });
      const progress = (yield* kits.getKitProgress({ woNo: created.line.worksOrderNo! }))!;
      const componentJob = progress.components[0]!.jobs[0]!.woNo;
      const palletId = yield* ledger.receive({
        type: "goods_receipt",
        partId: board.partId,
        quantity: 25,
        unitCost: 3,
        worksOrderNo: componentJob,
        reference: "test board",
      });

      yield* orders.cancelOrderLine({ lineId: created.line.id });
      const [pallet] = yield* sql<{ worksOrderNo: number | null }>`
        SELECT works_order_no AS "worksOrderNo" FROM pallets WHERE id = ${palletId}
      `;
      expect(pallet).toEqual({ worksOrderNo: null });
    }),
  );

  it.effect("makes every component new when told not to use stock, and cancels cleanly", () =>
    Effect.gen(function* () {
      const { sql, customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const ledger = yield* StockLedger;
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* ledger.receive({
        type: "production_receipt",
        partId: boxPart,
        quantity: 800,
        unitCost: 1.2,
        reference: "test stock",
      });

      const fresh = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
        useComponentStock: false,
      });
      const freshKit = (yield* kits.getKitProgress({ woNo: fresh.line.worksOrderNo! }))!;
      expect(freshKit.components[0]).toMatchObject({ onHandQty: 0, toMakeQty: 100 });
      expect(freshKit.useComponentStock).toBe(false);

      // Using stock splits the 800 pallet: 100 held for the kit, 700 stay free.
      const held = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-02"),
      });
      const heldKit = (yield* kits.getKitProgress({ woNo: held.line.worksOrderNo! }))!;
      expect(heldKit.components[0]).toMatchObject({ onHandQty: 100, toMakeQty: 0 });
      expect(heldKit.components[0]!.jobs).toEqual([]);

      // Cancelling the line frees the stock and cancels the unstarted component jobs.
      yield* orders.cancelOrderLine({ lineId: held.line.id });
      yield* orders.cancelOrderLine({ lineId: fresh.line.id });
      const pallets = yield* sql`
        SELECT works_order_no AS "worksOrderNo", quantity::float8 AS quantity FROM pallets
        WHERE part_id = ${boxPart} AND quantity > 0 ORDER BY quantity
      `.pipe(Effect.flatMap(decodePallets));
      expect(pallets).toEqual([
        { worksOrderNo: null, quantity: 100 },
        { worksOrderNo: null, quantity: 700 },
      ]);
      const after = (yield* kits.getKitProgress({ woNo: fresh.line.worksOrderNo! }))!;
      expect(after.status).toBe("cancelled");
      expect(after.components.flatMap((c) => c.jobs.map((j) => j.status))).toEqual([
        "cancelled",
        "cancelled",
      ]);
    }),
  );

  it.effect("amending a kit line resizes and re-dates its component jobs and held stock", () =>
    Effect.gen(function* () {
      const { customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* receiveStock(boxPart, 300);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      const before = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      const boxJob = before.components[0]!.jobs[0]!.woNo;
      const partitionJob = before.components[1]!.jobs[0]!.woNo;

      // More kits: the 100 boxes free since are held first, then the unstarted jobs grow.
      yield* receiveStock(boxPart, 100);
      const preview = yield* orders.previewOrderLineAmendment({
        lineId: line.id,
        quantity: 800,
        dueOn: day("2033-04-08"),
      });
      expect(preview.jobQuantityCanFollow).toBe(true);
      expect(
        preview.kitChanges.map((c) => [c.kind, c.worksOrderNo, c.quantityFrom, c.quantityTo]),
      ).toEqual([
        ["stock", null, 300, 400],
        ["job", boxJob, 200, 400],
        ["job", partitionJob, 1000, 1600],
      ]);
      const raised = yield* orders.amendOrderLine({
        lineId: line.id,
        quantity: 800,
        dueOn: day("2033-04-08"),
      });
      expect(raised.amendments[0]!.kitChanges).toEqual(preview.kitChanges);
      expect(raised.amendments[0]!.kitChanges[1]).toMatchObject({
        dueFrom: "2033-04-01",
        dueTo: "2033-04-08",
      });
      const more = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(more.quantity).toBe(800);
      expect(
        more.components.map((c) => [c.requiredQty, c.onHandQty, c.toMakeQty, c.shortQty]),
      ).toEqual([
        [800, 400, 400, 0],
        [1600, 0, 1600, 0],
      ]);
      expect(more.components.flatMap((c) => c.jobs.map((j) => j.dueOn))).toEqual([
        "2033-04-08",
        "2033-04-08",
      ]);

      // Fewer: the box job goes (nothing left to make on it), then stock back to free.
      const cut = yield* orders.amendOrderLine({ lineId: line.id, quantity: 350 });
      expect(
        cut.amendments[0]!.kitChanges.map((c) => [
          c.kind,
          c.worksOrderNo,
          c.quantityFrom,
          c.quantityTo,
        ]),
      ).toEqual([
        ["stock", null, 400, 350],
        ["job", boxJob, 400, 0],
        ["job", partitionJob, 1600, 700],
      ]);
      const fewer = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(fewer.components[0]!.jobs.map((j) => j.status)).toEqual(["cancelled"]);
      expect(fewer.components.map((c) => [c.onHandQty, c.toMakeQty, c.shortQty])).toEqual([
        [350, 0, 0],
        [0, 700, 0],
      ]);
      expect(yield* stockOf(boxPart)).toEqual([
        { worksOrderNo: null, quantity: 50 },
        { worksOrderNo: kitWoNo, quantity: 350 },
      ]);
    }),
  );

  it.effect("protects a started component job when a kit line is amended", () =>
    Effect.gen(function* () {
      const { kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      const before = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      const boxJob = before.components[0]!.jobs[0]!.woNo;
      yield* production.bookToStock({ woNo: boxJob, quantity: 100 });

      // 400 boxes are still to come off a started job: 300 kits would leave 200 too many.
      const preview = yield* orders.previewOrderLineAmendment({ lineId: line.id, quantity: 300 });
      expect(preview.jobQuantityCanFollow).toBe(false);
      expect(preview.jobNotes.join(" ")).toContain(`job ${boxJob}, which has started`);
      expect(preview.kitChanges).toEqual([]);
      const refused = yield* orders
        .amendOrderLine({ lineId: line.id, quantity: 300 })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      // The line alone can still change, and so can the plain edit, which leaves the jobs.
      const alone = yield* orders.amendOrderLine({
        lineId: line.id,
        quantity: 300,
        adjustJobQuantity: false,
      });
      expect(alone.amendments[0]).toMatchObject({ jobQuantityTo: null, kitChanges: [] });
      yield* orders.updateOrderLine({ lineId: line.id, quantity: 250 });
      expect((yield* kits.getKitProgress({ woNo: kitWoNo }))!.quantity).toBe(500);

      // More kits than the job was for: the started job keeps its quantity, another is raised.
      const more = yield* orders.amendOrderLine({ lineId: line.id, quantity: 600 });
      const added = more.amendments[0]!.kitChanges.find((c) => c.kind === "new_job")!;
      expect(added).toMatchObject({ quantityFrom: 0, quantityTo: 100 });
      const after = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(after.components[0]!.jobs.map((j) => [j.woNo, j.quantity])).toEqual([
        [boxJob, 500],
        [added.worksOrderNo, 100],
      ]);
      expect(after.components[0]!.shortQty).toBe(0);
    }),
  );

  it.effect("keeps making every component new when the line is amended", () =>
    Effect.gen(function* () {
      const { customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      yield* receiveStock(boxPart, 800);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
        useComponentStock: false,
      });
      yield* orders.amendOrderLine({ lineId: line.id, quantity: 150 });
      const progress = (yield* kits.getKitProgress({ woNo: line.worksOrderNo! }))!;
      expect(progress.components[0]).toMatchObject({ onHandQty: 0, toMakeQty: 150 });
      expect(yield* stockOf(boxPart)).toEqual([{ worksOrderNo: null, quantity: 800 }]);
    }),
  );

  it.effect("buys a bought-in component in, and frees what the kits leave over", () =>
    Effect.gen(function* () {
      const { sql, customerCode, box, kit, crewLead, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const foam = yield* boughtInPart;
      const entered = yield* kits.setSpecComponents({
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
      const wrong = yield* kits
        .setSpecComponents({
          specNo: kit.specNo,
          components: [{ componentPartId: finished, qtyPerKit: 1 }],
        })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;

      yield* receiveStock(foam.partId, 60);
      const { order, line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      const ordered = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      // 60 held, 140 to order, and no job for it.
      expect(ordered.components[1]).toMatchObject({
        boughtIn: true,
        onHandQty: 60,
        onOrderQty: 0,
        shortQty: 140,
        jobs: [],
      });
      const proposalsFor = (woNo: number) =>
        purchasing
          .listKitPartProposals({})
          .pipe(Effect.map((all) => all.filter((p) => p.kitWoNo === woNo)));
      expect(yield* proposalsFor(kitWoNo)).toMatchObject([
        {
          salesOrderNo: order.orderNo,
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
        (yield* purchasing.listJobBoardProposals({})).filter((p) => p.worksOrderNo === kitWoNo),
      ).toEqual([]);

      // The buyer rounds up to what the supplier sells; a second confirmation is refused.
      const confirm = { kitWoNo, partId: foam.partId, supplierCode, quantity: 150 };
      const [po] = yield* purchasing.raiseKitPartPurchaseOrders({ lines: [confirm] });
      expect(po).toMatchObject({ type: "sundry", category: "bought_in", supplierCode });
      expect(po!.lines.map((l) => [l.quantity, l.price, l.worksOrderNo, l.dueOn])).toEqual([
        [150, 0.25, kitWoNo, "2033-03-31"],
      ]);
      const twice = yield* purchasing
        .raiseKitPartPurchaseOrders({ lines: [confirm] })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");
      expect((yield* kits.getKitProgress({ woNo: kitWoNo }))!.components[1]).toMatchObject({
        onOrderQty: 150,
        shortQty: 0,
        purchases: [{ poNo: po!.poNo, quantity: 150, receivedQty: 0 }],
      });

      // Amending up leaves the rest to order; nothing is ordered or changed on its own.
      const amended = yield* orders.amendOrderLine({ lineId: line.id, quantity: 110 });
      expect(amended.amendments[0]!.kitChanges.at(-1)).toMatchObject({
        kind: "to_order",
        quantityFrom: 0,
        quantityTo: 10,
      });
      expect((yield* proposalsFor(kitWoNo)).map((p) => p.quantity)).toEqual([10]);
      yield* orders.amendOrderLine({ lineId: line.id, quantity: 100 });
      expect(yield* proposalsFor(kitWoNo)).toEqual([]);

      // Goods-in holds the parts for the kit, so the kits can be assembled.
      yield* purchasing.receiveGoods({
        poNo: po!.poNo,
        lines: [{ poLineId: po!.lines[0]!.id, quantity: 150 }],
      });
      const boxJob = ordered.components[0]!.jobs[0]!.woNo;
      yield* production.bookToStock({ woNo: boxJob, quantity: 100 });
      const ready = (yield* kits.getKitProgress({ woNo: kitWoNo }))!;
      expect(ready.components[1]).toMatchObject({ onHandQty: 210, onOrderQty: 0 });
      expect(ready.readyQty).toBe(100);
      yield* kits.assembleKits({
        woNo: kitWoNo,
        quantity: 100,
        crewLeadCode: crewLead,
        crewSize: 2,
      });

      // The kits are all assembled, so the job is complete and the 10 left over are free.
      expect((yield* production.getWorksOrder({ woNo: kitWoNo })).status).toBe("complete");
      expect(yield* stockOf(foam.partId)).toEqual([{ worksOrderNo: null, quantity: 10 }]);
    }),
  );

  it.effect("keeps a kit job open when a supplier's step comes back, until it is assembled", () =>
    Effect.gen(function* () {
      const { box, partition, kit, crewLead, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const woNo = line.worksOrderNo!;
      const operationId = (yield* production.getWorksOrder({ woNo })).operations[0]!.id;
      const po = yield* outwork.raiseOutworkOrder({
        operationId,
        outsideProcessCode: "ASSY",
        supplierCode: yield* fixtures.supplier(),
        quantity: 100,
        price: 0.5,
        dueOn: day("2033-03-20"),
      });
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 100 }],
      });
      // The kit's only step is done, but no kits are in stock yet.
      const back = yield* production.getWorksOrder({ woNo });
      expect(back.operations[0]!.completedAt).not.toBeNull();
      expect(back.status).toBe("in_progress");

      const progress = (yield* kits.getKitProgress({ woNo }))!;
      for (const [index, spec] of [box, partition].entries()) {
        const component = progress.components[index]!;
        expect(component.specNo).toBe(spec.specNo);
        yield* production.bookToStock({
          woNo: component.jobs[0]!.woNo,
          quantity: component.requiredQty,
        });
      }
      yield* kits.assembleKits({ woNo, quantity: 100, crewLeadCode: crewLead, crewSize: 2 });
      expect((yield* production.getWorksOrder({ woNo })).status).toBe("complete");
    }),
  );

  it.effect("leaves a component job that is with a supplier as it was ordered", () =>
    Effect.gen(function* () {
      const { sql, customerCode, kit, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const sleeve = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
      yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentSpecNo: sleeve.specNo, qtyPerKit: 1 }],
      });
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const progress = (yield* kits.getKitProgress({ woNo: line.worksOrderNo! }))!;
      const sleeveJob = progress.components[0]!.jobs[0]!.woNo;
      const job = production.getWorksOrder({ woNo: sleeveJob });
      const po = yield* outwork.raiseOutworkOrder({
        operationId: (yield* job).operations[0]!.id,
        outsideProcessCode: "PRINT",
        supplierCode: yield* fixtures.supplier(),
        quantity: 100,
        price: 0.2,
        dueOn: day("2033-03-20"),
      });

      const refused = yield* orders
        .amendOrderLine({ lineId: line.id, quantity: 80 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused.message).toContain(
        `job ${sleeveJob}, which is with a supplier on PO ${po.poNo}`,
      );

      // Cancelling the kit line leaves it to carry on as a stock job.
      yield* orders.cancelOrderLine({ lineId: line.id });
      expect((yield* job).status).toBe("open");
    }),
  );

  it.effect("leaves a component job alone while the shop floor is timing it", () =>
    Effect.gen(function* () {
      const { sql, customerCode, kit, crewLead, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const machine = yield* fixtures.machine();
      const sleeve = yield* fixtures.spec(customerCode, { machines: [machine] });
      yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentSpecNo: sleeve.specNo, qtyPerKit: 1 }],
      });
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const progress = (yield* kits.getKitProgress({ woNo: line.worksOrderNo! }))!;
      const sleeveJob = progress.components[0]!.jobs[0]!.woNo;
      const job = production.getWorksOrder({ woNo: sleeveJob });
      // Nothing is booked until the timer stops.
      yield* sql`
        INSERT INTO production_timers (machine_code, job_operation_id, kind, operator_code)
        VALUES (${machine}, ${(yield* job).operations[0]!.id}, 'run', ${crewLead})
      `;
      const refused = yield* orders
        .amendOrderLine({ lineId: line.id, quantity: 80 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused.message).toContain(`job ${sleeveJob}, which has started`);
      yield* orders.cancelOrderLine({ lineId: line.id });
      expect((yield* job).status).toBe("open");
    }),
  );

  it.effect("buys a bought-in item at the version the kit was ordered with", () =>
    Effect.gen(function* () {
      const { sql, customerCode, kit, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const tray = yield* fixtures.spec(customerCode, { boughtIn: true });
      yield* kits.setSpecComponents({
        specNo: kit.specNo,
        components: [{ componentSpecNo: tray.specNo, qtyPerKit: 1 }],
      });
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${kit.specVersionId}`;
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      yield* sql`
        UPDATE kit_job_components SET supplier_code = ${supplierCode} WHERE kit_wo_no = ${kitWoNo}
      `;
      const proposal = purchasing
        .listKitPartProposals({})
        .pipe(Effect.map((all) => all.find((p) => p.kitWoNo === kitWoNo)!));
      const { partId } = yield* proposal;

      // The supplier's price on file is proposed, and a later version does not stop the order.
      yield* purchasing.upsertSupplierPartPrice({ supplierCode, partId, price: 0.85 });
      yield* sql`
        INSERT INTO spec_versions (spec_id, version_no, status, description, bought_in, bought_in_type)
        VALUES (${tray.specId}, 2, 'approved', 'ZZ tray v2', true, 'receive_to_stock')
      `;
      yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${tray.specId}`;
      expect(yield* proposal).toMatchObject({ supplierCode, unitCost: 0.85, quantity: 100 });
      const [po] = yield* purchasing.raiseKitPartPurchaseOrders({
        lines: [{ kitWoNo, partId, supplierCode, quantity: 100 }],
      });
      expect(po).toMatchObject({ type: "stocked_product", category: "bought_in" });
      expect(po!.lines.map((l) => [l.partId, l.price, l.worksOrderNo])).toEqual([
        [partId, 0.85, kitWoNo],
      ]);
    }),
  );

  it.effect("leaves the buyer's PO alone when a kit with bought-in parts is cancelled", () =>
    Effect.gen(function* () {
      const { sql, customerCode, crewLead, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const foam = yield* boughtInPart;
      // A kit with no assembly step, whose part has neither a supplier nor a cost yet.
      const pack = yield* fixtures.spec(customerCode, { status: "pending" });
      const entered = yield* kits.setSpecComponents({
        specNo: pack.specNo,
        components: [{ componentPartId: foam.partId, qtyPerKit: 1 }],
      });
      expect(entered.costs[0]!.uncostedPartNos).toEqual([foam.partNo]);
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${pack.specVersionId}`;
      const order = () =>
        orders.createOrderFromSpec({
          specNo: pack.specNo,
          quantity: 50,
          price: 9,
          dueOn: day("2033-04-01"),
        });
      const first = yield* order();
      const kitWoNo = first.line.worksOrderNo!;
      const lineOf = (woNo: number) => ({
        kitWoNo: woNo,
        partId: foam.partId,
        supplierCode,
        quantity: 50,
      });
      const unpriced = yield* purchasing
        .raiseKitPartPurchaseOrders({ lines: [lineOf(kitWoNo)] })
        .pipe(Effect.flip);
      expect(unpriced._tag).toBe("ValidationFailed");
      const [po] = yield* purchasing.raiseKitPartPurchaseOrders({
        lines: [{ ...lineOf(kitWoNo), price: 0.4 }],
      });
      yield* orders.cancelOrderLine({ lineId: first.line.id });
      const kept = yield* purchasing.getPurchaseOrder({ poNo: po!.poNo });
      expect(kept.lines.map((l) => [l.status, l.worksOrderNo])).toEqual([["open", null]]);
      yield* purchasing.receiveGoods({
        poNo: po!.poNo,
        lines: [{ poLineId: po!.lines[0]!.id, quantity: 50 }],
      });
      expect(yield* stockOf(foam.partId)).toEqual([{ worksOrderNo: null, quantity: 50 }]);

      // The next kit takes them from stock. Packed together with no step to book, its crew is
      // kept on the stock receipt.
      const second = yield* order();
      const secondWoNo = second.line.worksOrderNo!;
      yield* kits.assembleKits({
        woNo: secondWoNo,
        quantity: 50,
        crewLeadCode: crewLead,
        crewSize: 2,
      });
      const job = yield* production.getWorksOrder({ woNo: secondWoNo });
      expect(job.bookings).toEqual([]);
      expect(job.receipts.map((r) => [r.operatorCode, r.crewSize])).toEqual([[crewLead, 2]]);
    }),
  );

  it.effect("orders a kit only of approved and live components, and makes them live", () =>
    Effect.gen(function* () {
      const { sql, box, kit, partition } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const order = orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const statuses = sql<{ status: string }>`
        SELECT status FROM spec_versions
        WHERE id IN ${sql.in([box.specVersionId, partition.specVersionId])} ORDER BY id
      `.pipe(Effect.map((found) => found.map((v) => v.status)));
      for (const status of ["pending", "unapproved", "dead"]) {
        yield* sql`
          UPDATE spec_versions SET status = ${status} WHERE id = ${partition.specVersionId}
        `;
        const refused = yield* order.pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }
      // A refused order leaves nothing behind: the approved box has not gone live.
      expect(yield* statuses).toEqual(["approved", "dead"]);

      yield* sql`
        UPDATE spec_versions SET status = 'approved' WHERE id = ${partition.specVersionId}
      `;
      yield* order;
      expect(yield* statuses).toEqual(["live", "live"]);
    }),
  );

  it.effect("frees what a started component job made when its kit is cancelled", () =>
    Effect.gen(function* () {
      const { customerCode, box, kit, kits } = yield* approvedKit;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const boxPart = yield* fixtures.finishedPart(box.specVersionId, customerCode);
      const { line } = yield* orders.createOrderFromSpec({
        specNo: kit.specNo,
        quantity: 100,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const kitWoNo = line.worksOrderNo!;
      const boxJob = (yield* kits.getKitProgress({ woNo: kitWoNo }))!.components[0]!.jobs[0]!.woNo;
      yield* production.bookToStock({ woNo: boxJob, quantity: 40 });
      expect(yield* stockOf(boxPart)).toEqual([{ worksOrderNo: boxJob, quantity: 40 }]);

      yield* orders.cancelOrderLine({ lineId: line.id });
      expect(yield* stockOf(boxPart)).toEqual([{ worksOrderNo: null, quantity: 40 }]);
      // The started job carries on as a stock job: the rest is free stock too.
      yield* production.bookToStock({ woNo: boxJob, quantity: 60 });
      expect(yield* stockOf(boxPart)).toEqual([{ worksOrderNo: null, quantity: 100 }]);
    }),
  );
  it.effect("costs a bought-in part per break from its minimum, overs and set-up", () =>
    Effect.gen(function* () {
      const { customerCode, kits } = yield* kitSpecs;
      const supplierCode = yield* fixtures.supplier();
      const foam = yield* boughtInPart;
      // The kit's breaks are the fixture's, 500 and 1000 kits.
      const pack = yield* fixtures.spec(customerCode, { status: "pending" });
      const entered = yield* kits.setSpecComponents({
        specNo: pack.specNo,
        components: [
          {
            componentPartId: foam.partId,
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
      expect(entered.costs.map((c) => [c.quantity, c.componentsEach])).toEqual([
        [500, 0.85],
        [1000, 0.575],
      ]);

      // Someone who may not see costs sees no set-up, and saving keeps it.
      const hidden = yield* kits.getSpecKit({ specNo: pack.specNo }).pipe(asRoles(["sales"]));
      expect(hidden.components[0]).toMatchObject({ unitCost: null, setupCost: null, moq: 1500 });
      yield* kits
        .setSpecComponents({
          specNo: pack.specNo,
          components: [{ componentPartId: foam.partId, qtyPerKit: 2, moq: 1500, oversPct: 5 }],
        })
        .pipe(asRoles(["sales"]));
      const kept = yield* kits.getSpecKit({ specNo: pack.specNo });
      expect(kept.components[0]).toMatchObject({ unitCost: 0.25, setupCost: 50 });
    }),
  );

  it.effect("proposes a bought-in part's PO on its minimum, overs and set-up", () =>
    Effect.gen(function* () {
      const { sql, customerCode, kits } = yield* kitSpecs;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const foam = yield* boughtInPart;
      const pack = yield* fixtures.spec(customerCode, { status: "pending" });
      yield* kits.setSpecComponents({
        specNo: pack.specNo,
        components: [
          {
            componentPartId: foam.partId,
            qtyPerKit: 2,
            supplierCode,
            unitCost: 0.25,
            moq: 1500,
            oversPct: 5,
            setupCost: 60,
          },
        ],
      });
      yield* sql`UPDATE spec_versions SET status = 'approved' WHERE id = ${pack.specVersionId}`;
      const proposalFor = (woNo: number) =>
        purchasing
          .listKitPartProposals({})
          .pipe(Effect.map((all) => all.find((p) => p.kitWoNo === woNo)));

      // 500 kits need 1,000 (1,050 with overs): the minimum of 1,500 is proposed.
      const small = yield* orders.createOrderFromSpec({
        specNo: pack.specNo,
        quantity: 500,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      const smallWo = small.line.worksOrderNo!;
      expect(yield* proposalFor(smallWo)).toMatchObject({
        requiredQty: 1000,
        quantity: 1500,
      });
      // The set-up is spread over the line: 0.25 + 60 / 1,500 = 0.29 each.
      const [po] = yield* purchasing.raiseKitPartPurchaseOrders({
        lines: [{ kitWoNo: smallWo, partId: foam.partId, supplierCode, quantity: 1500 }],
      });
      expect(po!.lines.map((l) => [l.quantity, l.price])).toEqual([[1500, 0.29]]);
      expect(po!.notes).toContain(`${foam.partNo}'s price includes its one-time set-up of $60.00`);
      expect(yield* proposalFor(smallWo)).toBeUndefined();

      // 1,000 kits need 2,000: with 5% overs, 2,100.
      const large = yield* orders.createOrderFromSpec({
        specNo: pack.specNo,
        quantity: 1000,
        price: 9,
        dueOn: day("2033-04-01"),
      });
      expect(yield* proposalFor(large.line.worksOrderNo!)).toMatchObject({
        requiredQty: 2000,
        quantity: 2100,
      });
    }),
  );
});
