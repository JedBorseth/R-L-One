import {
  BUSINESS_TIME_ZONE,
  type CurrentUser,
  dueDate,
  InvalidState,
  type IsoDate,
  NotFound,
  PURCHASE_INVOICE_TOLERANCE,
  PurchaseInvoice,
  PurchaseInvoiceExportRow,
  PurchaseInvoiceLine,
  type PurchaseInvoiceStatus,
  PurchaseInvoiceSummary,
  PurchaseInvoiceTotals,
  PurchaseVariance,
  UnallocatedReceipt,
  type UpdatePurchaseInvoicePayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { EXPORT_ROW_LIMIT } from "../finance/InvoiceExportRepo.ts";
import { HOME_CURRENCY } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";
import { purchaseValueSql } from "./purchaseValues.ts";

export interface ListUnallocatedReceiptsInput {
  readonly supplierCode?: string;
  readonly asOf?: IsoDate;
  readonly poNo?: number;
  /** Only these receipt lines (allocation checks them). */
  readonly grnLineIds?: ReadonlyArray<number>;
  readonly limit?: number;
  readonly offset?: number;
}

export interface AllocatePurchaseInvoiceInput {
  readonly supplierCode: string;
  readonly invoiceNo: string;
  readonly internalRef?: string;
  readonly invoiceDate: IsoDate;
  readonly dueDate?: IsoDate | null;
  readonly notes?: string;
  readonly receipts: ReadonlyArray<{
    readonly grnLineId: number;
    readonly quantity?: number;
    readonly value?: number;
    readonly nominal?: string;
  }>;
  readonly charges?: ReadonlyArray<{
    readonly description: string;
    readonly value: number;
    readonly nominal?: string;
  }>;
  readonly acceptVariance?: boolean;
}

export interface ListPurchaseInvoicesInput {
  readonly supplierCode?: string;
  readonly status?: PurchaseInvoiceStatus;
  readonly invoicedFrom?: IsoDate;
  readonly invoicedTo?: IsoDate;
  readonly dueBy?: IsoDate;
  /** Only these invoices. */
  readonly ids?: ReadonlyArray<number>;
  readonly poLineId?: number;
  readonly poNo?: number;
  readonly search?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ListPurchaseVariancesInput {
  readonly supplierCode?: string;
  readonly invoicedFrom?: IsoDate;
  readonly invoicedTo?: IsoDate;
}

const SupplierRow = Schema.Struct({
  currencyCode: Schema.String,
  paymentTerms: Schema.String,
});
const HeaderRow = Schema.Struct({
  id: Schema.Int,
  status: Schema.String,
  supplierCode: Schema.String,
  invoiceDate: Schema.String,
  dueDate: Schema.NullOr(Schema.String),
});
const InvoiceLockRow = Schema.Struct({
  id: Schema.Int,
  status: Schema.String,
  currencyCode: Schema.String,
});
const ReceiptLockRow = Schema.Struct({
  id: Schema.Int,
  grnNo: Schema.Int,
  lineNo: Schema.Int,
  poNo: Schema.Int,
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  cancelled: Schema.Boolean,
  available: Schema.Number,
  nominal: Schema.String,
});
const IdRow = Schema.Struct({ id: Schema.Int });
const ChargeLineRow = Schema.Struct({ description: Schema.String, value: Schema.Number });
const ValueRow = Schema.Struct({ value: Schema.Number });
const rowsOf = <S extends Schema.Top & { readonly DecodingServices: never }>(schema: S) =>
  Schema.decodeUnknownEffect(Schema.Array(schema));
const decodeSuppliers = rowsOf(SupplierRow);
const decodeHeaders = rowsOf(HeaderRow);
const decodeTotals = Schema.decodeUnknownEffect(Schema.Array(PurchaseInvoiceTotals));
const decodeInvoiceLocks = rowsOf(InvoiceLockRow);
const decodeReceiptLocks = rowsOf(ReceiptLockRow);
const decodeIds = rowsOf(IdRow);
const decodeChargeLines = rowsOf(ChargeLineRow);
const decodeValues = rowsOf(ValueRow);
const decodeUnallocated = rowsOf(UnallocatedReceipt);
const decodeVariances = rowsOf(PurchaseVariance);
const decodeSummaries = rowsOf(PurchaseInvoiceSummary);
const decodeLines = rowsOf(PurchaseInvoiceLine);
const decodeExport = rowsOf(PurchaseInvoiceExportRow);

/** A quantity or an amount to 2 decimals, as stored. */
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Supplier invoices matched to the goods receipts they bill (OrderlineBOX `PCKt017`), and
 * what has been received but not yet matched (`PCKp066`, the goods-received-not-invoiced
 * accrual). A receipt line can be split over several invoices; a charge with no receipt
 * (delivery) is a line of its own. Nothing here talks to an accounting system.
 */
export class PurchaseInvoices extends Context.Service<
  PurchaseInvoices,
  {
    readonly unallocated: (
      input: ListUnallocatedReceiptsInput,
    ) => Effect.Effect<ReadonlyArray<UnallocatedReceipt>>;
    readonly variances: (
      input: ListPurchaseVariancesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseVariance>>;
    readonly allocate: (
      input: AllocatePurchaseInvoiceInput,
    ) => Effect.Effect<PurchaseInvoice, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** Correct an entered invoice. Its triggers keep what each value was (History). */
    readonly update: (
      input: UpdatePurchaseInvoicePayload,
    ) => Effect.Effect<PurchaseInvoice, NotFound | InvalidState | ValidationFailed>;
    readonly removeLine: (
      id: number,
    ) => Effect.Effect<PurchaseInvoice | null, NotFound | InvalidState>;
    readonly list: (
      input: ListPurchaseInvoicesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>>;
    /** How many invoices `list` finds and what they come to, by currency. */
    readonly totals: (input: ListPurchaseInvoicesInput) => Effect.Effect<PurchaseInvoiceTotals>;
    /** Every line of the invoices `list` finds, with the invoice's values, oldest first. */
    readonly exportLines: (
      input: ListPurchaseInvoicesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceExportRow>, ValidationFailed>;
    readonly get: (id: number) => Effect.Effect<PurchaseInvoice, NotFound>;
    readonly markPosted: (
      ids: ReadonlyArray<number>,
      postingRef: string,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/purchasing/PurchaseInvoices") {
  static readonly layer = Layer.effect(
    PurchaseInvoices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { receiptWorth, unitCost } = purchaseValueSql(sql);
      /** The account a receipt's invoice line starts with, on PO line `l` and supplier `s`. */
      const startingNominal = sql`coalesce(nullif(l.expense_nominal, ''), s.default_nominal)`;

      /**
       * Receipt lines with what is left to match: received less returned out of stock, less
       * matched. As at a day, only receipts, returns and invoices dated on or before it count,
       * and a receipt cancelled after it still does.
       */
      const receiptRows = (asOf: IsoDate | undefined, where: ReadonlyArray<Statement.Fragment>) => {
        const by = (column: Statement.Fragment) =>
          asOf === undefined ? sql`true` : sql`${column} <= ${asOf}::date`;
        return sql`
          SELECT gl.id AS grn_line_id, gl.grn_no, g.received_on, g.supplier_advice_no,
                 g.cancelled_at IS NOT NULL AS cancelled, l.id AS po_line_id,
                 gl.quantity - coalesce((
                   SELECT sum(r.quantity) FROM supplier_returns r
                   WHERE r.grn_line_id = gl.id AND NOT r.retain_stock
                     AND r.cancelled_at IS NULL AND ${by(sql`r.returned_on`)}
                 ), 0) AS received,
                 coalesce((
                   SELECT sum(il.quantity) FROM purchase_invoice_lines il
                   JOIN purchase_invoices pi ON pi.id = il.invoice_id
                   WHERE il.grn_line_id = gl.id AND ${by(sql`pi.invoice_date`)}
                 ), 0) AS allocated
          FROM goods_receipt_lines gl
          JOIN goods_receipts g ON g.grn_no = gl.grn_no
          JOIN purchase_order_lines l ON l.id = gl.po_line_id
          JOIN purchase_orders po ON po.po_no = l.po_no
          WHERE ${by(sql`g.received_on`)}
            AND ${
              asOf === undefined
                ? sql`g.cancelled_at IS NULL`
                : sql`(g.cancelled_at IS NULL OR g.cancelled_at::date > ${asOf}::date)`
            }
            ${where.length > 0 ? sql`AND ${sql.and(where)}` : sql``}
        `;
      };

      const unallocated = Effect.fn("PurchaseInvoices.unallocated")(function* (
        input: ListUnallocatedReceiptsInput,
      ) {
        const where = [
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.poNo ? [sql`l.po_no = ${input.poNo}`] : []),
          ...(input.grnLineIds ? [sql`gl.id IN ${sql.in(input.grnLineIds)}`] : []),
        ];
        return yield* sql`
          SELECT x.grn_line_id AS "grnLineId", x.grn_no AS "grnNo",
                 x.received_on::text AS "receivedOn", x.supplier_advice_no AS "supplierAdviceNo",
                 po.supplier_code AS "supplierCode", s.name AS "supplierName",
                 l.po_no AS "poNo", l.id AS "poLineId", l.line_no AS "lineNo",
                 l.part_id AS "partId", pt.part_no AS "partNo", l.description,
                 x.received::float8 AS "receivedQty", x.allocated::float8 AS "allocatedQty",
                 (x.received - x.allocated)::float8 AS "unallocatedQty",
                 l.unit_code AS "unitCode", l.price::float8 AS price,
                 l.price_basis AS "priceBasis", ${unitCost}::float8 AS "unitCost",
                 worth.value::float8 AS "unallocatedValue",
                 round(worth.value * coalesce(po.exchange_rate, 1), 2)::float8 AS "homeValue",
                 po.currency_code AS "currencyCode", ${startingNominal} AS nominal
          FROM (${receiptRows(input.asOf, where)}) x
          JOIN purchase_order_lines l ON l.id = x.po_line_id
          JOIN purchase_orders po ON po.po_no = l.po_no
          JOIN suppliers s ON s.code = po.supplier_code
          LEFT JOIN parts pt ON pt.id = l.part_id
          CROSS JOIN LATERAL (
            SELECT ${receiptWorth(sql`x.grn_line_id`, sql`x.allocated`, sql`x.received`)} AS value
          ) worth
          WHERE x.received - x.allocated > 0
          ORDER BY x.received_on, x.grn_no, l.line_no, x.grn_line_id
          LIMIT ${Math.min(input.limit ?? 1000, 5000)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeUnallocated), Effect.orDie);
      });

      const variances = Effect.fn("PurchaseInvoices.variances")(function* (
        input: ListPurchaseVariancesInput,
      ) {
        const where = [
          sql`il.value <> il.receipt_value`,
          ...(input.supplierCode ? [sql`pi.supplier_code = ${input.supplierCode}`] : []),
          ...(input.invoicedFrom ? [sql`pi.invoice_date >= ${input.invoicedFrom}::date`] : []),
          ...(input.invoicedTo ? [sql`pi.invoice_date <= ${input.invoicedTo}::date`] : []),
        ];
        return yield* sql`
          SELECT il.id, pi.id AS "invoiceId", pi.invoice_no AS "invoiceNo",
                 pi.invoice_date::text AS "invoiceDate", pi.supplier_code AS "supplierCode",
                 s.name AS "supplierName",
                 (CASE WHEN il.grn_line_id IS NULL THEN 'charge' ELSE 'price' END) AS kind,
                 l.po_no AS "poNo", l.line_no AS "lineNo", l.works_order_no AS "worksOrderNo",
                 pt.part_no AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, l.unit_code AS "unitCode",
                 il.receipt_value::float8 AS "poValue", il.value::float8 AS "invoicedValue",
                 (il.value - il.receipt_value)::float8 AS difference,
                 pi.currency_code AS "currencyCode",
                 round((il.value - il.receipt_value)
                       * CASE WHEN pi.currency_code = ${HOME_CURRENCY} THEN 1
                              WHEN il.grn_line_id IS NOT NULL THEN po.exchange_rate
                              ELSE (SELECT max(cpo.exchange_rate)
                                    FROM purchase_invoice_lines cl
                                    JOIN goods_receipt_lines cgl ON cgl.id = cl.grn_line_id
                                    JOIN purchase_order_lines col ON col.id = cgl.po_line_id
                                    JOIN purchase_orders cpo ON cpo.po_no = col.po_no
                                    WHERE cl.invoice_id = pi.id)
                         END, 2)::float8 AS "homeDifference"
          FROM purchase_invoice_lines il
          JOIN purchase_invoices pi ON pi.id = il.invoice_id
          JOIN suppliers s ON s.code = pi.supplier_code
          LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
          LEFT JOIN purchase_order_lines l ON l.id = gl.po_line_id
          LEFT JOIN purchase_orders po ON po.po_no = l.po_no
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE ${sql.and(where)}
          ORDER BY pi.supplier_code, pi.invoice_date, pi.id, il.id
          LIMIT 5000
        `.pipe(Effect.flatMap(decodeVariances), Effect.orDie);
      });

      const summarySelect = sql`
        SELECT pi.id, pi.supplier_code AS "supplierCode", s.name AS "supplierName",
               pi.invoice_no AS "invoiceNo", pi.internal_ref AS "internalRef",
               pi.invoice_date::text AS "invoiceDate", pi.due_date::text AS "dueDate",
               pi.currency_code AS "currencyCode", pi.notes, pi.status,
               pi.posted_at AS "postedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = pi.posted_by) AS "postedByName",
               pi.posting_ref AS "postingRef", pi.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = pi.created_by) AS "createdByName",
               t.total::float8 AS total, t.variance::float8 AS variance,
               t.charges::float8 AS charges, t.line_count AS "lineCount", t.po_nos AS "poNos"
        FROM purchase_invoices pi
        JOIN suppliers s ON s.code = pi.supplier_code
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(il.value), 0) AS total,
                 coalesce(sum(il.value - il.receipt_value)
                          FILTER (WHERE il.grn_line_id IS NOT NULL), 0) AS variance,
                 coalesce(sum(il.value) FILTER (WHERE il.grn_line_id IS NULL), 0) AS charges,
                 count(*)::int AS line_count,
                 coalesce(array_agg(DISTINCT g.po_no) FILTER (WHERE g.po_no IS NOT NULL),
                          '{}') AS po_nos
          FROM purchase_invoice_lines il
          LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
          LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
          WHERE il.invoice_id = pi.id
        ) t
      `;

      /** The filters of `list`, on purchase invoice `pi`. */
      const matching = ({ dueBy, ...input }: ListPurchaseInvoicesInput) => {
        const billing = (filter: Statement.Fragment) => sql`EXISTS (
          SELECT 1 FROM purchase_invoice_lines il
          JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
          JOIN purchase_order_lines l ON l.id = gl.po_line_id
          WHERE il.invoice_id = pi.id AND ${filter})`;
        const search = input.search?.trim();
        return sql.and([
          ...(input.supplierCode ? [sql`pi.supplier_code = ${input.supplierCode}`] : []),
          ...(input.status ? [sql`pi.status = ${input.status}`] : []),
          ...(input.invoicedFrom ? [sql`pi.invoice_date >= ${input.invoicedFrom}::date`] : []),
          ...(input.invoicedTo ? [sql`pi.invoice_date <= ${input.invoicedTo}::date`] : []),
          ...(dueBy ? [sql`pi.due_date <= ${dueBy}::date`] : []),
          ...(input.ids ? [sql`pi.id IN ${sql.in(input.ids)}`] : []),
          ...(input.poLineId ? [billing(sql`l.id = ${input.poLineId}`)] : []),
          ...(input.poNo ? [billing(sql`l.po_no = ${input.poNo}`)] : []),
          ...(search ? [sql`pi.invoice_no ILIKE ${containsPattern(search)}`] : []),
        ]);
      };

      const list = Effect.fn("PurchaseInvoices.list")(function* (input: ListPurchaseInvoicesInput) {
        return yield* sql`
          ${summarySelect} WHERE ${matching(input)}
          ORDER BY ${input.dueBy ? sql`pi.due_date, pi.id` : sql`pi.invoice_date DESC, pi.id DESC`}
          LIMIT ${Math.min(input.limit ?? 200, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
      });

      const totals = Effect.fn("PurchaseInvoices.totals")(function* (
        input: ListPurchaseInvoicesInput,
      ) {
        const { dueBy, ...others } = input;
        const [row] = yield* sql`
          SELECT coalesce((
                   SELECT json_agg(json_build_object('currencyCode', t.currency_code,
                                                     'count', t.count, 'total', t.total)
                                   ORDER BY t.currency_code)
                   FROM (SELECT pi.currency_code, count(*)::int AS count,
                                sum((SELECT coalesce(sum(il.value), 0)
                                     FROM purchase_invoice_lines il
                                     WHERE il.invoice_id = pi.id))::float8 AS total
                         FROM purchase_invoices pi WHERE ${matching(input)}
                         GROUP BY pi.currency_code) t
                 ), '[]'::json) AS totals,
                 ${
                   dueBy === undefined
                     ? sql`0`
                     : sql`(SELECT count(*)::int FROM purchase_invoices pi
                            WHERE pi.due_date IS NULL AND ${matching(others)})`
                 } AS undated
        `.pipe(Effect.flatMap(decodeTotals), Effect.orDie);
        return row!;
      });

      const exportLines = Effect.fn("PurchaseInvoices.exportLines")(function* (
        input: ListPurchaseInvoicesInput,
      ) {
        const rows = yield* sql`
          SELECT pi.id AS "invoiceId", pi.invoice_no AS "invoiceNo", pi.status,
                 pi.supplier_code AS "supplierCode", s.name AS "supplierName",
                 pi.invoice_date::text AS "invoiceDate", pi.due_date::text AS "dueDate",
                 (pi.posted_at AT TIME ZONE ${sql.literal(`'${BUSINESS_TIME_ZONE}'`)})::date::text
                   AS "postedOn",
                 pi.posting_ref AS "postingRef", pi.internal_ref AS "internalRef",
                 pi.currency_code AS "currencyCode", po.exchange_rate::float8 AS "exchangeRate",
                 (row_number() OVER (
                   PARTITION BY pi.id
                   ORDER BY (il.grn_line_id IS NULL), g.received_on, gl.grn_no, l.line_no, il.id
                 ))::int AS "lineNo",
                 il.grn_line_id IS NULL AS "isCharge", gl.grn_no AS "grnNo",
                 g.received_on::text AS "receivedOn",
                 coalesce(g.supplier_advice_no, '') AS "supplierAdviceNo", l.po_no AS "poNo",
                 l.line_no AS "poLineNo", coalesce(pt.part_no, '') AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, coalesce(l.unit_code, '') AS "unitCode",
                 il.nominal, il.receipt_value::float8 AS "receiptValue",
                 il.value::float8 AS value,
                 (sum(il.value) OVER (PARTITION BY pi.id))::float8 AS "invoiceTotal", pi.notes
          FROM purchase_invoices pi
          JOIN suppliers s ON s.code = pi.supplier_code
          JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
          LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
          LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
          LEFT JOIN purchase_order_lines l ON l.id = gl.po_line_id
          LEFT JOIN purchase_orders po ON po.po_no = l.po_no
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE ${matching(input)}
          ORDER BY pi.invoice_date, pi.id, "lineNo"
          LIMIT ${EXPORT_ROW_LIMIT + 1}
        `.pipe(Effect.flatMap(decodeExport), Effect.orDie);
        if (rows.length > EXPORT_ROW_LIMIT) {
          return yield* new ValidationFailed({
            message: `More than ${EXPORT_ROW_LIMIT.toLocaleString("en-CA")} lines: export a shorter date range`,
          });
        }
        return rows;
      });

      const get = Effect.fn("PurchaseInvoices.get")(function* (id: number) {
        const [summary] = yield* sql`${summarySelect} WHERE pi.id = ${id}`.pipe(
          Effect.flatMap(decodeSummaries),
          Effect.orDie,
        );
        if (!summary) return yield* new NotFound({ entity: "PurchaseInvoice", key: String(id) });
        const lines = yield* sql`
          SELECT il.id, il.grn_line_id AS "grnLineId", gl.grn_no AS "grnNo",
                 g.received_on::text AS "receivedOn", g.supplier_advice_no AS "supplierAdviceNo",
                 l.po_no AS "poNo", l.id AS "poLineId", l.line_no AS "lineNo",
                 l.part_id AS "partId", pt.part_no AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, l.unit_code AS "unitCode",
                 il.value::float8 AS value, il.receipt_value::float8 AS "receiptValue",
                 (CASE WHEN il.grn_line_id IS NULL THEN 0
                       ELSE il.value - il.receipt_value END)::float8 AS variance,
                 il.nominal
          FROM purchase_invoice_lines il
          LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
          LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
          LEFT JOIN purchase_order_lines l ON l.id = gl.po_line_id
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE il.invoice_id = ${id}
          ORDER BY (il.grn_line_id IS NULL), g.received_on, gl.grn_no, l.line_no, il.id
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        return new PurchaseInvoice({ ...summary, lines });
      });

      const allocate = Effect.fn("PurchaseInvoices.allocate")(
        function* (input: AllocatePurchaseInvoiceInput) {
          const invoiceNo = input.invoiceNo.trim();
          const charges = input.charges ?? [];
          if (invoiceNo === "") {
            return yield* new ValidationFailed({ message: "Give the supplier's invoice number" });
          }
          if (input.receipts.length === 0 && charges.length === 0) {
            return yield* new ValidationFailed({
              message: "Tick at least one receipt, or add a charge",
            });
          }
          const ids = input.receipts.map((r) => r.grnLineId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "A receipt appears twice" });
          }
          const [supplier] = yield* sql`
            SELECT currency_code AS "currencyCode", payment_terms AS "paymentTerms"
            FROM suppliers WHERE code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
          if (!supplier)
            return yield* new NotFound({ entity: "Supplier", key: input.supplierCode });

          const [existing] = yield* sql`
            SELECT id, status, currency_code AS "currencyCode" FROM purchase_invoices
            WHERE supplier_code = ${input.supplierCode}
              AND lower(btrim(invoice_no)) = lower(${invoiceNo})
            ORDER BY id
            LIMIT 1
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeInvoiceLocks), Effect.orDie);
          if (existing?.status === "posted") {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(existing.id),
              message: `Invoice ${invoiceNo} has been posted to accounting: it can no longer change`,
            });
          }
          const currencyCode = existing?.currencyCode ?? supplier.currencyCode;
          // A charge already on the invoice is refused, not added again: the invoice keyed in
          // a second time (thinking it had not saved) would otherwise bill its delivery twice.
          if (existing && charges.length > 0) {
            const already = yield* sql`
              SELECT lower(btrim(description)) AS description, value::float8 AS value
              FROM purchase_invoice_lines
              WHERE invoice_id = ${existing.id} AND grn_line_id IS NULL
            `.pipe(Effect.flatMap(decodeChargeLines), Effect.orDie);
            const repeated = charges.find((charge) =>
              already.some(
                (line) =>
                  line.description === charge.description.trim().toLowerCase() &&
                  Math.abs(line.value - round2(charge.value)) < 0.005,
              ),
            );
            if (repeated) {
              return yield* new ValidationFailed({
                message: `Invoice ${invoiceNo} already has the charge "${repeated.description.trim()}" of ${round2(repeated.value).toFixed(2)}: it has been entered before`,
              });
            }
          }

          // Lock the receipts, then work out what is left on each in a later statement: summed
          // in the locking statement, an invoice or return committed while this waited would be
          // missed, and two invoices could both bill the same goods. The receipt header is
          // locked first, as cancelling a receipt locks it, so a receipt cannot be cancelled and
          // matched at once.
          if (ids.length > 0) {
            yield* sql`
              SELECT g.grn_no FROM goods_receipts g
              WHERE g.grn_no IN (SELECT gl.grn_no FROM goods_receipt_lines gl
                                 WHERE gl.id IN ${sql.in(ids)})
              ORDER BY g.grn_no
              FOR UPDATE
            `.pipe(Effect.orDie);
            yield* sql`
              SELECT gl.id FROM goods_receipt_lines gl
              WHERE gl.id IN ${sql.in(ids)} ORDER BY gl.id FOR UPDATE
            `.pipe(Effect.orDie);
          }
          const locked =
            ids.length === 0
              ? []
              : yield* sql`
                  SELECT gl.id, gl.grn_no AS "grnNo", l.line_no AS "lineNo", l.po_no AS "poNo",
                         po.supplier_code AS "supplierCode", po.currency_code AS "currencyCode",
                         g.cancelled_at IS NOT NULL AS cancelled,
                         (gl.quantity
                          - coalesce((SELECT sum(r.quantity) FROM supplier_returns r
                                      WHERE r.grn_line_id = gl.id AND NOT r.retain_stock
                                        AND r.cancelled_at IS NULL), 0)
                          - coalesce((SELECT sum(il.quantity) FROM purchase_invoice_lines il
                                      WHERE il.grn_line_id = gl.id), 0))::float8 AS available,
                         ${startingNominal} AS nominal
                  FROM goods_receipt_lines gl
                  JOIN goods_receipts g ON g.grn_no = gl.grn_no
                  JOIN purchase_order_lines l ON l.id = gl.po_line_id
                  JOIN purchase_orders po ON po.po_no = l.po_no
                  JOIN suppliers s ON s.code = po.supplier_code
                  WHERE gl.id IN ${sql.in(ids)}
                  ORDER BY gl.id
                `.pipe(Effect.flatMap(decodeReceiptLocks), Effect.orDie);
          const byId = new Map(locked.map((row) => [row.id, row]));
          const toBook: Array<{
            readonly grnLineId: number;
            readonly quantity: number;
            readonly value: number;
            readonly receiptValue: number;
            readonly nominal: string;
          }> = [];
          const variances: Array<string> = [];
          for (const request of input.receipts) {
            const row = byId.get(request.grnLineId);
            if (!row) {
              return yield* new NotFound({
                entity: "GoodsReceiptLine",
                key: String(request.grnLineId),
              });
            }
            const what = `GRN ${row.grnNo} (PO ${row.poNo} line ${row.lineNo})`;
            if (row.supplierCode !== input.supplierCode) {
              return yield* new ValidationFailed({
                message: `${what} is from ${row.supplierCode}, not ${input.supplierCode}`,
              });
            }
            if (row.currencyCode !== currencyCode) {
              return yield* new ValidationFailed({
                message: `${what} is in ${row.currencyCode}; the invoice is in ${currencyCode}`,
              });
            }
            const refuse = (message: string) =>
              new InvalidState({ entity: "GoodsReceiptLine", key: String(row.id), message });
            if (row.cancelled) return yield* refuse(`${what} is cancelled`);
            const available = round2(row.available);
            if (available <= 0) return yield* refuse(`${what} is already on supplier invoices`);
            const quantity = round2(request.quantity ?? available);
            if (quantity > available) {
              return yield* refuse(`Only ${available} of ${what} is left to match`);
            }
            const [worth] = yield* sql`
              SELECT ${receiptWorth(sql`gl.id`, sql`a.matched`, sql`(a.matched + ${quantity}::numeric)`)}::float8
                       AS value
              FROM goods_receipt_lines gl JOIN purchase_order_lines l ON l.id = gl.po_line_id
              CROSS JOIN LATERAL (
                SELECT coalesce(sum(il.quantity), 0) AS matched FROM purchase_invoice_lines il
                WHERE il.grn_line_id = gl.id
              ) a
              WHERE gl.id = ${row.id}
            `.pipe(Effect.flatMap(decodeValues), Effect.orDie);
            const receiptValue = worth?.value ?? 0;
            const value = round2(request.value ?? receiptValue);
            if (Math.abs(value - receiptValue) > PURCHASE_INVOICE_TOLERANCE) {
              variances.push(`${what}: ${value.toFixed(2)} against ${receiptValue.toFixed(2)}`);
            }
            toBook.push({
              grnLineId: row.id,
              quantity,
              value,
              receiptValue,
              nominal: request.nominal?.trim() ?? row.nominal,
            });
          }
          if (variances.length > 0 && input.acceptVariance !== true) {
            return yield* new ValidationFailed({
              message: `The invoice differs from the PO price on ${variances.join("; ")}: accept the difference to allocate it`,
            });
          }

          if (input.dueDate && input.dueDate < input.invoiceDate) {
            return yield* new ValidationFailed({
              message: "The due date is before the invoice date",
            });
          }

          const by = yield* actorId;
          const header = {
            internalRef: input.internalRef?.trim(),
            // Left out on a new invoice, the supplier's terms say when it is due.
            dueDate:
              input.dueDate === undefined && !existing
                ? dueDate(supplier.paymentTerms, input.invoiceDate)
                : input.dueDate,
            notes: input.notes?.trim(),
          };
          let invoiceId: number;
          if (existing) {
            invoiceId = existing.id;
            yield* sql`
              UPDATE purchase_invoices SET
                invoice_date = ${input.invoiceDate}::date,
                internal_ref = coalesce(${header.internalRef ?? null}, internal_ref),
                due_date = ${header.dueDate === undefined ? sql`due_date` : sql`${header.dueDate}::date`},
                notes = coalesce(${header.notes ?? null}, notes),
                updated_at = now()
              WHERE id = ${invoiceId}
            `.pipe(Effect.orDie);
          } else {
            const [made] = yield* sql`
              INSERT INTO purchase_invoices (supplier_code, invoice_no, internal_ref, invoice_date,
                                             due_date, currency_code, notes, created_by)
              VALUES (${input.supplierCode}, ${invoiceNo}, ${header.internalRef ?? ""},
                      ${input.invoiceDate}::date, ${header.dueDate ?? null}::date,
                      ${currencyCode}, ${header.notes ?? ""}, ${by})
              RETURNING id
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            invoiceId = made!.id;
          }
          for (const line of toBook) {
            yield* sql`
              INSERT INTO purchase_invoice_lines (invoice_id, grn_line_id, quantity, value,
                                                  receipt_value, nominal)
              VALUES (${invoiceId}, ${line.grnLineId}, ${line.quantity}, ${line.value},
                      ${line.receiptValue}, ${line.nominal})
            `.pipe(Effect.orDie);
          }
          for (const charge of charges) {
            yield* sql`
              INSERT INTO purchase_invoice_lines (invoice_id, quantity, value, description, nominal)
              VALUES (${invoiceId}, 0, ${round2(charge.value)}, ${charge.description.trim()},
                      ${charge.nominal?.trim() ?? ""})
            `.pipe(Effect.orDie);
          }
          return yield* get(invoiceId).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("PurchaseInvoices.update")(
        function* (input: UpdatePurchaseInvoicePayload) {
          const [invoice] = yield* sql`
            SELECT id, status, supplier_code AS "supplierCode",
                   invoice_date::text AS "invoiceDate", due_date::text AS "dueDate"
            FROM purchase_invoices WHERE id = ${input.id}
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
          if (!invoice) {
            return yield* new NotFound({ entity: "PurchaseInvoice", key: String(input.id) });
          }
          if (invoice.status === "posted") {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(invoice.id),
              message: "The invoice has been posted to accounting: it can no longer change",
            });
          }
          const invoiceNo = input.invoiceNo?.trim();
          if (invoiceNo === "") {
            return yield* new ValidationFailed({ message: "Give the supplier's invoice number" });
          }
          const taken = new ValidationFailed({
            message: `Another invoice from ${invoice.supplierCode} already has the number ${invoiceNo}`,
          });
          if (invoiceNo !== undefined) {
            const twin = yield* sql`
              SELECT id FROM purchase_invoices
              WHERE supplier_code = ${invoice.supplierCode} AND id <> ${invoice.id}
                AND lower(btrim(invoice_no)) = lower(${invoiceNo})
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (twin.length > 0) return yield* taken;
          }
          const invoiceDate = input.invoiceDate ?? invoice.invoiceDate;
          const due = input.dueDate === undefined ? invoice.dueDate : input.dueDate;
          if (due !== null && due < invoiceDate) {
            return yield* new ValidationFailed({
              message: "The due date is before the invoice date",
            });
          }
          yield* sql`
            UPDATE purchase_invoices SET
              invoice_no = coalesce(${invoiceNo ?? null}, invoice_no),
              internal_ref = coalesce(${input.internalRef?.trim() ?? null}, internal_ref),
              invoice_date = ${invoiceDate}::date, due_date = ${due}::date,
              notes = coalesce(${input.notes?.trim() ?? null}, notes), updated_at = now()
            WHERE id = ${invoice.id}
          `.pipe(
            // The same number saved at the same moment by someone else.
            Effect.catchIf(
              (error) => error.reason._tag === "UniqueViolation",
              () => taken,
            ),
            Effect.catchTag("SqlError", Effect.die),
          );
          for (const line of input.lines ?? []) {
            const found = yield* sql`
              UPDATE purchase_invoice_lines SET nominal = ${line.nominal.trim()}
              WHERE id = ${line.id} AND invoice_id = ${invoice.id}
              RETURNING id
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (found.length === 0) {
              return yield* new ValidationFailed({
                message: "A line is no longer on the invoice: open it again",
              });
            }
          }
          return yield* get(invoice.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const removeLine = Effect.fn("PurchaseInvoices.removeLine")(
        function* (id: number) {
          const [invoice] = yield* sql`
            SELECT pi.id, pi.status, pi.currency_code AS "currencyCode"
            FROM purchase_invoices pi JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
            WHERE il.id = ${id}
            FOR UPDATE OF pi
          `.pipe(Effect.flatMap(decodeInvoiceLocks), Effect.orDie);
          if (!invoice)
            return yield* new NotFound({ entity: "PurchaseInvoiceLine", key: String(id) });
          if (invoice.status === "posted") {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(invoice.id),
              message: "The invoice has been posted to accounting: it can no longer change",
            });
          }
          yield* sql`DELETE FROM purchase_invoice_lines WHERE id = ${id}`.pipe(Effect.orDie);
          const left = yield* sql`
            SELECT id FROM purchase_invoice_lines WHERE invoice_id = ${invoice.id} LIMIT 1
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (left.length === 0) {
            yield* sql`DELETE FROM purchase_invoices WHERE id = ${invoice.id}`.pipe(Effect.orDie);
            return null;
          }
          yield* sql`UPDATE purchase_invoices SET updated_at = now() WHERE id = ${invoice.id}`.pipe(
            Effect.orDie,
          );
          return yield* get(invoice.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const markPosted = Effect.fn("PurchaseInvoices.markPosted")(
        function* (ids: ReadonlyArray<number>, postingRef: string) {
          const unique = [...new Set(ids)];
          const locked = yield* sql`
            SELECT id, status, currency_code AS "currencyCode" FROM purchase_invoices
            WHERE id IN ${sql.in(unique)} ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeInvoiceLocks), Effect.orDie);
          const found = new Map(locked.map((row) => [row.id, row]));
          for (const id of unique) {
            const row = found.get(id);
            if (!row) return yield* new NotFound({ entity: "PurchaseInvoice", key: String(id) });
            if (row.status === "posted") {
              return yield* new InvalidState({
                entity: "PurchaseInvoice",
                key: String(id),
                message: "The invoice is already posted",
              });
            }
          }
          yield* sql`
            UPDATE purchase_invoices
            SET status = 'posted', posted_at = now(), posted_by = ${yield* actorId},
                posting_ref = ${postingRef.trim()}, updated_at = now()
            WHERE id IN ${sql.in(unique)}
          `.pipe(Effect.orDie);
          return yield* sql`${summarySelect} WHERE pi.id IN ${sql.in(unique)} ORDER BY pi.id`.pipe(
            Effect.flatMap(decodeSummaries),
            Effect.orDie,
          );
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return PurchaseInvoices.of({
        unallocated,
        variances,
        allocate,
        update,
        removeLine,
        list,
        totals,
        exportLines,
        get,
        markPosted,
      });
    }),
  );
}
