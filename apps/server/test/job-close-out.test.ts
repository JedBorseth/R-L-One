import { expect } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { splitPallets } from "../src/production/JobCloseOut.ts";
import { StockLedger } from "../src/shared/index.ts";
import { boardPallet, newOrderJob, stockOf } from "./records.ts";
import { refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * Close-out checks (docs/departures.md, "Close-out checks"): the soft checks on the booking
 * that finishes a job, and reconciling a job, planned against actual, whose save moves board
 * and finished stock in one transaction.
 */

/**
 * An order for 1000 (over/under 0: an exact-quantity line) made on a job of 1000 over two
 * machines, from a stock sheet that gives 2 up, so the job needs 500 sheets. The sheet and a
 * same-size sheet of another grade each have 2000 in stock, at 3.22 and 2.50 a sheet.
 */
const newJob = Effect.gen(function* () {
  const board = yield* boardPallet(2000);
  const other = yield* boardPallet(2000, { unitCost: 2.5 });
  const version = {
    stockBoardPartId: board.partId,
    numberOutDeckle: 2,
    numberOutChop: 1,
    palletQty: 500,
  };
  const job = yield* newOrderJob({ price: 1.5, exactQty: true }, { version });
  const { woNo, partId, m2, operatorCode, op, reload } = job;
  const issue = (quantity: number, part = board.partId) =>
    rpc.issueMaterial({
      woNo,
      partId: part,
      quantity,
      ...(part === board.partId ? {} : { substitute: true }),
    });
  const bookLast = (goodQty: number, scrapQty = 0) =>
    rpc.bookProduction({
      operationId: op(m2),
      goodQty,
      scrapQty,
      operatorCode,
      completeOperation: false,
    });
  /** Books all 1,000 into stock, on two pallets. */
  const bookAll = rpc.bookToStock({
    woNo,
    quantity: 1000,
    pallets: [{ quantity: 500 }, { quantity: 500 }],
  });
  /** Closes it out on two pallets: 500 sheets of its own board made 1,000, unless `more` says otherwise. */
  const closeOut = (more: Partial<Parameters<typeof rpc.closeOutJob>[0]>) =>
    rpc.closeOutJob({
      woNo,
      boardPartId: board.partId,
      sheets: 500,
      goodQty: 1000,
      scrapQty: 0,
      pallets: 2,
      lastOffInitials: "ZZ",
      ...more,
    });
  return { ...job, partId, board, other, issue, bookLast, bookAll, closeOut, reload };
});

/** What the job's History says was saved with a row of this table. */
const historyOf = (woNo: number, table: string) =>
  sql<{ recordId: string; changes: Record<string, [unknown, unknown]> }>`
    SELECT record_id AS "recordId", changes FROM change_history
    WHERE root_table = 'works_orders' AND root_id = ${String(woNo)} AND table_name = ${table}
  `;

suite("close-out checks", (it) => {
  it("reads what a job's checks need", function* () {
    const { woNo, board, issue, bookLast } = yield* newJob;
    yield* issue(480);
    yield* bookLast(900, 20);
    expect(yield* rpc.jobCheckFacts({ woNo })).toMatchObject({
      orderQty: 1000,
      overUnderPct: 0,
      needsBoard: true,
      plannedBoardPartId: board.partId,
      plannedSheets: 500,
      plannedNumberUp: 2,
      piecesPerBox: 1,
      madeQty: 900,
      scrapQty: 20,
      bookedToStockQty: 0,
      palletQty: 500,
      newItem: true,
      photoOnFile: false,
      lastOffInitials: "",
      boards: [{ partId: board.partId, sheets: 480, numberUp: 2, own: true }],
    });
  });

  it.rolledBack("warns on the booking that finishes the job and keeps the reason", function* () {
    const { woNo, issue, bookLast, reload } = yield* newJob;
    yield* sql`UPDATE company_settings SET yield_tolerance_pct = 3`;
    yield* issue(500);
    yield* bookLast(900, 10);
    const last = {
      woNo,
      quantity: 900,
      pallets: [{ quantity: 500 }, { quantity: 400 }],
      final: true,
    };
    // 500 sheets x 2 up = 1000 expected; 900 + 10 scrap leaves 90 (9%) unaccounted for.
    const { message } = yield* rpc
      .bookToStock(last)
      .pipe(
        refusedAs(
          "ValidationFailed",
          "500 sheets × 2 up = 1,000 expected, booking 900 + 10 scrap: 90 unaccounted for.",
        ),
      );
    expect(message).toContain("short of the 1,000 ordered");
    expect(message).toContain("last-off hasn't been checked");
    expect(message).toContain("No photo of the last-off");
    // Nothing went into stock.
    expect((yield* reload).bookedToStockQty).toBe(0);

    const receipt = yield* rpc.bookToStock({
      ...last,
      lastOffInitials: "zz",
      reason: "ZZ damaged at the stacker",
    });
    expect(receipt.reason).toBe("ZZ damaged at the stacker");
    const kept = yield* sql`
      SELECT final_booking, last_off_initials, check_warnings
      FROM job_receipts WHERE id = ${receipt.id}
    `;
    expect(kept).toMatchObject([
      {
        final_booking: true,
        last_off_initials: "ZZ",
        check_warnings: expect.stringContaining("90 unaccounted for"),
      },
    ]);
    // The override is on the job's History with the receipt.
    const history = (yield* historyOf(woNo, "job_receipts")).find(
      (h) => h.recordId === String(receipt.id),
    );
    expect(history!.changes.reason?.[1]).toBe("ZZ damaged at the stacker");
  });

  it("checks every booking against the order and the packing, not only the last", function* () {
    const { woNo, issue, bookLast } = yield* newJob;
    yield* issue(500);
    yield* bookLast(1000);
    // Two pallets of 600 and 400 where the item packs 500 a pallet.
    yield* rpc
      .bookToStock({
        woNo,
        quantity: 1000,
        pallets: [{ quantity: 600 }, { quantity: 400 }],
        final: false,
      })
      .pipe(refusedAs("ValidationFailed", "1 pallet holds more than the item's 500"));
    // Packed as the item says, and not the last: nothing to check.
    const receipt = yield* rpc.bookToStock({
      woNo,
      quantity: 500,
      pallets: [{ quantity: 500 }],
      final: false,
    });
    expect(receipt.quantity).toBe(500);
    // Over the order: refused without a reason.
    yield* rpc
      .bookToStock({
        woNo,
        quantity: 600,
        pallets: [{ quantity: 500 }, { quantity: 100 }],
        final: false,
      })
      .pipe(refusedAs("ValidationFailed", "1,100 in stock is over the 1,000 ordered"));
  });

  it("issues the extra board a job used and books what was made on paper", function* () {
    const { partId, m2, board, operatorCode, issue, closeOut, reload } = yield* newJob;
    // 450 issued on the tablet; the floor really used 500 and booked the rest on paper.
    yield* issue(450);
    const onPaper = { goodQty: 990, scrapQty: 10, reason: "ZZ new item: photo to follow" };
    // Nothing was booked on the last step, so the booking needs who ran it.
    yield* closeOut(onPaper).pipe(refusedAs("ValidationFailed", "say who ran it"));
    expect(yield* stockOf(board.partId)).toBe(1550);
    expect(yield* closeOut({ ...onPaper, operatorCode })).toMatchObject({
      issuedSheets: 450,
      actualSheets: 500,
      expectedGood: 1000,
      unaccounted: 0,
      variancePct: 0,
      bookedGood: 0,
      actualGood: 990,
      boardSwitched: false,
    });
    expect(yield* stockOf(board.partId)).toBe(1500);
    expect(yield* stockOf(partId)).toBe(990);
    expect(yield* reload).toMatchObject({
      boardIssuedQty: 500,
      bookedToStockQty: 990,
      // The machine is booked with what was made and scrapped.
      madeQty: 990,
      operations: [{}, { machineCode: m2, scrappedQty: 10 }],
      // The job is costed with the board it used.
      costs: { material: 1610 },
      pallets: [{ quantity: 500 }, { quantity: 490 }],
    });
  });

  it("returns unused sheets to stock", function* () {
    const { board, issue, bookLast, bookAll, closeOut, reload } = yield* newJob;
    yield* issue(300);
    yield* issue(250);
    yield* bookLast(1000);
    yield* bookAll;
    yield* closeOut({ sheets: 500, reason: "ZZ photo on the item" });
    expect(yield* stockOf(board.partId)).toBe(1500);
    const job = yield* reload;
    expect(job.boardIssuedQty).toBe(500);
    expect(job.costs!.material).toBe(1610);
    // The return came off the latest issue.
    const returns = job.materialIssues.filter((i) => i.reversalOf !== null);
    expect(returns.map((r) => r.quantity)).toEqual([-50]);
  });

  it("switches the board: returns the planned board and issues the one run", function* () {
    const { woNo, board, other, issue, bookLast, closeOut, reload } = yield* newJob;
    yield* issue(500);
    yield* bookLast(1000);
    // A switch needs a reason; refused, nothing moves.
    const boardPartId = other.partId;
    yield* closeOut({ boardPartId }).pipe(refusedAs("ValidationFailed", "not the job's own"));
    expect(yield* stockOf(board.partId)).toBe(1500);

    const reason = "ZZ last-minute switch: same size, other grade";
    const saved = yield* closeOut({ boardPartId, reason });
    expect(saved).toMatchObject({ boardSwitched: true, actualNumberUp: 2, expectedGood: 1000 });
    expect(yield* stockOf(board.partId)).toBe(2000);
    expect(yield* stockOf(other.partId)).toBe(1500);
    const job = yield* reload;
    const live = job.materialIssues.filter((i) => i.reversalOf === null && i.returnableQty > 0);
    expect(live).toMatchObject([{ partId: other.partId, quantity: 500, substitute: true }]);
    // Costed with the board run: 500 at 2.50.
    expect(job.costs!.material).toBe(1250);
    expect(job.bookedToStockQty).toBe(1000);
    // The reconciliation is on the job's History.
    const [history] = yield* historyOf(woNo, "job_close_outs");
    expect(history!.changes.reason?.[1]).toBe(reason);
    expect(history!.changes.board_switched?.[1]).toBe(true);
    const listed = yield* rpc.listJobCloseOuts({ woNo });
    expect(listed.map((c) => c.id)).toEqual([saved.id]);
    expect(listed[0]!.warnings.join(" ")).toContain("not the job's own");
  });

  it("corrects the finished goods' count up and down", function* () {
    const { partId, m2, issue, bookLast, bookAll, closeOut, reload } = yield* newJob;
    yield* issue(500);
    yield* bookLast(1000);
    yield* bookAll;
    // Counted 40 short: 960 good, 40 damaged.
    yield* closeOut({ goodQty: 960, scrapQty: 40, reason: "ZZ recount" });
    expect(yield* stockOf(partId)).toBe(960);
    const down = yield* reload;
    expect(down.bookedToStockQty).toBe(960);
    expect(down.receipts.filter((r) => r.amendsId !== null).map((r) => r.quantity)).toEqual([-40]);
    // Then 10 more found: the receipt is amended up.
    yield* closeOut({ goodQty: 970, scrapQty: 30, reason: "ZZ recount" });
    expect(yield* stockOf(partId)).toBe(970);
    expect((yield* reload).operations).toMatchObject([{}, { machineCode: m2, scrappedQty: 30 }]);
  });

  it("lowers the count only by what has not shipped, and changes nothing otherwise", function* () {
    const { woNo, partId, board, issue, bookLast, bookAll, closeOut, reload } = yield* newJob;
    const ledger = yield* StockLedger;
    yield* issue(500);
    yield* bookLast(1000);
    const receipt = yield* bookAll;
    // The first pallet has shipped.
    yield* ledger.take({
      type: "despatch_issue",
      palletId: receipt.palletIds[0]!,
      quantity: 500,
      reference: "ZZ despatch",
    });
    // Down by 600 with 20 sheets returned: only 500 is still here, so all of it is refused.
    yield* closeOut({ sheets: 480, goodQty: 400, reason: "ZZ recount" }).pipe(
      refusedAs("InvalidState", "the count can come down by at most 500"),
    );
    expect(yield* stockOf(board.partId)).toBe(1500);
    expect(yield* stockOf(partId)).toBe(500);
    expect(yield* rpc.listJobCloseOuts({ woNo })).toEqual([]);

    // Down by 100: it comes off the pallet still in stock.
    yield* closeOut({ goodQty: 900, scrapQty: 100, reason: "ZZ recount" });
    expect(yield* stockOf(partId)).toBe(400);
    expect((yield* reload).bookedToStockQty).toBe(900);
  });

  it("counts the pallets of a booking undone and booked again once", function* () {
    const { woNo, issue, bookLast, bookAll } = yield* newJob;
    yield* issue(500);
    yield* bookLast(1000);
    const receipt = yield* bookAll;
    yield* rpc.reverseJobReceipt({ receiptId: receipt.id, reason: "ZZ wrong job" });
    yield* bookAll;
    expect(yield* rpc.jobCheckFacts({ woNo })).toMatchObject({
      bookedToStockQty: 1000,
      palletsBooked: 2,
    });
  });

  it("costs hand-made boxes it adds with the crew that made the rest", function* () {
    const { m2, op, operatorCode, issue, closeOut, reload } = yield* newJob;
    yield* update("machines", { code: m2 }, { capabilities: ["hand_work"], labourRate: 25 });
    yield* update("job_operations", { id: op(m2) }, { runSpeed: 100, setupMinutes: 0 });
    yield* issue(500);
    const booking = yield* rpc.bookProduction({
      operationId: op(m2),
      goodQty: 800,
      crewSize: 2,
      operatorCode,
    });
    const labour = Effect.map(reload, (job) => job.costs?.labour);
    // 2 people x 800 / 100 an hour x $25.
    expect(yield* labour).toBe(400);
    yield* rpc.correctBooking({ bookingId: booking.id, goodQty: 100 });
    expect(yield* labour).toBe(450);
    yield* closeOut({ goodQty: 1000, reason: "ZZ recount" });
    expect(yield* labour).toBe(500);
    const valued = yield* rpc.productionValuation({
      from: businessDate(),
      to: businessDate(),
      machineCode: m2,
    });
    expect(valued).toMatchObject([{ goodQty: 1000, labourValue: 500 }]);
  });

  it.effect("splits stock it books over the pallets counted", () =>
    Effect.sync(() => {
      expect(splitPallets(990, 3, 500)).toEqual([330, 330, 330]);
      expect(splitPallets(1001, 2, 0)).toEqual([501, 500]);
      expect(splitPallets(5, 0, 0)).toEqual([5]);
    }),
  );
});
