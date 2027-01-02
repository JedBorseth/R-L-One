import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

/** What a job sold for against its cost (docs/departures.md, "Job margin and gross profit by job"). */

const day = (s: string) => s as IsoDate;

/**
 * An order for 1,000 at 1.50, quoted to cost 1.00 each, whose job has 150 sheets issued at 3.22
 * and half an hour of setup (one person) and an hour of running (two) at 80 an hour.
 */
const costedJob = Effect.gen(function* () {
  const ledger = yield* StockLedger;
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
  const { line } = yield* rpc.createOrderFromSpec({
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
  yield* rpc.issueMaterial({ woNo, palletId, quantity: 150 });
  const job = yield* rpc.getWorksOrder({ woNo });
  yield* rpc.bookProduction({
    operationId: job.operations[0]!.id,
    goodQty: 900,
    setupHours: 0.5,
    runHours: 1,
    operatorCode: yield* fixtures.referenceCode("operator", zz("O")),
  });
  return { client: rpc, customerCode, line, woNo };
});

/** The job completed on `completedOn`, its line closed with `shipped` despatched. */
const close = (woNo: number, completedOn: string, shipped: number) =>
  Effect.gen(function* () {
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
  it("shows a job's sale against its quoted and actual cost, on what shipped", function* () {
    const { client, line, woNo } = yield* costedJob;
    expect(line).toMatchObject({ price: 1.5, costPrice: 1 });
    const margin = () => client.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.margin));
    // 150 x 3.22 of board, and (0.5 + 1 x 2) hours at 80.
    expect(yield* margin()).toEqual({
      soldQty: 1000,
      shipped: false,
      finished: false,
      sales: 1500,
      quotedCost: 1000,
      actualCost: 683,
      noRateMachines: [],
    });
    yield* close(woNo, "2034-03-02", 900);
    expect(yield* margin()).toEqual({
      soldQty: 900,
      shipped: true,
      finished: true,
      sales: 1350,
      quotedCost: 900,
      actualCost: 683,
      noRateMachines: [],
    });

    // With no rate on the machine its time costs nothing: the job says which machine.
    const machines = yield* sql<{ code: string }>`
        UPDATE machines SET labour_rate = 0
        WHERE code IN (SELECT machine_code FROM job_operations WHERE wo_no = ${woNo})
        RETURNING code
      `;
    const codes = machines.map((m) => m.code);
    expect(yield* margin()).toMatchObject({ actualCost: 483, noRateMachines: codes });
    const profit = yield* client.jobProfit({ from: day("2034-03-02"), to: day("2034-03-02") });
    expect(profit.find((l) => l.woNo === woNo)).toMatchObject({
      labour: 0,
      noRateMachines: codes,
    });
    yield* sql`UPDATE machines SET labour_rate = 80 WHERE code = ANY(${codes})`;

    // It takes both prices and costs to see.
    const seen = (role: "sales" | "purchasing" | "accounts") =>
      client.getWorksOrder({ woNo }).pipe(
        asRoles([role]),
        Effect.map((job) => job.margin?.sales ?? null),
      );
    expect(yield* seen("sales")).toBeNull();
    expect(yield* seen("purchasing")).toBeNull();
    expect(yield* seen("accounts")).toBe(1350);
  });

  it("has no margin for a job with no sale of its own, nor a cost nobody recorded", function* () {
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
  });

  it("counts a line made by two jobs once, with what both cost", function* () {
    const customerCode = yield* fixtures.customer();
    const { specNo } = yield* fixtures.spec(customerCode, {
      machines: [yield* fixtures.machine()],
    });
    const { line } = yield* rpc.createOrderFromSpec({
      specNo,
      quantity: 1000,
      dueOn: day("2034-06-01"),
    });
    const woNo = line.worksOrderNo!;
    const second = yield* rpc.splitWorksOrder({ woNo, quantity: 400 });
    const operatorCode = yield* fixtures.referenceCode("operator", zz("O"));
    // One and two hours of setup at 80 an hour.
    for (const [job, setupHours] of [
      [woNo, 1],
      [second.woNo, 2],
    ] as const) {
      const { operations } = yield* rpc.getWorksOrder({ woNo: job });
      yield* rpc.bookProduction({
        operationId: operations[0]!.id,
        goodQty: 100,
        setupHours,
        operatorCode,
      });
    }
    const margin = (job: number) =>
      rpc.getWorksOrder({ woNo: job }).pipe(Effect.map((found) => found.margin));
    const complete = (job: number, on: string) => sql`
        UPDATE works_orders SET status = 'complete', completed_at = ${on}::date + time '10:00'
        WHERE wo_no = ${job}
      `;
    const reported = (from: string, to: string) =>
      rpc.jobProfit({ from: day(from), to: day(to), customerCode });

    yield* complete(woNo, "2034-06-10");
    expect(yield* margin(woNo)).toMatchObject({ sales: 1500, actualCost: 240, finished: false });
    expect(yield* margin(second.woNo)).toBeNull();
    // Half made: not the line's cost yet.
    expect(yield* reported("2034-06-01", "2034-07-31")).toEqual([]);

    yield* complete(second.woNo, "2034-07-05");
    expect(yield* margin(woNo)).toMatchObject({ actualCost: 240, finished: true });
    expect(yield* reported("2034-06-01", "2034-06-30")).toEqual([]);
    const rows = yield* reported("2034-07-01", "2034-07-31");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      woNo,
      completedOn: "2034-07-05",
      soldQty: 1000,
      sales: 1500,
      labour: 240,
      actualCost: 240,
    });
  });

  it("reports the jobs completed in a range, by customer and rep, in Canadian dollars", function* () {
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
    yield* client
      .jobProfit(range)
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "costs.view" }));
    yield* client
      .jobProfit({ from: day("2034-04-30"), to: day("2034-04-01") })
      .pipe(refusedAs("ValidationFailed"));
  });
});
