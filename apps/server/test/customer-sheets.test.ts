import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { jobWithoutSteps, newItem } from "./records.ts";
import { day, fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

/** An open job for an item with no board on it, and the item's version. */
const labourJob = Effect.gen(function* () {
  const { partId, specVersionId } = yield* newItem();
  return { woNo: yield* jobWithoutSteps(partId, { quantity: 500 }), specVersionId };
});

suite("customer sheets", (it) => {
  it("receives a customer's own sheets against the job, not into stock", function* () {
    const { woNo } = yield* labourJob;

    yield* rpc.receiveCustomerSheets({ woNo, sheets: 300, reference: "ZZ slip 1" });
    const two = yield* rpc.receiveCustomerSheets({ woNo, sheets: 250 });
    expect([two.labourOnly, two.sheets, two.receipts.length]).toEqual([true, 550, 2]);
    expect(two.receipts[0]!.reference).toBe("ZZ slip 1");
    const stock = yield* sql`
      SELECT (SELECT count(*) FROM material_issues WHERE wo_no = ${woNo})::int
      + (SELECT count(*) FROM pallets WHERE works_order_no = ${woNo})::int AS n
    `;
    expect(stock).toEqual([{ n: 0 }]);

    // One entered by mistake comes off the count.
    const one = yield* rpc.removeCustomerSheets({ id: two.receipts[1]!.id });
    expect([one.sheets, one.receipts.length]).toEqual([300, 1]);
    yield* rpc.removeCustomerSheets({ id: two.receipts[1]!.id }).pipe(refusedAs("NotFound"));
  });

  it("refuses a job on our board, a finished job and a date to come", function* () {
    const { woNo, specVersionId } = yield* labourJob;
    const sheets = { woNo, sheets: 10 };
    yield* rpc
      .receiveCustomerSheets({ ...sheets, receivedOn: day("2099-01-01") })
      .pipe(refusedAs("ValidationFailed"));

    const { partId } = yield* fixtures.boardPart();
    yield* update("spec_versions", { id: specVersionId }, { stockBoardPartId: partId });
    yield* rpc.receiveCustomerSheets(sheets).pipe(refusedAs("InvalidState"));
    yield* update("spec_versions", { id: specVersionId }, { stockBoardPartId: null });
    yield* update("works_orders", { woNo }, { status: "complete" });
    yield* rpc.receiveCustomerSheets(sheets).pipe(refusedAs("InvalidState"));
    expect((yield* rpc.jobCustomerSheets({ woNo })).sheets).toBe(0);
  });
});
