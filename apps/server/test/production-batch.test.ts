import { expect } from "@effect/vitest";
import { businessDate, jobMisfits, sheetOnMachine, toolingNeeds } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { describe, it as vit } from "vitest";
import { addDays } from "../src/production/Calendar.ts";
import { newStockJob, planStep } from "./records.ts";
import { fixtures, refusedAs, rpc, sql, suite, update, zz } from "./support.ts";

/**
 * Batch production bookings (PCKt033), amending a stock receipt (PCKt003), the planning
 * board's what-if and arrears (PCKt020, PCKt020c), kept alternate machines, non-die-cut trims
 * and tooling limits (WIPm002), and spec documents on the job sheet (PCKt001g, PCKt024).
 */

const today = businessDate();
/** The day so many days from now. */
const inDays = (days: number) => addDays(today, days);
const inches = (n: number) => n * 16;

/** A stock job over fresh machines, due in 30 days, and an operator. */
const stockJob = (quantity = 1000, machines = 1) =>
  Effect.gen(function* () {
    const made = yield* newStockJob({ quantity, dueOn: inDays(30) }, { machines });
    const [first, second] = made.job.operations.map((o) => o.id) as [number, number];
    return { ...made, first, second };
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

suite("batch bookings, receipt amendments, what-if and arrears", (it) => {
  it("books a batch line by line, saying why a refused line was refused", function* () {
    const a = yield* stockJob(1000);
    const b = yield* stockJob(500);
    const { operatorCode } = a;
    const results = yield* rpc.bookProductionBatch({
      bookings: [
        { operationId: a.first, goodQty: 400, operatorCode },
        { operationId: b.first, goodQty: 100, operatorCode: "ZZNOBODY" },
        {
          operationId: b.first,
          goodQty: 200,
          runHours: 1.5,
          operatorCode,
          completeOperation: false,
        },
        { operationId: 999_999_999, goodQty: 1, operatorCode },
      ],
    });
    expect(results).toMatchObject([
      { index: 0, booking: { goodQty: 400 } },
      { index: 1, booking: null, error: '"ZZNOBODY" is not a known operator' },
      { index: 2, booking: { goodQty: 200 } },
      { index: 3, booking: null, error: "operation 999999999 was not found" },
    ]);
    const jobB = yield* b.reload;
    expect(jobB.operations[0]).toMatchObject({ bookedQty: 200, runHours: 1.5 });

    // Every rule of a single booking applies: a complete operation takes no more.
    yield* rpc.completeOperation({ operationId: a.first });
    const [refused] = yield* rpc.bookProductionBatch({
      bookings: [{ operationId: a.first, goodQty: 1, operatorCode }],
    });
    expect(refused!.error).toMatch(/is complete/);
  });

  it("amends a receipt, moving its stock with it", function* () {
    const { woNo, first, operatorCode, reload } = yield* stockJob(1000);
    yield* rpc.bookProduction({
      operationId: first,
      goodQty: 600,
      operatorCode,
      completeOperation: false,
    });
    const { id: receiptId } = yield* rpc.bookToStock({
      woNo,
      quantity: 600,
      pallets: [{ quantity: 300 }, { quantity: 300 }],
    });
    const palletQty = sql<{ quantity: number }>`
      SELECT quantity::float8 AS quantity FROM pallets
      WHERE source_job_receipt_id = ${receiptId} ORDER BY id
    `.pipe(Effect.map((rows) => rows.map((r) => r.quantity)));
    const amend = (quantity: number, reason = "ZZ") =>
      rpc.amendJobReceipt({ receiptId, quantity, reason });

    // Less: taken off from the first pallet on.
    const down = yield* amend(250, "ZZ miscounted");
    expect(down).toMatchObject({ amendsId: receiptId, quantity: -350, reason: "ZZ miscounted" });
    expect(yield* palletQty).toEqual([0, 250]);
    const afterDown = yield* reload;
    expect(afterDown.bookedToStockQty).toBe(250);
    expect(afterDown.receipts.find((r) => r.id === receiptId)?.netQuantity).toBe(250);

    // More: onto its last pallet still in stock.
    yield* amend(400, "ZZ found");
    expect(yield* palletQty).toEqual([0, 400]);

    yield* amend(400).pipe(refusedAs("ValidationFailed"));
    // An amended receipt is put right by amending, not by reversing what it first booked.
    yield* rpc
      .reverseJobReceipt({ receiptId, reason: "ZZ" })
      .pipe(refusedAs("InvalidState", "amend it to 0"));
    // An amendment is not amended itself.
    yield* rpc
      .amendJobReceipt({ receiptId: down.id, quantity: 1, reason: "ZZ" })
      .pipe(refusedAs("InvalidState"));

    // Despatched or moved-on stock is not taken back: only what its pallets still hold.
    const full = { sourceJobReceiptId: receiptId, quantity: 400 };
    yield* update("pallets", full, { quantity: 100 });
    yield* amend(0).pipe(refusedAs("InvalidState"));
  });

  it("works out a what-if plan without saving it, then saves it", function* () {
    const { woNo, m1, first, second, reload } = yield* stockJob(1000, 2);
    const days = Effect.map(reload, (job) => job.operations.map((o) => o.plannedOn));
    const from = inDays(7);
    const to = inDays(30);
    yield* rpc.planOperation({ operationId: first, plannedOn: inDays(8) });
    // The planner moves a step off a day the plant is shut (a weekend, a holiday), so the
    // day it was given is not always the day it kept.
    const before = yield* days;
    const firstOn = before[0]!;
    const target = inDays(14);

    const whatIf = yield* rpc.planWhatIf({
      from,
      to,
      moves: [
        { operationId: first, plannedOn: target },
        { operationId: second, plannedOn: inDays(21) },
      ],
    });
    const planned = whatIf.schedule.operations.filter((o) => o.woNo === woNo);
    const tried = planned.find((o) => o.operationId === first)!.plannedOn;
    expect(tried).not.toBe(firstOn);
    expect(tried >= target).toBe(true);
    expect(planned.some((o) => o.operationId === second)).toBe(true);
    expect(whatIf.unplanned.some((u) => u.operationId === second)).toBe(false);
    // The day's load counts it where it would go.
    const load = whatIf.schedule.days.find((d) => d.machineCode === m1 && d.day === tried);
    expect(load?.operationCount).toBeGreaterThanOrEqual(1);

    // Nothing was saved.
    expect(yield* days).toEqual(before);

    // A move the board would refuse is refused here too.
    yield* rpc
      .planWhatIf({
        from,
        to,
        moves: [{ operationId: first, plannedOn: target, machineCode: "ZZNONE" }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // Somebody else moved the step after it was tried: named, and nothing is saved.
    const was = { plannedOn: inDays(1), machineCode: m1 };
    yield* rpc
      .applyPlanMoves({ moves: [{ operationId: first, plannedOn: target, was }] })
      .pipe(refusedAs("InvalidState", `job ${woNo} is now on ${m1}`));
    expect((yield* days)[0]).toBe(firstOn);

    const applied = yield* rpc.applyPlanMoves({
      moves: [
        {
          operationId: first,
          plannedOn: target,
          was: { plannedOn: firstOn, machineCode: m1 },
        },
        { operationId: second, plannedOn: null },
      ],
    });
    expect(applied.moved).toBe(2);
    const saved = yield* days;
    expect(saved[0]! >= target).toBe(true);
    expect(saved[1]).toBeNull();
  });

  it("lists the arrears and moves them to one day", function* () {
    const { woNo, first, second } = yield* stockJob(1000, 2);
    // Planned last week and never done.
    yield* planStep(first, inDays(-6));
    yield* planStep(second, inDays(-5));
    const mine = Effect.map(rpc.planArrears({ before: today }), (all) =>
      all.filter((o) => o.woNo === woNo),
    );
    expect(yield* mine).toMatchObject([{ operationId: first }, { operationId: second }]);

    yield* rpc
      .rescheduleArrears({ before: today, to: inDays(-1) })
      .pipe(refusedAs("ValidationFailed"));

    const day = inDays(3);
    const { moved, undo } = yield* rpc.rescheduleArrears({
      before: today,
      to: day,
      operationIds: [first, second],
    });
    expect(moved.map((o) => o.operationId).sort()).toEqual([first, second].sort());
    for (const o of moved) expect(o.plannedOn >= day).toBe(true);
    expect(yield* mine).toEqual([]);

    // Undo: both are behind again, on the days they were.
    yield* rpc.undoPlanMoves({ steps: [undo[0]!, ...undo.slice(1)] });
    expect(yield* mine).toMatchObject([{ plannedOn: inDays(-6) }, { plannedOn: inDays(-5) }]);
  });

  it("keeps a machine's alternates, and lets a step move onto one", function* () {
    const { m1, first } = yield* stockJob(1000);
    const alternate = yield* fixtures.machine();
    const other = yield* fixtures.machine();
    const alternates = [
      { machineCode: alternate, minSheetWidth16ths: inches(10), maxSheetWidth16ths: null },
    ];
    const saved = yield* rpc.updateMachine({ code: m1, alternates });
    expect(saved.alternates).toEqual(alternates);
    yield* rpc
      .updateMachine({
        code: m1,
        alternates: [{ machineCode: m1, minSheetWidth16ths: null, maxSheetWidth16ths: null }],
      })
      .pipe(refusedAs("ValidationFailed"));
    const move = { operationId: first, plannedOn: inDays(9) };
    // Not on its planning line, not for its operation, and not kept: refused.
    yield* rpc.moveOperation({ ...move, machineCode: other }).pipe(refusedAs("ValidationFailed"));
    const moved = yield* rpc.moveOperation({ ...move, machineCode: alternate });
    expect(moved[0]!.machineCode).toBe(alternate);
  });

  it("lists the spec's documents marked for the job sheet on it", function* () {
    const { woNo, specNo } = yield* stockJob(1000);
    const artwork = {
      reference: "ZZ artwork v2",
      url: "https://example.com/zz-artwork.pdf",
      notes: "Check the colours",
    };
    const { id } = yield* rpc.addSpecDocument({ specNo, ...artwork, remindOnJobSheet: true });
    yield* rpc.addSpecDocument({ specNo, reference: "ZZ quote sheet" });
    yield* rpc
      .addSpecDocument({ specNo, reference: "ZZ", url: "somewhere" })
      .pipe(refusedAs("ValidationFailed"));
    expect((yield* rpc.listSpecDocuments({ specNo })).length).toBe(2);

    expect((yield* rpc.getJobSheet({ woNo })).documents).toEqual([artwork]);

    yield* rpc.updateSpecDocument({ id, remindOnJobSheet: false });
    expect((yield* rpc.getJobSheet({ woNo })).documents).toEqual([]);
    yield* rpc.removeSpecDocument({ id });
    expect((yield* rpc.listSpecDocuments({ specNo })).length).toBe(1);
    yield* rpc.removeSpecDocument({ id }).pipe(refusedAs("NotFound"));
    yield* rpc.listSpecDocuments({ specNo: zz("NOSPEC") }).pipe(refusedAs("NotFound"));
  });
});
