import {
  BoardDecision,
  BoardDecisionEvent,
  BoardDecisionOptions,
  type BoardDecisionStatus,
  BoardOtherComponent,
  type BoardProposal,
  blanksOnSheet,
  type ConfirmedBoardLine,
  CurrentUser,
  type DecideBoardSourcingInput,
  dateText,
  describePartNo,
  type InsufficientStock,
  InvalidState,
  type IssueDecidedBoardInput,
  inchesText,
  type MaterialIssue,
  NotFound,
  otherComponentName,
  type PurchaseOrder,
  partitionsOnSheet,
  permissionsFor,
  poRefText,
  ROLES,
  type Role,
  SpecPartition,
  StockBoardSheet,
  UnknownReference,
  type UseStockBoardInput,
  ValidationFailed,
} from "@rl-one/domain";
import { parseStockGrade } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { staffWhere } from "../notifications/recipients.ts";
import { BookingService } from "../production/BookingService.ts";
import { promisedToOthers, stockPromises } from "../production/boardPromises.ts";
import { voidJobSheet } from "../production/jobChanges.ts";
import { PARTITION_WITHOUT_PIECES, PIECES_PER_BOX } from "../production/pieces.ts";
import { BOARD_ISSUED, DECIDED_STOCK_PART, DECIDED_STOCK_SHEETS } from "../production/rows.ts";
import {
  BOARD_HELD,
  BOARD_NEEDED_BY,
  BOARD_NEEDED_ESTIMATED,
  BOARD_ON_ORDER,
  CUSTOMER_DUE_ON,
} from "../queues/boardSql.ts";
import { actorId } from "../shared/Actor.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { BoardPurchasing } from "./BoardPurchasing.ts";
import { UNSENT_BOARD_PO } from "./sendState.ts";

export interface ListBoardDecisionsInput {
  readonly status?: BoardDecisionStatus;
  readonly woNo?: number;
  readonly includeClosed?: boolean;
}

type DecideErrors = NotFound | InvalidState | UnknownReference | ValidationFailed;

const DecisionRow = Schema.Struct({
  ...BoardDecision.fields,
  events: Schema.optionalKey(Schema.Array(BoardDecisionEvent)),
});
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(DecisionRow));
const decodeEvents = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ decisionId: Schema.Int, ...BoardDecisionEvent.fields })),
);
const decodeLock = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, woNo: Schema.Int, status: Schema.String })),
);
const decodeJob = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      blankWidth16ths: Schema.Int,
      blankLength16ths: Schema.Int,
      dieCut: Schema.Boolean,
      partition: Schema.NullOr(SpecPartition),
      blanks: Schema.Number,
    }),
  ),
);
const decodeStockPart = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      partNo: Schema.String,
      kind: Schema.String,
      deckle16ths: Schema.NullOr(Schema.Int),
      chop16ths: Schema.NullOr(Schema.Int),
      free: Schema.Number,
    }),
  ),
);

const decodeSheetsOnJobSheet = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ partId: Schema.Int, partNo: Schema.String, sheets: Schema.Number })),
);

const decodeSheets = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      partId: Schema.Int,
      partNo: Schema.String,
      description: Schema.String,
      grade: Schema.String,
      fluteCode: Schema.NullOr(Schema.String),
      deckle16ths: Schema.Int,
      chop16ths: Schema.Int,
      free: Schema.Number,
      unitCost: Schema.Number,
      isTrim: Schema.Boolean,
    }),
  ),
);

/** A sheet, width × length in inches, as staff read it: "37.625 × 46 in". */
const sizeText = (width16ths: number | null, length16ths: number | null) =>
  width16ths && length16ths
    ? `${inchesText(width16ths / 16)} × ${inchesText(length16ths / 16)} in`
    : null;

const count = (n: number) => n.toLocaleString("en-CA");

const decodePeople = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      sentBy: Schema.NullOr(Schema.String),
      returnedBy: Schema.NullOr(Schema.String),
    }),
  ),
);

const isRole = (role: string): role is Role => (ROLES as ReadonlyArray<string>).includes(role);

/** The jobs in words, the first few by number: "job 1", "jobs 1, 2, 3 and 4 more". */
const jobsText = (woNos: ReadonlyArray<number>) =>
  woNos.length === 1
    ? `job ${woNos[0]}`
    : `jobs ${woNos.slice(0, 5).join(", ")}${woNos.length > 5 ? ` and ${woNos.length - 5} more` : ""}`;

/** The PO lots sheets were issued from, once each: "PO 41, PO unknown". */
const issuedFrom = (issues: ReadonlyArray<MaterialIssue>) =>
  [...new Set(issues.map((i) => poRefText(i.poRef)))].join(", ");

/** The decision in words, for its history: no prices, which are costs. */
export const decisionSummary = (d: BoardDecision): string => {
  const others = d.withOtherComponents ? "; its other components' board is ordered too" : "";
  if (d.choice === "stock") {
    return (
      `Stock sheets: ${count(d.sheets ?? 0)} of ` +
      `${sizeText(d.sheetDeckle16ths, d.sheetChop16ths) ?? "?"}` +
      `${d.numberUp ? `, ${d.numberUp} up` : ""} (${d.stockPartNo ?? "?"})${others}`
    );
  }
  if (d.choice === "order") {
    return (
      `Order ${count(d.sheets ?? 0)} sheets of ${d.grade}` +
      `${sizeText(d.sheetDeckle16ths, d.sheetChop16ths)?.replace(/^/, ", ") ?? ""}` +
      ` from ${d.supplierName ?? d.supplierCode}` +
      `${d.withMillScores ? "" : ", without mill scores"}` +
      `${d.dueOn ? `, due ${dateText(d.dueOn)}` : ""}${others}`
    );
  }
  return "";
};

/**
 * Board sourcing decisions (domain BoardDecision.ts): the office sends a job, the decider
 * chooses stock sheets or an order or sends it back, and the office processes it. An order is
 * raised through `BoardPurchasing.raise`, the same path as Board to order, so a job whose
 * board is already covered is never ordered twice.
 */
export class BoardDecisions extends Context.Service<
  BoardDecisions,
  {
    readonly list: (input: ListBoardDecisionsInput) => Effect.Effect<ReadonlyArray<BoardDecision>>;
    readonly get: (id: number) => Effect.Effect<BoardDecision, NotFound>;
    readonly send: (input: {
      readonly woNo: number;
      readonly note?: string;
    }) => Effect.Effect<BoardDecision, NotFound | InvalidState, CurrentUser>;
    readonly options: (id: number) => Effect.Effect<BoardDecisionOptions, NotFound>;
    readonly decide: (
      input: DecideBoardSourcingInput,
    ) => Effect.Effect<BoardDecision, DecideErrors, CurrentUser>;
    readonly sendBack: (input: {
      readonly id: number;
      readonly note: string;
    }) => Effect.Effect<BoardDecision, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /**
     * With `issue`, a stock decision's sheets are issued to the job in the same transaction, so
     * a refused issue leaves the decision waiting to be processed.
     */
    readonly process: (input: {
      readonly id: number;
      readonly issue?: IssueDecidedBoardInput;
      readonly addToPoNo?: number;
    }) => Effect.Effect<
      {
        readonly decision: BoardDecision;
        readonly purchaseOrder: PurchaseOrder | null;
        readonly otherOrders: ReadonlyArray<PurchaseOrder>;
        readonly issuedSheets: number;
      },
      DecideErrors | InsufficientStock,
      CurrentUser
    >;
    readonly cancel: (input: {
      readonly id: number;
      readonly reason?: string;
    }) => Effect.Effect<BoardDecision, NotFound | InvalidState, CurrentUser>;
    /**
     * Every stock board sheet with free stock, of any grade, for the stock board picker: what is
     * left of it past the jobs it is promised to, but for job `woNo`'s own.
     */
    readonly stockSheets: (woNo?: number) => Effect.Effect<ReadonlyArray<StockBoardSheet>>;
    /**
     * Board to order's "Use stock board": sends the job for a decision when it has none open
     * (or sends a returned one again), then decides stock sheets on it.
     */
    readonly useStock: (
      input: UseStockBoardInput,
    ) => Effect.Effect<BoardDecision, DecideErrors, CurrentUser>;
  }
>()("rl-one/purchasing/BoardDecisions") {
  static readonly layer = Layer.effect(
    BoardDecisions,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const board = yield* BoardPurchasing;
      const notifications = yield* NotificationRepo;
      const bookings = yield* BookingService;

      const select = sql`
        SELECT d.id, d.status, d.wo_no AS "woNo", w.status AS "jobStatus",
               l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
               coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
               c.code AS "customerCode", c.name AS "customerName",
               s.item_no AS "specNo", p.part_no AS "partNo",
               coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                 AS description,
               w.quantity::float8 AS "jobQuantity", w.due_on::text AS "jobDueOn",
               w.job_sheet_printed_at AS "jobSheetPrintedAt",
               w.job_sheet_void_note AS "jobSheetVoidNote",
               ${sql.literal(CUSTOMER_DUE_ON)}::text AS "customerDueOn",
               ${sql.literal(BOARD_NEEDED_BY)}::text AS "boardRequiredOn",
               ${sql.literal(BOARD_NEEDED_ESTIMATED)} AS "boardRequiredEstimated",
               coalesce(m.grade, bm.grade, '') AS grade,
               coalesce(m.flute_code, bm.flute_code) AS "fluteCode",
               ${sql.literal(BOARD_ON_ORDER)} AS "boardOnOrder",
               ${sql.literal(BOARD_HELD)} AS "boardHeld",
               ${sql.literal(BOARD_ISSUED)} AS "boardIssued",
               d.send_note AS "sendNote", d.sent_at AS "sentAt",
               (SELECT u.name FROM auth_user u WHERE u.id = d.sent_by) AS "sentByName",
               d.choice, d.stock_part_id AS "stockPartId", sp.part_no AS "stockPartNo",
               d.supplier_code AS "supplierCode", su.name AS "supplierName",
               (CASE WHEN d.status = 'decided' AND d.choice = 'order' THEN (
                  SELECT max(po.po_no) FROM purchase_orders po
                  WHERE po.supplier_code = d.supplier_code AND ${sql.literal(UNSENT_BOARD_PO)}
                ) END) AS "openPoNo",
               d.sheets, d.number_up AS "numberUp",
               d.sheet_deckle_16ths AS "sheetDeckle16ths", d.sheet_chop_16ths AS "sheetChop16ths",
               d.price_per_msf::float8 AS "pricePerMsf", d.due_on::text AS "dueOn",
               d.with_mill_scores AS "withMillScores",
               d.with_other_components AS "withOtherComponents",
               d.decision_note AS "decisionNote", d.decided_at AS "decidedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = d.decided_by) AS "decidedByName",
               d.return_note AS "returnNote", d.returned_at AS "returnedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = d.returned_by) AS "returnedByName",
               d.processed_at AS "processedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = d.processed_by) AS "processedByName",
               d.po_no AS "poNo", d.cancel_reason AS "cancelReason",
               d.cancelled_at AS "cancelledAt"
        FROM board_decisions d
        JOIN works_orders w ON w.wo_no = d.wo_no
        JOIN parts p ON p.id = w.part_id
        LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
        LEFT JOIN specs s ON s.id = v.spec_id
        LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
        LEFT JOIN materials m ON m.id = sm.material_id
        LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
        LEFT JOIN materials bm ON bm.id = bp.material_id
        LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
        LEFT JOIN sales_orders so ON so.order_no = l.order_no
        LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
        LEFT JOIN parts sp ON sp.id = d.stock_part_id
        LEFT JOIN suppliers su ON su.code = d.supplier_code
      `;

      /** Decisions matching `where`, each with its history. */
      const fetch = Effect.fn("BoardDecisions.fetch")(function* (
        where: Statement.Fragment,
        order: "newest" | "oldest",
      ) {
        const rows = yield* sql`
          ${select} WHERE ${where}
          ORDER BY ${order === "newest" ? sql`d.sent_at DESC, d.id DESC` : sql`d.id`}
          LIMIT 500
        `.pipe(Effect.flatMap(decodeRows), Effect.orDie);
        if (rows.length === 0) return [];
        const events = yield* sql`
          SELECT e.decision_id AS "decisionId", e.action, e.summary, e.note,
                 said_by(u.name, e.via_ai) AS "byName", e.created_at AS at
          FROM board_decision_events e LEFT JOIN auth_user u ON u.id = e.created_by
          WHERE e.decision_id IN ${sql.in(rows.map((r) => r.id))}
          ORDER BY e.id
        `.pipe(Effect.flatMap(decodeEvents), Effect.orDie);
        return rows.map(
          (r) =>
            new BoardDecision({
              ...r,
              events: events
                .filter((e) => e.decisionId === r.id)
                .map(({ decisionId: _, ...e }) => new BoardDecisionEvent(e)),
            }),
        );
      });

      const list = Effect.fn("BoardDecisions.list")(function* (input: ListBoardDecisionsInput) {
        const where = [
          ...(input.status ? [sql`d.status = ${input.status}`] : []),
          ...(input.woNo !== undefined ? [sql`d.wo_no = ${input.woNo}`] : []),
          ...(input.status === undefined && input.woNo === undefined && !input.includeClosed
            ? [sql`d.status IN ('awaiting_decision', 'decided', 'returned')`]
            : []),
        ];
        return yield* fetch(
          where.length === 0 ? sql`true` : sql.and(where),
          input.woNo !== undefined ? "oldest" : "newest",
        );
      });

      const get = Effect.fn("BoardDecisions.get")(function* (id: number) {
        const [decision] = yield* fetch(sql`d.id = ${id}`, "oldest");
        if (!decision) return yield* new NotFound({ entity: "BoardDecision", key: String(id) });
        return decision;
      });

      const event = Effect.fn("BoardDecisions.event")(function* (
        id: number,
        action: BoardDecision["events"][number]["action"],
        fields: { readonly summary?: string; readonly note?: string } = {},
      ) {
        const by = yield* actorId;
        yield* sql`
          INSERT INTO board_decision_events ${sql.insert({
            decision_id: id,
            action,
            summary: fields.summary ?? "",
            note: fields.note?.trim() ?? "",
            created_by: by,
          })}
        `.pipe(Effect.orDie);
      });

      /**
       * Tells who sent decision `id` for a decision (`sender`), or who last sent it back
       * (`returner`), what just happened to it, on the bell and their devices (a `change`
       * notification on the job, docs/notifications.md). Nobody is told of their own step, and
       * only staff who can open Board decisions are told.
       */
      const tell = Effect.fn("BoardDecisions.tell")(function* (
        id: number,
        who: "sender" | "returner",
        what: string,
      ) {
        const user = yield* CurrentUser;
        const [people] = yield* sql`
          SELECT sent_by AS "sentBy", returned_by AS "returnedBy"
          FROM board_decisions WHERE id = ${id}
        `.pipe(Effect.flatMap(decodePeople), Effect.orDie);
        const userId = who === "sender" ? people?.sentBy : people?.returnedBy;
        if (!userId || userId === user.id) return;
        const [staff] = yield* staffWhere(sql, sql`u.id = ${userId}`);
        if (!staff || !permissionsFor(staff.roles.filter(isRole)).includes("purchasing.view")) {
          return;
        }
        const decision = yield* get(id);
        yield* notifications.notify([
          {
            userId,
            kind: "change",
            actorId: user.id,
            actorName: user.name || user.email,
            recordKind: "job",
            recordKey: String(decision.woNo),
            recordLabel: `Job ${decision.woNo}${decision.customerName ? ` · ${decision.customerName}` : ""}`,
            path: `/board-decisions?view=${who === "sender" ? "returned" : "decide"}`,
            commentId: null,
            excerpt: excerptOf(what),
          },
        ]);
      });

      /** Locks decision `id` for a change; refuses it unless it is in one of `allowed`. */
      const lock = Effect.fn("BoardDecisions.lock")(function* (
        id: number,
        allowed: ReadonlyArray<BoardDecisionStatus>,
        doing: string,
      ) {
        const [row] = yield* sql`
          SELECT id, wo_no AS "woNo", status FROM board_decisions WHERE id = ${id} FOR UPDATE
        `.pipe(Effect.flatMap(decodeLock), Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "BoardDecision", key: String(id) });
        if (!allowed.includes(row.status as BoardDecisionStatus)) {
          const now: Record<string, string> = {
            awaiting_decision: "is still waiting for a decision",
            decided: "is decided and waiting to be processed",
            returned: "was sent back to the office",
            processed: "has been processed",
            cancelled: "was cancelled",
          };
          return yield* new InvalidState({
            entity: "BoardDecision",
            key: String(id),
            message: `Can't ${doing}: the board decision for job ${row.woNo} ${now[row.status] ?? row.status}`,
          });
        }
        return row;
      });

      const send = Effect.fn("BoardDecisions.send")(
        function* (input: { readonly woNo: number; readonly note?: string }) {
          const by = yield* actorId;
          const [job] = yield* sql`
            SELECT w.status FROM works_orders w WHERE w.wo_no = ${input.woNo} FOR UPDATE
          `.pipe(Effect.orDie);
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          if (job.status !== "open" && job.status !== "in_progress") {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(input.woNo),
              message: `Job ${input.woNo} is ${job.status === "cancelled" ? "cancelled" : "complete"}: it needs no board decision`,
            });
          }
          const [open] = yield* sql`
            SELECT id, wo_no AS "woNo", status FROM board_decisions
            WHERE wo_no = ${input.woNo} AND status IN ('awaiting_decision', 'decided', 'returned')
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeLock), Effect.orDie);
          if (open && open.status !== "returned") {
            return yield* new InvalidState({
              entity: "BoardDecision",
              key: String(open.id),
              message:
                open.status === "decided"
                  ? `Job ${input.woNo}'s board is decided and waiting to be processed`
                  : `Job ${input.woNo} is already waiting for a board decision`,
            });
          }
          const proposal = yield* board.forDecision(input.woNo);
          if (proposal === null) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(input.woNo),
              message: `Job ${input.woNo} takes no board to buy: its item names a stock sheet or no board grade, is bought in, or it is a kit`,
            });
          }
          const note = input.note?.trim() ?? "";
          if (open) {
            // Sent again after it came back: a fresh decision on the same record.
            yield* sql`
              UPDATE board_decisions
              SET status = 'awaiting_decision', sent_by = ${by}, sent_at = now(),
                  send_note = ${note}, choice = NULL, stock_part_id = NULL,
                  supplier_code = NULL, sheets = NULL, number_up = NULL,
                  sheet_deckle_16ths = NULL, sheet_chop_16ths = NULL, price_per_msf = NULL,
                  due_on = NULL, with_mill_scores = true, with_other_components = false,
                  decision_note = '', decided_by = NULL,
                  decided_at = NULL
              WHERE id = ${open.id}
            `.pipe(Effect.orDie);
            yield* event(open.id, "resent", { note });
            yield* tell(
              open.id,
              "returner",
              note
                ? `Sent for a board decision again, with the answer: ${note}`
                : "Sent for a board decision again, with no answer",
            );
            return yield* get(open.id);
          }
          const [created] = yield* sql`
            INSERT INTO board_decisions ${sql.insert({
              wo_no: input.woNo,
              send_note: note,
              sent_by: by,
            })}
            RETURNING id
          `.pipe(Effect.orDie);
          const id = created!.id as number;
          yield* event(id, "sent", { note });
          return yield* get(id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /** The stock sheets job `woNo`'s job sheet prints; null when no decision chose any. */
      const sheetsOnJobSheet = Effect.fn("BoardDecisions.sheetsOnJobSheet")(function* (
        woNo: number,
      ) {
        const [row] = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo",
                 ${sql.literal(DECIDED_STOCK_SHEETS)} AS sheets
          FROM works_orders w JOIN parts p ON p.id = ${sql.literal(DECIDED_STOCK_PART)}
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeSheetsOnJobSheet), Effect.orDie);
        return row ?? null;
      });

      /**
       * Runs a change to a decision on job `woNo`, then voids the job sheet already printed when
       * the change put the job on stock sheets, on others, or off them: that copy prints the
       * wrong board. A decision to order leaves the item's own board on it, so it stands.
       */
      const voidingSheet = (woNo: number) =>
        Effect.fnUntraced(function* <A, E, R>(change: Effect.Effect<A, E, R>) {
          const before = yield* sheetsOnJobSheet(woNo);
          const result = yield* change;
          const after = yield* sheetsOnJobSheet(woNo);
          if (before?.partId !== after?.partId || before?.sheets !== after?.sheets) {
            yield* voidJobSheet(
              sql,
              woNo,
              before === null
                ? "stock sheets were chosen for its board after it was printed"
                : `its board changed from ${count(before.sheets)} stock sheets of ${describePartNo(before.partNo)}`,
            );
          }
          return result;
        });

      /**
       * The job's blank, whether it may turn, and the blanks it takes. No blank for a partition
       * with no pieces on file: the one its item has is no piece of it, so nothing is fitted.
       */
      const jobFacts = Effect.fn("BoardDecisions.jobFacts")(function* (woNo: number) {
        const [job] = yield* sql`
          SELECT w.status,
                 CASE WHEN ${sql.literal(PARTITION_WITHOUT_PIECES)} THEN 0
                      ELSE coalesce(v.blank_width_16ths, 0) END AS "blankWidth16ths",
                 CASE WHEN ${sql.literal(PARTITION_WITHOUT_PIECES)} THEN 0
                      ELSE coalesce(v.blank_length_16ths, 0) END AS "blankLength16ths",
                 coalesce(v.die_cut, false) AS "dieCut", v.partition_pieces AS partition,
                 (w.quantity * ${sql.literal(PIECES_PER_BOX)})::float8 AS blanks
          FROM works_orders w JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeJob), Effect.orDie);
        return job!;
      });

      const options = Effect.fn("BoardDecisions.options")(function* (id: number) {
        const decision = yield* get(id);
        const proposal = yield* board.forDecision(decision.woNo);
        const others = proposal === null ? [] : yield* board.othersFor(decision.woNo);
        const job = yield* jobFacts(decision.woNo);
        return new BoardDecisionOptions({
          decision,
          proposal,
          others: others.map(
            (p) =>
              new BoardOtherComponent({
                component: p.component,
                grade: p.grade,
                fluteCode: p.fluteCode,
                sheetDeckle16ths: p.sheetDeckle16ths,
                sheetChop16ths: p.sheetChop16ths,
                neededSheets: p.neededSheets,
                freeSheets: p.freeSheets,
                sheets: p.sheets,
                supplierCode: p.supplierCode,
                supplierName:
                  p.suppliers.find((s) => s.supplierCode === p.supplierCode)?.supplierName ?? null,
                problem: p.problem,
              }),
          ),
          blanks: job.blanks,
          problem:
            proposal === null
              ? decision.jobStatus === "open" || decision.jobStatus === "in_progress"
                ? `Job ${decision.woNo} takes no board to buy: its item names a stock sheet or no board grade.`
                : `Job ${decision.woNo} is ${decision.jobStatus === "cancelled" ? "cancelled" : "complete"}.`
              : proposal.problem,
        });
      });

      const decide = Effect.fn("BoardDecisions.decide")(
        function* (input: DecideBoardSourcingInput) {
          const by = yield* actorId;
          const row = yield* lock(input.id, ["awaiting_decision", "decided"], "decide");
          if (input.wasDecidedAt !== undefined) {
            const now = yield* get(input.id);
            if ((now.decidedAt?.getTime() ?? null) !== (input.wasDecidedAt?.getTime() ?? null)) {
              return yield* new InvalidState({
                entity: "BoardDecision",
                key: String(input.id),
                message: `${now.decidedByName ?? "Somebody else"} has just decided the board for job ${row.woNo}. Close this to see it, then change it if you need to`,
              });
            }
          }
          const job = yield* jobFacts(row.woNo);
          const note = input.note?.trim() ?? "";
          if (input.choice === "stock") {
            if (input.stockPartId === undefined) {
              return yield* new ValidationFailed({ message: "Choose the stock sheet to use" });
            }
            // One decision on a sheet at a time, so two cannot both take the last of it.
            yield* sql`
              SELECT id FROM parts WHERE id = ${input.stockPartId} FOR NO KEY UPDATE
            `.pipe(Effect.orDie);
            const [part] = yield* sql`
              SELECT p.part_no AS "partNo", p.kind, p.deckle_16ths AS "deckle16ths",
                     p.chop_16ths AS "chop16ths",
                     coalesce((SELECT sum(pl.quantity) FROM pallets pl
                               WHERE pl.part_id = p.id AND pl.quantity > 0
                                 AND pl.works_order_no IS NULL
                                 AND pl.not_as_ordered IS NULL), 0)::float8 AS free
              FROM parts p WHERE p.id = ${input.stockPartId}
            `.pipe(Effect.flatMap(decodeStockPart), Effect.orDie);
            if (!part) {
              return yield* new UnknownReference({
                field: "stockPartId",
                value: String(input.stockPartId),
              });
            }
            if (part.kind !== "board" || !part.deckle16ths || !part.chop16ths) {
              return yield* new ValidationFailed({
                message: `${part.partNo} is not a board sheet with a size`,
              });
            }
            const promises = yield* stockPromises(sql, [input.stockPartId]);
            const promised = promisedToOthers(promises, input.stockPartId, row.woNo);
            const left = Math.max(part.free - promised, 0);
            if (input.sheets > left) {
              const to = promises.filter((p) => p.woNo !== row.woNo).map((p) => p.woNo);
              return yield* new ValidationFailed({
                message:
                  promised > 0
                    ? `Only ${count(left)} free sheets of ${describePartNo(part.partNo)} are left: ${count(part.free)} are in stock and ${count(promised)} are promised to ${jobsText(to)}`
                    : `Only ${count(part.free)} free sheets of ${describePartNo(part.partNo)} are in stock`,
              });
            }
            const fit =
              partitionsOnSheet(job.partition, part.deckle16ths / 16, part.chop16ths / 16) ??
              blanksOnSheet(
                job.blankWidth16ths,
                job.blankLength16ths,
                part.deckle16ths,
                part.chop16ths,
                job.dieCut,
              );
            if (job.blankWidth16ths > 0 && job.blankLength16ths > 0 && fit.up <= 0) {
              return yield* new ValidationFailed({
                message: `The job's ${job.partition ? "partition" : "blank"} does not fit on ${describePartNo(part.partNo)}`,
              });
            }
            yield* sql`
              UPDATE board_decisions
              SET status = 'decided', choice = 'stock', stock_part_id = ${input.stockPartId},
                  supplier_code = NULL, sheets = ${input.sheets},
                  number_up = ${fit.up > 0 ? fit.up : null},
                  sheet_deckle_16ths = ${part.deckle16ths}, sheet_chop_16ths = ${part.chop16ths},
                  price_per_msf = NULL, due_on = NULL, with_mill_scores = true,
                  with_other_components = ${input.withOtherComponents ?? false},
                  decision_note = ${note}, decided_by = ${by}, decided_at = now()
              WHERE id = ${row.id}
            `.pipe(Effect.orDie, voidingSheet(row.woNo));
          } else {
            if (input.supplierCode === undefined) {
              return yield* new ValidationFailed({ message: "Choose the supplier to order from" });
            }
            const proposal = yield* board.forDecision(row.woNo);
            if (proposal === null) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(row.woNo),
                message: `Job ${row.woNo} takes no board to buy: use stock sheets instead`,
              });
            }
            if (proposal.problem !== null) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(row.woNo),
                message: proposal.problem,
              });
            }
            if (!proposal.suppliers.some((s) => s.supplierCode === input.supplierCode)) {
              return yield* new ValidationFailed({
                message: `${input.supplierCode} does not sell ${proposal.grade}: choose a supplier with a price for it`,
              });
            }
            yield* sql`
              UPDATE board_decisions
              SET status = 'decided', choice = 'order', stock_part_id = NULL,
                  supplier_code = ${input.supplierCode}, sheets = ${input.sheets},
                  number_up = ${proposal.numberUp},
                  sheet_deckle_16ths = ${proposal.sheetDeckle16ths || null},
                  sheet_chop_16ths = ${proposal.sheetChop16ths || null},
                  price_per_msf = ${input.pricePerMsf ?? null},
                  due_on = ${input.dueOn ?? proposal.requiredBy}::date,
                  -- Plain sheets only when the item has mill scores to leave off.
                  with_mill_scores = ${
                    proposal.millScores16ths.length === 0 || (input.withMillScores ?? true)
                  },
                  with_other_components = ${input.withOtherComponents ?? false},
                  decision_note = ${note}, decided_by = ${by}, decided_at = now()
              WHERE id = ${row.id}
            `.pipe(Effect.orDie, voidingSheet(row.woNo));
          }
          const decided = yield* get(row.id);
          yield* event(row.id, "decided", { summary: decisionSummary(decided), note });
          return yield* get(row.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const sendBack = Effect.fn("BoardDecisions.sendBack")(
        function* (input: { readonly id: number; readonly note: string }) {
          const by = yield* actorId;
          const note = input.note.trim();
          if (note === "") {
            return yield* new ValidationFailed({
              message: "Say what the office needs to answer or change",
            });
          }
          const row = yield* lock(input.id, ["awaiting_decision", "decided"], "send it back");
          yield* sql`
            UPDATE board_decisions
            SET status = 'returned', return_note = ${note}, returned_by = ${by},
                returned_at = now()
            WHERE id = ${row.id}
          `.pipe(Effect.orDie, voidingSheet(row.woNo));
          yield* event(row.id, "returned", { note });
          yield* tell(row.id, "sender", `Board decision sent back to the office: ${note}`);
          return yield* get(row.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /** Issues a stock decision's sheets to its job, unless it is an order or has board already. */
      const issueDecided = Effect.fn("BoardDecisions.issueDecided")(function* (
        decision: BoardDecision,
        { wasDecidedAt, ...issue }: IssueDecidedBoardInput,
      ) {
        const refused = (message: string) =>
          new InvalidState({ entity: "BoardDecision", key: String(decision.id), message });
        if (decision.decidedAt?.getTime() !== wasDecidedAt?.getTime()) {
          return yield* refused(
            `The board decision for job ${decision.woNo} has just been changed: check its sheets, then process it`,
          );
        }
        if (decision.choice !== "stock" || decision.stockPartId === null) {
          return yield* refused(
            `Can't issue board to job ${decision.woNo}: its board is being ordered from a supplier`,
          );
        }
        if (decision.boardIssued > 0) {
          return yield* refused(
            `Job ${decision.woNo} already has ${count(decision.boardIssued)} sheets of board issued: process the decision without issuing, or issue more from the job's page`,
          );
        }
        return yield* bookings.issue({
          ...issue,
          woNo: decision.woNo,
          partId: decision.stockPartId,
          // The decision is the say-so for a sheet that is not the board the spec names.
          substitute: true,
        });
      });

      const process = Effect.fn("BoardDecisions.process")(
        function* (input: {
          readonly id: number;
          readonly issue?: IssueDecidedBoardInput;
          readonly addToPoNo?: number;
        }) {
          yield* holdNumbers(sql, "purchase");
          const by = yield* actorId;
          if (input.issue !== undefined) {
            // The job before its decision, as `send` locks them, so the two can't wait on each
            // other; and nobody can issue its board from the job's page meanwhile.
            yield* sql`
              SELECT wo_no FROM works_orders
              WHERE wo_no = (SELECT wo_no FROM board_decisions WHERE id = ${input.id})
              FOR UPDATE
            `;
          }
          const row = yield* lock(input.id, ["decided"], "process it");
          const decision = yield* get(row.id);
          const issues =
            input.issue === undefined ? [] : yield* issueDecided(decision, input.issue);
          const issuedSheets = issues.reduce((sum, i) => sum + i.quantity, 0);
          const lines: Array<ConfirmedBoardLine> = [];
          if (decision.choice === "order") {
            lines.push({
              worksOrderNo: decision.woNo,
              supplierCode: decision.supplierCode!,
              quantity: decision.sheets!,
              ...(decision.pricePerMsf !== null ? { pricePerMsf: decision.pricePerMsf } : {}),
              ...(decision.dueOn !== null ? { dueOn: decision.dueOn } : {}),
              withMillScores: decision.withMillScores,
            });
          }
          // The other components as Board to order proposes them now: one covered since is left
          // out, one it can't propose stays there and the history says so.
          const others = decision.withOtherComponents ? yield* board.othersFor(decision.woNo) : [];
          const toOrder = others.filter((p) => p.problem === null && p.sheets > 0);
          for (const p of toOrder) {
            lines.push({
              worksOrderNo: decision.woNo,
              component: p.component,
              supplierCode: p.supplierCode!,
              quantity: p.sheets,
              ...(decision.dueOn !== null ? { dueOn: decision.dueOn } : {}),
            });
          }
          const orders =
            lines.length === 0
              ? []
              : yield* board.raise({
                  lines,
                  ...(input.addToPoNo !== undefined ? { addToPoNo: input.addToPoNo } : {}),
                  ...(decision.decisionNote.trim() ? { notes: decision.decisionNote.trim() } : {}),
                });
          // Nothing to order: free sheets of its own size cover it.
          for (const p of others.filter((o) => o.sheets === 0 && o.freeSheets > 0)) {
            yield* board.holdFree({ woNo: decision.woNo, component: p.component });
          }
          const purchaseOrder =
            decision.choice === "order"
              ? (orders.find((o) => o.supplierCode === decision.supplierCode) ?? null)
              : null;
          const otherOrders = orders.filter((o) => o !== purchaseOrder);
          const orderOf = (p: BoardProposal) =>
            orders.find((o) => o.supplierCode === p.supplierCode)?.poNo;
          const summary = [
            decision.choice === "order"
              ? purchaseOrder
                ? purchaseOrder.poNo === input.addToPoNo
                  ? `Added to board PO ${purchaseOrder.poNo}`
                  : `Board PO ${purchaseOrder.poNo} raised`
                : "No board PO was raised"
              : `Job sheet prints stock sheet ${decision.stockPartNo ?? ""}`.trim(),
            ...(issues.length > 0
              ? [`${count(issuedSheets)} sheets issued to the job from ${issuedFrom(issues)}`]
              : []),
            ...others.map((p) =>
              p.sheets === 0 && p.freeSheets > 0
                ? `${otherComponentName(p.component)}: ${count(p.freeSheets)} free sheets held for the job`
                : p.problem !== null
                  ? `${otherComponentName(p.component)} still to order: ${p.problem}`
                  : `${otherComponentName(p.component)} on board PO ${orderOf(p)}`,
            ),
          ].join("; ");
          yield* sql`
            UPDATE board_decisions
            SET status = 'processed', processed_by = ${by}, processed_at = now(),
                po_no = ${purchaseOrder?.poNo ?? null}
            WHERE id = ${row.id}
          `.pipe(Effect.orDie);
          yield* event(row.id, "processed", { summary });
          return { decision: yield* get(row.id), purchaseOrder, otherOrders, issuedSheets };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancel = Effect.fn("BoardDecisions.cancel")(
        function* (input: { readonly id: number; readonly reason?: string }) {
          const by = yield* actorId;
          const row = yield* lock(
            input.id,
            ["awaiting_decision", "decided", "returned"],
            "cancel it",
          );
          const reason = input.reason?.trim() ?? "";
          yield* sql`
            UPDATE board_decisions
            SET status = 'cancelled', cancel_reason = ${reason}, cancelled_by = ${by},
                cancelled_at = now()
            WHERE id = ${row.id}
          `.pipe(Effect.orDie, voidingSheet(row.woNo));
          yield* event(row.id, "cancelled", { note: reason });
          return yield* get(row.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const stockSheets = Effect.fn("BoardDecisions.stockSheets")(function* (woNo?: number) {
        const rows = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", coalesce(p.description, '') AS description,
                 m.grade, m.flute_code AS "fluteCode", p.deckle_16ths AS "deckle16ths",
                 p.chop_16ths AS "chop16ths", f.free::float8 AS free,
                 (CASE WHEN p.trim_tracked THEN 0
                       WHEN f.free > 0 AND f.cost > 0 THEN f.cost / f.free
                       ELSE coalesce(p.sheet_cost, 0) END)::float8 AS "unitCost",
                 p.trim_tracked AS "isTrim"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS free,
                   coalesce(sum(pl.quantity * pl.unit_cost), 0) AS cost
            FROM pallets pl
            WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.works_order_no IS NULL
              AND pl.not_as_ordered IS NULL
          ) f
          WHERE p.kind = 'board' AND (p.is_stock_board OR p.trim_tracked) AND p.active
            AND f.free > 0 AND p.deckle_16ths > 0 AND p.chop_16ths > 0
          ORDER BY m.grade, p.trim_tracked DESC, p.part_no
        `.pipe(Effect.flatMap(decodeSheets), Effect.orDie);
        const promises = yield* stockPromises(
          sql,
          rows.map((r) => r.partId),
        );
        return rows.map((r) => {
          const promised = Math.min(promisedToOthers(promises, r.partId, woNo), r.free);
          const parsed = parseStockGrade(r.grade, r.fluteCode);
          return new StockBoardSheet({
            partId: r.partId,
            partNo: r.partNo,
            description: r.description,
            grade: r.grade,
            fluteCode: r.fluteCode,
            gradeKey: parsed?.grade ?? null,
            flute: parsed?.flute ?? (r.fluteCode?.trim().toUpperCase() || null),
            liner: parsed?.liner ?? null,
            sheetW: r.deckle16ths / 16,
            sheetL: r.chop16ths / 16,
            free: r.free - promised,
            promised,
            unitCost: Math.round(r.unitCost * 10000) / 10000,
            isTrim: r.isTrim,
          });
        });
      });

      const useStock = Effect.fn("BoardDecisions.useStock")(
        function* (input: UseStockBoardInput) {
          const [open] = yield* sql`
            SELECT id, wo_no AS "woNo", status FROM board_decisions
            WHERE wo_no = ${input.woNo} AND status IN ('awaiting_decision', 'decided', 'returned')
            ORDER BY id DESC LIMIT 1
          `.pipe(Effect.flatMap(decodeLock), Effect.orDie);
          const id =
            open && open.status !== "returned"
              ? open.id
              : (yield* send({ woNo: input.woNo, note: "Put on stock board from Board to order" }))
                  .id;
          return yield* decide({
            id,
            choice: "stock",
            stockPartId: input.stockPartId,
            sheets: input.sheets,
            ...(input.note !== undefined ? { note: input.note } : {}),
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return BoardDecisions.of({
        stockSheets,
        useStock,
        list,
        get,
        send,
        options,
        decide,
        sendBack,
        process,
        cancel,
      });
    }),
  ).pipe(Layer.provide(NotificationRepo.layer), Layer.provide(BookingService.layer));
}
