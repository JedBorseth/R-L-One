import { expect } from "@effect/vitest";
import { itemNumber } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { madeIntoStock, newOrder, newSpec } from "./records.ts";
import { fixtures, insert, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * A customer's approved item routed over two machines, ordered with a job, as staff found it:
 * the item was drawn wrong and the job sheet printed.
 */
const ordered = Effect.gen(function* () {
  const made = yield* newOrder();
  yield* update("works_orders", { woNo: made.woNo }, { jobSheetPrintedAt: new Date() });
  return made;
});

/** The corrected design as the item's next version: 1/2" more of length, routed over `machines`. */
const correctedVersion = (
  specId: number,
  machines: ReadonlyArray<string>,
  status: "approved" | "pending" = "approved",
) =>
  Effect.gen(function* () {
    const specVersionId = yield* insert("spec_versions", {
      specId,
      versionNo: 2,
      status,
      description: "Test RSC corrected",
      length16ths: 200,
      width16ths: 160,
      depth16ths: 128,
      blankWidth16ths: 293,
      blankLength16ths: 752,
    });
    yield* update("specs", { id: specId }, { latestVersion: 2 });
    yield* sql`
      INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
      markup_pct, price_each)
      VALUES (${specVersionId}, 1, 500, 1400, 50, 2.10), (${specVersionId}, 2, 1000, 1100, 45, 1.60)
    `;
    for (const [i, machineCode] of machines.entries()) {
      const standard = { setupMinutes: 30, runSpeed: 1000, operators: 2 };
      yield* insert("spec_route_ops", {
        specVersionId,
        seq: 20 + 10 * i,
        machineCode,
        ...standard,
      });
    }
    return specVersionId;
  });

const stepsOf = (woNo: number) =>
  sql<{ seq: number; machineCode: string; plannedOn: string | null }>`
    SELECT seq, machine_code AS "machineCode", planned_on::text AS "plannedOn"
    FROM job_operations WHERE wo_no = ${woNo} ORDER BY seq
  `;

const jobRow = (woNo: number) =>
  Effect.map(
    sql`
      SELECT status, part_id AS "partId", job_sheet_printed_at IS NOT NULL AS printed,
      completion_reason AS reason
      FROM works_orders WHERE wo_no = ${woNo}
    `,
    ([job]) => job!,
  );

const booked = (woNo: number) =>
  Effect.gen(function* () {
    const operatorCode = yield* fixtures.referenceCode("operator", zz("O"));
    const [step] = (yield* rpc.getWorksOrder({ woNo })).operations;
    yield* insert("production_bookings", { jobOperationId: step!.id, goodQty: 10, operatorCode });
  });

suite("changing an order line's item", (it) => {
  it("moves the line and its unstarted job to the corrected version", function* () {
    const { specId, specNo, machines, line, lineId, woNo } = yield* ordered;
    const before = yield* stepsOf(woNo);
    const versionId = yield* correctedVersion(specId, machines);
    yield* rpc.setJobCadReady({ woNo, ready: true });

    const changed = yield* rpc.changeOrderLineItem({ lineId, specNo });
    const to = itemNumber(specNo, 2);
    expect(changed).toMatchObject({
      line: {
        partNo: to,
        versionNo: 2,
        description: "Test RSC corrected",
        // The price is what the customer agreed; the cost follows the item.
        price: line.price,
        costPrice: 1.1,
      },
      jobFollowed: true,
      price: "kept",
    });
    expect(changed.notes).toHaveLength(1);
    expect(changed.notes[0]).toContain(`Job ${woNo} is now for ${to}: reprint its job sheet.`);
    expect(changed.notes[0]).toContain(`shows ${specNo} and is void`);

    // The job sheet prints the new design and is waiting to be printed again.
    expect(yield* jobRow(woNo)).toMatchObject({ partId: changed.line.partId, printed: false });
    expect(yield* rpc.getJobSheet({ woNo })).toMatchObject({ length16ths: 200, versionNo: 2 });
    // The CAD marked ready was the old design's.
    expect((yield* rpc.getWorksOrder({ woNo })).cadReady).toBeNull();
    // The same route: the steps stay as planned.
    expect(yield* stepsOf(woNo)).toEqual(before);

    const version = yield* sql`SELECT status FROM spec_versions WHERE id = ${versionId}`;
    expect(version).toEqual([{ status: "live" }]);
  });

  it("replaces the job's steps when the corrected item has another route", function* () {
    const { specId, specNo, lineId, woNo } = yield* ordered;
    const m3 = yield* fixtures.machine();
    yield* correctedVersion(specId, [m3]);
    const changed = yield* rpc.changeOrderLineItem({ lineId, specNo, versionNo: 2 });
    expect(changed.notes[1]).toContain("steps were replaced");
    const steps = yield* stepsOf(woNo);
    expect(steps.map((s) => s.machineCode)).toEqual([m3]);
    expect(steps[0]!.plannedOn).not.toBeNull();
  });

  it("says why an item can't be swapped and leaves the line as it was", function* () {
    const { customerCode, specId, specNo, machines, orderNo, lineId, partId, woNo } =
      yield* ordered;
    const changeTo = (item: string) => rpc.changeOrderLineItem({ lineId, specNo: item });
    yield* changeTo(specNo).pipe(refusedAs("ValidationFailed"));

    yield* correctedVersion(specId, machines, "pending");
    yield* changeTo(specNo).pipe(
      refusedAs("InvalidState", "only an approved or live item can be ordered"),
    );

    const theirs = yield* newSpec();
    yield* changeTo(theirs.specNo).pipe(
      refusedAs("ValidationFailed", `not of the order's customer ${customerCode}`),
    );

    // Once production has booked on the job, the job stays on what it was making.
    const fixed = yield* fixtures.spec(customerCode);
    yield* booked(woNo);
    yield* changeTo(fixed.specNo).pipe(refusedAs("InvalidState", `job ${woNo} has started`));
    expect(yield* jobRow(woNo)).toMatchObject({ partId });
    const fetched = yield* rpc.getSalesOrder({ orderNo });
    expect(fetched.lines[0]!.partNo).toBe(specNo);
  });
});

suite("cancelling a line whose job has started", (it) => {
  it("completes the job and writes off what it made", function* () {
    const { lineId, partId, woNo } = yield* ordered;
    yield* booked(woNo);
    const pallet = yield* madeIntoStock(woNo, partId, 300);

    const preview = yield* rpc.previewOrderLineAmendment({ lineId });
    expect(preview).toMatchObject({ jobStarted: true, jobMadeQty: 300 });

    yield* rpc
      .cancelOrderLine({ lineId })
      .pipe(refusedAs("ValidationFailed", `job ${woNo} has made 300`));

    const cancelled = yield* rpc.cancelOrderLine({ lineId, madeStock: "waste" });
    expect(cancelled.status).toBe("cancelled");
    const job = yield* jobRow(woNo);
    expect(job).toMatchObject({ status: "complete", reason: "Order line cancelled" });
    const left = yield* sql`
      SELECT pl.quantity::float8 AS quantity,
      (SELECT disposition FROM job_leftovers WHERE pallet_id = pl.id) AS leftover
      FROM pallets pl WHERE pl.id = ${pallet}
    `;
    expect(left).toEqual([{ quantity: 0, leftover: "waste" }]);
  });

  it("keeps what the job made as free stock when asked", function* () {
    const { lineId, partId, woNo } = yield* ordered;
    const pallet = yield* madeIntoStock(woNo, partId, 120);
    yield* rpc.cancelOrderLine({ lineId, madeStock: "stock" });
    expect((yield* jobRow(woNo)).status).toBe("complete");
    const left = yield* sql`
      SELECT quantity::float8 AS quantity, works_order_no AS "woNo" FROM pallets
      WHERE id = ${pallet}
    `;
    expect(left).toEqual([{ quantity: 120, woNo: null }]);
  });

  it("still cancels an unstarted job outright", function* () {
    const { lineId, woNo } = yield* ordered;
    const preview = yield* rpc.previewOrderLineAmendment({ lineId });
    expect(preview).toMatchObject({ jobStarted: false, jobMadeQty: 0 });
    yield* rpc.cancelOrderLine({ lineId });
    expect((yield* jobRow(woNo)).status).toBe("cancelled");
  });
});
