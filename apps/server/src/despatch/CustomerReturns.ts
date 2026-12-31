import {
  businessDate,
  CUSTOMER_RETURN_REASON_LABELS,
  CurrentUser,
  CustomerReturn,
  CustomerReturnLine,
  CustomerReturnReason,
  InvalidState,
  type IsoDate,
  isWholeEnough,
  type ListCustomerReturnsPayload,
  laterDate,
  NotFound,
  type RecordCustomerReturnPayload,
  ReturnNoCredit,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { requireOpenDay } from "../finance/periods.ts";
import { InvoiceService } from "../invoicing/InvoiceService.ts";
import { excerptOf, NotificationRepo } from "../notifications/NotificationRepo.ts";
import { activeWith, canOpen, staffWhere } from "../notifications/recipients.ts";
import { JobFactory } from "../production/JobFactory.ts";
import { actorId } from "../shared/Actor.ts";
import { withoutContacts } from "../shared/Contacts.ts";
import { References } from "../shared/References.ts";
import { findRecords } from "../shared/recordNames.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { RETURN_TO_CREDIT } from "./returnsToCredit.ts";

export interface CreditCustomerReturnInput {
  readonly returnNo: number;
  readonly narrative?: string;
  readonly creditDate?: IsoDate;
  readonly creditRef?: string;
  /** Charges of the invoice to credit with the goods. */
  readonly charges?: ReadonlyArray<{ readonly invoiceLineId: number; readonly quantity: number }>;
}

const HeadRow = CustomerReturn.mapFields(({ lines, totalQuantity, scrappedValue, ...rest }) => ({
  ...rest,
  noCredit: Schema.NullOr(Schema.toCodecJson(ReturnNoCredit)),
}));
const LineRow = Schema.Struct({ ...CustomerReturnLine.fields, returnId: Schema.Int });
const decodeHeads = Schema.decodeUnknownEffect(Schema.Array(HeadRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));

const DespatchRow = Schema.Struct({
  despatchNo: Schema.Int,
  status: Schema.String,
  customerCode: Schema.String,
  despatchDate: Schema.String,
});
const decodeDespatch = Schema.decodeUnknownEffect(Schema.Array(DespatchRow));

const ReturnableRow = Schema.Struct({
  id: Schema.Int,
  salesOrderLineId: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  returned: Schema.Number,
  unitCost: Schema.Number,
  lineStatus: Schema.String,
});
const decodeReturnable = Schema.decodeUnknownEffect(Schema.Array(ReturnableRow));

const ReturnRow = Schema.Struct({
  id: Schema.Int,
  despatchNo: Schema.Int,
  customerCode: Schema.String,
  reason: CustomerReturnReason,
  creditNoteNo: Schema.NullOr(Schema.Int),
  creditNoteStatus: Schema.NullOr(Schema.String),
  cancelled: Schema.Boolean,
  reopenLines: Schema.Boolean,
  /** The invoice its goods came off before issue: a credit would give the money back twice. */
  takenOffInvoiceNo: Schema.NullOr(Schema.Int),
});
const decodeReturnRows = Schema.decodeUnknownEffect(Schema.Array(ReturnRow));
const alreadyOff = (ret: typeof ReturnRow.Type) =>
  `Return ${ret.id} came off invoice ${ret.takenOffInvoiceNo} before it was issued, so a credit would give the money back twice. If it is owed one, press Needs a credit after all first`;

const InvoiceRow = Schema.Struct({
  id: Schema.Int,
  invoiceNo: Schema.Int,
  type: Schema.String,
  status: Schema.String,
  customerCode: Schema.String,
  restocked: Schema.Boolean,
});
const decodeInvoices = Schema.decodeUnknownEffect(Schema.Array(InvoiceRow));

const CreditLineRow = Schema.Struct({
  lineNo: Schema.Int,
  quantity: Schema.Number,
  invoiceLineId: Schema.NullOr(Schema.Int),
});
const decodeCreditLines = Schema.decodeUnknownEffect(Schema.Array(CreditLineRow));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** A line of a return being cancelled, with its order line as it stands now. */
const CancelLineRow = Schema.Struct({
  salesOrderLineId: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  partNo: Schema.String,
  quantity: Schema.Number,
  palletId: Schema.NullOr(Schema.Int),
  ordered: Schema.Number,
  despatchedQty: Schema.Number,
  /** The last live BOL that shipped the order line after the return was recorded. */
  shippedAgainOn: Schema.NullOr(Schema.Int),
});
const decodeCancelLines = Schema.decodeUnknownEffect(Schema.Array(CancelLineRow));

const ToReplaceRow = Schema.Struct({
  id: Schema.Int,
  salesOrderLineId: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  ownWoNo: Schema.NullOr(Schema.Int),
});
const decodeToReplace = Schema.decodeUnknownEffect(Schema.Array(ToReplaceRow));

/** The live job making again what return line `l` scrapped. */
const REPLACEMENT_WO_NO = `(SELECT max(rw.wo_no) FROM works_orders rw
  WHERE rw.customer_return_line_id = l.id AND rw.status <> 'cancelled')`;

/**
 * How many of what return line `l` (of return `r`, for order line `sol`) scrapped a job could
 * make again: up to what the line still has to ship, less what other returns' jobs are making for
 * it. None once a job does, nor for a kit or an item bought in.
 */
const TO_REPLACE = `(CASE
  WHEN l.disposition = 'scrap' AND r.reopen_lines AND r.cancelled_at IS NULL
       AND sol.status = 'open' AND ${REPLACEMENT_WO_NO} IS NULL
       AND NOT EXISTS (SELECT 1 FROM parts rp JOIN spec_versions rv ON rv.id = rp.spec_version_id
                       WHERE rp.id = sol.part_id
                         AND (rv.bought_in OR EXISTS (SELECT 1 FROM spec_components sc
                                                      WHERE sc.spec_version_id = rv.id)))
  THEN greatest(least(l.quantity, sol.quantity - sol.despatched_qty
    - coalesce((SELECT sum(ow.quantity) FROM works_orders ow
                JOIN customer_return_lines ol ON ol.id = ow.customer_return_line_id
                WHERE ol.sales_order_line_id = sol.id AND ow.status IN ('open', 'in_progress')), 0)),
    0)
  ELSE 0 END)::float8`;

/** A quantity to 2 decimals, as stored. */
const qty = (value: number) => Math.round(value * 100) / 100;

/**
 * Goods a customer sends back against a despatch (docs/quote-to-invoice-gaps.md 5.10). In one
 * transaction the return is recorded, each line goes back into stock on a new pallet at what it
 * cost when despatched or is scrapped, and with `reopenLines` the order lines' despatched
 * quantity drops so it can ship again. A credit note is raised from the return
 * (`creditCustomerReturn`) or an existing one linked to it. One recorded by mistake is cancelled,
 * which reverses all of that, until it is credited.
 */
export class CustomerReturns extends Context.Service<
  CustomerReturns,
  {
    readonly record: (
      input: RecordCustomerReturnPayload,
    ) => Effect.Effect<
      CustomerReturn,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /** Raises a job for each scrapped line still wanted, due `dueOn`. */
    readonly replace: (
      returnNo: number,
      dueOn: IsoDate,
    ) => Effect.Effect<CustomerReturn, NotFound | InvalidState, CurrentUser>;
    readonly list: (
      input: ListCustomerReturnsPayload,
    ) => Effect.Effect<ReadonlyArray<CustomerReturn>>;
    readonly get: (returnNo: number) => Effect.Effect<CustomerReturn, NotFound>;
    readonly credit: (
      input: CreditCustomerReturnInput,
    ) => Effect.Effect<CustomerReturn, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly linkCredit: (
      returnNo: number,
      creditNoteNo: number | null,
    ) => Effect.Effect<CustomerReturn, NotFound | InvalidState | ValidationFailed>;
    /** It needs no credit, and why; null puts it back on the list of returns to credit. */
    readonly setNoCredit: (
      returnNo: number,
      reason: string | null,
    ) => Effect.Effect<CustomerReturn, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly cancel: (
      returnNo: number,
      reason: string,
    ) => Effect.Effect<CustomerReturn, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/despatch/CustomerReturns") {
  static readonly layer = Layer.effect(
    CustomerReturns,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;
      const references = yield* References;
      const invoices = yield* InvoiceService;
      const notifications = yield* NotificationRepo;

      /**
       * Tells accounts a return waits for its credit note (docs/notifications.md): whoever holds
       * the Accounts role, or with nobody in it, everyone who may raise credit notes.
       */
      const tellAccounts = Effect.fn("CustomerReturns.tellAccounts")(function* (
        ret: CustomerReturn,
      ) {
        const user = yield* CurrentUser;
        const key = String(ret.returnNo);
        const record = (yield* findRecords(sql, "customerReturn", [key]).pipe(Effect.orDie)).get(
          key,
        );
        if (record === undefined) return;
        const may = (yield* staffWhere(sql, sql.literal(activeWith("invoices.credit")))).filter(
          (person) => canOpen("customerReturn", person),
        );
        const accounts = may.filter((person) => person.roles.includes("accounts"));
        const items = ret.lines.map((l) => `${l.quantity} of ${l.partNo}`).join(", ");
        yield* notifications.notify(
          (accounts.length > 0 ? accounts : may)
            .filter((person) => person.id !== user.id)
            .map((person) => ({
              kind: "problem" as const,
              userId: person.id,
              actorId: user.id,
              actorName: user.name || user.email,
              recordKind: "customerReturn" as const,
              recordKey: key,
              recordLabel: record.label,
              path: record.path,
              commentId: null,
              excerpt: excerptOf(
                `Goods returned, not credited yet: ${items}${
                  ret.notes === "" ? "" : ` (${withoutContacts(ret.notes)})`
                }`,
              ),
            })),
        );
      });
      const jobs = yield* JobFactory;
      const sequences = yield* Sequences;

      const selectHeads = sql`
        SELECT r.id AS "returnNo", r.despatch_no AS "despatchNo", i.invoice_no AS "invoiceNo",
               i.status AS "invoiceStatus", r.customer_code AS "customerCode",
               c.name AS "customerName", r.returned_on::text AS "returnedOn", r.reason, r.notes,
               r.location_code AS "locationCode", r.reopen_lines AS "reopenLines",
               cn.invoice_no AS "creditNoteNo", cn.status AS "creditNoteStatus",
               CASE WHEN r.no_credit_at IS NOT NULL THEN json_build_object(
                 'reason', r.no_credit_reason, 'at', r.no_credit_at,
                 'takenOffInvoiceNo', (SELECT ti.invoice_no FROM invoices ti
                                       WHERE ti.id = r.taken_off_invoice_id),
                 'by', (SELECT u.name FROM auth_user u WHERE u.id = r.no_credit_by)) END
                 AS "noCredit",
               r.cancelled_at AS "cancelledAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.cancelled_by) AS "cancelledByName",
               r.cancel_reason AS "cancelReason", r.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = r.created_by) AS "createdByName"
        FROM customer_returns r
        JOIN customers c ON c.code = r.customer_code
        LEFT JOIN invoices i ON i.despatch_no = r.despatch_no
        LEFT JOIN invoices cn ON cn.id = r.credit_note_id
      `;

      /** The returns' lines, put together with their heads. */
      const withLines = (heads: ReadonlyArray<typeof HeadRow.Type>) =>
        Effect.gen(function* () {
          if (heads.length === 0) return [];
          const lines = yield* sql`
            SELECT l.return_id AS "returnId", l.id, l.despatch_line_id AS "despatchLineId",
                   l.sales_order_line_id AS "salesOrderLineId", sol.order_no AS "orderNo",
                   sol.line_no AS "lineNo", l.part_id AS "partId", p.part_no AS "partNo",
                   coalesce(nullif(sol.description, ''), p.description) AS description,
                   l.quantity::float8 AS quantity, l.disposition, l.pallet_id AS "palletId",
                   l.unit_cost::float8 AS "unitCost",
                   round(l.quantity * l.unit_cost, 2)::float8 AS value,
                   ${sql.literal(REPLACEMENT_WO_NO)} AS "replacementWoNo",
                   (SELECT mw.quantity::float8 FROM works_orders mw
                    WHERE mw.wo_no = ${sql.literal(REPLACEMENT_WO_NO)}) AS "replacementQty",
                   ${sql.literal(TO_REPLACE)} AS "toReplace"
            FROM customer_return_lines l
            JOIN customer_returns r ON r.id = l.return_id
            JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
            JOIN parts p ON p.id = l.part_id
            WHERE l.return_id IN ${sql.in(heads.map((h) => h.returnNo))}
            ORDER BY l.return_id, sol.order_no, sol.line_no, l.id
          `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
          return heads.map((head): CustomerReturn => {
            const own = lines
              .filter((l) => l.returnId === head.returnNo)
              .map(({ returnId, ...line }) => line);
            return {
              ...head,
              lines: own,
              totalQuantity: qty(own.reduce((total, l) => total + l.quantity, 0)),
              scrappedValue:
                Math.round(
                  own
                    .filter((l) => l.disposition === "scrap")
                    .reduce((total, l) => total + (l.value ?? 0), 0) * 100,
                ) / 100,
            };
          });
        });

      const list = Effect.fn("CustomerReturns.list")(function* (input: ListCustomerReturnsPayload) {
        const where = [
          ...(input.customerCode ? [sql`r.customer_code = ${input.customerCode}`] : []),
          ...(input.despatchNo ? [sql`r.despatch_no = ${input.despatchNo}`] : []),
          ...(input.orderNo
            ? [
                sql`EXISTS (SELECT 1 FROM customer_return_lines rl
                            JOIN sales_order_lines s ON s.id = rl.sales_order_line_id
                            WHERE rl.return_id = r.id AND s.order_no = ${input.orderNo})`,
              ]
            : []),
          ...(input.creditNoteNo ? [sql`cn.invoice_no = ${input.creditNoteNo}`] : []),
          ...(input.credited === true
            ? [sql`cn.id IS NOT NULL AND cn.status <> 'void'`]
            : input.credited === false
              ? [sql.literal(RETURN_TO_CREDIT("r"))]
              : []),
          ...(input.returnedFrom ? [sql`r.returned_on >= ${input.returnedFrom}::date`] : []),
          ...(input.returnedTo ? [sql`r.returned_on <= ${input.returnedTo}::date`] : []),
        ];
        const heads = yield* sql`
          ${selectHeads} WHERE ${sql.and(where)}
          ORDER BY r.returned_on DESC, r.id DESC
          LIMIT ${Math.min(input.limit ?? 500, 2000)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
        return yield* withLines(heads);
      });

      const get = Effect.fn("CustomerReturns.get")(function* (returnNo: number) {
        const heads = yield* sql`${selectHeads} WHERE r.id = ${returnNo}`.pipe(
          Effect.flatMap(decodeHeads),
          Effect.orDie,
        );
        const [found] = yield* withLines(heads);
        if (!found) return yield* new NotFound({ entity: "CustomerReturn", key: String(returnNo) });
        return found;
      });

      const record = Effect.fn("CustomerReturns.record")(
        function* (input: RecordCustomerReturnPayload) {
          const key = String(input.despatchNo);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "Despatch", key, message }));
          const ids = input.lines.map((l) => l.despatchLineId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "A BOL line is listed more than once" });
          }
          const restocks = input.lines.some((l) => l.disposition === "restock");
          if (!restocks && input.locationCode !== undefined) {
            return yield* new ValidationFailed({
              message: "A location is only given when goods go back into stock",
            });
          }
          const locationCode = restocks ? (input.locationCode ?? "WHSE") : null;
          yield* references.check("locationCode", "location", locationCode);
          const reopen = input.reopenLines === true;

          const [despatch] = yield* sql`
            SELECT despatch_no AS "despatchNo", status, customer_code AS "customerCode",
                   despatch_date::text AS "despatchDate"
            FROM despatch_notes WHERE despatch_no = ${input.despatchNo}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeDespatch), Effect.orDie);
          if (!despatch) return yield* new NotFound({ entity: "Despatch", key });
          if (despatch.status === "cancelled") {
            return yield* refuse(
              `BOL ${input.despatchNo} is cancelled: nothing went out to return`,
            );
          }
          if (input.returnedOn !== undefined) {
            if (input.returnedOn < despatch.despatchDate) {
              return yield* new ValidationFailed({
                message: `BOL ${input.despatchNo} shipped on ${despatch.despatchDate}: the goods can't have come back before that`,
              });
            }
            yield* requireOpenDay(sql, input.returnedOn, "The return", { entity: "Despatch", key });
            if (input.returnedOn > businessDate()) {
              return yield* new ValidationFailed({
                message: "The return date can't be in the future",
              });
            }
          }
          // Each line with what is left of it to return and what it cost when it went out: its
          // pallets' cost, else (a drop-shipped line) the cost on its invoice line.
          const rows = yield* sql`
            SELECT dl.id, dl.sales_order_line_id AS "salesOrderLineId",
                   sol.order_no AS "orderNo", sol.line_no AS "lineNo", dl.part_id AS "partId",
                   dl.quantity::float8 AS quantity,
                   (SELECT coalesce(sum(rl.quantity), 0) FROM customer_return_lines rl
                    JOIN customer_returns r ON r.id = rl.return_id
                    WHERE rl.despatch_line_id = dl.id AND r.cancelled_at IS NULL)::float8
                     AS returned,
                   coalesce(
                     (SELECT sum(dp.quantity * p.unit_cost) / nullif(sum(dp.quantity), 0)
                      FROM despatch_pallets dp JOIN pallets p ON p.id = dp.pallet_id
                      WHERE dp.despatch_line_id = dl.id),
                     (SELECT max(il.cost_price) FROM invoice_lines il
                      WHERE il.despatch_line_id = dl.id AND NOT il.is_charge),
                     0)::float8 AS "unitCost",
                   sol.status AS "lineStatus"
            FROM despatch_lines dl
            JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
            WHERE dl.despatch_no = ${input.despatchNo}
            ORDER BY sol.id, dl.id
            FOR UPDATE OF sol
          `.pipe(Effect.flatMap(decodeReturnable), Effect.orDie);
          const byId = new Map(rows.map((row) => [row.id, row]));
          for (const line of input.lines) {
            const row = byId.get(line.despatchLineId);
            if (!row) {
              return yield* new ValidationFailed({
                message: `Line ${line.despatchLineId} is not on BOL ${input.despatchNo}`,
              });
            }
            if (qty(line.quantity) <= 0) {
              return yield* new ValidationFailed({
                message: `Order ${row.orderNo}/${row.lineNo}: enter a quantity of at least 0.01`,
              });
            }
            const left = qty(row.quantity - row.returned);
            if (!isWholeEnough(line.quantity, left)) {
              return yield* new ValidationFailed({
                message: `Order ${row.orderNo}/${row.lineNo}: enter a whole number of boxes returned`,
              });
            }
            if (qty(line.quantity) > left) {
              return yield* refuse(
                left > 0
                  ? `Only ${left} of order ${row.orderNo}/${row.lineNo} on BOL ${input.despatchNo} is left to return`
                  : `Everything order ${row.orderNo}/${row.lineNo} shipped on BOL ${input.despatchNo} has come back`,
              );
            }
            if (reopen && row.lineStatus === "cancelled") {
              return yield* refuse(
                `Order ${row.orderNo}/${row.lineNo} is cancelled: it cannot reopen to ship again`,
              );
            }
          }

          const [made] = yield* sql`
            INSERT INTO customer_returns (despatch_no, customer_code, returned_on, reason, notes,
                                          location_code, reopen_lines, created_by)
            VALUES (${input.despatchNo}, ${despatch.customerCode},
                    coalesce(${input.returnedOn ?? null}::date, current_date), ${input.reason},
                    ${input.notes?.trim() ?? ""}, ${locationCode}, ${reopen}, ${yield* actorId})
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const returnNo = made!.id;
          const reference = `Return ${returnNo} / BOL ${input.despatchNo}`;

          for (const line of input.lines) {
            const row = byId.get(line.despatchLineId)!;
            const quantity = qty(line.quantity);
            const unitCost = Math.round(row.unitCost * 1e8) / 1e8;
            const palletId =
              line.disposition === "restock"
                ? yield* ledger.receive({
                    type: "customer_return",
                    partId: row.partId,
                    quantity,
                    unitCost,
                    locationCode: locationCode ?? "WHSE",
                    reference,
                    reasonText: CUSTOMER_RETURN_REASON_LABELS[input.reason],
                    movedOn: laterDate(
                      input.returnedOn ?? businessDate(),
                      despatch.despatchDate as IsoDate,
                    ),
                  })
                : null;
            yield* sql`
              INSERT INTO customer_return_lines (return_id, despatch_line_id, sales_order_line_id,
                                                 part_id, quantity, disposition, unit_cost,
                                                 pallet_id)
              VALUES (${returnNo}, ${row.id}, ${row.salesOrderLineId}, ${row.partId}, ${quantity},
                      ${line.disposition}, ${unitCost}, ${palletId})
            `.pipe(Effect.orDie);
          }

          if (reopen) {
            // What came back no longer counts as despatched: the line reopens while less than
            // its quantity is despatched, and so does its order.
            const back = new Map<number, number>();
            for (const line of input.lines) {
              const row = byId.get(line.despatchLineId)!;
              back.set(
                row.salesOrderLineId,
                qty((back.get(row.salesOrderLineId) ?? 0) + line.quantity),
              );
            }
            for (const [salesOrderLineId, quantity] of back) {
              yield* sql`
                UPDATE sales_order_lines
                SET despatched_qty = greatest(despatched_qty - ${quantity}, 0),
                    status = CASE WHEN status = 'complete'
                                       AND greatest(despatched_qty - ${quantity}, 0) < quantity
                                  THEN 'open' ELSE status END
                WHERE id = ${salesOrderLineId}
              `.pipe(Effect.orDie);
            }
            const orderNos = [
              ...new Set(input.lines.map((l) => byId.get(l.despatchLineId)!.orderNo)),
            ];
            yield* sql`
              UPDATE sales_orders so SET status = 'open', updated_at = now()
              WHERE so.order_no IN ${sql.in(orderNos)} AND so.status = 'complete'
                AND EXISTS (SELECT 1 FROM sales_order_lines sol
                            WHERE sol.order_no = so.order_no AND sol.status = 'open')
            `.pipe(Effect.orDie);
          }
          const recorded = yield* get(returnNo).pipe(Effect.orDie);
          yield* tellAccounts(recorded);
          return recorded;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /** The return, locked, with the credit note it has now. */
      const lockReturn = (returnNo: number) =>
        Effect.gen(function* () {
          const [row] = yield* sql`
            SELECT r.id, r.despatch_no AS "despatchNo", r.customer_code AS "customerCode",
                   r.reason, cn.invoice_no AS "creditNoteNo", cn.status AS "creditNoteStatus",
                   r.cancelled_at IS NOT NULL AS cancelled, r.reopen_lines AS "reopenLines",
                   ti.invoice_no AS "takenOffInvoiceNo"
            FROM customer_returns r
            LEFT JOIN invoices cn ON cn.id = r.credit_note_id
            LEFT JOIN invoices ti ON ti.id = r.taken_off_invoice_id
            WHERE r.id = ${returnNo}
            FOR UPDATE OF r
          `.pipe(Effect.flatMap(decodeReturnRows), Effect.orDie);
          if (!row) return yield* new NotFound({ entity: "CustomerReturn", key: String(returnNo) });
          return row;
        });

      const replace = Effect.fn("CustomerReturns.replace")(
        function* (returnNo: number, dueOn: IsoDate) {
          yield* holdNumbers(sql, "job");
          yield* lockReturn(returnNo);
          // The order lines, so nothing ships, amends or cancels them meanwhile.
          yield* sql`
            SELECT id FROM sales_order_lines WHERE id IN (
              SELECT sales_order_line_id FROM customer_return_lines WHERE return_id = ${returnNo})
            ORDER BY id FOR UPDATE
          `;
          const lineIds = yield* sql`
            SELECT id FROM customer_return_lines WHERE return_id = ${returnNo} ORDER BY id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          let raised = 0;
          for (const { id } of lineIds) {
            // One at a time: two lines of the return may be for one order line.
            const [line] = yield* sql`
              SELECT l.id, sol.id AS "salesOrderLineId", sol.part_id AS "partId",
                     ${sql.literal(TO_REPLACE)} AS quantity,
                     (SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = sol.id)
                       AS "ownWoNo"
              FROM customer_return_lines l
              JOIN customer_returns r ON r.id = l.return_id
              JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
              WHERE l.id = ${id}
            `.pipe(Effect.flatMap(decodeToReplace), Effect.orDie);
            if (!line || line.quantity <= 0) continue;
            const woNo = yield* sequences.next("job");
            // An order line keeps one job of its own; another for it is split from that one, so
            // what it makes is held for the line and shipped with it.
            yield* jobs.create({
              woNo,
              salesOrderLineId: line.ownWoNo === null ? line.salesOrderLineId : null,
              splitFrom: line.ownWoNo ?? undefined,
              customerReturnLineId: line.id,
              partId: line.partId,
              quantity: line.quantity,
              dueOn,
            });
            yield* sql`
              UPDATE works_orders
              SET job_notes = concat_ws(E'\n', ${`Replaces goods scrapped on return ${returnNo}.`}::text,
                                        nullif(job_notes, ''))
              WHERE wo_no = ${woNo}
            `;
            raised += 1;
          }
          if (raised === 0) {
            return yield* new InvalidState({
              entity: "CustomerReturn",
              key: String(returnNo),
              message: `Return ${returnNo} has nothing for a job to make again`,
            });
          }
          return yield* get(returnNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const credit = Effect.fn("CustomerReturns.credit")(
        function* (input: CreditCustomerReturnInput) {
          const key = String(input.returnNo);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "CustomerReturn", key, message }));
          yield* holdNumbers(sql, "credit_note");
          const ret = yield* lockReturn(input.returnNo);
          if (ret.cancelled) return yield* refuse(`Return ${ret.id} is cancelled`);
          if (ret.creditNoteNo !== null && ret.creditNoteStatus !== "void") {
            return yield* refuse(
              `Return ${ret.id} is already credited by credit note ${ret.creditNoteNo}`,
            );
          }
          if (ret.takenOffInvoiceNo !== null) return yield* refuse(alreadyOff(ret));
          const [invoice] = yield* sql`
            SELECT id, invoice_no AS "invoiceNo", type, status, customer_code AS "customerCode",
                   goods_back IS NOT DISTINCT FROM 'restocked' AS restocked
            FROM invoices WHERE despatch_no = ${ret.despatchNo}
          `.pipe(Effect.flatMap(decodeInvoices), Effect.orDie);
          if (!invoice) {
            return yield* refuse(`BOL ${ret.despatchNo} has no invoice to credit`);
          }
          if (invoice.status === "pending") {
            return yield* refuse(
              `Invoice ${invoice.invoiceNo} is not issued yet: take what came back off it with Edit, which settles the return. Or issue it and credit the return`,
            );
          }
          if (invoice.status === "void") {
            return yield* refuse(
              `Invoice ${invoice.invoiceNo} is void: there is nothing to credit`,
            );
          }
          const lines = yield* sql`
            SELECT sol.line_no AS "lineNo", rl.quantity::float8 AS quantity,
                   (SELECT min(il.id) FROM invoice_lines il
                    WHERE il.invoice_id = ${invoice.id} AND il.despatch_line_id = rl.despatch_line_id
                      AND NOT il.is_charge) AS "invoiceLineId"
            FROM customer_return_lines rl
            JOIN sales_order_lines sol ON sol.id = rl.sales_order_line_id
            WHERE rl.return_id = ${ret.id}
            ORDER BY rl.id
          `.pipe(Effect.flatMap(decodeCreditLines), Effect.orDie);
          const missing = lines.find((l) => l.invoiceLineId === null);
          if (missing) {
            return yield* refuse(
              `Line ${missing.lineNo} is not on invoice ${invoice.invoiceNo}: credit it by hand and link the credit note`,
            );
          }
          const charges = input.charges ?? [];
          if (charges.length > 0) {
            const billed = yield* sql`
              SELECT id FROM invoice_lines
              WHERE invoice_id = ${invoice.id} AND is_charge AND deposit_invoice_id IS NULL
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            const known = new Set(billed.map((line) => line.id));
            if (charges.some((charge) => !known.has(charge.invoiceLineId))) {
              return yield* new ValidationFailed({
                message: `Only charges on invoice ${invoice.invoiceNo} can be credited with the return`,
              });
            }
          }
          const reason = CUSTOMER_RETURN_REASON_LABELS[ret.reason];
          const note = yield* invoices
            .createCreditNote(
              {
                invoiceNo: invoice.invoiceNo,
                narrative: input.narrative?.trim() || `Return ${ret.id}: ${reason}`,
                creditRef: input.creditRef?.trim() || `Return ${ret.id}`,
                ...(input.creditDate ? { creditDate: input.creditDate } : {}),
                lines: [
                  ...lines.map((l) => ({
                    invoiceLineId: l.invoiceLineId!,
                    quantity: l.quantity,
                  })),
                  ...charges,
                ],
              },
              // The return took the goods back already, and says where they went.
              { onReturn: true },
            )
            .pipe(Effect.catchTag("UnknownReference", Effect.die));
          yield* sql`
            UPDATE customer_returns
            SET credit_note_id = (SELECT id FROM invoices WHERE invoice_no = ${note.invoiceNo}),
                no_credit_at = NULL, no_credit_by = NULL, no_credit_reason = '', taken_off_invoice_id = NULL
            WHERE id = ${ret.id}
          `.pipe(Effect.orDie);
          return yield* get(ret.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const linkCredit = Effect.fn("CustomerReturns.linkCredit")(
        function* (returnNo: number, creditNoteNo: number | null) {
          const ret = yield* lockReturn(returnNo);
          if (ret.cancelled && creditNoteNo !== null) {
            return yield* new InvalidState({
              entity: "CustomerReturn",
              key: String(returnNo),
              message: `Return ${returnNo} is cancelled`,
            });
          }
          let creditId: number | null = null;
          if (creditNoteNo !== null) {
            if (ret.takenOffInvoiceNo !== null) {
              return yield* new InvalidState({
                entity: "CustomerReturn",
                key: String(returnNo),
                message: alreadyOff(ret),
              });
            }
            const [note] = yield* sql`
              SELECT id, invoice_no AS "invoiceNo", type, status,
                     customer_code AS "customerCode",
                     goods_back IS NOT DISTINCT FROM 'restocked' AS restocked
              FROM invoices WHERE invoice_no = ${creditNoteNo}
            `.pipe(Effect.flatMap(decodeInvoices), Effect.orDie);
            if (!note) return yield* new NotFound({ entity: "Invoice", key: String(creditNoteNo) });
            const fail = (message: string) => Effect.fail(new ValidationFailed({ message }));
            if (note.type !== "credit_note") {
              return yield* fail(`${creditNoteNo} is an invoice, not a credit note`);
            }
            if (note.customerCode !== ret.customerCode) {
              return yield* fail(`Credit note ${creditNoteNo} is for another customer`);
            }
            if (note.status === "void") {
              return yield* fail(`Credit note ${creditNoteNo} is void`);
            }
            if (note.restocked) {
              return yield* fail(
                `Credit note ${creditNoteNo} took goods back into stock itself: linking it would count them twice`,
              );
            }
            creditId = note.id;
          }
          yield* sql`
            UPDATE customer_returns
            SET credit_note_id = ${creditId}
                ${
                  creditId === null
                    ? sql``
                    : sql`, no_credit_at = NULL, no_credit_by = NULL, no_credit_reason = '', taken_off_invoice_id = NULL`
                }
            WHERE id = ${ret.id}
          `.pipe(Effect.orDie);
          return yield* get(ret.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setNoCredit = Effect.fn("CustomerReturns.setNoCredit")(
        function* (returnNo: number, reason: string | null) {
          const refuse = (message: string) =>
            Effect.fail(
              new InvalidState({ entity: "CustomerReturn", key: String(returnNo), message }),
            );
          const ret = yield* lockReturn(returnNo);
          const why = reason?.trim() ?? "";
          if (reason !== null) {
            if (why === "") {
              return yield* new ValidationFailed({ message: "Say why it needs no credit" });
            }
            if (ret.cancelled) return yield* refuse(`Return ${returnNo} is cancelled`);
            if (ret.creditNoteNo !== null && ret.creditNoteStatus !== "void") {
              return yield* refuse(
                `Return ${returnNo} is already credited by credit note ${ret.creditNoteNo}`,
              );
            }
          }
          yield* sql`
            UPDATE customer_returns
            SET no_credit_reason = ${why}, no_credit_by = ${reason === null ? null : yield* actorId},
                no_credit_at = ${reason === null ? null : sql`now()`},
                taken_off_invoice_id = NULL
            WHERE id = ${returnNo}
          `.pipe(Effect.orDie);
          return yield* get(returnNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancel = Effect.fn("CustomerReturns.cancel")(
        function* (returnNo: number, reason: string) {
          const key = String(returnNo);
          const refuse = (message: string) =>
            Effect.fail(new InvalidState({ entity: "CustomerReturn", key, message }));
          const why = reason.trim();
          if (why === "") {
            return yield* new ValidationFailed({ message: "Say why the return is cancelled" });
          }
          // The BOL first, as recording a return on it locks it.
          yield* sql`
            SELECT despatch_no FROM despatch_notes
            WHERE despatch_no = (SELECT despatch_no FROM customer_returns WHERE id = ${returnNo})
            FOR UPDATE
          `.pipe(Effect.orDie);
          const ret = yield* lockReturn(returnNo);
          if (ret.cancelled) return yield* refuse(`Return ${returnNo} is already cancelled`);
          const remakes = yield* sql<{ woNo: number }>`
            SELECT w.wo_no AS "woNo" FROM works_orders w
            JOIN customer_return_lines l ON l.id = w.customer_return_line_id
            WHERE l.return_id = ${returnNo} AND w.status <> 'cancelled' ORDER BY w.wo_no
          `.pipe(Effect.orDie);
          if (remakes.length > 0) {
            return yield* refuse(
              `Job ${remakes.map((job) => job.woNo).join(", ")} replaces what return ${returnNo} scrapped: cancel that first`,
            );
          }
          if (ret.creditNoteNo !== null && ret.creditNoteStatus !== "void") {
            return yield* refuse(
              ret.creditNoteStatus === "posted"
                ? `Return ${returnNo} is credited by credit note ${ret.creditNoteNo}, which is posted to accounting, so it can no longer be cancelled`
                : `Return ${returnNo} is credited by credit note ${ret.creditNoteNo}: void that credit note first`,
            );
          }
          yield* sql`
            SELECT id FROM sales_order_lines WHERE id IN (
              SELECT sales_order_line_id FROM customer_return_lines WHERE return_id = ${returnNo})
            ORDER BY id FOR UPDATE
          `.pipe(Effect.orDie);
          const lines = yield* sql`
            SELECT rl.sales_order_line_id AS "salesOrderLineId", sol.order_no AS "orderNo",
                   sol.line_no AS "lineNo", p.part_no AS "partNo",
                   rl.quantity::float8 AS quantity, rl.pallet_id AS "palletId",
                   sol.quantity::float8 AS ordered,
                   sol.despatched_qty::float8 AS "despatchedQty",
                   (SELECT max(d.despatch_no) FROM despatch_lines dl
                    JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
                    WHERE dl.sales_order_line_id = sol.id AND d.status <> 'cancelled'
                      AND d.created_at > r.created_at) AS "shippedAgainOn"
            FROM customer_return_lines rl
            JOIN customer_returns r ON r.id = rl.return_id
            JOIN sales_order_lines sol ON sol.id = rl.sales_order_line_id
            JOIN parts p ON p.id = rl.part_id
            WHERE rl.return_id = ${returnNo}
            ORDER BY rl.id
          `.pipe(Effect.flatMap(decodeCancelLines), Effect.orDie);

          if (ret.reopenLines) {
            // The goods count as shipped again. Once the line has shipped in their place they
            // did come back, or it would now have gone out twice.
            const back = new Map<number, number>();
            for (const line of lines) {
              const quantity = qty((back.get(line.salesOrderLineId) ?? 0) + line.quantity);
              back.set(line.salesOrderLineId, quantity);
              if (
                line.shippedAgainOn !== null &&
                qty(line.despatchedQty + quantity) > line.ordered
              ) {
                return yield* refuse(
                  `Order ${line.orderNo}/${line.lineNo} has shipped again on BOL ${line.shippedAgainOn} since this return reopened it: cancel that shipment first`,
                );
              }
            }
            for (const [salesOrderLineId, quantity] of back) {
              yield* sql`
                UPDATE sales_order_lines
                SET despatched_qty = despatched_qty + ${quantity}::numeric,
                    status = CASE WHEN status = 'open'
                                       AND despatched_qty + ${quantity}::numeric >= quantity
                                  THEN 'complete' ELSE status END
                WHERE id = ${salesOrderLineId}
              `.pipe(Effect.orDie);
            }
            yield* sql`
              UPDATE sales_orders so SET status = 'complete', updated_at = now()
              WHERE so.order_no IN ${sql.in([...new Set(lines.map((l) => l.orderNo))])}
                AND so.status = 'open'
                AND NOT EXISTS (SELECT 1 FROM sales_order_lines sol
                                WHERE sol.order_no = so.order_no AND sol.status = 'open')
            `.pipe(Effect.orDie);
          }

          for (const line of lines) {
            if (line.palletId === null) continue;
            yield* ledger
              .take({
                type: "customer_return",
                palletId: line.palletId,
                quantity: line.quantity,
                reference: `Return ${returnNo} cancelled / BOL ${ret.despatchNo}`,
                reasonText: why,
              })
              .pipe(
                Effect.catchTag("NotFound", Effect.die),
                Effect.catchTag("InsufficientStock", ({ available }) =>
                  refuse(
                    `Only ${qty(available)} of the ${line.quantity} ${line.partNo} put back on pallet ${line.palletId} is still there: the rest has been used, moved or shipped, so the return can't be cancelled`,
                  ),
                ),
              );
          }
          yield* sql`
            UPDATE customer_returns
            SET cancelled_at = now(), cancelled_by = ${yield* actorId}, cancel_reason = ${why}
            WHERE id = ${returnNo}
          `.pipe(Effect.orDie);
          return yield* get(returnNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return CustomerReturns.of({
        record,
        replace,
        list,
        get,
        credit,
        linkCredit,
        setNoCredit,
        cancel,
      });
    }),
  ).pipe(Layer.provide(NotificationRepo.layer));
}
