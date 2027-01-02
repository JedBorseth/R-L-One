import { expect } from "@effect/vitest";
import { kgToLb, lbToKg } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { newOrder, orderItem, shipLines } from "./records.ts";
import { asRoles, day, refusedAs, rpc, suite } from "./support.ts";

suite("splitting and merging jobs", (it) => {
  it("splits a job over the same order line, and ships what both make", function* () {
    const { customerCode, orderNo, lineId, woNo } = yield* newOrder();
    yield* rpc.markJobSheetPrinted({ woNo });
    const second = yield* rpc.splitWorksOrder({ woNo, quantity: 400, dueOn: day("2033-12-30") });
    const first = yield* rpc.getWorksOrder({ woNo });
    expect(first).toMatchObject({ quantity: 600, splitJobs: [second.woNo], splitFrom: null });
    // The printed sheet says 1,000.
    expect(first.jobSheetPrintedAt).toBeNull();
    expect(first.jobSheetVoidNote).toContain(`split off to job ${second.woNo}`);
    expect(second).toMatchObject({
      quantity: 400,
      dueOn: "2033-12-30",
      splitFrom: woNo,
      orderNo,
      salesOrderLineId: lineId,
    });
    // The same steps, each for its own share.
    expect(second.operations.map((o) => [o.machineCode, o.plannedQty])).toEqual(
      first.operations.map((o) => [o.machineCode, 400]),
    );
    expect(first.operations.map((o) => o.plannedQty)).toEqual([600, 600]);
    const listed = yield* rpc.listOrderLineJobs({ orderNo, asOf: day("2033-12-01") });
    expect(listed.map((j) => [j.woNo, j.splitFrom])).toEqual([
      [woNo, null],
      [second.woNo, woNo],
    ]);

    // The line's quantity can't move a split job on its own.
    yield* rpc
      .amendOrderLine({ lineId, quantity: 1200 })
      .pipe(refusedAs("InvalidState", "is split"));

    yield* rpc.bookToStock({ woNo, quantity: 600 });
    yield* rpc.bookToStock({ woNo: second.woNo, quantity: 400 });
    const [ready] = yield* rpc.listDespatchableLines({ orderNo });
    expect(ready).toMatchObject({ worksOrderNo: woNo, allocatedStock: 1000, freeStock: 0 });
    yield* shipLines(customerCode, [[lineId, 1000]]);
    expect((yield* rpc.getSalesOrder({ orderNo })).status).toBe("complete");
  });

  it("merges a line's jobs back into its first", function* () {
    const { woNo } = yield* newOrder();
    const a = yield* rpc.splitWorksOrder({ woNo, quantity: 300 });
    // Split again: it still belongs to the line's first job.
    const b = yield* rpc.splitWorksOrder({ woNo: a.woNo, quantity: 100 });
    expect(b.splitFrom).toBe(woNo);
    expect((yield* rpc.mergeableJobs({ woNo: b.woNo })).map((j) => j.woNo)).toEqual([woNo, a.woNo]);
    // The line's first job can't go while others make part of it.
    yield* rpc.cancelWorksOrder({ woNo }).pipe(refusedAs("InvalidState"));

    const kept = yield* rpc.mergeWorksOrders({ woNo: b.woNo, otherWoNos: [woNo, a.woNo] });
    expect(kept).toMatchObject({ woNo, quantity: 1000, splitJobs: [] });
    expect(kept.operations.map((o) => o.plannedQty)).toEqual([1000, 1000]);
    const gone = yield* rpc.getWorksOrder({ woNo: b.woNo });
    expect(gone).toMatchObject({ status: "cancelled", mergedInto: woNo });
  });

  it("merges stock jobs of one item, not those of different orders", function* () {
    const { specNo, partId, woNo } = yield* newOrder();
    const other = yield* orderItem(specNo, { quantity: 50 });
    yield* rpc
      .mergeWorksOrders({ woNo, otherWoNos: [other.woNo] })
      .pipe(refusedAs("ValidationFailed", "not for the same order line"));
    const x = yield* rpc.createStockWorksOrder({ partId, quantity: 200, dueOn: day("2033-12-20") });
    const y = yield* rpc.createStockWorksOrder({ partId, quantity: 100, dueOn: day("2033-12-10") });
    const kept = yield* rpc.mergeWorksOrders({ woNo: x.woNo, otherWoNos: [y.woNo] });
    expect(kept).toMatchObject({ woNo: x.woNo, quantity: 300, dueOn: "2033-12-10" });
  });

  it("refuses a job that has started, and one split to nothing", function* () {
    const { woNo } = yield* newOrder();
    const split = (quantity: number) => rpc.splitWorksOrder({ woNo, quantity });
    yield* split(1000).pipe(refusedAs("ValidationFailed"));
    yield* split(10).pipe(asRoles(["sales"]), refusedAs("Forbidden"));
    yield* rpc.bookToStock({ woNo, quantity: 10 });
    yield* split(100).pipe(refusedAs("InvalidState", "has started"));
  });

  it("a cancelled line takes its split jobs with it", function* () {
    const { lineId, woNo } = yield* newOrder();
    const idle = yield* rpc.splitWorksOrder({ woNo, quantity: 300 });
    const started = yield* rpc.splitWorksOrder({ woNo, quantity: 200 });
    yield* rpc.bookToStock({ woNo: started.woNo, quantity: 200 });
    // The boxes the split job made are the line's: it asks where they go.
    yield* rpc.cancelOrderLine({ lineId }).pipe(refusedAs("ValidationFailed"));
    yield* rpc.cancelOrderLine({ lineId, madeStock: "stock" });
    const status = (no: number) =>
      rpc.getWorksOrder({ woNo: no }).pipe(Effect.map((j) => j.status));
    expect([yield* status(woNo), yield* status(idle.woNo), yield* status(started.woNo)]).toEqual([
      "cancelled",
      "cancelled",
      "complete",
    ]);
  });

  it("reads a pallet weight typed in pounds back as typed", () => {
    for (const lb of [45, 49.6, 38.25, 0]) expect(kgToLb(lbToKg(lb))).toBe(lb);
  });
});
