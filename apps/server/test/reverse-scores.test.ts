import { expect } from "@effect/vitest";
import { businessDate, type IsoDate, jobMisfits, toolingNeeds } from "@rl-one/domain";
import * as Layer from "effect/Layer";
import { describe, it as vit } from "vitest";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer } from "./support.ts";

/**
 * Reverse scores on a spec and a machine's most reverse tools (OrderlineBOX `maxrevtools`,
 * WIPm002): a cross score line scored from the other side takes a reverse tool in place of
 * a scoring tool.
 */

const inches = (n: number) => n * 16;
/** Four cross score lines; they add up to the test spec's 46" blank length. */
const CROSS = [26, 162, 194, 162, 192];

describe("reverse tools", () => {
  const fit = {
    sheet: { width16ths: inches(30), length16ths: inches(60) },
    panels: null,
    quantity: 1000,
    numberUp: 1,
    tooling: { crossScoreLines: 4, reverseScoreLines: 2, numberOutDeckle: 1 },
  };
  const limits = {
    minSheetWidth16ths: null,
    maxSheetWidth16ths: null,
    minSheetLength16ths: null,
    maxSheetLength16ths: null,
    minPanel16ths: null,
    maxPanel16ths: null,
    minChop16ths: null,
    maxChop16ths: null,
    maxOrderQty: null,
    minBoardFt2: null,
  };

  vit("counts a reverse tool, not a scoring tool, for each reverse score line", () => {
    expect(toolingNeeds({}, fit)).toEqual({ tools: 2, reverseTools: 2, knives: 0 });
    expect(jobMisfits({ ...limits, maxTools: 2, maxReverseTools: 1 }, fit)).toEqual([
      { dimension: "reverseTools", limit: "max", needed: 2, limitCount: 1 },
    ]);
    expect(jobMisfits({ ...limits, maxTools: 2, maxReverseTools: 2 }, fit)).toEqual([]);
    // A machine that sets no limit takes any number.
    expect(jobMisfits({ ...limits, maxReverseTools: null }, fit)).toEqual([]);
  });
});

layer(testLayer(Layer.mergeAll(SpecHandlers, ProductionHandlers)))("reverse scores", (it) => {
  it("keeps a spec's reverse score lines, into a new version", function* () {
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode, { status: "pending" });

    const before = yield* rpc.getSpec({ specNo: spec.specNo });
    expect(before.crossReverseScores).toEqual([]);

    const saved = yield* rpc.updateSpecVersion({
      specNo: spec.specNo,
      crossScores16ths: CROSS,
      crossReverseScores: [3, 1, 3],
    });
    expect(saved.crossReverseScores).toEqual([1, 3]);

    // A line the cross scores do not have is refused.
    yield* rpc
      .updateSpecVersion({ specNo: spec.specNo, crossReverseScores: [5] })
      .pipe(refusedAs("ValidationFailed"));

    // Fewer cross scores drop the reverse lines no longer there.
    const fewer = yield* rpc.updateSpecVersion({
      specNo: spec.specNo,
      crossScores16ths: [26, 162, 548],
    });
    expect(fewer.crossReverseScores).toEqual([1]);

    yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
    const next = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "ZZ" });
    expect(next.crossReverseScores).toEqual([1]);
  });

  it("counts a job's reverse score lines from its spec", function* () {
    const customerCode = yield* fixtures.customer();
    const machine = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
    yield* sql`
        UPDATE spec_versions
        SET cross_scores_16ths = '{26,162,194,162,192}', cross_reverse_scores = '{2,4}'
        WHERE id = ${spec.specVersionId}
      `;
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const date = new Date(`${businessDate()}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 30);
    const job = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: date.toISOString().slice(0, 10) as IsoDate,
    });
    expect([job.crossScoreLines, job.reverseScoreLines]).toEqual([4, 2]);

    // A job whose spec has no reverse scores counts none.
    const plain = yield* fixtures.spec(customerCode, { machines: [machine] });
    const plainPart = yield* fixtures.finishedPart(plain.specVersionId, customerCode);
    const plainJob = yield* rpc.createStockWorksOrder({
      partId: plainPart,
      quantity: 1000,
      dueOn: date.toISOString().slice(0, 10) as IsoDate,
    });
    expect(plainJob.reverseScoreLines).toBe(0);
  });
});
