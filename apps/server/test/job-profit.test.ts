import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** What a job sold for against its cost (docs/departures.md, "Job margin and gross profit by job"). */

const day = (s: string) => s as IsoDate;

/**
 * An order for 1,000 at 1.50, quoted to cost 1.00 each, whose job has 150 sheets issued at 3.22
 * and half an hour of setup (one person) and an hour of running (two) at 80 an hour.
 */
const costedJob = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const ledger = yield* StockLedger;
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
  const { line } = yield* client.createOrderFromSpec({
    specNo,
    quantity: 1000,
    dueOn: day("2034-03-01"),
  });
  const woNo = line.worksOrderNo!;
  const board = yield* fixtures.boardPart();
  const palletId = yield* ledger.receive({
    type: "adjustment",
    partId: board.partId,
    quantity: 400,
    unitCost: 3.22,
    reference: "test",
  });
  yield* client.issueMaterial({ woNo, palletId, quantity: 150 });
  const job = yield* client.getWorksOrder({ woNo });
  yield* client.bookProduction({
    operationId: job.operations[0]!.id,
    goodQty: 900,
    setupHours: 0.5,
    runHours: 1,
    operatorCode: yield* fixtures.referenceCode("operator", zz("O")),
  });
  return { client, customerCode, line, woNo };
});

/** The job completed on `completedOn`, its line closed with `shipped` despatched. */
const close = (woNo: number, completedOn: string, shipped: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      UPDATE works_orders SET status = 'complete', completed_at = ${completedOn}::date + time '10:00'
      WHERE wo_no = ${woNo}
    `;
    yield* sql`
      UPDATE sales_order_lines SET status = 'complete', despatched_qty = ${shipped}
      WHERE id = (SELECT sales_order_line_id FROM works_orders WHERE wo_no = ${woNo})
    `;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 30_000 })("job margin and gross profit", (it) => {
  it.effect("shows a job's sale against its quoted and actual cost, on what shipped", () =>
    Effect.gen(function* () {
      const { client, line, woNo } = yield* costedJob;
      expect(line).toMatchObject({ price: 1.5, costPrice: 1 });
      const margin = () => client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.margin));
      // 150 x 3.22 of board, and (0.5 + 1 x 2) hours at 80.
      expect(yield* margin()).toEqual({
        soldQty: 1000,
        shipped: false,
        sales: 1500,
        quotedCost: 1000,
        actualCost: 683,
      });
      yield* close(woNo, "2034-03-02", 900);
      expect(yield* margin()).toEqual({
        soldQty: 900,
        shipped: true,
        sales: 1350,
        quotedCost: 900,
        actualCost: 683,
      });

      // It takes both prices and costs to see.
      const seen = (role: "sales" | "purchasing" | "accounts") =>
        client.getWorksOrder({ woNo }).pipe(
          asRoles([role]),
          Effect.map((job) => job.margin?.sales ?? null),
        );
      expect(yield* seen("sales")).toBeNull();
      expect(yield* seen("purchasing")).toBeNull();
      expect(yield* seen("accounts")).toBe(1350);
    }),
  );

  it.effect("has no margin for a job with no sale of its own, nor a cost nobody recorded", () =>
    Effect.gen(function* () {
      const { client, line } = yield* costedJob;
      const stock = yield* client.createStockWorksOrder({
        partId: line.partId,
        quantity: 50,
        dueOn: day("2034-03-01"),
      });
      expect(stock.margin).toBeNull();

      const customerCode = yield* fixtures.customer();
      const { specNo } = yield* fixtures.spec(customerCode, {
        machines: [yield* fixtures.machine()],
      });
      const { line: untouched } = yield* client.createOrderFromSpec({
        specNo,
        quantity: 1000,
        dueOn: day("2034-03-01"),
      });
      const job = yield* client.getWorksOrder({ woNo: untouched.worksOrderNo! });
      expect(job.margin).toMatchObject({ sales: 1500, actualCost: null });
    }),
  );

  it.effect("reports the jobs completed in a range, by customer and rep, in Canadian dollars", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { client, customerCode, line, woNo } = yield* costedJob;
      const rep = yield* fixtures.referenceCode("rep", zz("R"));
      yield* sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${customerCode}`;
      yield* sql`UPDATE sales_orders SET currency_code = 'USD', exchange_rate = 1.25
                 WHERE order_no = ${line.orderNo}`;
      const range = { from: day("2034-04-01"), to: day("2034-04-30") };
      // Not complete yet.
      expect(yield* client.jobProfit({ ...range, customerCode })).toEqual([]);
      yield* close(woNo, "2034-04-30", 1000);

      const rows = yield* client.jobProfit({ ...range, repCode: rep });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        woNo,
        completedOn: "2034-04-30",
        customerCode,
        repCode: rep,
        orderNo: line.orderNo,
        soldQty: 1000,
        shipped: true,
        // 1,500 US dollars at the order's rate; costs are in Canadian dollars already.
        sales: 1875,
        quotedCost: 1000,
        material: 483,
        labour: 200,
        outwork: 0,
        actualCost: 683,
      });
      expect(
        yield* client.jobProfit({ from: day("2034-05-01"), to: day("2034-05-31"), customerCode }),
      ).toEqual([]);

      // Selling prices are blank without the right to see them; costs are needed to open it.
      const [blanked] = yield* client
        .jobProfit({ ...range, customerCode })
        .pipe(asRoles(["purchasing"]));
      expect(blanked).toMatchObject({ sales: null, actualCost: 683 });
      const refused = yield* client.jobProfit(range).pipe(asRoles(["sales"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "costs.view" });
      const backwards = yield* client
        .jobProfit({ from: day("2034-04-30"), to: day("2034-04-01") })
        .pipe(Effect.flip);
      expect(backwards._tag).toBe("ValidationFailed");
    }),
  );
});
