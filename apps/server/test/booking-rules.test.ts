import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { StockLedger } from "../src/shared/index.ts";
import {
  boardIntoStock,
  boardPallet,
  callOff,
  intoStock,
  newOrderJob,
  newStockJob,
} from "./records.ts";
import { fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * The booking rules from the owner's go-live questionnaire (2026-12-14): downtime and waste
 * reasons (P4), an operator on every booking (P5), damaged/short sheets and substitute board
 * on issue (P7), no booking before board is issued and the last operation completing the
 * job (P8), and the order line closing when a job completes with stock on hand (P11).
 */

/** A stock job whose item names the stock sheet it is made of. */
const jobNeedingBoard = Effect.gen(function* () {
  const board = yield* fixtures.boardPart();
  const job = yield* newStockJob({}, { version: { stockBoardPartId: board.partId } });
  return { ...job, board };
});

const lockPallet = (palletId: number) => StockLedger.use((ledger) => ledger.lockPallet(palletId));

suite("booking rules", (it) => {
  it("seeds the owner's downtime and waste reasons as editable codes", function* () {
    const downtime = yield* rpc.listReferenceCodes({ kind: "downtime_reason" });
    expect(downtime.slice(0, 3).map((c) => c.description)).toEqual([
      "Waiting for forklift",
      "Machine issues",
      "Other",
    ]);
    const waste = yield* rpc.listReferenceCodes({ kind: "waste_reason" });
    expect(waste.slice(0, 4).map((c) => c.description)).toEqual([
      "Damaged by supplier",
      "Damaged by R&L",
      "Set-up",
      "Other",
    ]);
  });

  it("names the operator and takes optional downtime and waste reasons", function* () {
    const { op, m1, operatorCode } = yield* newStockJob();
    const book = (more: Partial<Parameters<typeof rpc.bookProduction>[0]>) =>
      rpc.bookProduction({ operationId: op(m1), goodQty: 10, operatorCode, ...more });
    yield* book({ operatorCode: "ZZNOBODY" }).pipe(
      refusedAs("UnknownReference", { field: "operatorCode" }),
    );

    // Reasons are not always needed.
    const plain = yield* book({ scrapQty: 2, downHours: 0.5 });
    expect(plain).toMatchObject({ downtimeReasonCode: null, wasteReasonCode: null });

    const reasons = { downtimeReasonCode: "FORKLIFT", wasteReasonCode: "SUPPLIER" };
    expect(yield* book({ scrapQty: 3, downHours: 0.25, ...reasons })).toMatchObject(reasons);

    yield* book({ downtimeReasonCode: "MACHINE" }).pipe(refusedAs("ValidationFailed"));
    yield* book({ wasteReasonCode: "SETUP" }).pipe(refusedAs("ValidationFailed"));
    yield* book({ scrapQty: 1, wasteReasonCode: "FORKLIFT" }).pipe(
      refusedAs("UnknownReference", { field: "wasteReasonCode" }),
    );

    // The database refuses a new booking with no operator; corrections carry none.
    const client = yield* SqlClient.SqlClient;
    yield* client`
      INSERT INTO production_bookings (job_operation_id, good_qty) VALUES (${op(m1)}, 1)
    `.pipe(refusedAs("SqlError"));
    const correction = yield* rpc.correctBooking({ bookingId: plain.id, goodQty: -1 });
    expect(correction.operatorCode).toBeNull();
  });

  it("refuses bookings until board is issued to a job whose item names one", function* () {
    const { woNo, op, m1, board, operatorCode, job } = yield* jobNeedingBoard;
    expect(job).toMatchObject({
      needsBoard: true,
      boardPartId: board.partId,
      boardIssuedQty: 0,
    });
    const book = rpc.bookProduction({ operationId: op(m1), goodQty: 100, operatorCode });
    yield* rpc
      .bookProduction({ operationId: op(m1), setupHours: 0.5, goodQty: 0, operatorCode })
      .pipe(refusedAs("InvalidState", { entity: "WorksOrder" }));

    const palletId = yield* boardIntoStock(board.partId, 600);
    const [issue] = yield* rpc.issueMaterial({ woNo, palletId, quantity: 500 });
    expect(issue!.substitute).toBe(false);
    yield* book;

    // Returning all the board stops booking again.
    yield* rpc.reverseMaterialIssue({ issueId: issue!.id });
    yield* book.pipe(refusedAs("InvalidState"));

    // A job brought over from OrderlineBOX had its board issued there.
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
      ON CONFLICT (id) DO NOTHING
    `;
    yield* update("works_orders", { woNo }, { createdBy: IMPORT_USER.id });
    yield* book;
  });

  it("completes the job when its last operation is booked complete", function* () {
    const { op, m1, m2, operatorCode, reload } = yield* newStockJob();
    const book = (
      machine: string,
      goodQty: number,
      more: Partial<Parameters<typeof rpc.bookProduction>[0]> = {},
    ) => rpc.bookProduction({ operationId: op(machine), goodQty, operatorCode, ...more });
    // Ticking an earlier operation complete leaves the job open.
    yield* book(m1, 400, { completeOperation: true });
    let job = yield* reload;
    expect(job.status).toBe("in_progress");
    expect(job.operations.map((o) => o.completedAt !== null)).toEqual([true, false]);

    // A part-run of the last operation, or one kept open, does not complete it.
    yield* book(m2, 600);
    yield* book(m2, 400, { completeOperation: false });
    job = yield* reload;
    expect(job.status).toBe("in_progress");

    // Explicitly ticking it complete completes the job.
    yield* book(m2, 0, { runHours: 0.25, completeOperation: true });
    job = yield* reload;
    expect(job.status).toBe("complete");
    expect(job.completedAt).not.toBeNull();
    expect(job.operations.every((o) => o.completedAt !== null)).toBe(true);
  });

  it("completes the job when its last operation is ticked complete", function* () {
    const { op, m1, m2, reload } = yield* newStockJob();
    // Ticking an earlier operation leaves the job open.
    yield* rpc.completeOperation({ operationId: op(m1) });
    let job = yield* reload;
    expect(job.status).toBe("open");
    expect(job.operations.map((o) => o.completedAt !== null)).toEqual([true, false]);
    yield* rpc.completeOperation({ operationId: op(m1), complete: false });

    // Ticking the last one completes the job and every operation, as booking it would.
    yield* rpc.completeOperation({ operationId: op(m2) });
    job = yield* reload;
    expect(job.status).toBe("complete");
    expect(job.completedAt).not.toBeNull();
    expect(job.operations.every((o) => o.completedAt !== null)).toBe(true);
    // A complete job's operations stay ticked.
    yield* rpc
      .completeOperation({ operationId: op(m2), complete: false })
      .pipe(refusedAs("InvalidState"));
  });

  it("books no finished stock until board is issued either", function* () {
    const { woNo, board, reload } = yield* jobNeedingBoard;
    yield* rpc.bookToStock({ woNo, quantity: 100 }).pipe(refusedAs("InvalidState"));
    expect((yield* reload).receipts).toEqual([]);

    const palletId = yield* boardIntoStock(board.partId, 600);
    yield* rpc.issueMaterial({ woNo, palletId, quantity: 100 });
    expect(yield* rpc.bookToStock({ woNo, quantity: 100 })).toMatchObject({ quantity: 100 });
  });

  it("records damaged and short sheets and a substitute board on issue", function* () {
    const { woNo, board, reload } = yield* jobNeedingBoard;
    const right = yield* boardIntoStock(board.partId, 600);
    const asCounted = {
      quantity: 480,
      damagedQty: 12,
      shortQty: 20,
      notes: "Crushed corner, pallet short",
    };
    const [issued] = yield* rpc.issueMaterial({ woNo, palletId: right, ...asCounted });
    expect(issued).toMatchObject({ ...asCounted, substitute: false });
    expect((yield* lockPallet(right)).quantity).toBe(120);

    yield* rpc
      .issueMaterial({ woNo, palletId: right, quantity: 10, damagedQty: 11 })
      .pipe(refusedAs("ValidationFailed"));

    // Another board stands in only when issued as a substitute, and is costed as itself.
    const { partId, palletId } = yield* boardPallet(100, { unitCost: 4.1 });
    yield* rpc
      .issueMaterial({ woNo, palletId, quantity: 50 })
      .pipe(refusedAs("InvalidState", { entity: "Pallet" }));
    const [substitute] = yield* rpc.issueMaterial({
      woNo,
      palletId,
      quantity: 50,
      substitute: true,
      notes: "Item board out of stock",
    });
    expect(substitute).toMatchObject({ partId, unitCost: 4.1, substitute: true });
    expect(yield* reload).toMatchObject({ boardIssuedQty: 530 });
  });

  it("issues board from its stock as one, whatever pallet it sits on", function* () {
    const ledger = yield* StockLedger;
    const { woNo, board, reload } = yield* jobNeedingBoard;
    const other = yield* newStockJob();
    const { partId } = board;
    const older = yield* boardIntoStock(partId, 100);
    const newer = yield* boardIntoStock(partId, 400);
    const held = yield* boardIntoStock(partId, 50);
    yield* ledger.allocate(held, woNo, "test");
    const elsewhere = yield* boardIntoStock(partId, 900);
    yield* ledger.allocate(elsewhere, other.woNo, "test");

    // The job's own board first, then free board oldest first; never another job's.
    const wanted = { woNo, partId, quantity: 250, idempotencyKey: `zz-${crypto.randomUUID()}` };
    const issued = yield* rpc.issueMaterial({ ...wanted, damagedQty: 5, notes: "Two pallets" });
    expect(issued).toMatchObject([
      { palletId: held, quantity: 50, damagedQty: 5, substitute: false, notes: "Two pallets" },
      { palletId: older, quantity: 100, damagedQty: 0, substitute: false, notes: "" },
      { palletId: newer, quantity: 100, damagedQty: 0, substitute: false, notes: "" },
    ]);
    const retry = yield* rpc.issueMaterial(wanted);
    expect(retry.map((i) => i.id)).toEqual(issued.map((i) => i.id));
    expect((yield* lockPallet(newer)).quantity).toBe(300);
    expect((yield* reload).boardIssuedQty).toBe(250);

    yield* rpc
      .issueMaterial({ woNo, partId, quantity: 301 })
      .pipe(refusedAs("InsufficientStock", { requested: 301, available: 300 }));
    yield* rpc
      .issueMaterial({ woNo, partId, palletId: newer, quantity: 1 })
      .pipe(refusedAs("ValidationFailed"));

    // Other board is a substitute, and the job is costed with it.
    const swap = yield* boardPallet(100);
    yield* rpc
      .issueMaterial({ woNo, partId: swap.partId, quantity: 20 })
      .pipe(refusedAs("InvalidState", { entity: "Part" }));
    const [substitute] = yield* rpc.issueMaterial({
      woNo,
      partId: swap.partId,
      quantity: 20,
      substitute: true,
    });
    expect(substitute).toMatchObject({ partId: swap.partId, quantity: 20, substitute: true });
  });

  it("clears only what the order doesn't need, and closes a line with nothing to ship", function* () {
    const { woNo, partId, lineId, orderNo, reload } = yield* newOrderJob();
    const onPallet = (quantity: number) =>
      intoStock(partId, quantity, { unitCost: 0.5, worksOrderNo: woNo });
    const figures = (j: typeof job) => [
      j.onHandQty,
      j.orderLineOutstandingQty,
      j.leftoverQty,
      j.orderLineStatus,
    ];
    // 1,050 made for an order of 1,000: 50 are left over, off the newest pallet.
    const first = yield* onPallet(800);
    const second = yield* onPallet(250);
    let job = yield* reload;
    expect(figures(job)).toEqual([1050, 1000, 50, "open"]);

    // With stock left over the caller says where it goes.
    yield* rpc.completeWorksOrder({ woNo }).pipe(refusedAs("ValidationFailed"));

    job = yield* rpc.completeWorksOrder({ woNo, leftover: "waste" });
    expect(job.status).toBe("complete");
    expect(figures(job)).toEqual([1000, 1000, 0, "open"]);
    expect(job.leftovers).toMatchObject([
      { palletId: second, quantity: 50, unitCost: 0.5, disposition: "waste" },
    ]);
    expect((yield* lockPallet(first)).quantity).toBe(800);

    // Once nothing is left to ship, closing the job out clears the rest and closes the line.
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 1000 });
    job = yield* rpc.completeWorksOrder({ woNo, leftover: "waste" });
    expect(figures(job)).toEqual([0, 0, 0, "complete"]);
    expect(yield* sql`SELECT status FROM sales_orders WHERE order_no = ${orderNo}`).toEqual([
      { status: "complete" },
    ]);

    // Completing again with nothing on hand changes nothing.
    const again = yield* rpc.completeWorksOrder({ woNo });
    expect(again.leftovers).toHaveLength(3);

    // Or the leftover goes to free stock, on a job its last booking already completed.
    const kept = yield* newOrderJob();
    yield* rpc.bookProduction({
      operationId: kept.op(kept.m2),
      goodQty: 1000,
      operatorCode: kept.operatorCode,
    });
    const receipt = yield* rpc.bookToStock({ woNo: kept.woNo, quantity: 1040 });
    const before = yield* kept.reload;
    expect(before.status).toBe("complete");
    expect(figures(before)).toEqual([1040, 1000, 40, "open"]);
    const split = yield* rpc.completeWorksOrder({ woNo: kept.woNo, leftover: "stock" });
    expect(figures(split)).toEqual([1000, 1000, 0, "open"]);
    expect(split.leftovers).toMatchObject([{ quantity: 40, disposition: "stock" }]);
    // Split off its pallet: the 40 are free, the 1,000 still the job's.
    const { palletId, unitCost } = split.leftovers[0]!;
    const freed = { quantity: 40, worksOrderNo: null, unitCost };
    expect(yield* lockPallet(palletId)).toMatchObject(freed);
    const still = { quantity: 1000, worksOrderNo: kept.woNo };
    expect(yield* lockPallet(receipt.palletIds[0]!)).toMatchObject(still);
  });

  it("frees what a job made over when it finishes after its order has shipped", function* () {
    const { woNo, op, m2, operatorCode, lineId, reload } = yield* newOrderJob();
    const booked = yield* rpc.bookToStock({
      woNo,
      quantity: 40,
      reason: "ZZ the rest went on the truck",
    });
    const shipped = { despatchedQty: 1000, status: "complete" };
    yield* update("sales_order_lines", { id: lineId }, shipped);
    yield* rpc.bookProduction({
      operationId: op(m2),
      goodQty: 1040,
      operatorCode,
      completeOperation: true,
    });
    expect(yield* reload).toMatchObject({
      status: "complete",
      leftovers: [{ quantity: 40, disposition: "stock" }],
    });
    const freed = { quantity: 40, worksOrderNo: null };
    expect(yield* lockPallet(booked.palletIds[0]!)).toMatchObject(freed);
  });

  it("keeps a short job's stock and line for the call-offs still to ship", function* () {
    const { woNo, lineId, op, m2, operatorCode } = yield* newOrderJob();
    yield* callOff(lineId, 1, "2033-04-01", 500);
    yield* callOff(lineId, 2, "2033-07-01", 500);
    // 990 of 1,000 booked: the job doesn't complete itself, so staff complete it.
    yield* rpc.bookProduction({ operationId: op(m2), goodQty: 990, operatorCode });
    yield* rpc.bookToStock({ woNo, quantity: 990 });
    expect(yield* rpc.completeWorksOrder({ woNo, leftover: "waste" })).toMatchObject({
      status: "complete",
      onHandQty: 990,
      leftoverQty: 0,
      orderLineStatus: "open",
      orderLineOutstandingQty: 1000,
      leftovers: [],
    });
  });
});
