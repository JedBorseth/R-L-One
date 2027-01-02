import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { receive } from "./office-records.ts";
import { intoStock, newItem, newOrderJob, salesOrder, shipLines } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * Outwork (go-live questionnaire P9): a route step, or a whole order line, done by a supplier
 * on a purchase order. Crew labour (P10): hand work booked by crew size, costed at the
 * standard rate.
 */

/** An order line for 1,000 of an item that two machines make (m1, then m2), and a supplier. */
const newLine = Effect.gen(function* () {
  const { machines, ...item } = yield* newItem({ machines: 2 });
  const line = { partId: item.partId, quantity: 1000, dueOn: "2033-03-31" };
  const { orderNo, lineId } = yield* salesOrder(item.customerCode, [line]);
  const supplierCode = yield* fixtures.supplier();
  return { ...item, orderNo, lineId, supplierCode, m1: machines[0]!, m2: machines[1]! };
});

/** Such a line with a job for it: half an hour to set up each step and 1,000 an hour, by two people. */
const newJob = Effect.gen(function* () {
  const job = yield* newOrderJob({ dueOn: "2033-03-31" });
  const { woNo, machines } = job;
  const step = { setupMinutes: 30, runSpeed: 1000, operators: 2 };
  yield* update("job_operations", { woNo }, step);
  const supplierCode = yield* fixtures.supplier();
  return { ...job, supplierCode, m1: machines[0]!, m2: machines[1]! };
});

interface From {
  readonly supplierCode: string;
}

/** Orders a step from the supplier: 500 at 0.20 each, back on 10 March, unless it says otherwise. */
const raiseStep = (
  { supplierCode }: From,
  operationId: number,
  more: Partial<Parameters<typeof rpc.raiseOutworkOrder>[0]> = {},
) =>
  rpc.raiseOutworkOrder({
    operationId,
    supplierCode,
    quantity: 500,
    price: 0.2,
    dueOn: day("2033-03-10"),
    ...more,
  });

/** Orders the whole line from the supplier: 1,000 at 0.90 each, back on 15 March. */
const raiseLine = ({ supplierCode, lineId }: From & { readonly lineId: number }) =>
  rpc.raiseLineOrder({
    salesOrderLineId: lineId,
    supplierCode,
    quantity: 1000,
    price: 0.9,
    dueOn: day("2033-03-15"),
  });

const buySundry = (
  { supplierCode }: From,
  lines: NonNullable<Parameters<typeof rpc.createPurchaseOrder>[0]["lines"]>,
) => rpc.createPurchaseOrder({ type: "sundry", supplierCode, lines });

suite("outwork", (it) => {
  it("an edited outwork line still covers its step, and is costed in local currency", function* () {
    const t = yield* newJob;
    yield* update("suppliers", { code: t.supplierCode }, { currencyCode: "USD" });
    const step = t.op(t.m1);
    const po = yield* raiseStep(t, step, { outsideProcessCode: "PRINT", quantity: 1000 });
    const id = po.lines[0]!.id;
    yield* rpc.updatePurchaseOrder({ poNo: po.poNo, exchangeRate: 1.5 });

    // Two lots at 100 for the lot of them, instead of a thousand pieces.
    yield* rpc.updatePurchaseOrderLine({ id, quantity: 2, unitCode: "LOT", price: 100 });
    yield* receive(po, 1);
    const half = yield* t.reload;
    expect(half.operations[0]).toMatchObject({ bookedQty: 500, completedAt: null });
    expect(half.costs).toMatchObject({ outwork: 75 });
    yield* rpc.updatePurchaseOrderLine({ id, unitCode: "EAC" }).pipe(refusedAs("ValidationFailed"));

    yield* receive(po, 1);
    const back = yield* t.reload;
    expect(back.operations[0]!.bookedQty).toBe(1000);
    expect(back.operations[0]!.completedAt).not.toBeNull();
    expect(back.costs).toMatchObject({ outwork: 150 });
  });

  it("adds a sundry bought for the job to its cost, and to nothing else of it", function* () {
    const t = yield* newJob;
    const po = yield* buySundry(t, [
      { description: "ZZ corner posts", quantity: 2, price: 30, worksOrderNo: t.woNo },
      { description: "ZZ floor paint", quantity: 2, price: 30 },
    ]);
    expect(po.lines.map((l) => l.worksOrderNo)).toEqual([t.woNo, null]);
    // It is none of the job's board, on its sheet or in what it waits for.
    const sheet = yield* rpc.getJobSheet({ woNo: t.woNo });
    expect(sheet).toMatchObject({ boardOrders: [], supplierOrders: [] });
    expect(yield* rpc.listOutwork({ woNo: t.woNo })).toEqual([]);
    expect((yield* t.reload).costs).toMatchObject({ outwork: 0 });

    // Half in costs half; the line for no job costs this one nothing.
    const receiveBoth = (quantity: number) =>
      rpc.receiveGoods({
        poNo: po.poNo,
        lines: po.lines.map((l) => ({ poLineId: l.id, quantity })),
      });
    yield* receiveBoth(1);
    expect((yield* t.reload).costs).toMatchObject({ outwork: 30 });
    yield* receiveBoth(1);
    expect(yield* t.reload).toMatchObject({
      costs: { outwork: 60 },
      operations: [
        { bookedQty: 0, completedAt: null },
        { bookedQty: 0, completedAt: null },
      ],
    });
  });

  it("names a sundry's job on a PO the supplier already has, and nothing else on it", function* () {
    const t = yield* newJob;
    const po = yield* buySundry(t, [{ description: "ZZ courier", quantity: 1, price: 40 }]);
    const id = po.lines[0]!.id;
    yield* rpc.setPurchaseOrderCharges({
      poNo: po.poNo,
      charges: [{ description: "ZZ fuel", value: 6 }],
    });
    yield* rpc.recordPurchaseOrderSent({ poNo: po.poNo, method: "email" });
    // Received and complete before anyone thought of the job.
    yield* receive(po, 1);
    const named = yield* rpc.updatePurchaseOrderLine({ id, worksOrderNo: t.woNo });
    expect(named).toMatchObject({ worksOrderNo: t.woNo, status: "complete" });
    // The PO's charge follows the job, on its own line of the cost.
    expect((yield* t.reload).costs).toMatchObject({ outwork: 40, landed: 6 });
    expect((yield* rpc.getPurchaseOrder({ poNo: po.poNo })).printedAt).not.toBeNull();

    // What the supplier has a copy of still needs the PO unlocked, sent with a job or not.
    yield* rpc
      .updatePurchaseOrderLine({ id, worksOrderNo: null, price: 45 })
      .pipe(refusedAs("InvalidState", "unlock it"));
    expect((yield* t.reload).costs).toMatchObject({ outwork: 40 });
    yield* rpc.updatePurchaseOrderLine({ id, worksOrderNo: null });
    expect((yield* t.reload).costs).toMatchObject({ outwork: 0, landed: 0 });
  });

  it("refuses to buy a sundry for a cancelled job", function* () {
    const t = yield* newJob;
    yield* rpc.cancelWorksOrder({ woNo: t.woNo });
    yield* buySundry(t, [
      { description: "ZZ too late", quantity: 1, price: 5, worksOrderNo: t.woNo },
    ]).pipe(refusedAs("ValidationFailed", "is cancelled"));
  });

  it("keeps a sundry's cost with its job when jobs are split and merged", function* () {
    const t = yield* newJob;
    const cost = (woNo: number) =>
      rpc.getWorksOrder({ woNo }).pipe(Effect.map((j) => j.costs?.outwork));
    const buyFor = (worksOrderNo: number, price: number) =>
      buySundry(t, [{ description: "ZZ labels", quantity: 1, price, worksOrderNo }]).pipe(
        Effect.flatMap((po) => receive(po, 1)),
      );
    yield* buyFor(t.woNo, 10);
    // Bought for the job, it does not stand in the way of a split as its board would.
    const second = yield* rpc.splitWorksOrder({ woNo: t.woNo, quantity: 400 });
    yield* buyFor(second.woNo, 25);
    expect([yield* cost(t.woNo), yield* cost(second.woNo)]).toEqual([10, 25]);
    yield* rpc.mergeWorksOrders({ woNo: t.woNo, otherWoNos: [second.woNo] });
    expect(yield* cost(t.woNo)).toBe(35);
  });

  it("adds a supplier's step with no machine named, and orders its sheets", function* () {
    const t = yield* newJob;
    const process = yield* fixtures.referenceCode("outside_process", zz("LAM"));
    // No machine of ours does it, so it stands on the one before it, with no operation of ours.
    const step = yield* rpc.addJobOperation({ woNo: t.woNo, seq: 25, outsideProcessCode: process });
    expect(step).toMatchObject({
      outsideProcessCode: process,
      machineCode: t.m1,
      operationCode: null,
      plannedOn: null,
    });
    // A step of our own still says where it runs.
    yield* rpc.addJobOperation({ woNo: t.woNo, seq: 26 }).pipe(refusedAs("ValidationFailed"));

    // 500 sheets make the job's 1000: the line says it is sheets, and all of it still covers.
    const po = yield* raiseStep(t, step.id, { inSheets: true });
    expect(po.lines[0]).toMatchObject({
      quantity: 500,
      inSheets: true,
      description: expect.stringContaining("(sheets"),
    });
    yield* receive(po, 500);
    const done = (yield* t.reload).operations.find((o) => o.id === step.id)!;
    expect(done.completedAt).not.toBeNull();
    expect(done.bookedQty).toBe(1000);
  });

  it("routes a supplier's operation (WIPm003 outside process) as outwork", function* () {
    const t = yield* newJob;
    const code = zz("OS");
    yield* fixtures.referenceCode("operation_code", code, { outsideProcess: true });
    yield* fixtures.referenceCode("outside_process", code);
    const lone = zz("OL");
    yield* fixtures.referenceCode("operation_code", lone, { outsideProcess: true });
    const addStep = (seq: number, operationCode: string) =>
      rpc.addJobOperation({ woNo: t.woNo, seq, machineCode: t.m2, operationCode });

    // A new step with the operation names the outside process of the same code.
    const sentOut = { outsideProcessCode: code, plannedOn: null };
    expect(yield* addStep(40, code)).toMatchObject(sentOut);

    // With no outside process to name, the step is refused rather than run in-house.
    yield* addStep(50, lone).pipe(refusedAs("ValidationFailed", "done by a supplier"));

    // Changing a step to the operation sends it out; it cannot be brought back in-house.
    const operationId = t.op(t.m1);
    yield* rpc.planOperation({ operationId, plannedOn: day("2033-03-02") });
    const changed = yield* rpc.updateJobOperation({ operationId, operationCode: code });
    expect(changed).toMatchObject(sentOut);
    yield* rpc
      .updateJobOperation({ operationId, outsideProcessCode: null })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("raises a PO for one step, sends it out and completes the step when it is back", function* () {
    const t = yield* newJob;
    const { woNo } = t;
    const step = t.op(t.m1);
    yield* rpc.planOperation({ operationId: step, plannedOn: day("2033-03-02") });

    // Nothing says what the supplier is to do.
    yield* raiseStep(t, step).pipe(refusedAs("ValidationFailed"));

    // 500 sheets, two boxes a sheet.
    const po = yield* raiseStep(t, step, { outsideProcessCode: "PRINT", quantity: 500 });
    expect(po).toMatchObject({ type: "sundry", category: "out_work" });
    expect(po.poNo).toBeGreaterThanOrEqual(70000);
    const poLineId = po.lines[0]!.id;
    expect(po.lines[0]).toMatchObject({
      worksOrderNo: woNo,
      jobOperationId: step,
      jobOperationSeq: 20,
      sentQty: 0,
      description: expect.stringMatching(/^Print/i),
    });
    // Supplier pallet labels name the PO.
    expect((yield* rpc.getJobSheet({ woNo })).supplierOrders).toMatchObject([
      { poNo: po.poNo, kind: "outwork", supplierCode: t.supplierCode },
    ]);

    // The step is off the plan and says where it is; the next step waits for it.
    const out = yield* t.reload;
    expect(out.operations[0]).toMatchObject({
      outsideProcessCode: "PRINT",
      plannedOn: null,
      estimatedHours: 0,
    });
    expect(out.nextMachineCode).toBe("outwork");
    const unplanned = yield* rpc.unplannedOperations();
    const mine = unplanned.filter((o) => o.woNo === woNo);
    expect(mine.map((o) => [o.machineCode, o.previousMachineCode, o.previousPlannedOn])).toEqual([
      [t.m2, "outwork", "2033-03-10"],
    ]);
    const refused = refusedAs("InvalidState");
    const { operatorCode } = t;
    yield* rpc.planOperation({ operationId: step, plannedOn: day("2033-03-02") }).pipe(refused);
    yield* rpc.bookProduction({ operationId: step, goodQty: 10, operatorCode }).pipe(refused);
    yield* rpc.updateJobOperation({ operationId: step, outsideProcessCode: null }).pipe(refused);
    yield* rpc.deleteJobOperation({ operationId: step }).pipe(refused);
    yield* rpc.cancelWorksOrder({ woNo }).pipe(refused);
    yield* raiseStep(t, step).pipe(refused);

    // Sent out in two lots, one corrected; a retry records nothing twice.
    const lot = { poLineId, quantity: 300, idempotencyKey: `send-${zz()}` };
    const first = yield* rpc.recordOutworkSend({ ...lot, sentOn: day("2033-03-03") });
    expect((yield* rpc.recordOutworkSend(lot)).id).toBe(first.id);
    yield* rpc.recordOutworkSend({ poLineId, quantity: 210 });
    yield* rpc.recordOutworkSend({ poLineId, quantity: -10 });
    yield* rpc.recordOutworkSend({ poLineId, quantity: -501 }).pipe(refusedAs("ValidationFailed"));
    const [item] = yield* rpc.listOutwork({ woNo });
    expect(item).toMatchObject({
      kind: "step",
      status: "out",
      process: expect.stringMatching(/print/i),
      quantity: 500,
      sentQty: 500,
      dueBackOn: "2033-03-10",
      orderNo: t.orderNo,
    });
    expect(item!.sends.map((s) => s.quantity)).toEqual([300, 210, -10]);
    expect((yield* t.reload).status).toBe("in_progress");

    // Back in two deliveries; the second brings 10 damaged sheets.
    yield* receive(po, 200);
    expect((yield* t.reload).operations[0]).toMatchObject({ bookedQty: 400, completedAt: null });
    expect((yield* rpc.listOutwork({ woNo }))[0]!.status).toBe("part_back");
    yield* receive(po, 300, { damagedQty: 10, damageNote: "Wet" });
    const back = yield* t.reload;
    expect(back.operations[0]).toMatchObject({ bookedQty: 980, scrappedQty: 20 });
    expect(back.operations[0]!.completedAt).not.toBeNull();
    // Not the last step, so the job goes on, carrying what the outwork cost.
    expect(back).toMatchObject({
      status: "in_progress",
      nextMachineCode: t.m2,
      costs: { material: 0, labour: 0, outwork: 100 },
      bookings: [],
    });
    expect(yield* rpc.listOutwork({ woNo, openOnly: true })).toEqual([]);

    expect((yield* t.reload.pipe(asRoles(["production"]))).costs).toBeNull();
    yield* raiseStep(t, step, { quantity: 1, price: 1 }).pipe(
      asRoles(["shopfloor"]),
      refusedAs("Forbidden", { permission: "purchasing.edit" }),
    );
  });

  it("lists a step waiting for a PO, and completes the job when the last step is back", function* () {
    const t = yield* newJob;
    const step = t.op(t.m2);
    yield* rpc.updateJobOperation({ operationId: step, outsideProcessCode: "GLUE" });
    expect((yield* rpc.listOutwork({ orderNo: t.orderNo })).map((i) => [i.status, i.seq])).toEqual([
      ["to_order", 30],
    ]);

    // Priced as one lot: the line of 1 covers all 1000.
    const raise = raiseStep(t, step, { quantity: 1, unitCode: "LOT", price: 250 });
    const cancelled = yield* raise;
    yield* rpc.cancelPurchaseOrderLine({ id: cancelled.lines[0]!.id });
    expect((yield* rpc.listOutwork({ woNo: t.woNo }))[0]!.status).toBe("to_order");

    const po = yield* raise;
    yield* rpc.bookProduction({
      operationId: t.op(t.m1),
      goodQty: 1000,
      runHours: 1,
      operatorCode: t.operatorCode,
    });
    yield* receive(po, 1);
    const done = yield* t.reload;
    expect(done.operations[1]).toMatchObject({ bookedQty: 1000 });
    expect(done.status).toBe("complete");
    // An hour's running for a crew of 2 at 80, and the lot.
    expect(done.costs).toMatchObject({ material: 0, labour: 160, outwork: 250 });
  });

  it("buys an order line whole, off the plan, and into stock for it", function* () {
    const t = yield* newJob;
    const step = t.op(t.m1);
    yield* rpc.planOperation({ operationId: step, plannedOn: day("2033-03-02") });
    const po = yield* raiseLine(t);
    expect(po.type).toBe("back_to_back");
    expect(po.poNo).toBeGreaterThanOrEqual(70000);
    expect(po.lines[0]).toMatchObject({
      partId: t.partId,
      salesOrderLineId: t.lineId,
      worksOrderNo: t.woNo,
    });

    yield* raiseLine(t).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.unplannedOperations()).filter((o) => o.woNo === t.woNo)).toEqual([]);
    const schedule = yield* rpc.machineSchedule({
      machineCode: t.m1,
      from: day("2033-03-01"),
      to: day("2033-03-07"),
    });
    expect(JSON.stringify(schedule)).not.toContain(String(t.woNo));
    yield* rpc
      .bookProduction({ operationId: step, goodQty: 5, operatorCode: t.operatorCode })
      .pipe(refusedAs("InvalidState"));
    const [item] = yield* rpc.listOutwork({ orderNo: t.orderNo, openOnly: true });
    expect(item).toMatchObject({
      kind: "whole_item",
      status: "ordered",
      poNo: po.poNo,
      dueBackOn: "2033-03-15",
      operationId: null,
    });

    yield* receive(po, 1000);
    const pallets = yield* sql`
      SELECT quantity::float8 AS quantity, works_order_no AS "woNo" FROM pallets
      WHERE part_id = ${t.partId}
    `;
    expect(pallets).toEqual([{ quantity: 1000, woNo: t.woNo }]);
    expect(yield* t.reload).toMatchObject({ status: "complete", costs: { outwork: 900 } });
    const order = yield* rpc.getSalesOrder({ orderNo: t.orderNo });
    expect(order.lines[0]!.status).toBe("open");
  });

  it("buys a line with no job, and refuses one whose job has started", function* () {
    const bought = yield* newLine;
    const po = yield* raiseLine(bought);
    expect(po.lines[0]).toMatchObject({ worksOrderNo: null, salesOrderLineId: bought.lineId });

    const started = yield* newJob;
    yield* rpc.bookProduction({
      operationId: started.op(started.m1),
      goodQty: 10,
      operatorCode: started.operatorCode,
    });
    yield* raiseLine(started).pipe(refusedAs("InvalidState", { entity: "SalesOrderLine" }));
  });

  it("carries an outside step from the item, and suggests days around it", function* () {
    const t = yield* newLine;
    yield* update("spec_route_ops", { machineCode: t.m1 }, { outsideProcessCode: "PRINT" });
    const job = yield* rpc.createStockWorksOrder({
      partId: t.partId,
      quantity: 1000,
      dueOn: day("2033-03-31"),
    });
    expect(job.operations.map((o) => o.outsideProcessCode)).toEqual(["PRINT", null]);
    // The machine step is planned as the job is made; the outside one never is.
    expect(job.operations[0]!.plannedOn).toBeNull();
    expect(job.operations[1]!.plannedOn).not.toBeNull();
    yield* update("job_operations", { woNo: job.woNo }, { plannedOn: null });
    const dueOn = day("2033-04-05");
    const po = yield* raiseStep(t, job.operations[0]!.id, { quantity: 1000, dueOn });
    // Due back after the job is due, so what follows can only be suggested after that.
    const suggested = yield* rpc.planSuggestions({ woNo: job.woNo });
    expect(suggested.map((s) => s.machineCode)).toEqual([t.m2]);
    expect(suggested[0]!.suggestedOn >= po.lines[0]!.dueOn!).toBe(true);
    const sheet = yield* rpc.getJobSheet({ woNo: job.woNo });
    expect(sheet.operations[0]!.outsideProcess).toMatch(/print/i);
  });

  it("orders outside work at what the item's quote priced it at, with its shipping", function* () {
    const t = yield* newJob;
    const step = t.op(t.m1);
    yield* update("job_operations", { id: step }, { outsideProcessCode: "PRINT" });
    const work = [
      {
        process: "PRINT",
        label: "ZZ litho print",
        supplier: "ZZ Printer",
        currency: "CAD",
        per: "piece",
        cost: 0.5,
        costs: [{ quantity: 1000, cost: 0.36 }],
        shipping: 150,
      },
    ];
    yield* sql`
      UPDATE spec_versions v SET outside_work = ${JSON.stringify(work)}::jsonb, colours = '{ZZ Red}'
      FROM parts p WHERE p.spec_version_id = v.id AND p.id = ${t.partId}
    `;
    const listed = rpc
      .listOutwork({ woNo: t.woNo })
      .pipe(Effect.map((all) => all.find((o) => o.operationId === step)?.quoted));
    expect(yield* listed).toEqual({
      label: "ZZ litho print",
      supplier: "ZZ Printer",
      currencyCode: "CAD",
      per: "piece",
      price: 0.36,
      shipping: 150,
    });
    // Staff who don't see costs are told what it is, not what it costs.
    expect(yield* listed.pipe(asRoles(["shopfloor"]))).toMatchObject({
      label: "ZZ litho print",
      price: null,
      shipping: null,
    });

    const po = yield* raiseStep(t, step, {
      quantity: 1000,
      onSheets: 500,
      unitCode: "EAC",
      price: 0.36,
      shipping: 150,
    });
    expect(po.charges.map((c) => [c.description, c.value])).toEqual([
      [`Shipping, job ${t.woNo}`, 150],
    ]);
    expect(po.lines[0]).toMatchObject({ quantity: 1000, price: 0.36 });
    expect(po.lines[0]!.description).toContain("(ZZ litho print; prints ZZ Red)");
    expect(po.lines[0]!.description).toContain("on 500 sheets");
  });

  it("ships goods bought for a line before other free stock of the part", function* () {
    const t = yield* newLine;
    const older = yield* intoStock(t.partId, 1000, { type: "adjustment" });
    yield* receive(yield* raiseLine(t), 1000);
    yield* shipLines(t.customerCode, [[t.lineId, 1000]]);
    const left = yield* sql`SELECT id FROM pallets WHERE part_id = ${t.partId} AND quantity > 0`;
    expect(left).toEqual([{ id: older }]);
  });

  it("books hand work by crew, costs it at the standard rate and reports it so", function* () {
    const t = yield* newJob;
    yield* update("machines", { code: t.m2 }, { capabilities: ["assembler"] });
    const hand = t.op(t.m2);
    const machine = t.op(t.m1);
    const { operatorCode } = t;
    expect((yield* t.reload).operations.map((o) => o.handWork)).toEqual([false, true]);

    const refused = refusedAs("ValidationFailed");
    const ten = { goodQty: 10, operatorCode };
    yield* rpc.bookProduction({ ...ten, operationId: machine, crewSize: 3 }).pipe(refused);
    yield* rpc
      .bookProduction({ ...ten, operationId: hand, crewSize: 3, runHours: 1 })
      .pipe(refused);
    // Nothing has been made tomorrow yet.
    const tomorrow = new Date(Date.now() + 2 * 86_400_000);
    yield* rpc.bookProduction({ ...ten, operationId: machine, bookedAt: tomorrow }).pipe(refused);

    // A year of its own, past as a booking's must be, so the reports see only these bookings.
    const year = 1980;
    const bookedAt = new Date(`${year}-03-12T18:00:00Z`);
    yield* rpc.bookProduction({
      operationId: machine,
      goodQty: 500,
      setupHours: 0.5,
      runHours: 0.5,
      operatorCode,
      bookedAt,
    });
    // 500 at 1000 an hour is half an hour for each of 5 people.
    const crew = yield* rpc.bookProduction({
      operationId: hand,
      goodQty: 500,
      crewSize: 5,
      operatorCode,
      bookedAt,
    });
    expect(crew).toMatchObject({ crewSize: 5, operatorCode, stdLabourHours: 2.5, runHours: 0 });
    const correction = yield* rpc.correctBooking({ bookingId: crew.id, goodQty: -100 });
    expect(correction).toMatchObject({ crewSize: 5, stdLabourHours: -0.5 });
    // Machine: 0.5 set-up + 0.5 x 2 running; crew: 2 hours; all at 80.
    expect((yield* t.reload).costs?.labour).toBe(280);

    const range = { from: day(`${year}-03-01`), to: day(`${year}-03-31`) };
    const lines = yield* rpc.productionReport({ ...range, machineCode: t.m2 });
    expect(lines.map((l) => [l.crewSize, l.goodQty, l.runHours])).toEqual([[5, 400, 0]]);

    // No hours to measure, so the crew earns none in efficiency...
    const crewOnly = yield* rpc.productionEfficiency({ ...range, machineCode: t.m2 });
    expect(crewOnly).toEqual({ lines: [], machines: [] });
    const machineOnly = yield* rpc.productionEfficiency({ ...range, machineCode: t.m1 });
    expect(machineOnly.lines.map((l) => [l.stdSetupHours, l.stdRunHours])).toEqual([[0.5, 0.5]]);

    // ...and valuation counts the crew of 5, not the operation's 2, with no set-up.
    const value = yield* rpc.productionValuation({ ...range, machineCode: t.m2 });
    expect(value.map((v) => [v.stdMachineHours, v.stdLabourHours, v.labourValue])).toEqual([
      [0.4, 2, 160],
    ]);
  });
});
