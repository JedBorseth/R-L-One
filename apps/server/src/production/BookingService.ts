import {
  BatchBookingResult,
  type BookProductionBatchInput,
  type BookProductionInput,
  type BookProductionToStockInput,
  type BookToStockInput,
  businessDate,
  type CorrectBookingInput,
  type CurrentUser,
  describePartNo,
  InsufficientStock,
  InvalidState,
  type IssueMaterialInput,
  type JobReceipt,
  type ListBookingsInput,
  type MaterialIssue,
  NotFound,
  normalisePoRef,
  type ProductionBooking,
  ProductionToStock,
  poRefText,
  type ReverseMaterialIssueInput,
  StockPartKind,
  stockBookingWarnings,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { requireOpenDay } from "../finance/periods.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { actorId } from "../shared/Actor.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { useEmptyPallets } from "../shared/EmptyPalletUse.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { requireWhole } from "../shared/wholePieces.ts";
import { markRollUsed, rollsToUse } from "../stock/jobRolls.ts";
import { readJobCheckFacts } from "./checkFacts.ts";
import { JOB_STOCK_UNIT_COST, STOCK_SHEET_COST } from "./jobBoardCosting.ts";
import { completeJob, reopenJob, startJob } from "./jobCompletion.ts";
import { freeOvers } from "./madeStock.ts";
import { WHOLE_ITEM_PO } from "./outworkSql.ts";
import {
  BOARD_KINDS,
  BOOKING_COLUMNS,
  decodeBookings,
  decodeIssues,
  decodeReceipts,
  HAND_WORK,
  ISSUE_COLUMNS,
  JOB_BOARD_PART,
  RACK_TRIM,
  RECEIPT_COLUMNS,
  receiptReference,
} from "./rows.ts";
import { requireNoTimer } from "./runningTimers.ts";
import { listLimit } from "./WorksOrderRepo.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNotes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ note: Schema.String })),
);

/** How `issue` is called from inside RL One. */
export interface IssueOptions {
  /**
   * Reconciling the job (`JobCloseOut`): board may still go to a job that is complete, as its
   * finished goods may still be booked; a cancelled job is still refused.
   */
  readonly closingOut?: boolean;
}

/** The operation (or id) of a booking being corrected, and its crew. */
const decodeCorrected = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      crewSize: Schema.NullOr(Schema.Int),
      bookedAt: Schema.Date,
    }),
  ),
);

const decodeNet = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      goodQty: Schema.Number,
      scrapQty: Schema.Number,
      setupHours: Schema.Number,
      runHours: Schema.Number,
      downHours: Schema.Number,
    }),
  ),
);

const BookingTarget = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  operationCode: Schema.NullOr(Schema.String),
  complete: Schema.Boolean,
  /** No operation of the job comes after this one. */
  last: Schema.Boolean,
  jobStatus: Schema.String,
  /** The job completed itself when this (its last) operation reached its planned quantity. */
  autoCompleted: Schema.Boolean,
  /** The job assembles a kit from its components. */
  isKit: Schema.Boolean,
  partId: Schema.Int,
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  scrappedQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  costPrice: Schema.Number,
  /** A supplier does the step. */
  outside: Schema.Boolean,
  /** The purchase order buying the job's whole item, if any. */
  wholeItemPoNo: Schema.NullOr(Schema.Int),
  handWork: Schema.Boolean,
});
const decodeTargets = Schema.decodeUnknownEffect(Schema.Array(BookingTarget));

const JobRow = Schema.Struct({ woNo: Schema.Int, status: Schema.String });
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));
const ReceivingJob = Schema.Struct({
  woNo: Schema.Int,
  status: Schema.String,
  partId: Schema.Int,
  costPrice: Schema.Number,
  isKit: Schema.Boolean,
  /** Made for an order line or a kit still open: its stock is held for that, not free. */
  heldForWoNo: Schema.NullOr(Schema.Int),
  /** Made as a sample: its boxes go to the customer, not into stock. */
  isSample: Schema.Boolean,
});
const decodeReceivingJobs = Schema.decodeUnknownEffect(Schema.Array(ReceivingJob));

const IssueRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  palletId: Schema.Int,
  partId: Schema.Int,
  unitCost: Schema.Number,
  reversalOf: Schema.NullOr(Schema.Int),
  kind: StockPartKind,
  partNo: Schema.String,
});
const decodeIssueRows = Schema.decodeUnknownEffect(Schema.Array(IssueRow));
const decodeReturnable = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ returnable: Schema.Number })),
);

/** What a job needs in board, and what it has been given. */
const JobBoard = Schema.Struct({
  needsBoard: Schema.Boolean,
  boardPartId: Schema.NullOr(Schema.Int),
  millMaterialId: Schema.NullOr(Schema.Int),
  boardIssued: Schema.Number,
  /** The job used rack trim (uncounted): it has its board. */
  rackTrim: Schema.Boolean,
  imported: Schema.Boolean,
});
const decodeJobBoards = Schema.decodeUnknownEffect(Schema.Array(JobBoard));

const PalletPart = Schema.Struct({
  kind: StockPartKind,
  materialId: Schema.NullOr(Schema.Int),
  partNo: Schema.String,
});
const decodePalletParts = Schema.decodeUnknownEffect(Schema.Array(PalletPart));
const decodePartNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ partNo: Schema.String })),
);
/** Pallets of a part that can be issued, in the order they are taken from. */
const decodeCandidates = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number })),
);

/** A quantity (stored to 2 decimals) in whole hundredths, so sums do not drift. */
const cents = (quantity: number) => Math.round(quantity * 100);

/** Float tolerance for quantities stored with 2 decimals. */
const EPSILON = 0.000_001;
/** Clock drift allowed on a date given as "now" by a browser. */
export const FUTURE_SLACK_MS = 5 * 60_000;

/**
 * Production bookings (good, scrap and time against a machine operation), material issued
 * to jobs, and finished stock received from jobs (`bookToStock`). All append-only:
 * corrections and returns are new rows.
 *
 * Issues and receipts are their own records, not operations on the route
 * (docs/departures.md, "Routing holds machine steps only").
 */
export class BookingService extends Context.Service<
  BookingService,
  {
    readonly book: (
      input: BookProductionInput,
      /** The clock it is an earlier day's part of. */
      options?: { readonly timerId?: number },
    ) => Effect.Effect<
      ProductionBooking,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /**
     * Batch bookings (PCKt033): each line booked on its own, as `book` books one, so a refused
     * line says why and the others still book.
     */
    readonly bookBatch: (
      input: BookProductionBatchInput,
    ) => Effect.Effect<ReadonlyArray<BatchBookingResult>, never, CurrentUser>;
    /**
     * Locks the operation and its job, and fails when production could not be booked on it:
     * the job or operation is closed, or its board has not been issued. For the shop-floor
     * timers, which must not start on work they could not book. Call inside a transaction.
     */
    readonly requireBookable: (operationId: number) => Effect.Effect<void, NotFound | InvalidState>;
    readonly correct: (
      input: CorrectBookingInput,
    ) => Effect.Effect<ProductionBooking, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly list: (input: ListBookingsInput) => Effect.Effect<ReadonlyArray<ProductionBooking>>;
    readonly issue: (
      input: IssueMaterialInput,
      options?: IssueOptions,
    ) => Effect.Effect<
      ReadonlyArray<MaterialIssue>,
      NotFound | InvalidState | InsufficientStock | ValidationFailed,
      CurrentUser
    >;
    readonly reverseIssue: (
      input: ReverseMaterialIssueInput,
    ) => Effect.Effect<MaterialIssue, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly bookToStock: (
      input: BookToStockInput,
    ) => Effect.Effect<
      JobReceipt,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /**
     * `book` and then `bookToStock`, in one transaction: a refused stock booking takes the
     * production booking back with it.
     */
    readonly bookAndStock: (
      input: BookProductionToStockInput,
    ) => Effect.Effect<
      ProductionToStock,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /**
     * Books a change of good and scrap on an operation without a run behind it: what reconciling
     * a job finds (`JobCloseOut`). No operator, no hours; it never completes or reopens the
     * job. Refused when it would take the operation's totals below zero. Call inside a
     * transaction.
     */
    readonly adjustOperation: (input: {
      readonly operationId: number;
      readonly goodQty: number;
      readonly scrapQty: number;
      readonly notes: string;
      /** Who ran it: needed when nothing is booked on the step yet. */
      readonly operatorCode?: string | undefined;
    }) => Effect.Effect<
      ProductionBooking,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
  }
>()("rl-one/production/BookingService") {
  static readonly layer = Layer.effect(
    BookingService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const ledger = yield* StockLedger;

      const readBooking = (id: number) =>
        sql`
          SELECT ${sql.literal(BOOKING_COLUMNS)}
          FROM production_bookings b JOIN job_operations o ON o.id = b.job_operation_id
          WHERE b.id = ${id}
        `.pipe(
          Effect.flatMap(decodeBookings),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const readIssue = (id: number) =>
        sql`
          SELECT ${sql.literal(ISSUE_COLUMNS)}
          FROM material_issues i JOIN parts ip ON ip.id = i.part_id
          WHERE i.id = ${id}
        `.pipe(
          Effect.flatMap(decodeIssues),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      /** Lock an operation and its job; with the job's part and the line's cost price. */
      const lockTarget = Effect.fn("BookingService.lockTarget")(function* (operationId: number) {
        const rows = yield* sql`
          SELECT o.id, o.wo_no AS "woNo", o.operation_code AS "operationCode",
                 o.completed_at IS NOT NULL AS complete,
                 NOT EXISTS (SELECT 1 FROM job_operations n
                             WHERE n.wo_no = o.wo_no AND n.seq > o.seq) AS last,
                 w.status AS "jobStatus", w.auto_completed AS "autoCompleted",
                 w.part_id AS "partId",
                 EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
                   AS "isKit",
                 o.planned_qty::float8 AS "plannedQty", o.booked_qty::float8 AS "bookedQty",
                 o.scrapped_qty::float8 AS "scrappedQty", o.setup_hours::float8 AS "setupHours",
                 o.run_hours::float8 AS "runHours", o.down_hours::float8 AS "downHours",
                 coalesce((SELECT l.cost_price FROM sales_order_lines l
                           WHERE l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)), 0)::float8 AS "costPrice",
                 o.outside_process_code IS NOT NULL AS outside,
                 ${sql.literal(WHOLE_ITEM_PO)} AS "wholeItemPoNo",
                 ${sql.literal(HAND_WORK)} AS "handWork"
          FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
          WHERE o.id = ${operationId}
          FOR UPDATE OF w, o
        `.pipe(Effect.flatMap(decodeTargets), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "JobOperation", key: String(operationId) });
        return row;
      });

      const jobState = (woNo: number, message: string) =>
        new InvalidState({ entity: "WorksOrder", key: String(woNo), message });
      const opState = (id: number, message: string) =>
        new InvalidState({ entity: "JobOperation", key: String(id), message });

      const markStarted = (woNo: number) => startJob(sql, woNo);

      /**
       * The board the job's spec names and the board issued to it. A bought-in or
       * labour-only spec (no mill board, no stock sheet) needs none, nor does a kit job, which
       * is made from its components.
       */
      const jobBoard = (woNo: number) =>
        sql`
          SELECT (v.id IS NOT NULL AND NOT v.bought_in
                  AND (v.stock_board_part_id IS NOT NULL OR v.supplier_material_id IS NOT NULL)
                  AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no))
                   AS "needsBoard",
                 ${sql.literal(JOB_BOARD_PART)} AS "boardPartId",
                 sm.material_id AS "millMaterialId",
                 coalesce((SELECT sum(i.quantity) FROM material_issues i
                           JOIN parts ip ON ip.id = i.part_id
                           WHERE i.wo_no = w.wo_no AND ip.kind IN ${sql.literal(BOARD_KINDS)}),
                          0)::float8 AS "boardIssued",
                 ${sql.literal(RACK_TRIM)} AS "rackTrim",
                 coalesce(w.created_by = ${IMPORT_USER.id}, false) AS imported
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          WHERE w.wo_no = ${woNo}
        `.pipe(
          Effect.flatMap(decodeJobBoards),
          Effect.map((rows) => rows[0]!),
        );

      /** Locks an operation that can be booked here: open, and not a supplier's to do. */
      const requireOpenTarget = Effect.fn("BookingService.requireOpenTarget")(function* (
        operationId: number,
      ) {
        const op = yield* lockTarget(operationId);
        if (op.jobStatus === "complete" || op.jobStatus === "cancelled") {
          return yield* jobState(op.woNo, `job is ${op.jobStatus}`);
        }
        if (op.complete) return yield* opState(op.id, "operation is complete");
        if (op.outside) {
          return yield* opState(
            op.id,
            "a supplier does this step: receive the work on its purchase order",
          );
        }
        if (op.wholeItemPoNo !== null) {
          return yield* jobState(
            op.woNo,
            `the whole item is being bought on PO ${op.wholeItemPoNo}`,
          );
        }
        return op;
      });

      /** No booking, of production or of finished stock, before board is issued (P8). */
      const requireBoard = Effect.fn("BookingService.requireBoard")(function* (
        woNo: number,
        what: string,
      ) {
        const board = yield* jobBoard(woNo).pipe(Effect.orDie);
        if (
          board.needsBoard &&
          !board.imported &&
          !board.rackTrim &&
          board.boardIssued <= EPSILON
        ) {
          return yield* jobState(
            woNo,
            `board has not been issued to the job; issue it before ${what}`,
          );
        }
      });

      const requireBookable = Effect.fn("BookingService.requireBookable")(function* (
        operationId: number,
      ) {
        const op = yield* requireOpenTarget(operationId);
        yield* requireBoard(op.woNo, "booking production");
      });

      const book = Effect.fn("BookingService.book")(function* (
        input: BookProductionInput,
        options: { readonly timerId?: number } = {},
      ) {
        const id = yield* Effect.gen(function* () {
          if (input.idempotencyKey !== undefined) {
            const existing = yield* sql`
              SELECT id FROM production_bookings WHERE idempotency_key = ${input.idempotencyKey}
            `.pipe(Effect.flatMap(decodeIds));
            if (existing[0]) return existing[0].id;
          }
          const op = yield* requireOpenTarget(input.operationId);
          if (op.isKit) {
            // Assembling issues the components and books the steps as a crew; booked here, the
            // last step would complete the job with no kits in stock.
            return yield* jobState(op.woNo, "a kit job's steps are booked with assembleKits");
          }
          yield* references.checkAll([
            ["operatorCode", "operator", input.operatorCode],
            ["downtimeReasonCode", "downtime_reason", input.downtimeReasonCode],
            ["wasteReasonCode", "waste_reason", input.wasteReasonCode],
          ]);

          // Yesterday's paper may be typed in this morning; tomorrow's can't have been made yet.
          if (
            input.bookedAt !== undefined &&
            businessDate(input.bookedAt) > businessDate(new Date())
          ) {
            return yield* new ValidationFailed({
              message: "the day it was made cannot be in the future",
            });
          }

          const scrapQty = input.scrapQty ?? 0;
          const setupHours = input.setupHours ?? 0;
          const runHours = input.runHours ?? 0;
          const downHours = input.downHours ?? 0;
          if (input.crewSize !== undefined) {
            if (!op.handWork) {
              return yield* new ValidationFailed({
                message: "only hand work is booked by crew; book this machine's hours",
              });
            }
            // The crew is not timed (P10): its hours come from the standard rate.
            if (setupHours + runHours + downHours > 0) {
              return yield* new ValidationFailed({ message: "a crew booking takes no hours" });
            }
          }
          if (input.goodQty + scrapQty + setupHours + runHours + downHours <= 0) {
            return yield* new ValidationFailed({ message: "a booking needs a quantity or hours" });
          }
          if (input.downtimeReasonCode !== undefined && downHours <= 0) {
            return yield* new ValidationFailed({
              message: "a downtime reason needs down hours",
            });
          }
          if (input.wasteReasonCode !== undefined && scrapQty <= 0) {
            return yield* new ValidationFailed({
              message: "a waste reason needs a scrap quantity",
            });
          }
          // The rolls planned for the job (card 99) come off as the run is booked, at the feet
          // booked or else the feet planned: no separate entry on Roll stock.
          for (const roll of yield* rollsToUse(sql, op.woNo, input.rollUsed ?? [])) {
            if (roll.rollLbs <= EPSILON) {
              return yield* new InvalidState({
                entity: "Pallet",
                key: String(roll.palletId),
                message: `${roll.label} has nothing left; change the job's roll`,
              });
            }
            yield* issue({
              woNo: op.woNo,
              palletId: roll.palletId,
              quantity: Math.min(roll.lbs, roll.rollLbs),
              notes: `${roll.linFt.toLocaleString("en-CA")} lin ft off ${roll.label}, booked with the run`,
              ...(input.bookedAt !== undefined ? { issuedAt: input.bookedAt } : {}),
            }).pipe(
              Effect.catchTag("InsufficientStock", (e) =>
                Effect.fail(
                  new ValidationFailed({
                    message: `${roll.label} holds less than ${e.requested} lb`,
                  }),
                ),
              ),
            );
          }
          yield* requireBoard(op.woNo, "booking production");
          const inserted = yield* sql`
            INSERT INTO production_bookings ${sql.insert({
              job_operation_id: op.id,
              good_qty: input.goodQty,
              scrap_qty: scrapQty,
              setup_hours: setupHours,
              run_hours: runHours,
              down_hours: downHours,
              downtime_reason_code: input.downtimeReasonCode ?? null,
              waste_reason_code: input.wasteReasonCode ?? null,
              operator_code: input.operatorCode,
              crew_size: input.crewSize ?? null,
              booked_at: input.bookedAt ?? new Date(),
              notes: input.notes ?? "",
              idempotency_key: input.idempotencyKey ?? null,
              timer_id: options.timerId ?? null,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          const bookingId = inserted[0]!.id;
          yield* sql`
            UPDATE job_operations
            SET booked_qty = booked_qty + ${input.goodQty},
                scrapped_qty = scrapped_qty + ${scrapQty},
                setup_hours = setup_hours + ${setupHours},
                run_hours = run_hours + ${runHours},
                down_hours = down_hours + ${downHours}
            WHERE id = ${op.id}
          `;
          yield* markStarted(op.woNo);
          if (input.materialIssueComplete === true) {
            // All its board is used: none shows as still to issue (the old system's
            // "Material issue complete").
            yield* sql`
              UPDATE works_orders SET board_issue_completed_at = now()
              WHERE wo_no = ${op.woNo} AND board_issue_completed_at IS NULL
            `;
          }
          // Booking the last operation complete completes the job (questionnaire P8).
          const completes =
            input.completeOperation ??
            (op.last &&
              input.goodQty > 0 &&
              op.plannedQty > 0 &&
              op.bookedQty + input.goodQty >= op.plannedQty - EPSILON);
          if (completes) {
            // The last operation closes the whole job, so no machine may still be timing it.
            yield* requireNoTimer(
              sql,
              op.last ? { woNo: op.woNo } : { woNo: op.woNo, operationId: op.id },
            );
            yield* sql`UPDATE job_operations SET completed_at = now() WHERE id = ${op.id}`;
            if (op.last) {
              yield* completeJob(sql, op.woNo, { auto: input.completeOperation === undefined });
              yield* freeOvers(sql, ledger, {
                of: { woNo: op.woNo },
                reference: `WO ${op.woNo}: made over the order`,
              });
            }
          }
          return bookingId;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* readBooking(id);
      });

      const bookBatch = Effect.fn("BookingService.bookBatch")(function* (
        input: BookProductionBatchInput,
      ) {
        const results: Array<BatchBookingResult> = [];
        for (const [index, line] of input.bookings.entries()) {
          const result = yield* book(line).pipe(
            Effect.map(
              (booking) =>
                new BatchBookingResult({
                  index,
                  operationId: line.operationId,
                  booking,
                  error: null,
                }),
            ),
            Effect.catch((error) =>
              Effect.succeed(
                new BatchBookingResult({
                  index,
                  operationId: line.operationId,
                  booking: null,
                  error: refusalText(error),
                }),
              ),
            ),
          );
          results.push(result);
        }
        return results;
      });

      const correct = Effect.fn("BookingService.correct")(function* (input: CorrectBookingInput) {
        const id = yield* Effect.gen(function* () {
          const found = yield* sql`
            SELECT job_operation_id AS id, crew_size AS "crewSize", booked_at AS "bookedAt"
            FROM production_bookings WHERE id = ${input.bookingId}
          `.pipe(Effect.flatMap(decodeCorrected));
          const [booking] = found;
          if (!booking) {
            return yield* new NotFound({
              entity: "ProductionBooking",
              key: String(input.bookingId),
            });
          }
          const op = yield* lockTarget(booking.id);
          // Read once the step is locked: a retry waits for the first try, then finds it.
          if (input.idempotencyKey !== undefined) {
            const [existing] = yield* sql`
              SELECT id FROM production_bookings WHERE idempotency_key = ${input.idempotencyKey}
            `.pipe(Effect.flatMap(decodeIds));
            if (existing) return existing.id;
          }
          if (op.jobStatus === "cancelled") {
            return yield* jobState(op.woNo, "job is cancelled");
          }
          if (input.was !== undefined) {
            const [now] = yield* sql`
              SELECT sum(b.good_qty)::float8 AS "goodQty", sum(b.scrap_qty)::float8 AS "scrapQty",
                     sum(b.setup_hours)::float8 AS "setupHours",
                     sum(b.run_hours)::float8 AS "runHours",
                     sum(b.down_hours)::float8 AS "downHours"
              FROM production_bookings b
              WHERE b.id = ${input.bookingId} OR b.corrects_id = ${input.bookingId}
            `.pipe(Effect.flatMap(decodeNet));
            const was = input.was;
            const moved = (Object.keys(was) as Array<keyof typeof was>).some(
              (figure) => Math.abs(was[figure] - now![figure]) > EPSILON,
            );
            if (moved) {
              return yield* new InvalidState({
                entity: "ProductionBooking",
                key: String(input.bookingId),
                message: `Somebody else corrected this booking meanwhile: it now stands at ${now!.goodQty} good and ${now!.scrapQty} scrap. Close this and open it again`,
              });
            }
          }
          const delta = {
            good: input.goodQty ?? 0,
            scrap: input.scrapQty ?? 0,
            setup: input.setupHours ?? 0,
            run: input.runHours ?? 0,
            down: input.downHours ?? 0,
          };
          if (
            booking.crewSize !== null &&
            (delta.setup !== 0 || delta.run !== 0 || delta.down !== 0)
          ) {
            return yield* new ValidationFailed({ message: "a crew booking takes no hours" });
          }
          if (Object.values(delta).every((d) => d === 0)) {
            return yield* new ValidationFailed({ message: "a correction needs a change" });
          }
          const totals = [
            ["booked quantity", op.bookedQty + delta.good],
            ["scrapped quantity", op.scrappedQty + delta.scrap],
            ["setup hours", op.setupHours + delta.setup],
            ["run hours", op.runHours + delta.run],
            ["down hours", op.downHours + delta.down],
          ] as const;
          for (const [name, total] of totals) {
            if (total < -EPSILON) {
              return yield* new ValidationFailed({
                message: `the correction would take the operation's ${name} below zero`,
              });
            }
          }
          // A correction may take a fraction off, never leave one.
          for (const [change, total] of [
            [delta.good, totals[0][1]],
            [delta.scrap, totals[1][1]],
          ] as const) {
            if (change !== 0 && cents(total) % 100 !== 0) {
              return yield* new ValidationFailed({
                message: `Good and scrap are counted whole: this would leave the step at ${cents(total) / 100}`,
              });
            }
          }
          const inserted = yield* sql`
            INSERT INTO production_bookings ${sql.insert({
              job_operation_id: op.id,
              good_qty: delta.good,
              scrap_qty: delta.scrap,
              setup_hours: delta.setup,
              run_hours: delta.run,
              down_hours: delta.down,
              notes: input.notes ?? "",
              // Costed with the crew it corrects.
              crew_size: booking.crewSize,
              // It counts on the day of the booking; created_at says when it was corrected.
              booked_at: booking.bookedAt,
              corrects_id: input.bookingId,
              idempotency_key: input.idempotencyKey ?? null,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          yield* sql`
            UPDATE job_operations
            SET booked_qty = booked_qty + ${delta.good},
                scrapped_qty = scrapped_qty + ${delta.scrap},
                setup_hours = setup_hours + ${delta.setup},
                run_hours = run_hours + ${delta.run},
                down_hours = down_hours + ${delta.down}
            WHERE id = ${op.id}
          `;
          // A job that completed itself on reaching its planned quantity is no longer done
          // when a correction takes the last operation back below it. One completed by hand
          // stays complete.
          if (
            op.last &&
            op.jobStatus === "complete" &&
            op.autoCompleted &&
            op.bookedQty + delta.good < op.plannedQty - EPSILON
          ) {
            yield* reopenJob(sql, op.woNo);
          }
          return inserted[0]!.id;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* readBooking(id);
      });

      const list = Effect.fn("BookingService.list")(function* (input: ListBookingsInput) {
        const where = [];
        if (input.machineCode !== undefined) where.push(sql`o.machine_code = ${input.machineCode}`);
        if (input.woNo !== undefined) where.push(sql`o.wo_no = ${input.woNo}`);
        if (input.operationId !== undefined) {
          where.push(sql`b.job_operation_id = ${input.operationId}`);
        }
        if (input.from !== undefined) where.push(sql`b.booked_at::date >= ${input.from}::date`);
        if (input.to !== undefined) where.push(sql`b.booked_at::date <= ${input.to}::date`);
        return yield* sql`
          SELECT ${sql.literal(BOOKING_COLUMNS)}
          FROM production_bookings b JOIN job_operations o ON o.id = b.job_operation_id
          WHERE ${sql.and(where)}
          ORDER BY b.booked_at DESC, b.id DESC
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeBookings), Effect.orDie);
      });

      const issue = Effect.fn("BookingService.issue")(function* (
        input: IssueMaterialInput,
        options: IssueOptions = {},
      ) {
        const ids = yield* Effect.gen(function* () {
          if (input.idempotencyKey !== undefined) {
            // The first issue carries the key; the rest of one request carry "<key>#2", ...
            const existing = yield* sql`
              SELECT id FROM material_issues
              WHERE idempotency_key = ${input.idempotencyKey}
                 OR starts_with(idempotency_key, ${`${input.idempotencyKey}#`})
              ORDER BY id
            `.pipe(Effect.flatMap(decodeIds));
            if (existing.length > 0) return existing.map((r) => r.id);
          }
          if ((input.partId === undefined) === (input.palletId === undefined)) {
            return yield* new ValidationFailed({
              message: "issue either a part from its stock or one pallet",
            });
          }
          const jobs = yield* sql`
            SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${input.woNo} FOR UPDATE
          `.pipe(Effect.flatMap(decodeJobs));
          const [job] = jobs;
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          if (
            job.status === "cancelled" ||
            (job.status === "complete" && options.closingOut !== true)
          ) {
            return yield* jobState(job.woNo, `job is ${job.status}`);
          }
          if (
            input.issuedAt !== undefined &&
            input.issuedAt.getTime() > Date.now() + FUTURE_SLACK_MS
          ) {
            return yield* new ValidationFailed({
              message: "the issue date cannot be in the future",
            });
          }
          if ((input.damagedQty ?? 0) > input.quantity + EPSILON) {
            return yield* new ValidationFailed({
              message: "damaged sheets cannot be more than the quantity issued",
            });
          }

          // The pallets to take from, and how much off each.
          const takes: Array<{ readonly palletId: number; readonly quantity: number }> = [];
          // What the pallets it may come off hold.
          let held: ReadonlyArray<number>;
          let partId: number;
          if (input.palletId !== undefined) {
            const pallet = yield* ledger.lockPallet(input.palletId);
            if (pallet.worksOrderNo !== null && pallet.worksOrderNo !== job.woNo) {
              return yield* new InvalidState({
                entity: "Pallet",
                key: String(pallet.id),
                message: `pallet is allocated to job ${pallet.worksOrderNo}`,
              });
            }
            const [aside] = yield* sql`
              SELECT not_as_ordered AS note FROM pallets
              WHERE id = ${pallet.id} AND not_as_ordered IS NOT NULL
            `.pipe(Effect.flatMap(decodeNotes));
            if (aside) {
              return yield* new InvalidState({
                entity: "Pallet",
                key: String(pallet.id),
                message: `these sheets are not what was ordered (${aside.note}): accept them on the job before issuing them`,
              });
            }
            partId = pallet.partId;
            held = [pallet.quantity];
            takes.push({ palletId: pallet.id, quantity: input.quantity });
          } else {
            partId = input.partId!;
            // The part's stock as one: board held for this job first, then free board, oldest
            // lot (so oldest PO) first. Board held for another job, or at a customer, is not
            // offered. A PO named from the load tag takes only that PO's lots.
            const fromPo =
              input.fromPoRef === undefined
                ? sql`true`
                : normalisePoRef(input.fromPoRef) === null
                  ? sql`pa.po_ref IS NULL`
                  : sql`pa.po_ref = ${normalisePoRef(input.fromPoRef)}`;
            const candidates = yield* sql`
              SELECT pa.id, pa.quantity::float8 AS quantity FROM pallets pa
              WHERE pa.part_id = ${partId} AND pa.quantity > 0
                AND (pa.works_order_no IS NULL OR pa.works_order_no = ${job.woNo})
                AND NOT ${atCustomerLocation(sql, "pa")}
                AND pa.not_as_ordered IS NULL
                AND ${fromPo}
              ORDER BY (pa.works_order_no IS NULL), pa.created_at, pa.id
              FOR UPDATE OF pa
            `.pipe(Effect.flatMap(decodeCandidates));
            held = candidates.map((pallet) => pallet.quantity);
            let remaining = cents(input.quantity);
            for (const pallet of candidates) {
              if (remaining === 0) break;
              const take = Math.min(remaining, cents(pallet.quantity));
              takes.push({ palletId: pallet.id, quantity: take / 100 });
              remaining -= take;
            }
            if (remaining > 0) {
              const [named] = yield* sql`
                SELECT part_no AS "partNo" FROM parts WHERE id = ${partId}
              `.pipe(Effect.flatMap(decodePartNos));
              if (!named) return yield* new NotFound({ entity: "Part", key: String(partId) });
              return yield* new InsufficientStock({
                partNo:
                  input.fromPoRef === undefined
                    ? named.partNo
                    : `${named.partNo} (${poRefText(normalisePoRef(input.fromPoRef))})`,
                requested: input.quantity,
                available: candidates.reduce((sum, p) => sum + cents(p.quantity), 0) / 100,
              });
            }
          }

          // Board must be the spec's, or be issued as a substitute.
          const [part] = yield* sql`
            SELECT kind, material_id AS "materialId", part_no AS "partNo"
            FROM parts WHERE id = ${partId}
          `.pipe(Effect.flatMap(decodePalletParts));
          if (!part) return yield* new NotFound({ entity: "Part", key: String(partId) });
          yield* requireWhole(
            part,
            input.quantity,
            held.find((quantity) => !Number.isInteger(quantity)),
          );
          const board = yield* jobBoard(job.woNo);
          const substitute =
            part.kind === "board" &&
            board.needsBoard &&
            partId !== board.boardPartId &&
            (board.millMaterialId === null || part.materialId !== board.millMaterialId);
          if (substitute && input.substitute !== true) {
            return yield* new InvalidState({
              entity: input.palletId !== undefined ? "Pallet" : "Part",
              key: String(input.palletId ?? partId),
              message: `${describePartNo(part.partNo)} is not the job's board; issue it as a substitute`,
            });
          }

          // A pallet with no cost of its own is charged to the job at what the part costs, as the
          // stock board was offered for it (`STOCK_SHEET_COST`).
          const [register] = yield* sql<{ cost: number }>`
            SELECT ${sql.literal(STOCK_SHEET_COST("p"))}::float8 AS cost
            FROM parts p WHERE p.id = ${partId}
          `;
          const fallbackCost = register?.cost ?? 0;
          yield* requireOpenDay(sql, input.issuedAt && businessDate(input.issuedAt), "The issue", {
            entity: "WorksOrder",
            key: String(job.woNo),
          });
          const createdBy = yield* actorId;
          const ids: Array<number> = [];
          for (const [n, take] of takes.entries()) {
            const pallet = yield* ledger.take({
              type: "material_issue",
              palletId: take.palletId,
              quantity: take.quantity,
              reference: `WO ${job.woNo} material issue`,
              movedOn: input.issuedAt && businessDate(input.issuedAt),
            });
            const first = n === 0;
            const inserted = yield* sql`
              INSERT INTO material_issues ${sql.insert({
                wo_no: job.woNo,
                pallet_id: pallet.id,
                part_id: pallet.partId,
                quantity: take.quantity,
                unit_cost: pallet.unitCost > 0 ? pallet.unitCost : fallbackCost,
                damaged_qty: first ? (input.damagedQty ?? 0) : 0,
                short_qty: first ? (input.shortQty ?? 0) : 0,
                notes: first ? (input.notes?.trim() ?? "") : "",
                substitute,
                ...(input.issuedAt !== undefined ? { issued_at: input.issuedAt } : {}),
                idempotency_key:
                  input.idempotencyKey === undefined
                    ? null
                    : first
                      ? input.idempotencyKey
                      : `${input.idempotencyKey}#${n + 1}`,
                created_by: createdBy,
              })}
              RETURNING id
            `.pipe(Effect.flatMap(decodeIds));
            ids.push(inserted[0]!.id);
          }
          // A roll planned for the job is used by any issue of it (card 99).
          yield* markRollUsed(
            sql,
            job.woNo,
            takes.map((take, n) => ({ palletId: take.palletId, issueId: ids[n]! })),
          );
          // The overage whoever issues it chose: the job's sheets to issue follow the last
          // choice (WorksOrder.boardOveragePct).
          if (input.overagePct !== undefined) {
            yield* sql`
              UPDATE works_orders SET board_overage_pct = ${input.overagePct}
              WHERE wo_no = ${job.woNo}
                AND board_overage_pct IS DISTINCT FROM round(${input.overagePct}::numeric, 2)
            `;
          }
          yield* markStarted(job.woNo);
          return ids;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* Effect.forEach(ids, readIssue);
      });

      const reverseIssue = Effect.fn("BookingService.reverseIssue")(function* (
        input: ReverseMaterialIssueInput,
      ) {
        const id = yield* Effect.gen(function* () {
          const rows = yield* sql`
            SELECT i.id, i.wo_no AS "woNo", i.pallet_id AS "palletId", i.part_id AS "partId",
                   i.unit_cost::float8 AS "unitCost", i.reversal_of AS "reversalOf",
                   p.kind, p.part_no AS "partNo"
            FROM material_issues i JOIN parts p ON p.id = i.part_id
            WHERE i.id = ${input.issueId}
            FOR UPDATE OF i
          `.pipe(Effect.flatMap(decodeIssueRows));
          const [original] = rows;
          if (!original) {
            return yield* new NotFound({ entity: "MaterialIssue", key: String(input.issueId) });
          }
          // Read once the issue is locked: a retry waits for the first try, then finds it.
          if (input.idempotencyKey !== undefined) {
            const [existing] = yield* sql`
              SELECT id FROM material_issues WHERE idempotency_key = ${input.idempotencyKey}
            `.pipe(Effect.flatMap(decodeIds));
            if (existing) return existing.id;
          }
          if (original.reversalOf !== null) {
            return yield* new ValidationFailed({ message: "a return cannot itself be reversed" });
          }
          // What is left to return, read once the lock is held: read in the locking statement, a
          // return committed while it waited would be missed and the board put back twice.
          const [left] = yield* sql`
            SELECT (i.quantity + coalesce((SELECT sum(r.quantity) FROM material_issues r
                                           WHERE r.reversal_of = i.id), 0))::float8 AS returnable
            FROM material_issues i WHERE i.id = ${original.id}
          `.pipe(Effect.flatMap(decodeReturnable));
          const returnable = left?.returnable ?? 0;
          if (returnable <= EPSILON) {
            return yield* new InvalidState({
              entity: "MaterialIssue",
              key: String(original.id),
              message: "the issue has already been returned in full",
            });
          }
          const quantity = input.quantity ?? returnable;
          if (quantity > returnable + EPSILON) {
            return yield* new ValidationFailed({
              message: `at most ${returnable} can be returned`,
            });
          }
          yield* requireWhole(original, quantity, returnable);
          yield* ledger.addToPallet({
            type: "material_return",
            palletId: original.palletId,
            quantity,
            reference: `WO ${original.woNo} material return`,
          });
          const inserted = yield* sql`
            INSERT INTO material_issues ${sql.insert({
              wo_no: original.woNo,
              pallet_id: original.palletId,
              part_id: original.partId,
              quantity: -quantity,
              unit_cost: original.unitCost,
              reversal_of: original.id,
              idempotency_key: input.idempotencyKey ?? null,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          return inserted[0]!.id;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* readIssue(id);
      });

      const readReceipt = (id: number) =>
        sql`SELECT ${sql.literal(RECEIPT_COLUMNS)} FROM job_receipts r WHERE r.id = ${id}`.pipe(
          Effect.flatMap(decodeReceipts),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const bookToStock = Effect.fn("BookingService.bookToStock")(function* (
        input: BookToStockInput,
      ) {
        const id = yield* Effect.gen(function* () {
          if (input.idempotencyKey !== undefined) {
            // Serialise retries of one request, then return the receipt already made.
            yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`job_receipt:${input.idempotencyKey}`}))`;
            const existing = yield* sql`
              SELECT id FROM job_receipts WHERE idempotency_key = ${input.idempotencyKey}
            `.pipe(Effect.flatMap(decodeIds));
            if (existing[0]) return existing[0].id;
          }
          const jobs = yield* sql`
            SELECT w.wo_no AS "woNo", w.status, w.part_id AS "partId",
                   ${sql.literal(JOB_STOCK_UNIT_COST)}::float8 AS "costPrice",
                   EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
                     AS "isKit",
                   w.spec_sample_id IS NOT NULL AS "isSample",
                   (CASE WHEN job_line_id(w.sales_order_line_id, w.split_from_wo_no) IS NOT NULL
                         -- What a split job makes is held for its line, as the first job's is.
                         THEN coalesce(w.split_from_wo_no, w.wo_no)
                         WHEN EXISTS (SELECT 1 FROM works_orders kw
                                      WHERE kw.wo_no = w.kit_wo_no
                                        AND kw.status IN ('open', 'in_progress')) THEN w.wo_no
                    END) AS "heldForWoNo"
            FROM works_orders w
            JOIN parts p ON p.id = w.part_id
            LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
            LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
            WHERE w.wo_no = ${input.woNo}
            FOR UPDATE OF w
          `.pipe(Effect.flatMap(decodeReceivingJobs));
          const [job] = jobs;
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          // A complete job still takes stock: booking its last operation completed it.
          if (job.status === "cancelled") {
            return yield* jobState(job.woNo, "job is cancelled");
          }
          if (job.isKit) {
            // Kits reach stock with their components issued (docs/departures.md, "Kits").
            return yield* jobState(job.woNo, "a kit job's kits go to stock with assembleKits");
          }
          if (job.isSample) {
            // Never saleable stock (docs/departures.md, "Samples are made on a job of
            // their own"): completing the job is all there is to do.
            return yield* jobState(
              job.woNo,
              "the job makes a sample, which never goes into stock: complete the job instead",
            );
          }
          yield* requireOpenDay(
            sql,
            input.receivedAt && businessDate(input.receivedAt),
            "The booking",
            { entity: "WorksOrder", key: String(job.woNo) },
          );
          yield* requireBoard(job.woNo, "booking to stock");
          const pallets = input.pallets ?? [{ quantity: input.quantity }];
          yield* references.checkAll([
            ...pallets.map(
              (pallet, index) =>
                [`pallets[${index}].palletTypeCode`, "pallet_type", pallet.palletTypeCode] as const,
            ),
            ["locationCode", "location", input.locationCode],
            ["warehouseCode", "warehouse", input.warehouseCode],
          ]);
          const total = pallets.reduce((sum, pallet) => sum + pallet.quantity, 0);
          if (Math.abs(total - input.quantity) > EPSILON) {
            return yield* new ValidationFailed({
              message: `pallet quantities add up to ${total}, not the quantity ${input.quantity}`,
            });
          }
          // Close-out checks: only warnings, but each needs a reason (docs/departures.md).
          let warnings: ReadonlyArray<string> = [];
          if (input.final !== undefined) {
            const read = yield* readJobCheckFacts(sql, job.woNo);
            if (read) {
              warnings = stockBookingWarnings(read.facts, {
                quantity: input.quantity,
                pallets: pallets.map((p) => p.quantity),
                final: input.final,
                lastOffInitials: input.lastOffInitials ?? "",
              }).map((w) => w.message);
            }
            if (warnings.length > 0 && (input.reason?.trim() ?? "") === "") {
              return yield* new ValidationFailed({
                message: `Say why, or put it right: ${warnings.join(" ")}`,
              });
            }
          }

          const inserted = yield* sql`
            INSERT INTO job_receipts ${sql.insert({
              wo_no: job.woNo,
              quantity: input.quantity,
              unit_cost: job.costPrice,
              received_at: input.receivedAt ?? new Date(),
              notes: input.notes ?? "",
              reason: input.reason?.trim() ?? "",
              final_booking: input.final === true,
              last_off_initials: input.lastOffInitials?.trim().toUpperCase() ?? "",
              check_warnings: warnings.join("\n"),
              idempotency_key: input.idempotencyKey ?? null,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
          const receiptId = inserted[0]!.id;
          const reference = receiptReference(job.woNo, receiptId);
          const movedOn = input.receivedAt && businessDate(input.receivedAt);
          const palletIds = yield* ledger.receiveMany(
            pallets.map((pallet) => ({
              type: "production_receipt" as const,
              partId: job.partId,
              quantity: pallet.quantity,
              unitCost: job.costPrice,
              // A stock job's stock is free stock; an order's or a kit's is held for it.
              worksOrderNo: job.heldForWoNo,
              palletTypeCode: pallet.palletTypeCode ?? null,
              locationCode: input.locationCode,
              warehouseCode: input.warehouseCode ?? null,
              sourceJobReceiptId: receiptId,
              reference,
              movedOn,
            })),
          );
          // The empty pallets the goods went on come off stock (docs/empty-pallets.md).
          yield* useEmptyPallets(sql, ledger, palletIds, { reference, movedOn });
          yield* markStarted(job.woNo);
          // Booked in after the job finished and its order line was done with: nobody's.
          yield* freeOvers(sql, ledger, {
            of: { woNo: job.woNo },
            reference: `WO ${job.woNo}: made over the order`,
          });
          return receiptId;
        }).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("SchemaError", Effect.die),
        );
        return yield* readReceipt(id);
      });

      const bookAndStock = Effect.fn("BookingService.bookAndStock")(function* (
        input: BookProductionToStockInput,
      ) {
        return yield* Effect.gen(function* () {
          const booking = yield* book(input.booking);
          if (booking.woNo !== input.stock.woNo) {
            return yield* new ValidationFailed({
              message: `the booking is on job ${booking.woNo}, not job ${input.stock.woNo}`,
            });
          }
          const receipt = yield* bookToStock(input.stock);
          return new ProductionToStock({ booking, receipt });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const adjustOperation = Effect.fn("BookingService.adjustOperation")(function* (input: {
        readonly operationId: number;
        readonly goodQty: number;
        readonly scrapQty: number;
        readonly notes: string;
        readonly operatorCode?: string | undefined;
      }) {
        const op = yield* lockTarget(input.operationId);
        if (op.jobStatus === "cancelled") return yield* jobState(op.woNo, "job is cancelled");
        if (op.isKit) {
          return yield* jobState(op.woNo, "a kit job's steps are booked with assembleKits");
        }
        if (Math.abs(input.goodQty) <= EPSILON && Math.abs(input.scrapQty) <= EPSILON) {
          return yield* new ValidationFailed({ message: "an adjustment needs a change" });
        }
        if (op.bookedQty + input.goodQty < -EPSILON) {
          return yield* new ValidationFailed({
            message: `the step has only ${op.bookedQty} good booked to take off`,
          });
        }
        if (op.scrappedQty + input.scrapQty < -EPSILON) {
          return yield* new ValidationFailed({
            message: `the step has only ${op.scrappedQty} scrap booked to take off`,
          });
        }
        const [latest] = yield* sql`
          SELECT id, crew_size AS "crewSize", booked_at AS "bookedAt" FROM production_bookings
          WHERE job_operation_id = ${op.id} AND corrects_id IS NULL
          ORDER BY booked_at DESC, id DESC LIMIT 1
        `.pipe(Effect.flatMap(decodeCorrected), Effect.orDie);
        // Every booking names who ran it (P5); one adjusting a booking carries its operator.
        if (!latest && input.operatorCode === undefined) {
          return yield* new ValidationFailed({
            message: "nothing is booked on the step yet: say who ran it",
          });
        }
        if (input.operatorCode !== undefined) {
          yield* references.check("operatorCode", "operator", input.operatorCode);
        }
        const inserted = yield* sql`
          INSERT INTO production_bookings ${sql.insert({
            job_operation_id: op.id,
            good_qty: input.goodQty,
            scrap_qty: input.scrapQty,
            notes: input.notes,
            operator_code: input.operatorCode ?? null,
            // Shown as a correction of the step's last booking, when it has one, and costed with
            // its crew (`correct` does the same).
            corrects_id: latest?.id ?? null,
            crew_size: latest?.crewSize ?? null,
            ...(latest ? { booked_at: latest.bookedAt } : {}),
            created_by: yield* actorId,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        yield* sql`
          UPDATE job_operations
          SET booked_qty = booked_qty + ${input.goodQty},
              scrapped_qty = scrapped_qty + ${input.scrapQty}
          WHERE id = ${op.id}
        `.pipe(Effect.orDie);
        yield* markStarted(op.woNo).pipe(Effect.orDie);
        return yield* readBooking(inserted[0]!.id);
      });

      return BookingService.of({
        adjustOperation,
        book,
        bookBatch,
        requireBookable,
        correct,
        list,
        issue,
        reverseIssue,
        bookToStock,
        bookAndStock,
      });
    }),
  );
}

const entityWords: Record<string, string> = {
  WorksOrder: "job",
  JobOperation: "operation",
  ProductionBooking: "booking",
};

/** A refused booking in words, for a batch line. */
export const refusalText = (
  error: NotFound | InvalidState | ValidationFailed | UnknownReference,
): string => {
  switch (error._tag) {
    case "NotFound":
      return `${entityWords[error.entity] ?? error.entity} ${error.key} was not found`;
    case "InvalidState":
      return `${entityWords[error.entity] ?? error.entity} ${error.key}: ${error.message}`;
    case "ValidationFailed":
      return error.message;
    case "UnknownReference":
      return `"${error.value}" is not a known ${error.field
        .replace(/Code$/, "")
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .toLowerCase()}`;
  }
};
