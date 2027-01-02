import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { boardPallet, newOperator, newOrder } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/** What a job sold for against its cost (docs/departures.md, "Job margin and gross profit by job"). */

/**
 * An order for 1,000 at 1.50, quoted to cost 1.00 each, whose job has 150 sheets issued at 3.22
 * and half an hour of setup (one person) and an hour of running (two) at 80 an hour.
 */
const costedJob = Effect.gen(function* () {
  const ordered = yield* newOrder({ dueOn: day("2034-03-01") }, { machines: 1 });
  const { woNo } = ordered;
  const { palletId } = yield* boardPallet(400);
  yield* rpc.issueMaterial({ woNo, palletId, quantity: 150 });
  const job = yield* rpc.getWorksOrder({ woNo });
  yield* rpc.bookProduction({
    operationId: job.operations[0]!.id,
    goodQty: 900,
    setupHours: 0.5,
    runHours: 1,
    operatorCode: yield* newOperator,
  });
  return ordered;
});

const complete = (woNo: number, on: string) => sql`
  UPDATE works_orders SET status = 'complete', completed_at = ${on}::date + time '10:00'
  WHERE wo_no = ${woNo}
`;

/** The job completed on `completedOn`, its line closed with `shipped` despatched. */
const close = (
  { woNo, lineId }: { readonly woNo: number; readonly lineId: number },
  completedOn: string,
  shipped: number,
) =>
  Effect.andThen(
    complete(woNo, completedOn),
    update("sales_order_lines", { id: lineId }, { status: "complete", despatchedQty: shipped }),
  );

const marginOf = (woNo: number) =>
  rpc.getWorksOrder({ woNo }).pipe(Effect.map((job) => job.margin));

suite("job margin and gross profit", (it) => {
  it("shows a job's sale against its quoted and actual cost, on what shipped", function* () {
    const job = yield* costedJob;
    const { line, woNo, m1 } = job;
    expect(line).toMatchObject({ price: 1.5, costPrice: 1 });
    const margin = marginOf(woNo);
    // 150 x 3.22 of board, and (0.5 + 1 x 2) hours at 80.
    expect(yield* margin).toEqual({
      soldQty: 1000,
      shipped: false,
      finished: false,
      sales: 1500,
      quotedCost: 1000,
      actualCost: 683,
      noRateMachines: [],
    });
    yield* close(job, "2034-03-02", 900);
    expect(yield* margin).toEqual({
      soldQty: 900,
      shipped: true,
      finished: true,
      sales: 1350,
      quotedCost: 900,
      actualCost: 683,
      noRateMachines: [],
    });

    // With no rate on the machine its time costs nothing: the job says which machine.
    yield* update("machines", { code: m1 }, { labourRate: 0 });
    expect(yield* margin).toMatchObject({ actualCost: 483, noRateMachines: [m1] });
    const profit = yield* rpc.jobProfit({ from: day("2034-03-02"), to: day("2034-03-02") });
    expect(profit.find((l) => l.woNo === woNo)).toMatchObject({ labour: 0, noRateMachines: [m1] });
    yield* update("machines", { code: m1 }, { labourRate: 80 });

    // It takes both prices and costs to see.
    const seen = (role: "sales" | "purchasing" | "accounts") =>
      marginOf(woNo).pipe(
        asRoles([role]),
        Effect.map((found) => found?.sales ?? null),
      );
    expect(yield* seen("sales")).toBeNull();
    expect(yield* seen("purchasing")).toBeNull();
    expect(yield* seen("accounts")).toBe(1350);
  });

  it("has no margin for a job with no sale of its own, nor a cost nobody recorded", function* () {
    const { partId } = yield* costedJob;
    const stock = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 50,
      dueOn: day("2034-03-01"),
    });
    expect(stock.margin).toBeNull();

    const { woNo } = yield* newOrder();
    expect(yield* marginOf(woNo)).toMatchObject({ sales: 1500, actualCost: null });
  });

  it("counts a line made by two jobs once, with what both cost", function* () {
    const { customerCode, woNo } = yield* newOrder({ dueOn: day("2034-06-01") }, { machines: 1 });
    const second = yield* rpc.splitWorksOrder({ woNo, quantity: 400 });
    const operatorCode = yield* newOperator;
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
    const reported = (from: string, to: string) =>
      rpc.jobProfit({ from: day(from), to: day(to), customerCode });

    yield* complete(woNo, "2034-06-10");
    expect(yield* marginOf(woNo)).toMatchObject({ sales: 1500, actualCost: 240, finished: false });
    expect(yield* marginOf(second.woNo)).toBeNull();
    // Half made: not the line's cost yet.
    expect(yield* reported("2034-06-01", "2034-07-31")).toEqual([]);

    yield* complete(second.woNo, "2034-07-05");
    expect(yield* marginOf(woNo)).toMatchObject({ actualCost: 240, finished: true });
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
    const job = yield* costedJob;
    const { customerCode, orderNo, woNo } = job;
    const rep = yield* fixtures.referenceCode("rep", zz("R"));
    yield* update("customers", { code: customerCode }, { repCode: rep });
    yield* update("sales_orders", { orderNo }, { currencyCode: "USD", exchangeRate: 1.25 });
    const range = { from: day("2034-04-01"), to: day("2034-04-30") };
    // Not complete yet.
    expect(yield* rpc.jobProfit({ ...range, customerCode })).toEqual([]);
    yield* close(job, "2034-04-30", 1000);

    const rows = yield* rpc.jobProfit({ ...range, repCode: rep });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      woNo,
      completedOn: "2034-04-30",
      customerCode,
      repCode: rep,
      orderNo,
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
      yield* rpc.jobProfit({ from: day("2034-05-01"), to: day("2034-05-31"), customerCode }),
    ).toEqual([]);

    // Selling prices are blank without the right to see them; costs are needed to open it.
    const [blanked] = yield* rpc
      .jobProfit({ ...range, customerCode })
      .pipe(asRoles(["purchasing"]));
    expect(blanked).toMatchObject({ sales: null, actualCost: 683 });
    yield* rpc
      .jobProfit(range)
      .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "costs.view" }));
    yield* rpc
      .jobProfit({ from: day("2034-04-30"), to: day("2034-04-01") })
      .pipe(refusedAs("ValidationFailed"));
  });
});
