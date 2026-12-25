import { expect, layer } from "@effect/vitest";
import { businessDate, CloseOutRpcs, ProductionReportRpcs, ProductionRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CloseOutHandlers } from "../src/production/closeOutHandlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { splitPallets } from "../src/production/JobCloseOut.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, rolledBack, testLayer } from "./support.ts";

/**
 * Close-out checks (docs/departures.md, "Close-out checks"): the soft checks on the booking
 * that finishes a job, and reconciling a job, planned against actual, whose save moves board
 * and finished stock in one transaction.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeQty = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ qty: Schema.Number })));

/**
 * An order for 1000 (over/under 0: an exact-quantity line) made on a job of 1000 over two
 * machines, from a stock sheet that gives 2 up, so the job needs 500 sheets. The sheet and a
 * same-size sheet of another grade each have 2000 in stock, at 3.22 and 2.50 a sheet.
 */
const newJob = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ledger = yield* StockLedger;
  const jobs = yield* RpcTest.makeClient(ProductionRpcs);
  const closeOuts = yield* RpcTest.makeClient(CloseOutRpcs);
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const board = yield* fixtures.boardPart();
  const other = yield* fixtures.boardPart();
  yield* sql`
    UPDATE spec_versions
    SET stock_board_part_id = ${board.partId}, number_out_deckle = 2, number_out_chop = 1,
        pallet_qty = 500
    WHERE id = ${spec.specVersionId}
  `;
  yield* ledger.receive({
    type: "adjustment",
    partId: board.partId,
    quantity: 2000,
    unitCost: 3.22,
    reference: "ZZ test board",
  });
  yield* ledger.receive({
    type: "adjustment",
    partId: other.partId,
    quantity: 2000,
    unitCost: 2.5,
    reference: "ZZ test board",
  });
  const orderNo = yield* (yield* Sequences).next("sales_order");
  yield* sql`
    INSERT INTO sales_orders (order_no, customer_code, customer_po)
    VALUES (${orderNo}, ${customerCode}, 'ZZPO-CLOSE')
  `;
  const [line] = yield* sql`
    INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                   price_unit_code, cost_price, due_on, exact_qty)
    VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 1.5, 'EAC', 0.5,
            '2033-03-03'::date, true)
    RETURNING id
  `.pipe(Effect.flatMap(decodeIds));
  const woNo = orderNo * 100 + 1;
  yield* sql`
    INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
    VALUES (${woNo}, ${line!.id}, ${partId}, 1000, '2033-03-03')
  `;
  yield* sql`
    INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
    VALUES (${woNo}, 20, ${m1}, 1000), (${woNo}, 30, ${m2}, 1000)
  `;
  const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
  const job = yield* jobs.getWorksOrder({ woNo });
  const last = job.operations.find((o) => o.seq === 30)!;
  /** Stock of a part on all its pallets. */
  const stock = (id: number) =>
    sql`SELECT coalesce(sum(quantity), 0)::float8 AS qty FROM pallets WHERE part_id = ${id}`.pipe(
      Effect.flatMap(decodeQty),
      Effect.map((rows) => rows[0]!.qty),
    );
  const issue = (quantity: number, part = board.partId) =>
    jobs.issueMaterial({
      woNo,
      partId: part,
      quantity,
      ...(part === board.partId ? {} : { substitute: true }),
    });
  const bookLast = (goodQty: number, scrapQty = 0) =>
    jobs.bookProduction({
      operationId: last.id,
      goodQty,
      scrapQty,
      operatorCode,
      completeOperation: false,
    });
  return { sql, jobs, closeOuts, woNo, partId, board, other, stock, issue, bookLast, last };
}).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(ProductionHandlers, CloseOutHandlers, ProductionReportHandlers)))(
  "close-out checks",
  (it) => {
    it.effect("reads what a job's checks need", () =>
      Effect.gen(function* () {
        const { closeOuts, woNo, board, issue, bookLast } = yield* newJob;
        yield* issue(480);
        yield* bookLast(900, 20);
        const facts = yield* closeOuts.jobCheckFacts({ woNo });
        expect(facts).toMatchObject({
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
        });
        expect(facts.boards.map((b) => [b.partId, b.sheets, b.numberUp, b.own])).toEqual([
          [board.partId, 480, 2, true],
        ]);
      }),
    );

    it.effect("warns on the booking that finishes the job and keeps the reason", () =>
      rolledBack(
        Effect.gen(function* () {
          const { sql, jobs, woNo, issue, bookLast } = yield* newJob;
          yield* sql`UPDATE company_settings SET yield_tolerance_pct = 3`;
          yield* issue(500);
          yield* bookLast(900, 10);
          // 500 sheets x 2 up = 1000 expected; 900 + 10 scrap leaves 90 (9%) unaccounted for.
          const refused = yield* jobs
            .bookToStock({
              woNo,
              quantity: 900,
              pallets: [{ quantity: 500 }, { quantity: 400 }],
              final: true,
            })
            .pipe(Effect.flip);
          expect(refused._tag).toBe("ValidationFailed");
          const message = "message" in refused ? refused.message : "";
          expect(message).toContain(
            "500 sheets × 2 up = 1,000 expected, booking 900 + 10 scrap: 90 unaccounted for.",
          );
          expect(message).toContain("short of the 1,000 ordered");
          expect(message).toContain("last-off hasn't been checked");
          expect(message).toContain("No photo of the last-off");
          // Nothing went into stock.
          expect((yield* jobs.getWorksOrder({ woNo })).bookedToStockQty).toBe(0);

          const receipt = yield* jobs.bookToStock({
            woNo,
            quantity: 900,
            pallets: [{ quantity: 500 }, { quantity: 400 }],
            final: true,
            lastOffInitials: "zz",
            reason: "ZZ damaged at the stacker",
          });
          expect(receipt.reason).toBe("ZZ damaged at the stacker");
          const [kept] = yield* sql<{
            finalBooking: boolean;
            lastOff: string;
            warnings: string;
          }>`
          SELECT final_booking AS "finalBooking", last_off_initials AS "lastOff",
                 check_warnings AS warnings
          FROM job_receipts WHERE id = ${receipt.id}
        `;
          expect(kept).toMatchObject({ finalBooking: true, lastOff: "ZZ" });
          expect(kept!.warnings).toContain("90 unaccounted for");
          // The override is on the job's History with the receipt.
          const [history] = yield* sql<{ changes: Record<string, [unknown, unknown]> }>`
          SELECT changes FROM change_history
          WHERE root_table = 'works_orders' AND root_id = ${String(woNo)}
            AND table_name = 'job_receipts' AND record_id = ${String(receipt.id)}
        `;
          expect(history!.changes.reason?.[1]).toBe("ZZ damaged at the stacker");
        }),
      ),
    );

    it.effect("checks every booking against the order and the packing, not only the last", () =>
      Effect.gen(function* () {
        const { jobs, woNo, issue, bookLast } = yield* newJob;
        yield* issue(500);
        yield* bookLast(1000);
        // Two pallets of 600 and 400 where the item packs 500 a pallet.
        const refused = yield* jobs
          .bookToStock({
            woNo,
            quantity: 1000,
            pallets: [{ quantity: 600 }, { quantity: 400 }],
            final: false,
          })
          .pipe(Effect.flip);
        expect("message" in refused ? refused.message : "").toContain(
          "1 pallet holds more than the item's 500",
        );
        // Packed as the item says, and not the last: nothing to check.
        const receipt = yield* jobs.bookToStock({
          woNo,
          quantity: 500,
          pallets: [{ quantity: 500 }],
          final: false,
        });
        expect(receipt.quantity).toBe(500);
        // Over the order: refused without a reason.
        const over = yield* jobs
          .bookToStock({
            woNo,
            quantity: 600,
            pallets: [{ quantity: 500 }, { quantity: 100 }],
            final: false,
          })
          .pipe(Effect.flip);
        expect("message" in over ? over.message : "").toContain(
          "1,100 in stock is over the 1,000 ordered",
        );
      }),
    );

    it.effect("issues the extra board a job used and books what was made on paper", () =>
      Effect.gen(function* () {
        const { jobs, closeOuts, woNo, partId, board, stock, issue } = yield* newJob;
        // 450 issued on the tablet; the floor really used 500 and booked the rest on paper.
        yield* issue(450);
        const input = {
          woNo,
          boardPartId: board.partId,
          sheets: 500,
          goodQty: 990,
          scrapQty: 10,
          pallets: 2,
          lastOffInitials: "ZZ",
          reason: "ZZ new item: photo to follow",
        };
        // Nothing was booked on the last step, so the booking needs who ran it.
        const unnamed = yield* closeOuts.closeOutJob(input).pipe(Effect.flip);
        expect("message" in unnamed ? unnamed.message : "").toContain("say who ran it");
        expect(yield* stock(board.partId)).toBe(1550);
        const closeOut = yield* closeOuts.closeOutJob({ ...input, operatorCode: "ZZOP1" });
        expect(closeOut).toMatchObject({
          issuedSheets: 450,
          actualSheets: 500,
          expectedGood: 1000,
          unaccounted: 0,
          variancePct: 0,
          bookedGood: 0,
          actualGood: 990,
          boardSwitched: false,
        });
        expect(yield* stock(board.partId)).toBe(1500);
        expect(yield* stock(partId)).toBe(990);
        const job = yield* jobs.getWorksOrder({ woNo });
        expect(job.boardIssuedQty).toBe(500);
        expect(job.bookedToStockQty).toBe(990);
        // The machine is booked with what was made and scrapped.
        expect(job.madeQty).toBe(990);
        expect(job.operations.find((o) => o.seq === 30)!.scrappedQty).toBe(10);
        // The job is costed with the board it used.
        expect(job.costs!.material).toBe(1610);
        expect(job.pallets.map((p) => p.quantity)).toEqual([500, 490]);
      }),
    );

    it.effect("returns unused sheets to stock", () =>
      Effect.gen(function* () {
        const { jobs, closeOuts, woNo, board, stock, issue, bookLast } = yield* newJob;
        yield* issue(300);
        yield* issue(250);
        yield* bookLast(1000);
        yield* jobs.bookToStock({
          woNo,
          quantity: 1000,
          pallets: [{ quantity: 500 }, { quantity: 500 }],
        });
        yield* closeOuts.closeOutJob({
          woNo,
          boardPartId: board.partId,
          sheets: 500,
          goodQty: 1000,
          scrapQty: 0,
          pallets: 2,
          lastOffInitials: "ZZ",
          reason: "ZZ photo on the item",
        });
        expect(yield* stock(board.partId)).toBe(1500);
        const job = yield* jobs.getWorksOrder({ woNo });
        expect(job.boardIssuedQty).toBe(500);
        expect(job.costs!.material).toBe(1610);
        // The return came off the latest issue.
        const returns = job.materialIssues.filter((i) => i.reversalOf !== null);
        expect(returns.map((r) => r.quantity)).toEqual([-50]);
      }),
    );

    it.effect("switches the board: returns the planned board and issues the one run", () =>
      Effect.gen(function* () {
        const { sql, jobs, closeOuts, woNo, board, other, stock, issue, bookLast } = yield* newJob;
        yield* issue(500);
        yield* bookLast(1000);
        const input = {
          woNo,
          boardPartId: other.partId,
          sheets: 500,
          goodQty: 1000,
          scrapQty: 0,
          pallets: 2,
          lastOffInitials: "ZZ",
        };
        // A switch needs a reason; refused, nothing moves.
        const refused = yield* closeOuts.closeOutJob(input).pipe(Effect.flip);
        expect("message" in refused ? refused.message : "").toContain("not the job's own");
        expect(yield* stock(board.partId)).toBe(1500);

        const saved = yield* closeOuts.closeOutJob({
          ...input,
          reason: "ZZ last-minute switch: same size, other grade",
        });
        expect(saved).toMatchObject({ boardSwitched: true, actualNumberUp: 2, expectedGood: 1000 });
        expect(yield* stock(board.partId)).toBe(2000);
        expect(yield* stock(other.partId)).toBe(1500);
        const job = yield* jobs.getWorksOrder({ woNo });
        const live = job.materialIssues.filter((i) => i.reversalOf === null && i.returnableQty > 0);
        expect(live.map((i) => [i.partId, i.quantity, i.substitute])).toEqual([
          [other.partId, 500, true],
        ]);
        // Costed with the board run: 500 at 2.50.
        expect(job.costs!.material).toBe(1250);
        expect(job.bookedToStockQty).toBe(1000);
        // The reconciliation is on the job's History.
        const [history] = yield* sql<{ changes: Record<string, [unknown, unknown]> }>`
        SELECT changes FROM change_history
        WHERE root_table = 'works_orders' AND root_id = ${String(woNo)}
          AND table_name = 'job_close_outs'
      `;
        expect(history!.changes.reason?.[1]).toBe("ZZ last-minute switch: same size, other grade");
        expect(history!.changes.board_switched?.[1]).toBe(true);
        const listed = yield* closeOuts.listJobCloseOuts({ woNo });
        expect(listed.map((c) => c.id)).toEqual([saved.id]);
        expect(listed[0]!.warnings.join(" ")).toContain("not the job's own");
      }),
    );

    it.effect("corrects the finished goods' count up and down", () =>
      Effect.gen(function* () {
        const { jobs, closeOuts, woNo, partId, board, stock, issue, bookLast } = yield* newJob;
        yield* issue(500);
        yield* bookLast(1000);
        yield* jobs.bookToStock({
          woNo,
          quantity: 1000,
          pallets: [{ quantity: 500 }, { quantity: 500 }],
        });
        const base = {
          woNo,
          boardPartId: board.partId,
          sheets: 500,
          pallets: 2,
          lastOffInitials: "ZZ",
        };
        // Counted 40 short: 960 good, 40 damaged.
        yield* closeOuts.closeOutJob({ ...base, goodQty: 960, scrapQty: 40, reason: "ZZ recount" });
        expect(yield* stock(partId)).toBe(960);
        const down = yield* jobs.getWorksOrder({ woNo });
        expect(down.bookedToStockQty).toBe(960);
        expect(down.receipts.filter((r) => r.amendsId !== null).map((r) => r.quantity)).toEqual([
          -40,
        ]);
        // Then 10 more found: the receipt is amended up.
        yield* closeOuts.closeOutJob({ ...base, goodQty: 970, scrapQty: 30, reason: "ZZ recount" });
        expect(yield* stock(partId)).toBe(970);
        expect(
          (yield* jobs.getWorksOrder({ woNo })).operations.find((o) => o.seq === 30)!.scrappedQty,
        ).toBe(30);
      }),
    );

    it.effect("lowers the count only by what has not shipped, and changes nothing otherwise", () =>
      Effect.gen(function* () {
        const { jobs, closeOuts, woNo, partId, board, stock, issue, bookLast } = yield* newJob;
        const ledger = yield* StockLedger;
        yield* issue(500);
        yield* bookLast(1000);
        const receipt = yield* jobs.bookToStock({
          woNo,
          quantity: 1000,
          pallets: [{ quantity: 500 }, { quantity: 500 }],
        });
        // The first pallet has shipped.
        yield* ledger.take({
          type: "despatch_issue",
          palletId: receipt.palletIds[0]!,
          quantity: 500,
          reference: "ZZ despatch",
        });
        const base = { woNo, boardPartId: board.partId, pallets: 2, lastOffInitials: "ZZ" };
        // Down by 600 with 20 sheets returned: only 500 is still here, so all of it is refused.
        const refused = yield* closeOuts
          .closeOutJob({ ...base, sheets: 480, goodQty: 400, scrapQty: 0, reason: "ZZ recount" })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
        expect("message" in refused ? refused.message : "").toContain(
          "the count can come down by at most 500",
        );
        expect(yield* stock(board.partId)).toBe(1500);
        expect(yield* stock(partId)).toBe(500);
        expect(yield* closeOuts.listJobCloseOuts({ woNo })).toEqual([]);

        // Down by 100: it comes off the pallet still in stock.
        yield* closeOuts.closeOutJob({
          ...base,
          sheets: 500,
          goodQty: 900,
          scrapQty: 100,
          reason: "ZZ recount",
        });
        expect(yield* stock(partId)).toBe(400);
        expect((yield* jobs.getWorksOrder({ woNo })).bookedToStockQty).toBe(900);
      }),
    );

    it.effect("counts the pallets of a booking undone and booked again once", () =>
      Effect.gen(function* () {
        const { jobs, closeOuts, woNo, issue, bookLast } = yield* newJob;
        yield* issue(500);
        yield* bookLast(1000);
        const book = jobs.bookToStock({
          woNo,
          quantity: 1000,
          pallets: [{ quantity: 500 }, { quantity: 500 }],
        });
        const receipt = yield* book;
        yield* jobs.reverseJobReceipt({ receiptId: receipt.id, reason: "ZZ wrong job" });
        yield* book;
        expect(yield* closeOuts.jobCheckFacts({ woNo })).toMatchObject({
          bookedToStockQty: 1000,
          palletsBooked: 2,
        });
      }),
    );

    it.effect("costs hand-made boxes it adds with the crew that made the rest", () =>
      Effect.gen(function* () {
        const { sql, jobs, closeOuts, woNo, board, issue, last } = yield* newJob;
        const reports = yield* RpcTest.makeClient(ProductionReportRpcs);
        yield* sql`
        UPDATE machines SET capabilities = '{hand_work}', labour_rate = 25
        WHERE code = ${last.machineCode}
      `;
        yield* sql`
        UPDATE job_operations SET run_speed = 100, setup_minutes = 0 WHERE id = ${last.id}
      `;
        yield* issue(500);
        const booking = yield* jobs.bookProduction({
          operationId: last.id,
          goodQty: 800,
          crewSize: 2,
          operatorCode: "ZZOP1",
        });
        const labour = jobs.getWorksOrder({ woNo }).pipe(Effect.map((j) => j.costs?.labour));
        // 2 people x 800 / 100 an hour x $25.
        expect(yield* labour).toBe(400);
        yield* jobs.correctBooking({ bookingId: booking.id, goodQty: 100 });
        expect(yield* labour).toBe(450);
        yield* closeOuts.closeOutJob({
          woNo,
          boardPartId: board.partId,
          sheets: 500,
          goodQty: 1000,
          scrapQty: 0,
          pallets: 2,
          lastOffInitials: "ZZ",
          reason: "ZZ recount",
        });
        expect(yield* labour).toBe(500);
        const valued = yield* reports.productionValuation({
          from: businessDate(),
          to: businessDate(),
          machineCode: last.machineCode,
        });
        expect(valued.map((l) => [l.goodQty, l.labourValue])).toEqual([[1000, 500]]);
      }),
    );

    it.effect("splits stock it books over the pallets counted", () =>
      Effect.sync(() => {
        expect(splitPallets(990, 3, 500)).toEqual([330, 330, 330]);
        expect(splitPallets(1001, 2, 0)).toEqual([501, 500]);
        expect(splitPallets(5, 0, 0)).toEqual([5]);
      }),
    );
  },
);
