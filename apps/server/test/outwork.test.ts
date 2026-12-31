import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  OutworkRpcs,
  ProductionReportRpcs,
  ProductionRpcs,
  PurchasingRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Outwork (go-live questionnaire P9): a route step, or a whole order line, done by a supplier
 * on a purchase order. Crew labour (P10): hand work booked by crew size, costed at the
 * standard rate.
 */

const day = (s: string) => s as IsoDate;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeLines = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);
const decodePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ quantity: Schema.Number, woNo: Schema.NullOr(Schema.Int) })),
);

/** A 1000-off job over two machines (m1, then m2), from an order line unless `order: false`. */
const newJob = (options: { job?: boolean } = {}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const production = yield* RpcTest.makeClient(ProductionRpcs);
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const outwork = yield* RpcTest.makeClient(OutworkRpcs);
    const customerCode = yield* fixtures.customer();
    const supplierCode = yield* fixtures.supplier();
    const m1 = yield* fixtures.machine();
    const m2 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1')
    `;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     price_unit_code, cost_price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC', 0.5, '2033-03-31')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    const woNo = orderNo * 100 + 1;
    if (options.job !== false) {
      yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-31')
      `;
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, setup_minutes,
                                    run_speed, operators)
        VALUES (${woNo}, 20, ${m1}, 1000, 30, 1000, 2), (${woNo}, 30, ${m2}, 1000, 30, 1000, 2)
      `;
    }
    const job = production.getWorksOrder({ woNo });
    const opId = (code: string) =>
      job.pipe(Effect.map((j) => j.operations.find((o) => o.machineCode === code)!.id));
    const lineStatus = sql`SELECT status FROM sales_order_lines WHERE id = ${line!.id}`.pipe(
      Effect.flatMap(decodeLines),
      Effect.map((rows) => rows[0]!.status),
    );
    return {
      sql,
      production,
      purchasing,
      outwork,
      customerCode,
      supplierCode,
      m1,
      m2,
      partId,
      orderNo,
      woNo,
      lineId: line!.id,
      lineStatus,
      operatorCode,
      job,
      opId,
    };
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      DespatchHandlers,
      OutworkHandlers,
      ProductionHandlers,
      ProductionReportHandlers,
      PurchasingHandlers,
    ),
  ),
)("outwork", (it) => {
  it.effect("an edited outwork line still covers its step, and is costed in local currency", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      yield* t.sql`UPDATE suppliers SET currency_code = 'USD' WHERE code = ${t.supplierCode}`;
      const step = yield* t.opId(t.m1);
      const po = yield* t.outwork.raiseOutworkOrder({
        operationId: step,
        outsideProcessCode: "PRINT",
        supplierCode: t.supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-10"),
      });
      const id = po.lines[0]!.id;
      yield* t.purchasing.updatePurchaseOrder({ poNo: po.poNo, exchangeRate: 1.5 });

      // Two lots at 100 for the lot of them, instead of a thousand pieces.
      yield* t.purchasing.updatePurchaseOrderLine({
        id,
        quantity: 2,
        unitCode: "LOT",
        price: 100,
      });
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: id, quantity: 1 }],
      });
      const half = yield* t.job;
      expect(half.operations[0]).toMatchObject({ bookedQty: 500, completedAt: null });
      expect(half.costs).toMatchObject({ outwork: 75 });
      const fixed = yield* t.purchasing
        .updatePurchaseOrderLine({ id, unitCode: "EAC" })
        .pipe(Effect.flip);
      expect(fixed._tag).toBe("ValidationFailed");

      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: id, quantity: 1 }],
      });
      const back = yield* t.job;
      expect(back.operations[0]!.bookedQty).toBe(1000);
      expect(back.operations[0]!.completedAt).not.toBeNull();
      expect(back.costs).toMatchObject({ outwork: 150 });
    }),
  );

  it.effect("adds a sundry bought for the job to its cost, and to nothing else of it", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const line = (description: string, worksOrderNo?: number) => ({
        description,
        quantity: 2,
        price: 30,
        ...(worksOrderNo === undefined ? {} : { worksOrderNo }),
      });
      const po = yield* t.purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode: t.supplierCode,
        lines: [line("ZZ corner posts", t.woNo), line("ZZ floor paint")],
      });
      expect(po.lines.map((l) => l.worksOrderNo)).toEqual([t.woNo, null]);
      // It is none of the job's board, on its sheet or in what it waits for.
      const sheet = yield* t.production.getJobSheet({ woNo: t.woNo });
      expect(sheet.boardOrders).toEqual([]);
      expect(sheet.supplierOrders).toEqual([]);
      expect(yield* t.outwork.listOutwork({ woNo: t.woNo })).toEqual([]);
      expect((yield* t.job).costs).toMatchObject({ outwork: 0 });

      // Half in costs half; the line for no job costs this one nothing.
      const receive = (quantity: number) =>
        t.purchasing.receiveGoods({
          poNo: po.poNo,
          lines: po.lines.map((l) => ({ poLineId: l.id, quantity })),
        });
      yield* receive(1);
      expect((yield* t.job).costs).toMatchObject({ outwork: 30 });
      yield* receive(1);
      const back = yield* t.job;
      expect(back.costs).toMatchObject({ outwork: 60 });
      expect(back.operations.map((o) => [o.bookedQty, o.completedAt])).toEqual([
        [0, null],
        [0, null],
      ]);
    }),
  );

  it.effect("names a sundry's job on a PO the supplier already has, and nothing else on it", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const po = yield* t.purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode: t.supplierCode,
        lines: [{ description: "ZZ courier", quantity: 1, price: 40 }],
      });
      const id = po.lines[0]!.id;
      yield* t.purchasing.setPurchaseOrderCharges({
        poNo: po.poNo,
        charges: [{ description: "ZZ fuel", value: 6 }],
      });
      yield* t.purchasing.recordPurchaseOrderSent({ poNo: po.poNo, method: "email" });
      // Received and complete before anyone thought of the job.
      yield* t.purchasing.receiveGoods({ poNo: po.poNo, lines: [{ poLineId: id, quantity: 1 }] });
      const named = yield* t.purchasing.updatePurchaseOrderLine({ id, worksOrderNo: t.woNo });
      expect(named).toMatchObject({ worksOrderNo: t.woNo, status: "complete" });
      // The PO's charge follows the job, on its own line of the cost.
      expect((yield* t.job).costs).toMatchObject({ outwork: 40, landed: 6 });
      expect((yield* t.purchasing.getPurchaseOrder({ poNo: po.poNo })).printedAt).not.toBeNull();

      // What the supplier has a copy of still needs the PO unlocked, sent with a job or not.
      const refused = yield* t.purchasing
        .updatePurchaseOrderLine({ id, worksOrderNo: null, price: 45 })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("unlock it"),
      });
      expect((yield* t.job).costs).toMatchObject({ outwork: 40 });
      yield* t.purchasing.updatePurchaseOrderLine({ id, worksOrderNo: null });
      expect((yield* t.job).costs).toMatchObject({ outwork: 0, landed: 0 });
    }),
  );

  it.effect("refuses to buy a sundry for a cancelled job", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      yield* t.production.cancelWorksOrder({ woNo: t.woNo });
      const refused = yield* t.purchasing
        .createPurchaseOrder({
          type: "sundry",
          supplierCode: t.supplierCode,
          lines: [{ description: "ZZ too late", quantity: 1, price: 5, worksOrderNo: t.woNo }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("is cancelled"),
      });
    }),
  );

  it.effect("keeps a sundry's cost with its job when jobs are split and merged", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const cost = (woNo: number) =>
        t.production.getWorksOrder({ woNo }).pipe(Effect.map((j) => j.costs?.outwork));
      const buyFor = (worksOrderNo: number, price: number) =>
        Effect.gen(function* () {
          const po = yield* t.purchasing.createPurchaseOrder({
            type: "sundry",
            supplierCode: t.supplierCode,
            lines: [{ description: "ZZ labels", quantity: 1, price, worksOrderNo }],
          });
          yield* t.purchasing.receiveGoods({
            poNo: po.poNo,
            lines: [{ poLineId: po.lines[0]!.id, quantity: 1 }],
          });
        });
      yield* buyFor(t.woNo, 10);
      // Bought for the job, it does not stand in the way of a split as its board would.
      const second = yield* t.production.splitWorksOrder({ woNo: t.woNo, quantity: 400 });
      yield* buyFor(second.woNo, 25);
      expect([yield* cost(t.woNo), yield* cost(second.woNo)]).toEqual([10, 25]);
      yield* t.production.mergeWorksOrders({ woNo: t.woNo, otherWoNos: [second.woNo] });
      expect(yield* cost(t.woNo)).toBe(35);
    }),
  );

  it.effect("adds a supplier's step with no machine named, and orders its sheets", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const process = zz("LAM");
      yield* fixtures.referenceCode("outside_process", process);
      // No machine of ours does it, so it stands on the one before it, with no operation of ours.
      const step = yield* t.production.addJobOperation({
        woNo: t.woNo,
        seq: 25,
        outsideProcessCode: process,
      });
      expect(step).toMatchObject({
        outsideProcessCode: process,
        machineCode: t.m1,
        operationCode: null,
        plannedOn: null,
      });
      // A step of our own still says where it runs.
      const nowhere = yield* t.production
        .addJobOperation({ woNo: t.woNo, seq: 26 })
        .pipe(Effect.flip);
      expect(nowhere).toMatchObject({ _tag: "ValidationFailed" });

      // 500 sheets make the job's 1000: the line says it is sheets, and all of it still covers.
      const po = yield* t.outwork.raiseOutworkOrder({
        operationId: step.id,
        supplierCode: t.supplierCode,
        quantity: 500,
        inSheets: true,
        price: 0.2,
        dueOn: day("2033-03-10"),
      });
      expect(po.lines[0]).toMatchObject({ quantity: 500, inSheets: true });
      expect(po.lines[0]!.description).toContain("(sheets");
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 500 }],
      });
      const done = (yield* t.job).operations.find((o) => o.id === step.id)!;
      expect(done.completedAt).not.toBeNull();
      expect(done.bookedQty).toBe(1000);
    }),
  );

  it.effect("routes a supplier's operation (WIPm003 outside process) as outwork", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const code = zz("OS");
      yield* fixtures.referenceCode("operation_code", code, { outsideProcess: true });
      yield* fixtures.referenceCode("outside_process", code);
      const lone = zz("OL");
      yield* fixtures.referenceCode("operation_code", lone, { outsideProcess: true });

      // A new step with the operation names the outside process of the same code.
      const added = yield* t.production.addJobOperation({
        woNo: t.woNo,
        seq: 40,
        machineCode: t.m2,
        operationCode: code,
      });
      expect(added).toMatchObject({ outsideProcessCode: code, plannedOn: null });

      // With no outside process to name, the step is refused rather than run in-house.
      const refused = yield* t.production
        .addJobOperation({ woNo: t.woNo, seq: 50, machineCode: t.m2, operationCode: lone })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      expect(refused).toHaveProperty("message", expect.stringContaining("done by a supplier"));

      // Changing a step to the operation sends it out; it cannot be brought back in-house.
      const step = yield* t.opId(t.m1);
      yield* t.production.planOperation({ operationId: step, plannedOn: day("2033-03-02") });
      const changed = yield* t.production.updateJobOperation({
        operationId: step,
        operationCode: code,
      });
      expect(changed).toMatchObject({ outsideProcessCode: code, plannedOn: null });
      const back = yield* t.production
        .updateJobOperation({ operationId: step, outsideProcessCode: null })
        .pipe(Effect.flip);
      expect(back).toMatchObject({ _tag: "ValidationFailed" });
    }),
  );

  it.effect("raises a PO for one step, sends it out and completes the step when it is back", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const step = yield* t.opId(t.m1);
      yield* t.production.planOperation({ operationId: step, plannedOn: day("2033-03-02") });

      // Nothing says what the supplier is to do.
      const noProcess = yield* t.outwork
        .raiseOutworkOrder({
          operationId: step,
          supplierCode: t.supplierCode,
          quantity: 500,
          price: 0.2,
          dueOn: day("2033-03-10"),
        })
        .pipe(Effect.flip);
      expect(noProcess._tag).toBe("ValidationFailed");

      // 500 sheets, two boxes a sheet.
      const po = yield* t.outwork.raiseOutworkOrder({
        operationId: step,
        outsideProcessCode: "PRINT",
        supplierCode: t.supplierCode,
        quantity: 500,
        price: 0.2,
        dueOn: day("2033-03-10"),
      });
      expect(po).toMatchObject({ type: "sundry", category: "out_work" });
      expect(po.poNo).toBeGreaterThanOrEqual(70000);
      const poLine = po.lines[0]!;
      expect(poLine).toMatchObject({
        worksOrderNo: t.woNo,
        jobOperationId: step,
        jobOperationSeq: 20,
        sentQty: 0,
      });
      expect(poLine.description).toMatch(/^Print/i);
      // Supplier pallet labels name the PO.
      const sheet = yield* t.production.getJobSheet({ woNo: t.woNo });
      expect(sheet.supplierOrders).toEqual([
        expect.objectContaining({
          poNo: po.poNo,
          kind: "outwork",
          supplierCode: t.supplierCode,
        }),
      ]);

      // The step is off the plan and says where it is; the next step waits for it.
      const out = yield* t.job;
      expect(out.operations[0]).toMatchObject({
        outsideProcessCode: "PRINT",
        plannedOn: null,
        estimatedHours: 0,
      });
      expect(out.nextMachineCode).toBe("outwork");
      const unplanned = yield* t.production.unplannedOperations();
      const mine = unplanned.filter((o) => o.woNo === t.woNo);
      expect(mine.map((o) => [o.machineCode, o.previousMachineCode, o.previousPlannedOn])).toEqual([
        [t.m2, "outwork", "2033-03-10"],
      ]);
      for (const refused of [
        t.production.planOperation({ operationId: step, plannedOn: day("2033-03-02") }),
        t.production.bookProduction({
          operationId: step,
          goodQty: 10,
          operatorCode: t.operatorCode,
        }),
        t.production.updateJobOperation({ operationId: step, outsideProcessCode: null }),
        t.production.deleteJobOperation({ operationId: step }),
        t.production.cancelWorksOrder({ woNo: t.woNo }),
        t.outwork.raiseOutworkOrder({
          operationId: step,
          supplierCode: t.supplierCode,
          quantity: 500,
          price: 0.2,
          dueOn: day("2033-03-10"),
        }),
      ]) {
        expect(
          (yield* Effect.flip(refused as Effect.Effect<unknown, unknown>)) as object,
        ).toMatchObject({ _tag: "InvalidState" });
      }

      // Sent out in two lots, one corrected; a retry records nothing twice.
      const key = `send-${zz()}`;
      const first = yield* t.outwork.recordOutworkSend({
        poLineId: poLine.id,
        quantity: 300,
        sentOn: day("2033-03-03"),
        idempotencyKey: key,
      });
      const again = yield* t.outwork.recordOutworkSend({
        poLineId: poLine.id,
        quantity: 300,
        idempotencyKey: key,
      });
      expect(again.id).toBe(first.id);
      yield* t.outwork.recordOutworkSend({ poLineId: poLine.id, quantity: 210 });
      yield* t.outwork.recordOutworkSend({ poLineId: poLine.id, quantity: -10 });
      const tooMany = yield* t.outwork
        .recordOutworkSend({ poLineId: poLine.id, quantity: -501 })
        .pipe(Effect.flip);
      expect(tooMany._tag).toBe("ValidationFailed");
      const [item] = yield* t.outwork.listOutwork({ woNo: t.woNo });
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
      expect((yield* t.job).status).toBe("in_progress");

      // Back in two deliveries; the second brings 10 damaged sheets.
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: poLine.id, quantity: 200 }],
      });
      const partBack = yield* t.job;
      expect(partBack.operations[0]).toMatchObject({ bookedQty: 400, completedAt: null });
      expect((yield* t.outwork.listOutwork({ woNo: t.woNo }))[0]!.status).toBe("part_back");
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: poLine.id, quantity: 300, damagedQty: 10, damageNote: "Wet" }],
      });
      const back = yield* t.job;
      expect(back.operations[0]).toMatchObject({ bookedQty: 980, scrappedQty: 20 });
      expect(back.operations[0]!.completedAt).not.toBeNull();
      // Not the last step, so the job goes on, carrying what the outwork cost.
      expect(back.status).toBe("in_progress");
      expect(back.nextMachineCode).toBe(t.m2);
      expect(back.costs).toMatchObject({ material: 0, labour: 0, outwork: 100 });
      expect(back.bookings).toEqual([]);
      expect(yield* t.outwork.listOutwork({ woNo: t.woNo, openOnly: true })).toEqual([]);

      const hidden = yield* t.production
        .getWorksOrder({ woNo: t.woNo })
        .pipe(asRoles(["production"]));
      expect(hidden.costs).toBeNull();
      const refusedRole = yield* t.outwork
        .raiseOutworkOrder({
          operationId: step,
          supplierCode: t.supplierCode,
          quantity: 1,
          price: 1,
          dueOn: day("2033-03-10"),
        })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refusedRole).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
    }),
  );

  it.effect("lists a step waiting for a PO, and completes the job when the last step is back", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const step = yield* t.opId(t.m2);
      yield* t.production.updateJobOperation({ operationId: step, outsideProcessCode: "GLUE" });
      expect(
        (yield* t.outwork.listOutwork({ orderNo: t.orderNo })).map((i) => [i.status, i.seq]),
      ).toEqual([["to_order", 30]]);

      // Priced as one lot: the line of 1 covers all 1000.
      const raise = {
        operationId: step,
        supplierCode: t.supplierCode,
        quantity: 1,
        unitCode: "LOT",
        price: 250,
        dueOn: day("2033-03-20"),
      };
      const cancelled = yield* t.outwork.raiseOutworkOrder(raise);
      yield* t.purchasing.cancelPurchaseOrderLine({ id: cancelled.lines[0]!.id });
      expect((yield* t.outwork.listOutwork({ woNo: t.woNo }))[0]!.status).toBe("to_order");

      const po = yield* t.outwork.raiseOutworkOrder(raise);
      yield* t.production.bookProduction({
        operationId: yield* t.opId(t.m1),
        goodQty: 1000,
        runHours: 1,
        operatorCode: t.operatorCode,
      });
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 1 }],
      });
      const done = yield* t.job;
      expect(done.operations[1]).toMatchObject({ bookedQty: 1000 });
      expect(done.status).toBe("complete");
      // An hour's running for a crew of 2 at 80, and the lot.
      expect(done.costs).toMatchObject({ material: 0, labour: 160, outwork: 250 });
    }),
  );

  it.effect("buys an order line whole, off the plan, and into stock for it", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const step = yield* t.opId(t.m1);
      yield* t.production.planOperation({ operationId: step, plannedOn: day("2033-03-02") });
      const po = yield* t.outwork.raiseLineOrder({
        salesOrderLineId: t.lineId,
        supplierCode: t.supplierCode,
        quantity: 1000,
        price: 0.9,
        dueOn: day("2033-03-15"),
      });
      expect(po.type).toBe("back_to_back");
      expect(po.poNo).toBeGreaterThanOrEqual(70000);
      expect(po.lines[0]).toMatchObject({
        partId: t.partId,
        salesOrderLineId: t.lineId,
        worksOrderNo: t.woNo,
      });

      const twice = yield* t.outwork
        .raiseLineOrder({
          salesOrderLineId: t.lineId,
          supplierCode: t.supplierCode,
          quantity: 1000,
          price: 0.9,
          dueOn: day("2033-03-15"),
        })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");
      expect((yield* t.production.unplannedOperations()).filter((o) => o.woNo === t.woNo)).toEqual(
        [],
      );
      const schedule = yield* t.production.machineSchedule({
        machineCode: t.m1,
        from: day("2033-03-01"),
        to: day("2033-03-07"),
      });
      expect(JSON.stringify(schedule)).not.toContain(String(t.woNo));
      const booking = yield* t.production
        .bookProduction({ operationId: step, goodQty: 5, operatorCode: t.operatorCode })
        .pipe(Effect.flip);
      expect(booking._tag).toBe("InvalidState");
      const [item] = yield* t.outwork.listOutwork({ orderNo: t.orderNo, openOnly: true });
      expect(item).toMatchObject({
        kind: "whole_item",
        status: "ordered",
        poNo: po.poNo,
        dueBackOn: "2033-03-15",
        operationId: null,
      });

      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 1000 }],
      });
      const pallets = yield* t.sql`
        SELECT quantity::float8 AS quantity, works_order_no AS "woNo" FROM pallets
        WHERE part_id = ${t.partId}
      `.pipe(Effect.flatMap(decodePallets));
      expect(pallets).toEqual([{ quantity: 1000, woNo: t.woNo }]);
      const done = yield* t.job;
      expect(done.status).toBe("complete");
      expect(done.costs?.outwork).toBe(900);
      expect(yield* t.lineStatus).toBe("open");
    }),
  );

  it.effect("buys a line with no job, and refuses one whose job has started", () =>
    Effect.gen(function* () {
      const bought = yield* newJob({ job: false });
      const po = yield* bought.outwork.raiseLineOrder({
        salesOrderLineId: bought.lineId,
        supplierCode: bought.supplierCode,
        quantity: 1000,
        price: 0.9,
        dueOn: day("2033-03-15"),
      });
      expect(po.lines[0]).toMatchObject({ worksOrderNo: null, salesOrderLineId: bought.lineId });

      const started = yield* newJob();
      yield* started.production.bookProduction({
        operationId: yield* started.opId(started.m1),
        goodQty: 10,
        operatorCode: started.operatorCode,
      });
      const refused = yield* started.outwork
        .raiseLineOrder({
          salesOrderLineId: started.lineId,
          supplierCode: started.supplierCode,
          quantity: 1000,
          price: 0.9,
          dueOn: day("2033-03-15"),
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", entity: "SalesOrderLine" });
    }),
  );

  it.effect("carries an outside step from the item, and suggests days around it", () =>
    Effect.gen(function* () {
      const t = yield* newJob({ job: false });
      yield* t.sql`
        UPDATE spec_route_ops SET outside_process_code = 'PRINT'
        WHERE machine_code = ${t.m1}
      `;
      const job = yield* t.production.createStockWorksOrder({
        partId: t.partId,
        quantity: 1000,
        dueOn: day("2033-03-31"),
      });
      expect(job.operations.map((o) => o.outsideProcessCode)).toEqual(["PRINT", null]);
      // The machine step is planned as the job is made; the outside one never is.
      expect(job.operations[0]!.plannedOn).toBeNull();
      expect(job.operations[1]!.plannedOn).not.toBeNull();
      yield* t.sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${job.woNo}`;
      const po = yield* t.outwork.raiseOutworkOrder({
        operationId: job.operations[0]!.id,
        supplierCode: t.supplierCode,
        quantity: 1000,
        price: 0.1,
        dueOn: day("2033-04-05"),
      });
      // Due back after the job is due, so what follows can only be suggested after that.
      const suggested = yield* t.production.planSuggestions({ woNo: job.woNo });
      expect(suggested.map((s) => s.machineCode)).toEqual([t.m2]);
      expect(suggested[0]!.suggestedOn >= po.lines[0]!.dueOn!).toBe(true);
      const sheet = yield* t.production.getJobSheet({ woNo: job.woNo });
      expect(sheet.operations[0]!.outsideProcess).toMatch(/print/i);
    }),
  );

  it.effect("orders outside work at what the item's quote priced it at, with its shipping", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const step = yield* t.opId(t.m1);
      yield* t.sql`UPDATE job_operations SET outside_process_code = 'PRINT' WHERE id = ${step}`;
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
      yield* t.sql`
        UPDATE spec_versions v SET outside_work = ${JSON.stringify(work)}::jsonb, colours = '{ZZ Red}'
        FROM parts p WHERE p.spec_version_id = v.id AND p.id = ${t.partId}
      `;
      const listed = t.outwork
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

      const po = yield* t.outwork.raiseOutworkOrder({
        operationId: step,
        supplierCode: t.supplierCode,
        quantity: 1000,
        onSheets: 500,
        unitCode: "EAC",
        price: 0.36,
        shipping: 150,
        dueOn: day("2033-03-10"),
      });
      expect(po.charges.map((c) => [c.description, c.value])).toEqual([
        [`Shipping, job ${t.woNo}`, 150],
      ]);
      expect(po.lines[0]).toMatchObject({ quantity: 1000, price: 0.36 });
      expect(po.lines[0]!.description).toContain("(ZZ litho print; prints ZZ Red)");
      expect(po.lines[0]!.description).toContain("on 500 sheets");
    }),
  );

  it.effect("ships goods bought for a line before other free stock of the part", () =>
    Effect.gen(function* () {
      const t = yield* newJob({ job: false });
      const despatches = yield* RpcTest.makeClient(DespatchRpcs);
      const older = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId: t.partId,
        quantity: 1000,
        unitCost: 0.5,
        reference: "test stock",
      });
      const po = yield* t.outwork.raiseLineOrder({
        salesOrderLineId: t.lineId,
        supplierCode: t.supplierCode,
        quantity: 1000,
        price: 0.9,
        dueOn: day("2033-03-15"),
      });
      yield* t.purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 1000 }],
      });
      yield* despatches.createDespatch({
        customerCode: t.customerCode,
        lines: [{ salesOrderLineId: t.lineId, quantity: 1000 }],
      });
      const left = yield* t.sql`
        SELECT id FROM pallets WHERE part_id = ${t.partId} AND quantity > 0
      `.pipe(Effect.flatMap(decodeIds));
      expect(left).toEqual([{ id: older }]);
    }),
  );

  it.effect("books hand work by crew, costs it at the standard rate and reports it so", () =>
    Effect.gen(function* () {
      const t = yield* newJob();
      const reports = yield* RpcTest.makeClient(ProductionReportRpcs);
      yield* t.sql`UPDATE machines SET capabilities = '{assembler}' WHERE code = ${t.m2}`;
      const hand = yield* t.opId(t.m2);
      const machine = yield* t.opId(t.m1);
      const { operatorCode } = t;
      expect((yield* t.job).operations.map((o) => o.handWork)).toEqual([false, true]);

      for (const bad of [
        { operationId: machine, goodQty: 10, crewSize: 3, operatorCode },
        { operationId: hand, goodQty: 10, crewSize: 3, runHours: 1, operatorCode },
        // Nothing has been made tomorrow yet.
        {
          operationId: machine,
          goodQty: 10,
          operatorCode,
          bookedAt: new Date(Date.now() + 2 * 86_400_000),
        },
      ]) {
        expect((yield* t.production.bookProduction(bad).pipe(Effect.flip))._tag).toBe(
          "ValidationFailed",
        );
      }

      // A year of its own, past as a booking's must be, so the reports see only these bookings.
      const year = 1980;
      const bookedAt = new Date(`${year}-03-12T18:00:00Z`);
      yield* t.production.bookProduction({
        operationId: machine,
        goodQty: 500,
        setupHours: 0.5,
        runHours: 0.5,
        operatorCode,
        bookedAt,
      });
      // 500 at 1000 an hour is half an hour for each of 5 people.
      const crew = yield* t.production.bookProduction({
        operationId: hand,
        goodQty: 500,
        crewSize: 5,
        operatorCode,
        bookedAt,
      });
      expect(crew).toMatchObject({ crewSize: 5, operatorCode, stdLabourHours: 2.5, runHours: 0 });
      const correction = yield* t.production.correctBooking({ bookingId: crew.id, goodQty: -100 });
      expect(correction).toMatchObject({ crewSize: 5, stdLabourHours: -0.5 });
      const job = yield* t.job;
      // Machine: 0.5 set-up + 0.5 x 2 running; crew: 2 hours; all at 80.
      expect(job.costs?.labour).toBe(280);

      const range = { from: day(`${year}-03-01`), to: day(`${year}-03-31`) };
      const lines = yield* reports.productionReport({ ...range, machineCode: t.m2 });
      expect(lines.map((l) => [l.crewSize, l.goodQty, l.runHours])).toEqual([[5, 400, 0]]);

      // No hours to measure, so the crew earns none in efficiency...
      const crewOnly = yield* reports.productionEfficiency({ ...range, machineCode: t.m2 });
      expect(crewOnly).toEqual({ lines: [], machines: [] });
      const machineOnly = yield* reports.productionEfficiency({ ...range, machineCode: t.m1 });
      expect(machineOnly.lines.map((l) => [l.stdSetupHours, l.stdRunHours])).toEqual([[0.5, 0.5]]);

      // ...and valuation counts the crew of 5, not the operation's 2, with no set-up.
      const value = yield* reports.productionValuation({ ...range, machineCode: t.m2 });
      expect(value.map((v) => [v.stdMachineHours, v.stdLabourHours, v.labourValue])).toEqual([
        [0.4, 2, 160],
      ]);
    }),
  );
});
