import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  EstimatingRpcs,
  type IsoDate,
  jobMisfits,
  ProductionRpcs,
  SpecRpcs,
  sheetOnMachine,
  toolingNeeds,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, it as vit } from "vitest";
import { EstimatingHandlers } from "../src/estimating/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Batch production bookings (PCKt033), amending a stock receipt (PCKt003), the planning
 * board's what-if and arrears (PCKt020, PCKt020c), kept alternate machines, non-die-cut trims
 * and tooling limits (WIPm002), and spec documents on the job sheet (PCKt001g, PCKt024).
 */

const today = businessDate();
const daysFrom = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10) as IsoDate;
};
const inches = (n: number) => n * 16;

/** A stock job over fresh machines, and an operator. */
const stockJob = (quantity = 1000, machineCount = 1) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(ProductionRpcs);
    const customerCode = yield* fixtures.customer();
    const machines: Array<string> = [];
    for (let i = 0; i < machineCount; i++) machines.push(yield* fixtures.machine());
    const spec = yield* fixtures.spec(customerCode, { machines });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const job = yield* client.createStockWorksOrder({
      partId,
      quantity,
      dueOn: daysFrom(today, 30),
    });
    const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
    return { client, customerCode, machines, spec, partId, job, operatorCode };
  });

describe("machine trims and tooling", () => {
  const fit = {
    sheet: { width16ths: inches(30), length16ths: inches(60) },
    blanks: { width16ths: inches(29), length16ths: inches(60) },
    panels: null,
    quantity: 1000,
    numberUp: 2,
    tooling: { crossScoreLines: 4, numberOutDeckle: 2 },
  };
  const limits = {
    minSheetWidth16ths: null,
    maxSheetWidth16ths: inches(31),
    minSheetLength16ths: null,
    maxSheetLength16ths: null,
    minPanel16ths: null,
    maxPanel16ths: null,
    minChop16ths: null,
    maxChop16ths: null,
    maxOrderQty: null,
    minBoardFt2: null,
  };

  vit("needs the blanks plus a non-die-cut machine's trim, never less than the sheet", () => {
    const slotter = { capabilities: [], deckleTrim16ths: inches(2), chopTrim16ths: 8 };
    expect(sheetOnMachine(slotter, fit)).toEqual({
      width16ths: inches(31),
      length16ths: inches(60) + 8,
    });
    // A die cutter's trim is its die's: the sheet is unchanged.
    expect(sheetOnMachine({ ...slotter, capabilities: ["die_cutter"] }, fit)).toEqual(fit.sheet);
    // A trim the sheet already allows for changes nothing.
    expect(sheetOnMachine({ deckleTrim16ths: 8, chopTrim16ths: 0 }, fit)).toEqual(fit.sheet);
    // The limits are checked against the sheet with the trim on it.
    expect(jobMisfits({ ...limits, ...slotter, deckleTrim16ths: inches(3) }, fit)).toEqual([
      { dimension: "width", limit: "max", limit16ths: inches(31) },
    ]);
    expect(jobMisfits({ ...limits, ...slotter }, fit)).toEqual([]);
  });

  vit("counts the tools and knives a job needs against the machine's", () => {
    expect(toolingNeeds({}, fit)).toEqual({ tools: 4, reverseTools: 0, knives: 1 });
    // Trimming the deckle cuts both edges too.
    expect(toolingNeeds({ deckleTrim16ths: 8 }, fit)).toEqual({
      tools: 4,
      reverseTools: 0,
      knives: 3,
    });
    expect(jobMisfits({ ...limits, maxTools: 3, maxKnives: 1, deckleTrim16ths: 8 }, fit)).toEqual([
      { dimension: "tools", limit: "max", needed: 4, limitCount: 3 },
      { dimension: "knives", limit: "max", needed: 3, limitCount: 1 },
    ]);
    expect(jobMisfits({ ...limits, maxTools: 4, maxKnives: 1 }, fit)).toEqual([]);
    expect(toolingNeeds({}, { tooling: null })).toBeNull();
  });
});

layer(testLayer(Layer.mergeAll(ProductionHandlers, EstimatingHandlers, SpecHandlers)))(
  "batch bookings, receipt amendments, what-if and arrears",
  (it) => {
    it.effect("books a batch line by line, saying why a refused line was refused", () =>
      Effect.gen(function* () {
        const a = yield* stockJob(1000);
        const b = yield* stockJob(500);
        const results = yield* a.client.bookProductionBatch({
          bookings: [
            { operationId: a.job.operations[0]!.id, goodQty: 400, operatorCode: a.operatorCode },
            { operationId: b.job.operations[0]!.id, goodQty: 100, operatorCode: "ZZNOBODY" },
            {
              operationId: b.job.operations[0]!.id,
              goodQty: 200,
              runHours: 1.5,
              operatorCode: a.operatorCode,
              completeOperation: false,
            },
            { operationId: 999_999_999, goodQty: 1, operatorCode: a.operatorCode },
          ],
        });
        expect(results.map((r) => [r.index, r.booking?.goodQty ?? null])).toEqual([
          [0, 400],
          [1, null],
          [2, 200],
          [3, null],
        ]);
        expect(results[1]!.error).toBe('"ZZNOBODY" is not a known operator');
        expect(results[3]!.error).toBe("operation 999999999 was not found");
        const jobB = yield* b.client.getWorksOrder({ woNo: b.job.woNo });
        expect(jobB.operations[0]).toMatchObject({ bookedQty: 200, runHours: 1.5 });

        // Every rule of a single booking applies: a complete operation takes no more.
        yield* a.client.completeOperation({ operationId: a.job.operations[0]!.id });
        const [refused] = yield* a.client.bookProductionBatch({
          bookings: [
            { operationId: a.job.operations[0]!.id, goodQty: 1, operatorCode: a.operatorCode },
          ],
        });
        expect(refused!.error).toMatch(/is complete/);
      }),
    );

    it.effect("amends a receipt, moving its stock with it", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, job, operatorCode } = yield* stockJob(1000);
        yield* client.bookProduction({
          operationId: job.operations[0]!.id,
          goodQty: 600,
          operatorCode,
          completeOperation: false,
        });
        const receipt = yield* client.bookToStock({
          woNo: job.woNo,
          quantity: 600,
          pallets: [{ quantity: 300 }, { quantity: 300 }],
        });
        const palletQty = () =>
          sql<{ quantity: number }>`
            SELECT quantity::float8 AS quantity FROM pallets
            WHERE source_job_receipt_id = ${receipt.id} ORDER BY id
          `.pipe(Effect.map((rows) => rows.map((r) => r.quantity)));

        // Less: taken off from the first pallet on.
        const down = yield* client.amendJobReceipt({
          receiptId: receipt.id,
          quantity: 250,
          reason: "ZZ miscounted",
        });
        expect(down).toMatchObject({
          amendsId: receipt.id,
          quantity: -350,
          reason: "ZZ miscounted",
        });
        expect(yield* palletQty()).toEqual([0, 250]);
        const afterDown = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(afterDown.bookedToStockQty).toBe(250);
        expect(afterDown.receipts.find((r) => r.id === receipt.id)?.netQuantity).toBe(250);

        // More: onto its last pallet still in stock.
        yield* client.amendJobReceipt({ receiptId: receipt.id, quantity: 400, reason: "ZZ found" });
        expect(yield* palletQty()).toEqual([0, 400]);

        const same = yield* client
          .amendJobReceipt({ receiptId: receipt.id, quantity: 400, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(same._tag).toBe("ValidationFailed");
        // An amended receipt is put right by amending, not by reversing what it first booked.
        const reverse = yield* client
          .reverseJobReceipt({ receiptId: receipt.id, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(reverse).toMatchObject({ _tag: "InvalidState" });
        expect(String((reverse as { message: string }).message)).toMatch(/amend it to 0/);
        // An amendment is not amended itself.
        const ofAmendment = yield* client
          .amendJobReceipt({ receiptId: down.id, quantity: 1, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(ofAmendment._tag).toBe("InvalidState");

        // Despatched or moved-on stock is not taken back: only what its pallets still hold.
        yield* sql`UPDATE pallets SET quantity = 100 WHERE source_job_receipt_id = ${receipt.id}
                   AND quantity = 400`;
        const tooMuch = yield* client
          .amendJobReceipt({ receiptId: receipt.id, quantity: 0, reason: "ZZ" })
          .pipe(Effect.flip);
        expect(tooMuch._tag).toBe("InvalidState");
      }),
    );

    it.effect("works out a what-if plan without saving it, then saves it", () =>
      Effect.gen(function* () {
        const { client, job, machines } = yield* stockJob(1000, 2);
        const [first, second] = job.operations;
        const from = daysFrom(today, 7);
        const to = daysFrom(today, 30);
        yield* client.planOperation({ operationId: first!.id, plannedOn: daysFrom(today, 8) });
        // The planner moves a step off a day the plant is shut (a weekend, a holiday), so the
        // day it was given is not always the day it kept.
        const before = (yield* client.getWorksOrder({ woNo: job.woNo })).operations;
        const firstOn = before[0]!.plannedOn;
        const secondOn = before[1]!.plannedOn;
        const target = daysFrom(today, 14);

        const whatIf = yield* client.planWhatIf({
          from,
          to,
          moves: [
            { operationId: first!.id, plannedOn: target },
            { operationId: second!.id, plannedOn: daysFrom(today, 21) },
          ],
        });
        const planned = whatIf.schedule.operations.filter((o) => o.woNo === job.woNo);
        expect(planned.find((o) => o.operationId === first!.id)?.plannedOn).not.toBe(firstOn);
        expect(planned.find((o) => o.operationId === first!.id)!.plannedOn >= target).toBe(true);
        expect(planned.some((o) => o.operationId === second!.id)).toBe(true);
        expect(whatIf.unplanned.some((u) => u.operationId === second!.id)).toBe(false);
        // The day's load counts it where it would go.
        const load = whatIf.schedule.days.find(
          (d) =>
            d.machineCode === machines[0] &&
            d.day === planned.find((o) => o.operationId === first!.id)!.plannedOn,
        );
        expect(load?.operationCount).toBeGreaterThanOrEqual(1);

        // Nothing was saved.
        const still = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(still.operations[0]!.plannedOn).toBe(firstOn);
        expect(still.operations[1]!.plannedOn).toBe(secondOn);

        // A move the board would refuse is refused here too.
        const refused = yield* client
          .planWhatIf({
            from,
            to,
            moves: [{ operationId: first!.id, plannedOn: target, machineCode: "ZZNONE" }],
          })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");

        // Somebody else moved the step after it was tried: named, and nothing is saved.
        const was = { plannedOn: daysFrom(today, 1), machineCode: machines[0]! };
        const moved = yield* client
          .applyPlanMoves({ moves: [{ operationId: first!.id, plannedOn: target, was }] })
          .pipe(Effect.flip);
        expect(moved._tag).toBe("InvalidState");
        expect(moved.message).toContain(`job ${job.woNo} is now on ${machines[0]}`);
        const unmoved = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(unmoved.operations[0]!.plannedOn).toBe(firstOn);

        const applied = yield* client.applyPlanMoves({
          moves: [
            {
              operationId: first!.id,
              plannedOn: target,
              was: { plannedOn: firstOn, machineCode: machines[0]! },
            },
            { operationId: second!.id, plannedOn: null },
          ],
        });
        expect(applied.moved).toBe(2);
        const saved = yield* client.getWorksOrder({ woNo: job.woNo });
        expect(saved.operations[0]!.plannedOn! >= target).toBe(true);
        expect(saved.operations[1]!.plannedOn).toBeNull();
      }),
    );

    it.effect("lists the arrears and moves them to one day", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const { client, job } = yield* stockJob(1000, 2);
        const [first, second] = job.operations;
        // Planned last week and never done.
        yield* sql`UPDATE job_operations SET planned_on = ${daysFrom(today, -6)}::date
                   WHERE id = ${first!.id}`;
        yield* sql`UPDATE job_operations SET planned_on = ${daysFrom(today, -5)}::date
                   WHERE id = ${second!.id}`;
        const arrears = yield* client.planArrears({ before: today });
        const mine = arrears.filter((o) => o.woNo === job.woNo);
        expect(mine.map((o) => o.operationId)).toEqual([first!.id, second!.id]);

        const early = yield* client
          .rescheduleArrears({ before: today, to: daysFrom(today, -1) })
          .pipe(Effect.flip);
        expect(early._tag).toBe("ValidationFailed");

        const day = daysFrom(today, 3);
        const { moved, undo } = yield* client.rescheduleArrears({
          before: today,
          to: day,
          operationIds: [first!.id, second!.id],
        });
        expect(moved.map((o) => o.operationId).sort()).toEqual([first!.id, second!.id].sort());
        for (const o of moved) expect(o.plannedOn >= day).toBe(true);
        const after = yield* client.planArrears({ before: today });
        expect(after.some((o) => o.woNo === job.woNo)).toBe(false);

        // Undo: both are behind again, on the days they were.
        yield* client.undoPlanMoves({ steps: [undo[0]!, ...undo.slice(1)] });
        const back = yield* client.planArrears({ before: today });
        expect(back.filter((o) => o.woNo === job.woNo).map((o) => o.plannedOn)).toEqual([
          daysFrom(today, -6),
          daysFrom(today, -5),
        ]);
      }),
    );

    it.effect("keeps a machine's alternates, and lets a step move onto one", () =>
      Effect.gen(function* () {
        const est = yield* RpcTest.makeClient(EstimatingRpcs);
        const { client, job, machines } = yield* stockJob(1000);
        const alternate = yield* fixtures.machine();
        const other = yield* fixtures.machine();
        const saved = yield* est.updateMachine({
          code: machines[0]!,
          alternates: [
            { machineCode: alternate, minSheetWidth16ths: inches(10), maxSheetWidth16ths: null },
          ],
        });
        expect(saved.alternates).toEqual([
          { machineCode: alternate, minSheetWidth16ths: inches(10), maxSheetWidth16ths: null },
        ]);
        const self = yield* est
          .updateMachine({
            code: machines[0]!,
            alternates: [
              { machineCode: machines[0]!, minSheetWidth16ths: null, maxSheetWidth16ths: null },
            ],
          })
          .pipe(Effect.flip);
        expect(self._tag).toBe("ValidationFailed");
        const day = daysFrom(today, 9);
        // Not on its planning line, not for its operation, and not kept: refused.
        const refused = yield* client
          .moveOperation({ operationId: job.operations[0]!.id, plannedOn: day, machineCode: other })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("ValidationFailed");
        const moved = yield* client.moveOperation({
          operationId: job.operations[0]!.id,
          plannedOn: day,
          machineCode: alternate,
        });
        expect(moved[0]!.machineCode).toBe(alternate);
      }),
    );

    it.effect("lists the spec's documents marked for the job sheet on it", () =>
      Effect.gen(function* () {
        const specs = yield* RpcTest.makeClient(SpecRpcs);
        const { client, job, spec } = yield* stockJob(1000);
        const artwork = yield* specs.addSpecDocument({
          specNo: spec.specNo,
          reference: "ZZ artwork v2",
          url: "https://example.com/zz-artwork.pdf",
          notes: "Check the colours",
          remindOnJobSheet: true,
        });
        yield* specs.addSpecDocument({ specNo: spec.specNo, reference: "ZZ quote sheet" });
        const badLink = yield* specs
          .addSpecDocument({ specNo: spec.specNo, reference: "ZZ", url: "somewhere" })
          .pipe(Effect.flip);
        expect(badLink._tag).toBe("ValidationFailed");
        expect((yield* specs.listSpecDocuments({ specNo: spec.specNo })).length).toBe(2);

        const sheet = yield* client.getJobSheet({ woNo: job.woNo });
        expect(sheet.documents).toEqual([
          {
            reference: "ZZ artwork v2",
            url: "https://example.com/zz-artwork.pdf",
            notes: "Check the colours",
          },
        ]);

        yield* specs.updateSpecDocument({ id: artwork.id, remindOnJobSheet: false });
        expect((yield* client.getJobSheet({ woNo: job.woNo })).documents).toEqual([]);
        yield* specs.removeSpecDocument({ id: artwork.id });
        expect((yield* specs.listSpecDocuments({ specNo: spec.specNo })).length).toBe(1);
        const gone = yield* specs.removeSpecDocument({ id: artwork.id }).pipe(Effect.flip);
        expect(gone._tag).toBe("NotFound");
        const noSpec = yield* specs.listSpecDocuments({ specNo: zz("NOSPEC") }).pipe(Effect.flip);
        expect(noSpec._tag).toBe("NotFound");
      }),
    );
  },
);
