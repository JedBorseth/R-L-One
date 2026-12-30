import { expect, layer } from "@effect/vitest";
import { type IsoDate, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, inSnapshot, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * A stock job for `quantity` of a fresh customer's part over one fresh machine, due on
 * `dueOn`. The spec costs 1.30 each at 500 and 1.00 each at 1000.
 */
const stockJob = (quantity = 1000, dueOn = "2034-05-01") =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const job = yield* client.createStockWorksOrder({ partId, quantity, dueOn: day(dueOn) });
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    const book = (goodQty: number) =>
      client.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty,
        operatorCode,
        completeOperation: false,
      });
    return { client, customerCode, machine, partId, job, book };
  });

layer(testLayer(ProductionHandlers))("production list, stock jobs and stock receipts", (it) => {
  it.effect("values a stock job's stock at the item's cost", () =>
    Effect.gen(function* () {
      const { client, job, book } = yield* stockJob(1000);
      yield* book(1000);
      const receipt = yield* client.bookToStock({ woNo: job.woNo, quantity: 1000 });
      // 1000 per thousand at the 1000 break.
      expect(receipt.unitCost).toBe(1);

      // Below the smallest break, the smallest break's cost.
      const small = yield* stockJob(300);
      yield* small.book(300);
      const smallReceipt = yield* small.client.bookToStock({ woNo: small.job.woNo, quantity: 300 });
      expect(smallReceipt.unitCost).toBe(1.3);
    }),
  );

  it.effect("searches, filters and pages jobs on the server", () =>
    Effect.gen(function* () {
      const first = yield* stockJob(1000, "2034-06-01");
      const { client, customerCode } = first;
      const second = yield* client.createStockWorksOrder({
        partId: first.partId,
        quantity: 500,
        dueOn: day("2034-06-02"),
      });

      const byCustomer = yield* client.listWorksOrders({ search: customerCode.toLowerCase() });
      expect(byCustomer.map((w) => w.woNo)).toEqual([first.job.woNo, second.woNo]);
      // Another test file's job number can hold this one's digits (30510401 for 10401).
      const byJob = yield* client.listWorksOrders({ search: String(second.woNo) });
      expect(byJob.map((w) => w.woNo)).toContain(second.woNo);
      expect(byJob.map((w) => w.woNo)).not.toContain(first.job.woNo);
      expect(byJob.every((w) => String(w.woNo).includes(String(second.woNo)))).toBe(true);
      // A wildcard in the search is taken literally.
      expect(yield* client.listWorksOrders({ search: `${customerCode}%` })).toEqual([]);

      const newest = yield* client.listWorksOrders({ search: customerCode, newestFirst: true });
      expect(newest.map((w) => w.woNo)).toEqual([second.woNo, first.job.woNo]);
      const page2 = yield* client.listWorksOrders({ search: customerCode, limit: 1, offset: 1 });
      expect(page2.map((w) => w.woNo)).toEqual([second.woNo]);
      const outstanding = yield* client.listWorksOrders({
        search: customerCode,
        outstandingOnly: true,
      });
      expect(outstanding).toHaveLength(2);
      yield* client.cancelWorksOrder({ woNo: second.woNo });
      const stillOutstanding = yield* client.listWorksOrders({
        search: customerCode,
        outstandingOnly: true,
      });
      expect(stillOutstanding.map((w) => w.woNo)).toEqual([first.job.woNo]);
      const cancelled = yield* client.listWorksOrders({
        search: customerCode,
        status: "cancelled",
      });
      expect(cancelled.map((w) => w.woNo)).toEqual([second.woNo]);
    }),
  );

  it.effect("lists jobs with finished goods to book to stock, and counts them", () =>
    Effect.gen(function* () {
      const { client, customerCode, job, book } = yield* stockJob(1000);
      const toBook = () =>
        client
          .listWorksOrders({ search: customerCode, toBookToStock: true })
          .pipe(Effect.map((rows) => rows.map((w) => w.woNo)));
      expect(yield* toBook()).toEqual([]);
      yield* Effect.gen(function* () {
        const inside = yield* RpcTest.makeClient(ProductionRpcs);
        const before = yield* inside.worksOrderCounts({ asOf: day("2034-04-28") });
        yield* inside.bookProduction({
          operationId: job.operations[0]!.id,
          goodQty: 600,
          operatorCode: "ZZOP1",
          completeOperation: false,
        });
        const counted = yield* inside.worksOrderCounts({ asOf: day("2034-04-28") });
        expect(counted.toBookToStock).toBe(before.toBookToStock + 1);
        expect(counted.dueThisWeek).toBe(before.dueThisWeek);
      }).pipe(inSnapshot);

      yield* book(600);
      expect(yield* toBook()).toEqual([job.woNo]);
      const [listed] = yield* client.listWorksOrders({ search: customerCode });
      expect(listed).toMatchObject({ madeQty: 600, bookedToStockQty: 0 });

      yield* client.bookToStock({ woNo: job.woNo, quantity: 600 });
      expect(yield* toBook()).toEqual([]);

      // Completed with nothing more made: nothing waits. Completed with nothing in stock: it does.
      yield* client.completeWorksOrder({ woNo: job.woNo, reason: "ZZ test" });
      expect(yield* toBook()).toEqual([]);
      const empty = yield* stockJob(500);
      // Nothing was booked on it, so completing asks for a reason.
      yield* empty.client.completeWorksOrder({ woNo: empty.job.woNo, reason: "ZZ test" });
      const waiting = yield* empty.client.listWorksOrders({
        search: empty.customerCode,
        toBookToStock: true,
      });
      expect(waiting.map((w) => w.woNo)).toEqual([empty.job.woNo]);
    }),
  );

  it.effect(
    "lists only the jobs that can still be booked to stock",
    () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, customerCode, partId } = yield* stockJob();
        const orderNo = yield* (yield* Sequences).next("sales_order");
        yield* sql`INSERT INTO sales_orders (order_no, customer_code)
                 VALUES (${orderNo}, ${customerCode})`;
        let lineNo = 0;
        /** A job for 1000 of its own order line, or for stock, with goods made and booked in. */
        const jobWith = (options: {
          line?: "open" | "complete" | "cancelled";
          status?: "in_progress" | "complete" | "cancelled";
          made?: number;
          inStock?: number;
        }) =>
          Effect.gen(function* () {
            const { woNo } = yield* client.createStockWorksOrder({
              partId,
              quantity: 1000,
              dueOn: day("2034-07-01"),
            });
            if (options.line !== undefined) {
              yield* sql`
              WITH line AS (
                INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity,
                                               price, price_unit_code, cost_price, due_on, status)
                VALUES (${orderNo}, ${++lineNo}, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC',
                        0.5, '2034-07-01'::date, ${options.line})
                RETURNING id)
              UPDATE works_orders SET sales_order_line_id = line.id FROM line
              WHERE wo_no = ${woNo}`;
            }
            yield* sql`UPDATE works_orders SET status = ${options.status ?? "in_progress"}
                     WHERE wo_no = ${woNo}`;
            yield* sql`UPDATE job_operations SET booked_qty = ${options.made ?? 0}
                     WHERE wo_no = ${woNo}`;
            if (options.inStock !== undefined) {
              yield* sql`INSERT INTO job_receipts (wo_no, quantity)
                       VALUES (${woNo}, ${options.inStock})`;
            }
            return woNo;
          });

        const waiting = [
          yield* jobWith({ made: 600 }),
          yield* jobWith({ made: 600, inStock: 200 }),
          yield* jobWith({ status: "complete" }),
          yield* jobWith({ line: "open", made: 600 }),
          yield* jobWith({ line: "open", made: 600, inStock: 200 }),
          yield* jobWith({ line: "open", status: "complete" }),
        ];
        yield* jobWith({});
        yield* jobWith({ made: 600, inStock: 600 });
        yield* jobWith({ status: "cancelled", made: 600 });
        yield* jobWith({ line: "open" });
        yield* jobWith({ line: "open", made: 600, inStock: 600 });
        yield* jobWith({ line: "open", status: "cancelled", made: 600 });
        yield* jobWith({ line: "cancelled", made: 600 });
        const closed = yield* jobWith({ line: "complete", status: "complete" });
        const kit = yield* jobWith({ line: "open", made: 600 });
        yield* sql`INSERT INTO kit_job_components (kit_wo_no, seq, part_id, qty_per_kit)
                 VALUES (${kit}, 1, ${partId}, 1)`;
        const boughtIn = yield* jobWith({ line: "open", status: "complete" });
        const supplierCode = yield* fixtures.supplier();
        yield* sql`
        WITH po AS (
          INSERT INTO purchase_orders (po_no, type, category, supplier_code)
          VALUES (next_number('purchase'), 'back_to_back', 'bought_in', ${supplierCode})
          RETURNING po_no)
        INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity, works_order_no)
        SELECT po_no, 1, ${partId}, 1000, ${boughtIn} FROM po`;

        const broughtOver = yield* jobWith({ line: "open", made: 600 });
        yield* sql`INSERT INTO auth_user (id, name, email, email_verified)
                 VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
                 ON CONFLICT (id) DO NOTHING`;
        yield* sql`UPDATE works_orders SET created_by = ${IMPORT_USER.id}
                 WHERE wo_no = ${broughtOver}`;

        const toBook = client
          .listWorksOrders({ search: customerCode, toBookToStock: true })
          .pipe(Effect.map((rows) => rows.map((w) => w.woNo)));
        expect(yield* toBook).toEqual(waiting);
        const paged = yield* client.pageWorksOrders({
          search: customerCode,
          toBookToStock: true,
          status: "complete",
        });
        expect(paged.rows.map((w) => w.woNo)).toEqual([waiting[2], waiting[5]]);
        // Other test files add jobs in parallel, so the count is at least these.
        const { toBookToStock } = yield* client.worksOrderCounts({ asOf: day("2034-07-01") });
        expect(toBookToStock).toBeGreaterThanOrEqual(waiting.length);

        // A line opened again brings its job back.
        yield* sql`UPDATE sales_order_lines l SET status = 'open' FROM works_orders w
                 WHERE w.wo_no = ${closed} AND l.id = w.sales_order_line_id`;
        expect(yield* toBook).toEqual([...waiting, closed]);
      }),
    // Sixteen jobs one after another take most of the usual 5 seconds on a busy machine.
    20_000,
  );

  it.effect("keeps the reason stock went in beyond what was made", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob(500);
      const receipt = yield* client.bookToStock({
        woNo: job.woNo,
        quantity: 500,
        reason: "  Counted on the floor  ",
      });
      expect(receipt).toMatchObject({ reason: "Counted on the floor", reversalOf: null });
    }),
  );

  it.effect("reverses a receipt whose pallets are untouched", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, job, book } = yield* stockJob(1000);
      yield* book(500);
      const receipt = yield* client.bookToStock({
        woNo: job.woNo,
        quantity: 500,
        pallets: [{ quantity: 300 }, { quantity: 200 }],
      });

      const reversal = yield* client.reverseJobReceipt({
        receiptId: receipt.id,
        reason: "Booked to the wrong job",
      });
      expect(reversal).toMatchObject({
        woNo: job.woNo,
        quantity: -500,
        reversalOf: receipt.id,
        reason: "Booked to the wrong job",
        palletIds: [],
      });
      const current = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(current.bookedToStockQty).toBe(0);
      expect(current.receipts.find((r) => r.id === receipt.id)?.reversed).toBe(true);
      expect(current.pallets.map((p) => [p.producedQty, p.quantity])).toEqual([
        [300, 0],
        [200, 0],
      ]);
      const movements = yield* sql<{ type: string; delta: number; reference: string }>`
        SELECT type, quantity_delta::float8 AS delta, reference FROM stock_movements
        WHERE pallet_id IN (${receipt.palletIds[0]!}, ${receipt.palletIds[1]!}) ORDER BY id
      `;
      expect(movements.map((m) => [m.type, m.delta])).toEqual([
        ["production_receipt", 300],
        ["production_receipt", 200],
        ["production_receipt", -300],
        ["production_receipt", -200],
      ]);
      expect(movements[2]!.reference).toBe(`WO ${job.woNo} receipt ${receipt.id} reversed`);

      // Once only, and never the reversal itself.
      const twice = yield* client
        .reverseJobReceipt({ receiptId: receipt.id, reason: "Again" })
        .pipe(Effect.flip);
      expect(twice).toMatchObject({
        _tag: "InvalidState",
        message: "the receipt is already reversed",
      });
      const ofReversal = yield* client
        .reverseJobReceipt({ receiptId: reversal.id, reason: "Again" })
        .pipe(Effect.flip);
      expect(ofReversal._tag).toBe("InvalidState");
      const missing = yield* client
        .reverseJobReceipt({ receiptId: 2_000_000_000, reason: "Nothing" })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("refuses to reverse a receipt once its pallets have been touched", () =>
    Effect.gen(function* () {
      const ledger = yield* StockLedger;
      const { client, job, book } = yield* stockJob(1000);
      yield* book(500);
      const receipt = yield* client.bookToStock({
        woNo: job.woNo,
        quantity: 500,
        pallets: [{ quantity: 300 }, { quantity: 200 }],
      });
      // Ten taken off the second pallet, as a split or an adjustment would.
      yield* ledger.take({
        type: "adjustment",
        palletId: receipt.palletIds[1]!,
        quantity: 10,
        reference: zz("ADJ"),
      });
      const refused = yield* client
        .reverseJobReceipt({ receiptId: receipt.id, reason: "Wrong job" })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(refused.message).toContain(`pallet ${receipt.palletIds[1]} has been moved`);
      const unchanged = yield* client.getWorksOrder({ woNo: job.woNo });
      expect(unchanged.bookedToStockQty).toBe(500);
    }),
  );

  it.effect("refuses list figures and reversals to staff without the permission", () =>
    Effect.gen(function* () {
      const { client, job } = yield* stockJob(500);
      const receipt = yield* client.bookToStock({ woNo: job.woNo, quantity: 500, reason: "Test" });
      const counts = yield* client
        .worksOrderCounts({ asOf: day("2034-04-28") })
        .pipe(asRoles(["shopfloor"]));
      expect(counts.open).toBeGreaterThan(0);
      const refused = yield* client
        .reverseJobReceipt({ receiptId: receipt.id, reason: "No" })
        .pipe(asRoles(["readonly"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "production.book" });
    }),
  );
});
