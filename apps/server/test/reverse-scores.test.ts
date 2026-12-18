import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  type IsoDate,
  jobMisfits,
  ProductionRpcs,
  SpecRpcs,
  toolingNeeds,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as vit } from "vitest";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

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

  vit("checks a spec with no reverse scores as before", () => {
    const plain = { ...fit, tooling: { crossScoreLines: 4, numberOutDeckle: 1 } };
    expect(toolingNeeds({}, plain)).toEqual({ tools: 4, reverseTools: 0, knives: 0 });
    expect(jobMisfits({ ...limits, maxTools: 4, maxReverseTools: 0 }, plain)).toEqual([]);
    expect(jobMisfits({ ...limits, maxTools: 3, maxReverseTools: 0 }, plain)).toEqual([
      { dimension: "tools", limit: "max", needed: 4, limitCount: 3 },
    ]);
  });
});

layer(testLayer(Layer.mergeAll(SpecHandlers, ProductionHandlers)))("reverse scores", (it) => {
  it.effect("keeps a spec's reverse score lines, into a new version", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(SpecRpcs);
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
      const past = yield* rpc
        .updateSpecVersion({ specNo: spec.specNo, crossReverseScores: [5] })
        .pipe(Effect.flip);
      expect(past).toMatchObject({ _tag: "ValidationFailed" });

      // Fewer cross scores drop the reverse lines no longer there.
      const fewer = yield* rpc.updateSpecVersion({
        specNo: spec.specNo,
        crossScores16ths: [26, 162, 548],
      });
      expect(fewer.crossReverseScores).toEqual([1]);

      yield* rpc.setSpecStatus({ specNo: spec.specNo, status: "approved" });
      const next = yield* rpc.raiseSpecVersion({ specNo: spec.specNo, versionReason: "ZZ" });
      expect(next.crossReverseScores).toEqual([1]);
    }),
  );

  it.effect("counts a job's reverse score lines from its spec", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
      yield* sql`
        UPDATE spec_versions
        SET cross_scores_16ths = '{26,162,194,162,192}', cross_reverse_scores = '{2,4}'
        WHERE id = ${spec.specVersionId}
      `.pipe(Effect.orDie);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const date = new Date(`${businessDate()}T00:00:00Z`);
      date.setUTCDate(date.getUTCDate() + 30);
      const job = yield* production.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: date.toISOString().slice(0, 10) as IsoDate,
      });
      expect([job.crossScoreLines, job.reverseScoreLines]).toEqual([4, 2]);

      // A job whose spec has no reverse scores counts none.
      const plain = yield* fixtures.spec(customerCode, { machines: [machine] });
      const plainPart = yield* fixtures.finishedPart(plain.specVersionId, customerCode);
      const plainJob = yield* production.createStockWorksOrder({
        partId: plainPart,
        quantity: 1000,
        dueOn: date.toISOString().slice(0, 10) as IsoDate,
      });
      expect(plainJob.reverseScoreLines).toBe(0);
    }),
  );
});
