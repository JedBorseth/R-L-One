import { expect, layer } from "@effect/vitest";
import { type IsoDate, PurchasingRpcs, QueueRpcs, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../src/production/Calendar.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { as, asRoles, fixtures, testLayer } from "./support.ts";

/** The planning page's "On order" view (`stockOnOrder`). */

const TestLive = testLayer(Layer.mergeAll(QueueHandlers, PurchasingHandlers));

const today = new Date().toISOString().slice(0, 10) as IsoDate;
const inDays = (days: number) => addDays(today, days) as IsoDate;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * An open job for 1,000 boxes, one a sheet, on mill board (or cut from a stock sheet), with one
 * step planned in `plannedIn` days. `second`: its spec has a second component, 4 pieces a
 * sheet, so 250 sheets of another size.
 */
const boardJob = (
  options: {
    readonly plannedIn?: number | null;
    readonly stockSheet?: boolean;
    readonly second?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const supplierCode = yield* fixtures.supplier();
    const machine = yield* fixtures.machine();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const board = yield* fixtures.boardPart();
    const supplierMaterialId = yield* fixtures.supplies(supplierCode, board.materialId);
    yield* sql`
      UPDATE spec_versions SET ${
        options.stockSheet
          ? sql`stock_board_part_id = ${board.partId}`
          : sql`supplier_material_id = ${supplierMaterialId}`
      } WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    if (options.second) {
      yield* sql`
        UPDATE spec_versions SET blank2_width_16ths = 200, blank2_length_16ths = 300,
               number_out_deckle2 = 2, number_out_chop2 = 2
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, ${inDays(14)})
      RETURNING wo_no AS id
    `);
    const plannedOn = options.plannedIn == null ? null : inDays(options.plannedIn);
    yield* sql`
      INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, planned_on)
      VALUES (${woNo}, 10, ${machine}, 1000, ${plannedOn})
    `.pipe(Effect.orDie);
    return { woNo, customerCode, supplierCode, machine, boardPartId: board.partId };
  });
type Job = Effect.Success<ReturnType<typeof boardJob>>;

/** A board PO with one line, for the job unless `forStock`. */
const boardPo = (
  job: Job,
  options: {
    readonly quantity?: number;
    readonly dueIn?: number | null;
    readonly partId?: number;
    readonly forStock?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const dueIn = options.dueIn === undefined ? 7 : options.dueIn;
    const po = yield* purchasing.createPurchaseOrder({
      type: "board",
      supplierCode: job.supplierCode as never,
      lines: [
        {
          partId: options.partId ?? job.boardPartId,
          quantity: options.quantity ?? 1000,
          price: 100,
          priceBasis: "per_msf",
          ...(options.forStock ? {} : { worksOrderNo: job.woNo }),
          ...(dueIn === null ? {} : { dueOn: inDays(dueIn) }),
        },
      ],
    });
    return { poNo: po.poNo, lineId: po.lines[0]!.id };
  });

const pallet = (partId: number, quantity: number, woNo: number | null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${partId}, ${quantity}, ${woNo})
    `.pipe(Effect.orDie);
  });

const onOrder = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(QueueRpcs);
  const view = yield* client.stockOnOrder({ asOf: today });
  // Tests leave their records behind: past the cap, a missing line would prove nothing.
  expect(view.total, "too many open lines in the test database: start a new one").toBe(
    view.lines.length,
  );
  return view;
});

/** The view as these tests see it: the line for a PO, and whether a job is left out. */
const look = (poNo: number, woNo?: number) =>
  onOrder.pipe(
    Effect.map((view) => ({
      line: view.lines.find((l) => l.poNo === poNo),
      hidden: woNo !== undefined && view.waitingJobs.includes(woNo),
      view,
    })),
  );

layer(TestLive)("stock on order", (it) => {
  it.effect("lists a job's board until it has all come in", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const job = yield* boardJob({ plannedIn: 3 });
      const { poNo, lineId } = yield* boardPo(job);

      const before = yield* look(poNo, job.woNo);
      expect(before.line).toMatchObject({
        kind: "board",
        supplierCode: job.supplierCode,
        customerCode: job.customerCode,
        deckle16ths: 768,
        chop16ths: 1280,
        quantity: 1000,
        receivedQty: 0,
        outstandingQty: 1000,
        dueOn: inDays(7),
        late: false,
        job: {
          woNo: job.woNo,
          nextMachineCode: job.machine,
          nextPlannedOn: inDays(3),
          waiting: true,
          runsBeforeStock: true,
        },
      });
      expect(before.hidden).toBe(true);
      expect(before.view.total).toBeGreaterThanOrEqual(1);

      // Part in: it stays, with what is left, and the job still waits for the rest.
      yield* purchasing.receiveGoods({ poNo, lines: [{ poLineId: lineId, quantity: 400 }] });
      const part = yield* look(poNo, job.woNo);
      expect(part.line).toMatchObject({
        receivedQty: 400,
        outstandingQty: 600,
        job: { waiting: true },
      });
      expect(part.hidden).toBe(true);

      // All in: gone, and the job is back.
      const grn = yield* purchasing.receiveGoods({
        poNo,
        lines: [{ poLineId: lineId, quantity: 600 }],
      });
      const after = yield* look(poNo, job.woNo);
      expect(after.line).toBeUndefined();
      expect(after.hidden).toBe(false);

      // A receipt booked by mistake and cancelled puts it back.
      yield* purchasing.cancelGoodsReceipt({ grnNo: grn.grnNo });
      expect((yield* look(poNo, job.woNo)).line?.outstandingQty).toBe(600);
    }),
  );

  it.effect("drops a line closed short and one cancelled", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const job = yield* boardJob({ plannedIn: 3 });
      const closed = yield* boardPo(job);
      const cancelled = yield* boardPo(job);
      yield* purchasing.receiveGoods({
        poNo: closed.poNo,
        lines: [{ poLineId: closed.lineId, quantity: 100, markComplete: true }],
      });
      yield* purchasing.cancelPurchaseOrderLine({ id: cancelled.lineId });
      expect((yield* look(closed.poNo)).line).toBeUndefined();
      const last = yield* look(cancelled.poNo, job.woNo);
      expect(last.line).toBeUndefined();
      // Nothing is on order any more, so it is board to order, not board to wait for.
      expect(last.hidden).toBe(false);
    }),
  );

  it.effect("lists stock board for no job, and leaves out what is no stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const job = yield* boardJob();
      const stock = yield* boardPo(job, { forStock: true });
      const { line } = yield* look(stock.poNo);
      expect(line).toMatchObject({ job: null, orderNo: null, customerCode: null });

      // A non-stocked sundry for the job (tooling, an expense): nothing arrives in stock.
      const sundry = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        supplierCode: job.supplierCode as never,
        lines: [{ description: "ZZ tape", quantity: 5, price: 1, worksOrderNo: job.woNo }],
      });
      expect((yield* look(sundry.poNo)).line).toBeUndefined();

      // Work a supplier does on a step is in the Outwork panel.
      const outwork = yield* boardPo(job);
      yield* sql`
        UPDATE purchase_order_lines SET job_operation_id =
          (SELECT id FROM job_operations WHERE wo_no = ${job.woNo})
        WHERE id = ${outwork.lineId}
      `.pipe(Effect.orDie);
      expect((yield* look(outwork.poNo, job.woNo)).line).toBeUndefined();

      // So is an item bought whole for an order line.
      const partId = yield* firstId(
        sql`SELECT part_id AS id FROM works_orders WHERE wo_no = ${job.woNo}`,
      );
      const orderNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
        INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${job.customerCode})
      `.pipe(Effect.orDie);
      const soLine = yield* firstId(sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
        VALUES (${orderNo}, 1, ${partId}, 'bought_in', 500, 2, ${inDays(10)}) RETURNING id
      `);
      const whole = yield* purchasing.createPurchaseOrder({
        type: "back_to_back",
        supplierCode: job.supplierCode as never,
        salesOrderNo: orderNo,
        lines: [{ partId, quantity: 500, price: 1, salesOrderLineId: soLine }],
      });
      expect((yield* look(whole.poNo)).line).toBeUndefined();
    }),
  );

  it.effect("does not count a job as waiting when its board is covered", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      // Held for it from stock already.
      const held = yield* boardJob({ plannedIn: 1 });
      const a = yield* boardPo(held);
      yield* pallet(held.boardPartId, 1000, held.woNo);
      const heldView = yield* look(a.poNo, held.woNo);
      expect(heldView.line?.job).toMatchObject({ waiting: false, runsBeforeStock: false });
      expect(heldView.hidden).toBe(false);

      // Cut from a stock sheet with enough free.
      const stock = yield* boardJob({ plannedIn: 1, stockSheet: true });
      const b = yield* boardPo(stock);
      expect((yield* look(b.poNo, stock.woNo)).hidden).toBe(true);
      yield* pallet(stock.boardPartId, 1000, null);
      expect((yield* look(b.poNo, stock.woNo)).hidden).toBe(false);

      // Free sheets of a grade bought for the job are not its own.
      const mill = yield* boardJob({ plannedIn: 1 });
      const c = yield* boardPo(mill);
      yield* pallet(mill.boardPartId, 1000, null);
      expect((yield* look(c.poNo, mill.woNo)).hidden).toBe(true);

      // A delivery within the supplier's 10%: the line stays, the job can run.
      const short = yield* boardJob({ plannedIn: 1 });
      const d = yield* boardPo(short);
      yield* purchasing.receiveGoods({
        poNo: d.poNo,
        lines: [{ poLineId: d.lineId, quantity: 950 }],
      });
      const shortView = yield* look(d.poNo, short.woNo);
      expect(shortView.line).toMatchObject({ outstandingQty: 50, job: { waiting: false } });
      expect(shortView.hidden).toBe(false);

      // More bought than the job needs: what it needs is in.
      const extra = yield* boardJob({ plannedIn: 1 });
      const e = yield* boardPo(extra, { quantity: 3000 });
      yield* purchasing.receiveGoods({
        poNo: e.poNo,
        lines: [{ poLineId: e.lineId, quantity: 1000 }],
      });
      expect((yield* look(e.poNo, extra.woNo)).hidden).toBe(false);
    }),
  );

  it.effect("waits for a second component's board after the first is in", () =>
    Effect.gen(function* () {
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const job = yield* boardJob({ plannedIn: 1, second: true });
      const second = yield* fixtures.boardPart(undefined, 400, 600);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${second.materialId}, ${job.supplierCode})
      `.pipe(Effect.orDie);
      // More of the first than it needs never stands in for the second.
      const a = yield* boardPo(job, { quantity: 1500 });
      const b = yield* boardPo(job, { quantity: 250, partId: second.partId, dueIn: 4 });
      yield* purchasing.receiveGoods({
        poNo: a.poNo,
        lines: [{ poLineId: a.lineId, quantity: 1500 }],
      });
      const one = yield* look(b.poNo, job.woNo);
      expect(one.line?.job).toMatchObject({ waiting: true, runsBeforeStock: true });
      expect(one.hidden).toBe(true);
      yield* purchasing.receiveGoods({
        poNo: b.poNo,
        lines: [{ poLineId: b.lineId, quantity: 250 }],
      });
      expect((yield* look(b.poNo, job.woNo)).hidden).toBe(false);
    }),
  );

  it.effect("waits for a kit's bought-in parts", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const job = yield* boardJob({ plannedIn: 1 });
      const other = yield* fixtures.boardPart();
      yield* sql`UPDATE parts SET kind = 'other' WHERE id = ${other.partId}`.pipe(Effect.orDie);
      yield* sql`
        INSERT INTO kit_job_components (kit_wo_no, seq, part_id, qty_per_kit, bought_in)
        VALUES (${job.woNo}, 10, ${other.partId}, 2, true)
      `.pipe(Effect.orDie);
      const po = yield* purchasing.createPurchaseOrder({
        type: "sundry",
        category: "bought_in",
        supplierCode: job.supplierCode as never,
        lines: [
          {
            partId: other.partId,
            quantity: 3000,
            price: 1,
            worksOrderNo: job.woNo,
            dueOn: inDays(5),
          },
        ],
      });
      const before = yield* look(po.poNo, job.woNo);
      expect(before.line).toMatchObject({ kind: "other", job: { waiting: true } });
      expect(before.hidden).toBe(true);
      // Two a kit for 1,000 kits: 2,000 held is all it needs.
      yield* pallet(other.partId, 2000, job.woNo);
      expect((yield* look(po.poNo, job.woNo)).hidden).toBe(false);
    }),
  );

  it.effect("puts jobs planned before their stock first, then the soonest due", () =>
    Effect.gen(function* () {
      const early = yield* boardJob({ plannedIn: 20 });
      const atRisk = yield* boardPo(early, { dueIn: 40 });
      const late = yield* boardJob({ plannedIn: 30 });
      const overdue = yield* boardPo(late, { dueIn: -2 });
      const fine = yield* boardJob({ plannedIn: 30 });
      const onTime = yield* boardPo(fine, { dueIn: 10 });
      const undated = yield* boardPo(yield* boardJob(), { dueIn: null });

      const { lines } = yield* onOrder;
      const place = (poNo: number) => lines.findIndex((l) => l.poNo === poNo);
      const order = [atRisk, overdue, onTime, undated].map((p) => place(p.poNo));
      expect(order.every((p) => p >= 0)).toBe(true);
      expect(order).toEqual([...order].sort((a, b) => a - b));
      const line = (poNo: number) => lines[place(poNo)];
      expect(line(atRisk.poNo)?.job?.runsBeforeStock).toBe(true);
      expect(line(overdue.poNo)).toMatchObject({ late: true, job: { runsBeforeStock: false } });
      expect(line(onTime.poNo)?.job?.runsBeforeStock).toBe(false);
      expect(line(undated.poNo)?.dueOn).toBeNull();

      // Late, and planned for today: it can't have come.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE job_operations SET planned_on = ${today} WHERE wo_no = ${late.woNo}
      `.pipe(Effect.orDie);
      expect((yield* look(overdue.poNo)).line?.job?.runsBeforeStock).toBe(true);
    }),
  );

  it.effect("keeps a job that has started on the board", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const job = yield* boardJob({ plannedIn: 1 });
      const { poNo } = yield* boardPo(job);
      yield* sql`UPDATE works_orders SET status = 'in_progress' WHERE wo_no = ${job.woNo}`.pipe(
        Effect.orDie,
      );
      const view = yield* look(poNo, job.woNo);
      expect(view.line?.job?.waiting).toBe(true);
      expect(view.hidden).toBe(false);
    }),
  );

  it.effect("needs production.view, and shows no prices or supplier contacts", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(QueueRpcs);
      const { poNo } = yield* boardPo(yield* boardJob());
      const nobody = staffUserWithRoles(
        { id: "zz-no-roles", email: "zz-none@rlpackaging.ca", name: "ZZ None" },
        [],
      );
      const refused = yield* client.stockOnOrder({ asOf: today }).pipe(as(nobody), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "production.view" });

      const seen = yield* client.stockOnOrder({ asOf: today }).pipe(asRoles(["shopfloor"]));
      const line = seen.lines.find((l) => l.poNo === poNo);
      expect(line).toBeDefined();
      expect(
        Object.keys(line!).filter((k) => /price|cost|value|email|phone|contact/i.test(k)),
      ).toEqual([]);
    }),
  );
});
