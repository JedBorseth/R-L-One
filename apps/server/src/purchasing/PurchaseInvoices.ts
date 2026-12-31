import {
  BilledNotReceived,
  BUSINESS_TIME_ZONE,
  businessDate,
  type CurrentUser,
  dueDate,
  InvalidState,
  type IsoDate,
  LandedCost,
  NotFound,
  PostingException,
  type PostingTotals,
  PURCHASE_INVOICE_TOLERANCE,
  PurchaseInvoice,
  PurchaseInvoiceExportRow,
  PurchaseInvoiceLine,
  type PurchaseInvoiceStatus,
  PurchaseInvoiceSummary,
  PurchaseInvoiceTax,
  PurchaseInvoiceTotals,
  type PurchaseInvoiceType,
  PurchaseVariance,
  RECEIVED_NOT_INVOICED_LIMIT,
  ReceivedNotInvoiced,
  UnallocatedReceipt,
  UnbilledPurchaseCharge,
  type UnknownReference,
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
import {
  recordAccountingExport,
  SUPPLIER_CHANGED_SINCE_EXPORT,
} from "../finance/AccountingExports.ts";
import { EXPORT_ROW_LIMIT } from "../finance/InvoiceExportRepo.ts";
import { closedMessage, openPeriodStart } from "../finance/periods.ts";
import { type PostingLine, postingTotals } from "../finance/postingTotals.ts";
import { HOME_CURRENCY } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { syncBilledAhead } from "./followUpSync.ts";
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
    readonly poNo?: number;
    readonly worksOrderNo?: number;
    readonly poChargeId?: number;
  }>;
  /** Goods billed before any of them came. */
  readonly orderLines?: ReadonlyArray<{
    readonly poLineId: number;
    readonly quantity: number;
    readonly value?: number;
    readonly nominal?: string;
  }>;
  readonly taxes?: ReadonlyArray<TaxInput>;
  readonly acceptVariance?: boolean;
  /** More is billed of a receipt than came: keep the rest as billed and not received. */
  readonly acceptNotReceived?: boolean;
}

interface TaxInput {
  readonly taxCode: string;
  readonly value: number;
}

export interface RecordSupplierCreditInput {
  readonly supplierCode: string;
  readonly creditNo: string;
  readonly creditDate: IsoDate;
  readonly internalRef?: string;
  readonly notes?: string;
  readonly creditedInvoiceId?: number;
  readonly lines: ReadonlyArray<{
    readonly description: string;
    readonly value: number;
    readonly nominal?: string;
    readonly poNo?: number;
    readonly worksOrderNo?: number;
    readonly followUpId?: number;
  }>;
  readonly taxes?: ReadonlyArray<TaxInput>;
}

export interface ListUnbilledChargesInput {
  readonly supplierCode?: string;
  readonly poNo?: number;
  readonly asOf?: IsoDate;
}

export interface ListLandedCostsInput {
  readonly supplierCode?: string;
  readonly poNo?: number;
  readonly orderedFrom?: IsoDate;
  readonly orderedTo?: IsoDate;
}

export interface ListPurchaseInvoicesInput {
  readonly supplierCode?: string;
  readonly type?: PurchaseInvoiceType;
  readonly status?: PurchaseInvoiceStatus;
  readonly invoicedFrom?: IsoDate;
  readonly invoicedTo?: IsoDate;
  readonly dueBy?: IsoDate;
  /** Only these invoices. */
  readonly ids?: ReadonlyArray<number>;
  readonly poLineId?: number;
  readonly poNo?: number;
  readonly search?: string;
  readonly changedSinceExport?: boolean;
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
  type: Schema.String,
  status: Schema.String,
  supplierCode: Schema.String,
  invoiceNo: Schema.String,
  invoiceDate: Schema.String,
  dueDate: Schema.NullOr(Schema.String),
});
const InvoiceLockRow = Schema.Struct({
  id: Schema.Int,
  type: Schema.String,
  status: Schema.String,
  currencyCode: Schema.String,
});
const ReceiptLockRow = Schema.Struct({
  id: Schema.Int,
  poLineId: Schema.Int,
  grnNo: Schema.Int,
  lineNo: Schema.Int,
  poNo: Schema.Int,
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  cancelled: Schema.Boolean,
  available: Schema.Number,
  nominal: Schema.String,
});
const OrderLineRow = Schema.Struct({
  id: Schema.Int,
  lineNo: Schema.Int,
  poNo: Schema.Int,
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  cancelled: Schema.Boolean,
  nominal: Schema.String,
});
const InvoicedLineRow = Schema.Struct({
  poLineId: Schema.NullOr(Schema.Int),
  /** Billed ahead, when it is: whether what the supplier credited of it needs the line. */
  credited: Schema.Boolean,
});
const PoChargeRow = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  description: Schema.String,
  value: Schema.Number,
  nominal: Schema.String,
  invoiceNo: Schema.NullOr(Schema.String),
});
const FollowUpRow = Schema.Struct({
  id: Schema.Int,
  poLineId: Schema.Int,
  poNo: Schema.Int,
  supplierCode: Schema.String,
  reason: Schema.String,
  cleared: Schema.Boolean,
  nominal: Schema.String,
});
const DetailRow = Schema.Struct({
  creditedInvoiceId: Schema.NullOr(Schema.Int),
  creditedInvoiceNo: Schema.NullOr(Schema.String),
  taxes: Schema.Array(PurchaseInvoiceTax),
});
const PostingRow = Schema.Struct({
  id: Schema.Int,
  documentNo: Schema.String,
  isCredit: Schema.Boolean,
  name: Schema.String,
  date: Schema.String,
  currencyCode: Schema.String,
  rate: Schema.NullOr(Schema.Number),
  account: Schema.String,
  net: Schema.Number,
  lineName: Schema.String,
});
const PostingTaxRow = Schema.Struct({
  id: Schema.Int,
  taxCode: Schema.String,
  taxCodeName: Schema.String,
  tax: Schema.Number,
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
const decodeOrderLines = rowsOf(OrderLineRow);
const decodeInvoicedLines = rowsOf(InvoicedLineRow);
const decodeBilledNotReceived = rowsOf(BilledNotReceived);
const decodeIds = rowsOf(IdRow);
const decodeChargeLines = rowsOf(ChargeLineRow);
const decodeValues = rowsOf(ValueRow);
const decodeUnallocated = rowsOf(UnallocatedReceipt);
const decodeAccrual = rowsOf(ReceivedNotInvoiced);
const decodeVariances = rowsOf(PurchaseVariance);
const decodeSummaries = rowsOf(PurchaseInvoiceSummary);
const decodeLines = rowsOf(PurchaseInvoiceLine);
const decodeExport = rowsOf(PurchaseInvoiceExportRow);
const decodePoCharges = rowsOf(PoChargeRow);
const decodeFollowUps = rowsOf(FollowUpRow);
const decodeDetails = rowsOf(DetailRow);
const decodeUnbilled = rowsOf(UnbilledPurchaseCharge);
const decodeLanded = rowsOf(LandedCost);
const decodeExceptions = rowsOf(PostingException);
const decodePostings = rowsOf(PostingRow);
const decodePostingTaxes = rowsOf(PostingTaxRow);

/** A quantity or an amount to 2 decimals, as stored. */
const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * Supplier invoices matched to the goods receipts they bill (OrderlineBOX `PCKt017`), and
 * what has been received but not yet matched (`PCKp066`, the goods-received-not-invoiced
 * accrual). A receipt line can be split over several invoices; goods billed and not received
 * are a line of the PO line they are of, until they come or are credited
 * (`purchase_billed_ahead`); a charge with no receipt
 * (delivery, duty) is a line of its own, which may name the PO or the job it is for. The
 * supplier's credit notes are kept with them, below zero. Nothing here talks to an accounting
 * system.
 */
export class PurchaseInvoices extends Context.Service<
  PurchaseInvoices,
  {
    readonly unallocated: (
      input: ListUnallocatedReceiptsInput,
    ) => Effect.Effect<ReadonlyArray<UnallocatedReceipt>>;
    readonly receivedNotInvoiced: (input: {
      readonly supplierCode?: string;
      readonly asOf?: IsoDate;
    }) => Effect.Effect<ReceivedNotInvoiced>;
    /** Goods on supplier invoices that are not here: not come, or sent back and not credited. */
    readonly billedNotReceived: (input: {
      readonly supplierCode?: string;
      readonly asOf?: IsoDate;
    }) => Effect.Effect<BilledNotReceived>;
    readonly variances: (
      input: ListPurchaseVariancesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseVariance>>;
    readonly allocate: (
      input: AllocatePurchaseInvoiceInput,
    ) => Effect.Effect<
      PurchaseInvoice,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /** Record a supplier's credit note, clearing the follow-ups it settles. */
    readonly recordCredit: (
      input: RecordSupplierCreditInput,
    ) => Effect.Effect<
      PurchaseInvoice,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /** Charges on POs that no supplier invoice bills yet. */
    readonly unbilledCharges: (
      input: ListUnbilledChargesInput,
    ) => Effect.Effect<ReadonlyArray<UnbilledPurchaseCharge>>;
    /** POs with charges on them, and what their goods cost to land. */
    readonly landedCosts: (input: ListLandedCostsInput) => Effect.Effect<ReadonlyArray<LandedCost>>;
    /** Correct an entered invoice. Its triggers keep what each value was (History). */
    readonly update: (
      input: UpdatePurchaseInvoicePayload,
    ) => Effect.Effect<
      PurchaseInvoice,
      NotFound | InvalidState | ValidationFailed | UnknownReference
    >;
    readonly removeLine: (
      id: number,
    ) => Effect.Effect<PurchaseInvoice | null, NotFound | InvalidState, CurrentUser>;
    readonly list: (
      input: ListPurchaseInvoicesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>>;
    /** How many invoices `list` finds and what they come to, by currency. */
    readonly totals: (input: ListPurchaseInvoicesInput) => Effect.Effect<PurchaseInvoiceTotals>;
    /** Every line of the invoices `list` finds, with the invoice's values, oldest first. */
    readonly exportLines: (
      input: ListPurchaseInvoicesInput,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceExportRow>, ValidationFailed>;
    /** Counts and totals of the invoices `exportLines` gives. */
    readonly postingTotals: (input: ListPurchaseInvoicesInput) => Effect.Effect<PostingTotals>;
    readonly get: (id: number) => Effect.Effect<PurchaseInvoice, NotFound>;
    readonly markPosted: (
      ids: ReadonlyArray<number>,
      postingRef: string,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>, NotFound | InvalidState, CurrentUser>;
    /** Accounting is given them in a file; `corrected`: their changes are in QuickBooks too. */
    readonly markExported: (
      ids: ReadonlyArray<number>,
      corrected: boolean,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>, NotFound, CurrentUser>;
    /** Posted ones wait for posting again, and can change; why, who and when are kept. */
    readonly undoPosted: (
      ids: ReadonlyArray<number>,
      reason: string,
    ) => Effect.Effect<ReadonlyArray<PurchaseInvoiceSummary>, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/purchasing/PurchaseInvoices") {
  static readonly layer = Layer.effect(
    PurchaseInvoices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const { receiptWorth, receivedValue, unitCost, worthOf } = purchaseValueSql(sql);
      const businessDay = (column: string) =>
        sql.literal(`(${column} AT TIME ZONE '${BUSINESS_TIME_ZONE}')::date`);
      /** The account a receipt's invoice line starts with, on PO line `l` and supplier `s`. */
      const startingNominal = sql`coalesce(nullif(l.expense_nominal, ''), s.default_nominal)`;

      /** The PO line `l` invoice line `il` bills: its receipt's (`gl`), or the one billed ahead. */
      const billedLine = sql`
        LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
        LEFT JOIN purchase_order_lines l ON l.id = coalesce(gl.po_line_id, il.po_line_id)`;
      /** Line `il` is a charge or a credit, not goods. */
      const notGoods = sql`(il.grn_line_id IS NULL AND il.po_line_id IS NULL)`;

      /**
       * Receipt lines with what is left to match: received less returned out of stock, less
       * matched, on the receipt itself or billed ahead. As at a day, only receipts, returns and
       * invoices dated on or before it count, and a receipt cancelled after it still does.
       */
      const receiptRows = (
        asOf: IsoDate | undefined,
        where: ReadonlyArray<Statement.Fragment>,
      ) => sql`
        SELECT rb.grn_line_id, gl.grn_no, g.received_on, g.supplier_advice_no, rb.po_line_id,
               rb.received, rb.received - rb.unbilled AS allocated
        FROM purchase_receipt_billing(${asOf ?? null}::date) rb
        JOIN goods_receipt_lines gl ON gl.id = rb.grn_line_id
        JOIN goods_receipts g ON g.grn_no = gl.grn_no
        JOIN purchase_order_lines l ON l.id = rb.po_line_id
        JOIN purchase_orders po ON po.po_no = l.po_no
        WHERE rb.unbilled > 0 ${where.length > 0 ? sql`AND ${sql.and(where)}` : sql``}
      `;

      const unallocatedRows = (input: ListUnallocatedReceiptsInput) => {
        const where = [
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.poNo ? [sql`l.po_no = ${input.poNo}`] : []),
          ...(input.grnLineIds ? [sql`gl.id IN ${sql.in(input.grnLineIds)}`] : []),
        ];
        return sql`
          SELECT x.grn_line_id AS "grnLineId", x.grn_no AS "grnNo",
                 x.received_on::text AS "receivedOn", x.supplier_advice_no AS "supplierAdviceNo",
                 po.supplier_code AS "supplierCode", s.name AS "supplierName",
                 l.po_no AS "poNo", l.id AS "poLineId", l.line_no AS "lineNo",
                 l.part_id AS "partId", pt.part_no AS "partNo", l.description,
                 l.sheet_ft2::float8 AS "sheetFt2",
                 (SELECT min(sa.not_as_ordered) FROM pallets sa
                  WHERE sa.source_grn_line_id = x.grn_line_id AND sa.quantity > 0)
                   AS "notAsOrdered",
                 x.received::float8 AS "receivedQty", x.allocated::float8 AS "allocatedQty",
                 (x.received - x.allocated)::float8 AS "unallocatedQty",
                 l.unit_code AS "unitCode", l.price::float8 AS price,
                 l.price_basis AS "priceBasis", ${unitCost}::float8 AS "unitCost",
                 worth.value::float8 AS "unallocatedValue",
                 -- With no rate its worth in C$ is not known: never one for one.
                 round(worth.value * CASE WHEN po.currency_code = ${HOME_CURRENCY} THEN 1
                                           ELSE po.exchange_rate END, 2)::float8 AS "homeValue",
                 po.currency_code AS "currencyCode",
                 po.exchange_rate::float8 AS "exchangeRate", ${startingNominal} AS nominal
          FROM (${receiptRows(input.asOf, where)}) x
          JOIN purchase_order_lines l ON l.id = x.po_line_id
          JOIN purchase_orders po ON po.po_no = l.po_no
          JOIN suppliers s ON s.code = po.supplier_code
          LEFT JOIN parts pt ON pt.id = l.part_id
          CROSS JOIN LATERAL (
            SELECT ${receiptWorth(sql`x.grn_line_id`, sql`x.allocated`, sql`x.received`)} AS value
          ) worth
          ORDER BY x.received_on, x.grn_no, l.line_no, x.grn_line_id
        `;
      };

      const unallocated = Effect.fn("PurchaseInvoices.unallocated")(function* (
        input: ListUnallocatedReceiptsInput,
      ) {
        return yield* sql`
          ${unallocatedRows(input)}
          LIMIT ${Math.min(input.limit ?? 1000, RECEIVED_NOT_INVOICED_LIMIT)}
          OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeUnallocated), Effect.orDie);
      });

      const receivedNotInvoiced = Effect.fn("PurchaseInvoices.receivedNotInvoiced")(
        function* (input: { readonly supplierCode?: string; readonly asOf?: IsoDate }) {
          const asOf = input.asOf ?? businessDate();
          // One statement, so the totals and the lines are of the same moment.
          const [row] = yield* sql`
            WITH r AS MATERIALIZED (${unallocatedRows({ ...input, asOf })})
            SELECT ${asOf}::text AS "asOf", count(*)::int AS "lineCount",
                   coalesce(sum(r."homeValue"::numeric), 0)::float8 AS "homeTotal",
                   (count(*) FILTER (WHERE r."homeValue" IS NULL))::int AS "noRateLines",
                   (count(*) FILTER (WHERE r."homeValue" = 0))::int AS "noPriceLines",
                   coalesce((SELECT json_agg(x) FROM (
                     SELECT * FROM r
                     ORDER BY r."receivedOn", r."grnNo", r."lineNo", r."grnLineId"
                     LIMIT ${RECEIVED_NOT_INVOICED_LIMIT}
                   ) x), '[]'::json) AS lines
            FROM r
          `.pipe(Effect.flatMap(decodeAccrual), Effect.orDie);
          return row!;
        },
      );

      const billedNotReceived = Effect.fn("PurchaseInvoices.billedNotReceived")(function* (input: {
        readonly supplierCode?: string;
        readonly asOf?: IsoDate;
      }) {
        const asOf = input.asOf ?? businessDate();
        const [row] = yield* sql`
            WITH w AS (
              SELECT ba.po_line_id, 'not_come' AS kind, ba.waiting AS quantity,
                     round(ba.value * ba.waiting / ba.quantity, 2) AS value,
                     (SELECT json_agg(json_build_object('id', i.id, 'invoiceNo', i.invoice_no,
                                                        'invoiceDate', i.invoice_date::text)
                                      ORDER BY i.invoice_date, i.id)
                      FROM purchase_invoices i
                      WHERE i.accounting_date <= ${asOf}::date
                        AND EXISTS (SELECT 1 FROM purchase_invoice_lines il
                                    WHERE il.invoice_id = i.id
                                      AND il.po_line_id = ba.po_line_id)) AS invoices,
                     NULL::int AS return_id,
                     (SELECT min(f.id) FROM purchase_follow_ups f
                      WHERE f.po_line_id = ba.po_line_id AND f.reason = 'billed_not_received'
                        AND f.cleared_at IS NULL) AS follow_up_id
              FROM purchase_billed_ahead(${asOf}::date) ba WHERE ba.waiting > 0
              UNION ALL
              -- Billed, then sent back: owed as a credit until the supplier gives it.
              SELECT f.po_line_id, 'returned', least(f.quantity, r.billed_quantity),
                     round(b.value * least(f.quantity / b.quantity, 1), 2), b.invoices, r.id,
                     CASE WHEN f.cleared_at IS NULL THEN f.id END
              FROM purchase_follow_ups f
              JOIN supplier_returns r ON r.id = f.supplier_return_id
              CROSS JOIN LATERAL (
                SELECT sum(rb.quantity) AS quantity, sum(rb.value) AS value,
                       json_agg(json_build_object('id', i.id, 'invoiceNo', i.invoice_no,
                                                  'invoiceDate', i.invoice_date::text)
                                ORDER BY i.invoice_date, i.id) AS invoices
                FROM supplier_return_billing rb JOIN purchase_invoices i ON i.id = rb.invoice_id
                WHERE rb.return_id = r.id
              ) b
              WHERE f.reason = 'returned' AND r.cancelled_at IS NULL AND NOT r.retain_stock
                AND r.returned_on <= ${asOf}::date AND b.quantity > 0
                AND (f.cleared_at IS NULL OR purchase_follow_up_settled_on(f) > ${asOf}::date)
            ), r AS MATERIALIZED (
              SELECT w.kind, l.po_no AS "poNo", l.id AS "poLineId", l.line_no AS "lineNo",
                     po.supplier_code AS "supplierCode", s.name AS "supplierName",
                     pt.part_no AS "partNo", l.description, l.unit_code AS "unitCode",
                     l.price_basis AS "priceBasis", w.quantity::float8 AS quantity,
                     w.value::float8 AS value,
                     round(w.value * CASE WHEN po.currency_code = ${HOME_CURRENCY} THEN 1
                                          ELSE po.exchange_rate END, 2)::float8 AS "homeValue",
                     po.currency_code AS "currencyCode",
                     po.exchange_rate::float8 AS "exchangeRate", w.invoices,
                     w.return_id AS "returnId", w.follow_up_id AS "followUpId"
              FROM w
              JOIN purchase_order_lines l ON l.id = w.po_line_id
              JOIN purchase_orders po ON po.po_no = l.po_no
              JOIN suppliers s ON s.code = po.supplier_code
              LEFT JOIN parts pt ON pt.id = l.part_id
              ${input.supplierCode ? sql`WHERE po.supplier_code = ${input.supplierCode}` : sql``}
            )
            SELECT ${asOf}::text AS "asOf", count(*)::int AS "lineCount",
                   coalesce(sum(r."homeValue"::numeric), 0)::float8 AS "homeTotal",
                   (count(*) FILTER (WHERE r."homeValue" IS NULL))::int AS "noRateLines",
                   coalesce((SELECT json_agg(x) FROM (
                     SELECT * FROM r ORDER BY r."poNo", r."lineNo", r.kind, r."returnId"
                     LIMIT ${RECEIVED_NOT_INVOICED_LIMIT}
                   ) x), '[]'::json) AS lines
            FROM r
          `.pipe(Effect.flatMap(decodeBilledNotReceived), Effect.orDie);
        return row!;
      });

      const variances = Effect.fn("PurchaseInvoices.variances")(function* (
        input: ListPurchaseVariancesInput,
      ) {
        const where = [
          sql`il.value <> il.receipt_value`,
          ...(input.supplierCode ? [sql`pi.supplier_code = ${input.supplierCode}`] : []),
          ...(input.invoicedFrom ? [sql`pi.accounting_date >= ${input.invoicedFrom}::date`] : []),
          ...(input.invoicedTo ? [sql`pi.accounting_date <= ${input.invoicedTo}::date`] : []),
        ];
        return yield* sql`
          SELECT il.id, pi.id AS "invoiceId", pi.invoice_no AS "invoiceNo",
                 pi.invoice_date::text AS "invoiceDate", pi.supplier_code AS "supplierCode",
                 s.name AS "supplierName",
                 (CASE WHEN NOT ${notGoods} THEN 'price'
                       WHEN pi.type = 'credit_note' AND il.follow_up_id IS NOT NULL
                         THEN 'goods_credit'
                       WHEN pi.type = 'credit_note' THEN 'credit' ELSE 'charge' END) AS kind,
                 coalesce(l.po_no, il.charge_po_no) AS "poNo", l.line_no AS "lineNo",
                 coalesce(l.works_order_no, il.charge_wo_no) AS "worksOrderNo",
                 pt.part_no AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, l.unit_code AS "unitCode",
                 il.receipt_value::float8 AS "poValue", il.value::float8 AS "invoicedValue",
                 (il.value - il.receipt_value)::float8 AS difference,
                 pi.currency_code AS "currencyCode",
                 round((il.value - il.receipt_value)
                       * CASE WHEN pi.currency_code = ${HOME_CURRENCY} THEN 1
                              WHEN NOT ${notGoods} THEN po.exchange_rate
                              ELSE supplier_invoice_rate(pi.id)
                         END, 2)::float8 AS "homeDifference"
          FROM purchase_invoice_lines il
          JOIN purchase_invoices pi ON pi.id = il.invoice_id
          JOIN suppliers s ON s.code = pi.supplier_code
          ${billedLine}
          LEFT JOIN purchase_orders po ON po.po_no = l.po_no
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE ${sql.and(where)}
          ORDER BY pi.supplier_code, pi.invoice_date, pi.id, il.id
          LIMIT 5000
        `.pipe(Effect.flatMap(decodeVariances), Effect.orDie);
      });

      const summarySelect = sql`
        SELECT pi.id, pi.type, pi.supplier_code AS "supplierCode", s.name AS "supplierName",
               pi.invoice_no AS "invoiceNo", pi.internal_ref AS "internalRef",
               pi.invoice_date::text AS "invoiceDate", pi.due_date::text AS "dueDate",
               pi.accounting_date::text AS "accountingDate",
               pi.currency_code AS "currencyCode",
               CASE WHEN pi.currency_code <> ${HOME_CURRENCY}
                    THEN supplier_invoice_rate(pi.id) END::float8 AS "exchangeRate",
               pi.notes, pi.status,
               pi.posted_at AS "postedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = pi.posted_by) AS "postedByName",
               pi.posting_ref AS "postingRef", pi.unposted_at AS "unpostedAt",
               (SELECT u.name FROM auth_user u WHERE u.id = pi.unposted_by) AS "unpostedByName",
               pi.unposted_reason AS "unpostedReason", pi.exported_at AS "exportedAt",
               ${sql.literal(SUPPLIER_CHANGED_SINCE_EXPORT)} AS "changedSinceExport", pi.created_at AS "createdAt",
               (SELECT u.name FROM auth_user u WHERE u.id = pi.created_by) AS "createdByName",
               t.total::float8 AS total, x.tax::float8 AS tax,
               (t.total + x.tax)::float8 AS payable, t.variance::float8 AS variance,
               t.charges::float8 AS charges, t.line_count AS "lineCount", t.po_nos AS "poNos"
        FROM purchase_invoices pi
        JOIN suppliers s ON s.code = pi.supplier_code
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(il.value), 0) AS total,
                 coalesce(sum(il.value - il.receipt_value)
                          FILTER (WHERE NOT ${notGoods}
                                     OR il.po_charge_id IS NOT NULL), 0) AS variance,
                 coalesce(sum(il.value) FILTER (WHERE ${notGoods}), 0) AS charges,
                 count(*)::int AS line_count,
                 coalesce(array_agg(DISTINCT coalesce(l.po_no, il.charge_po_no))
                            FILTER (WHERE coalesce(l.po_no, il.charge_po_no) IS NOT NULL),
                          '{}') AS po_nos
          FROM purchase_invoice_lines il
          ${billedLine}
          WHERE il.invoice_id = pi.id
        ) t
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(tx.tax_value), 0) AS tax
          FROM purchase_invoice_taxes tx WHERE tx.invoice_id = pi.id
        ) x
      `;

      /** The filters of `list`, on purchase invoice `pi`. */
      const matching = ({ dueBy, ...input }: ListPurchaseInvoicesInput) => {
        const billing = (filter: Statement.Fragment) => sql`EXISTS (
          SELECT 1 FROM purchase_invoice_lines il ${billedLine}
          WHERE il.invoice_id = pi.id AND ${filter})`;
        const search = input.search?.trim();
        return sql.and([
          ...(input.supplierCode ? [sql`pi.supplier_code = ${input.supplierCode}`] : []),
          ...(input.type ? [sql`pi.type = ${input.type}`] : []),
          ...(input.status ? [sql`pi.status = ${input.status}`] : []),
          ...(input.invoicedFrom ? [sql`pi.accounting_date >= ${input.invoicedFrom}::date`] : []),
          ...(input.invoicedTo ? [sql`pi.accounting_date <= ${input.invoicedTo}::date`] : []),
          ...(dueBy ? [sql`pi.due_date <= ${dueBy}::date`] : []),
          ...(input.ids ? [sql`pi.id IN ${sql.in(input.ids)}`] : []),
          ...(input.poLineId ? [billing(sql`l.id = ${input.poLineId}`)] : []),
          ...(input.poNo
            ? [
                sql`(${billing(sql`l.po_no = ${input.poNo}`)}
                     OR EXISTS (SELECT 1 FROM purchase_invoice_lines cl
                                WHERE cl.invoice_id = pi.id AND cl.charge_po_no = ${input.poNo}))`,
              ]
            : []),
          ...(input.changedSinceExport === undefined
            ? []
            : [sql`${sql.literal(SUPPLIER_CHANGED_SINCE_EXPORT)} = ${input.changedSinceExport}`]),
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
                                                     'count', t.count, 'total', t.total,
                                                     'homeTotal', t.home_total)
                                   ORDER BY t.currency_code)
                   FROM (SELECT i.currency_code, count(*)::int AS count,
                                sum(i.payable)::float8 AS total,
                                CASE WHEN bool_and(i.rate IS NOT NULL)
                                     THEN sum(round(i.payable * i.rate, 2)) END::float8
                                  AS home_total
                         FROM (SELECT pi.currency_code, supplier_invoice_rate(pi.id) AS rate,
                                      (SELECT coalesce(sum(il.value), 0)
                                       FROM purchase_invoice_lines il
                                       WHERE il.invoice_id = pi.id)
                                      + (SELECT coalesce(sum(tx.tax_value), 0)
                                         FROM purchase_invoice_taxes tx
                                         WHERE tx.invoice_id = pi.id) AS payable
                               FROM purchase_invoices pi WHERE ${matching(input)}) i
                         GROUP BY i.currency_code) t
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
          SELECT pi.id AS "invoiceId", pi.invoice_no AS "invoiceNo", pi.type, pi.status,
                 pi.supplier_code AS "supplierCode", s.name AS "supplierName",
                 pi.invoice_date::text AS "invoiceDate", pi.due_date::text AS "dueDate",
                 pi.accounting_date::text AS "accountingDate",
                 ${businessDay("pi.posted_at")}::text AS "postedOn",
                 pi.posting_ref AS "postingRef", pi.internal_ref AS "internalRef",
                 pi.currency_code AS "currencyCode",
                 coalesce(po.exchange_rate, CASE WHEN pi.currency_code <> ${HOME_CURRENCY}
                                                 THEN supplier_invoice_rate(pi.id) END)::float8
                   AS "exchangeRate",
                 (row_number() OVER (
                   PARTITION BY pi.id
                   ORDER BY ${notGoods}, g.received_on, gl.grn_no, l.line_no, il.id
                 ))::int AS "lineNo",
                 ${notGoods} AS "isCharge", gl.grn_no AS "grnNo",
                 g.received_on::text AS "receivedOn",
                 coalesce(g.supplier_advice_no, '') AS "supplierAdviceNo",
                 coalesce(l.po_no, il.charge_po_no) AS "poNo",
                 il.charge_wo_no AS "jobNo", l.line_no AS "poLineNo", coalesce(pt.part_no, '') AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, coalesce(l.unit_code, '') AS "unitCode",
                 il.nominal, il.receipt_value::float8 AS "receiptValue",
                 il.value::float8 AS value,
                 (sum(il.value) OVER (PARTITION BY pi.id))::float8 AS "invoiceTotal",
                 x.codes AS "taxCodes", x.tax::float8 AS "invoiceTax",
                 (sum(il.value) OVER (PARTITION BY pi.id) + x.tax)::float8 AS "invoicePayable",
                 pi.notes
          FROM purchase_invoices pi
          CROSS JOIN LATERAL (
            SELECT coalesce(string_agg(tx.tax_code, ', ' ORDER BY tx.tax_code), '') AS codes,
                   coalesce(sum(tx.tax_value), 0) AS tax
            FROM purchase_invoice_taxes tx WHERE tx.invoice_id = pi.id
          ) x
          JOIN suppliers s ON s.code = pi.supplier_code
          JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
          ${billedLine}
          LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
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
        const [detail] = yield* sql`
          SELECT pi.credited_invoice_id AS "creditedInvoiceId",
                 (SELECT ci.invoice_no FROM purchase_invoices ci
                  WHERE ci.id = pi.credited_invoice_id) AS "creditedInvoiceNo",
                 coalesce((SELECT json_agg(json_build_object(
                                    'taxCode', tx.tax_code, 'taxCodeName', rc.description,
                                    'value', tx.tax_value::float8) ORDER BY tx.tax_code)
                           FROM purchase_invoice_taxes tx
                           JOIN reference_codes rc
                             ON rc.kind = tx.tax_code_k AND rc.code = tx.tax_code
                           WHERE tx.invoice_id = pi.id), '[]'::json) AS taxes
          FROM purchase_invoices pi WHERE pi.id = ${id}
        `.pipe(Effect.flatMap(decodeDetails), Effect.orDie);
        const lines = yield* sql`
          SELECT il.id, il.grn_line_id AS "grnLineId", gl.grn_no AS "grnNo",
                 g.received_on::text AS "receivedOn", g.supplier_advice_no AS "supplierAdviceNo",
                 coalesce(l.po_no, il.charge_po_no) AS "poNo", il.charge_wo_no AS "worksOrderNo",
                 il.po_charge_id AS "poChargeId", l.id AS "poLineId", l.line_no AS "lineNo",
                 l.part_id AS "partId", pt.part_no AS "partNo",
                 coalesce(nullif(il.description, ''), l.description, '') AS description,
                 il.quantity::float8 AS quantity, l.unit_code AS "unitCode",
                 il.value::float8 AS value, il.receipt_value::float8 AS "receiptValue",
                 (CASE WHEN ${notGoods} AND il.po_charge_id IS NULL THEN 0
                       ELSE il.value - il.receipt_value END)::float8 AS variance,
                 (CASE WHEN il.po_line_id IS NOT NULL THEN coalesce((
                    SELECT least(ba.waiting, il.quantity) FROM purchase_billed_ahead(NULL) ba
                    WHERE ba.po_line_id = il.po_line_id), 0) END)::float8 AS "notReceivedQty",
                 il.nominal
          FROM purchase_invoice_lines il
          ${billedLine}
          LEFT JOIN goods_receipts g ON g.grn_no = gl.grn_no
          LEFT JOIN parts pt ON pt.id = l.part_id
          WHERE il.invoice_id = ${id}
          ORDER BY ${notGoods}, g.received_on, gl.grn_no, l.line_no, il.id
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        return new PurchaseInvoice({ ...summary, ...detail!, lines });
      });

      /** Records the document's tax, in place of what it had; `sign` is -1 on a credit note. */
      const setTaxes = Effect.fn("PurchaseInvoices.setTaxes")(function* (
        invoiceId: number,
        taxes: ReadonlyArray<TaxInput> | undefined,
        sign: 1 | -1,
      ) {
        if (taxes === undefined) return;
        if (new Set(taxes.map((t) => t.taxCode)).size !== taxes.length) {
          return yield* new ValidationFailed({ message: "A tax code appears twice" });
        }
        const had = yield* sql<{ code: string }>`
          SELECT tax_code AS code FROM purchase_invoice_taxes WHERE invoice_id = ${invoiceId}
        `.pipe(Effect.orDie);
        for (const tax of taxes) {
          // One it has already may be a code retired since.
          if (!had.some((row) => row.code === tax.taxCode)) {
            yield* references.check("taxCode", "tax_code", tax.taxCode);
          }
        }
        yield* sql`
          DELETE FROM purchase_invoice_taxes WHERE invoice_id = ${invoiceId}
          ${taxes.length > 0 ? sql`AND tax_code NOT IN ${sql.in(taxes.map((t) => t.taxCode))}` : sql``}
        `.pipe(Effect.orDie);
        for (const tax of taxes) {
          yield* sql`
            INSERT INTO purchase_invoice_taxes (invoice_id, tax_code, tax_value)
            VALUES (${invoiceId}, ${tax.taxCode}, ${sign * round2(tax.value)})
            ON CONFLICT (invoice_id, tax_code) DO UPDATE SET tax_value = excluded.tax_value
          `.pipe(Effect.orDie);
        }
      });

      /** The day invoice `id` counts on, when that is in a closed period; else null. */
      const closedOn = (id: number) =>
        sql<{ day: string }>`
          SELECT accounting_date::text AS day FROM purchase_invoices
          WHERE id = ${id} AND accounting_date < open_period_start()
        `.pipe(
          Effect.orDie,
          Effect.map((rows) => rows[0]?.day ?? null),
        );

      const taxesDiffer = Effect.fn("PurchaseInvoices.taxesDiffer")(function* (
        id: number,
        taxes: ReadonlyArray<TaxInput>,
      ) {
        const had = yield* sql<{ code: string; value: number }>`
          SELECT tax_code AS code, abs(tax_value)::float8 AS value
          FROM purchase_invoice_taxes WHERE invoice_id = ${id}
        `.pipe(Effect.orDie);
        const kept = new Map(had.map((row) => [row.code, row.value]));
        return (
          taxes.length !== kept.size || taxes.some((t) => kept.get(t.taxCode) !== round2(t.value))
        );
      });

      /** The PO or the job a charge or a credit names: one or neither, and one there is. */
      const checkFor = Effect.fn("PurchaseInvoices.checkFor")(function* (line: {
        readonly description: string;
        readonly poNo?: number;
        readonly worksOrderNo?: number;
      }) {
        if (line.poNo !== undefined && line.worksOrderNo !== undefined) {
          return yield* new ValidationFailed({
            message: `"${line.description.trim()}" is for a PO or for a job, not both`,
          });
        }
        if (line.poNo !== undefined) {
          const found = yield* sql`
            SELECT po_no AS id FROM purchase_orders WHERE po_no = ${line.poNo}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (found.length === 0) {
            return yield* new NotFound({ entity: "PurchaseOrder", key: String(line.poNo) });
          }
        }
        if (line.worksOrderNo !== undefined) {
          const found = yield* sql`
            SELECT wo_no AS id FROM works_orders WHERE wo_no = ${line.worksOrderNo}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (found.length === 0) {
            return yield* new NotFound({ entity: "Job", key: String(line.worksOrderNo) });
          }
        }
      });

      const allocate = Effect.fn("PurchaseInvoices.allocate")(
        function* (input: AllocatePurchaseInvoiceInput) {
          const invoiceNo = input.invoiceNo.trim();
          const charges = input.charges ?? [];
          if (invoiceNo === "") {
            return yield* new ValidationFailed({ message: "Give the supplier's invoice number" });
          }
          const orderLines = input.orderLines ?? [];
          if (input.receipts.length === 0 && charges.length === 0 && orderLines.length === 0) {
            return yield* new ValidationFailed({
              message: "Tick at least one receipt, or add a charge",
            });
          }
          if (new Set(orderLines.map((l) => l.poLineId)).size !== orderLines.length) {
            return yield* new ValidationFailed({ message: "A PO line appears twice" });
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
            SELECT id, type, status, currency_code AS "currencyCode" FROM purchase_invoices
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
          if (existing?.type === "credit_note") {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(existing.id),
              message: `${invoiceNo} is a credit note from ${input.supplierCode}, not an invoice`,
            });
          }
          yield* openPeriodStart(sql);
          if (existing) {
            const day = yield* closedOn(existing.id);
            if (day !== null) {
              return yield* new InvalidState({
                entity: "PurchaseInvoice",
                key: String(existing.id),
                message: closedMessage(
                  `Invoice ${invoiceNo}`,
                  day,
                  `nothing more goes on it. Enter the rest under a number of its own (${invoiceNo}-2), which counts in the open period`,
                ),
              });
            }
          }
          const currencyCode = existing?.currencyCode ?? supplier.currencyCode;
          // A charge already on the invoice is refused, not added again: the invoice keyed in
          // a second time (thinking it had not saved) would otherwise bill its delivery twice.
          if (existing && charges.length > 0) {
            const already = yield* sql`
              SELECT lower(btrim(description)) AS description, value::float8 AS value
              FROM purchase_invoice_lines
              WHERE invoice_id = ${existing.id} AND grn_line_id IS NULL AND po_line_id IS NULL
            `.pipe(Effect.flatMap(decodeChargeLines), Effect.orDie);
            const repeated = charges.find(
              (charge) =>
                charge.poChargeId === undefined &&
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
          // And the PO lines, so what is billed ahead of coming is counted once.
          if (ids.length > 0 || orderLines.length > 0) {
            yield* sql`
              SELECT l.id FROM purchase_order_lines l
              WHERE l.id IN ${sql.in([0, ...orderLines.map((l) => l.poLineId)])}
                 OR l.id IN (SELECT gl.po_line_id FROM goods_receipt_lines gl
                             WHERE gl.id IN ${sql.in([0, ...ids])})
              ORDER BY l.id FOR UPDATE
            `.pipe(Effect.orDie);
          }
          const locked =
            ids.length === 0
              ? []
              : yield* sql`
                  SELECT gl.id, l.id AS "poLineId", gl.grn_no AS "grnNo", l.line_no AS "lineNo", l.po_no AS "poNo",
                         po.supplier_code AS "supplierCode", po.currency_code AS "currencyCode",
                         g.cancelled_at IS NOT NULL AS cancelled,
                         coalesce((SELECT rb.unbilled FROM purchase_receipt_billing(NULL) rb
                                   WHERE rb.po_line_id = gl.po_line_id
                                     AND rb.grn_line_id = gl.id), 0)::float8 AS available,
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
          /** Goods billed and not received: the PO line they are of. */
          const ahead: Array<{
            readonly poLineId: number;
            readonly quantity: number;
            readonly value: number;
            readonly receiptValue: number;
            readonly nominal: string;
          }> = [];
          const orderWorth = (poLineId: number, quantity: number) =>
            sql`
              SELECT ${worthOf(sql`${quantity}::numeric`)}::float8 AS value
              FROM purchase_order_lines l WHERE l.id = ${poLineId}
            `.pipe(
              Effect.flatMap(decodeValues),
              Effect.orDie,
              Effect.map((rows) => rows[0]?.value ?? 0),
            );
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
            const available = Math.max(round2(row.available), 0);
            const asked = round2(request.quantity ?? available);
            if (available <= 0 && (request.quantity === undefined || !input.acceptNotReceived)) {
              return yield* refuse(`${what} is already on supplier invoices`);
            }
            const excess = round2(asked - available);
            if (excess > 0 && input.acceptNotReceived !== true) {
              return yield* refuse(
                `Only ${available} of ${what} is left to match: accept the other ${excess} as billed and not received, or lower the quantity`,
              );
            }
            const quantity = excess > 0 ? available : asked;
            const [worth] = yield* sql`
              SELECT ${receiptWorth(sql`gl.id`, sql`a.matched`, sql`(a.matched + ${quantity}::numeric)`)}::float8
                       AS value
              FROM goods_receipt_lines gl JOIN purchase_order_lines l ON l.id = gl.po_line_id
              CROSS JOIN LATERAL (
                SELECT rb.received - rb.unbilled AS matched FROM purchase_receipt_billing(NULL) rb
                WHERE rb.po_line_id = gl.po_line_id AND rb.grn_line_id = gl.id
              ) a
              WHERE gl.id = ${row.id}
            `.pipe(Effect.flatMap(decodeValues), Effect.orDie);
            const receiptValue = quantity > 0 ? (worth?.value ?? 0) : 0;
            const aheadValue = excess > 0 ? yield* orderWorth(row.poLineId, excess) : 0;
            const atPoPrice = round2(receiptValue + aheadValue);
            const billed = round2(request.value ?? atPoPrice);
            if (Math.abs(billed - atPoPrice) > PURCHASE_INVOICE_TOLERANCE) {
              variances.push(`${what}: ${billed.toFixed(2)} against ${atPoPrice.toFixed(2)}`);
            }
            const nominal = request.nominal?.trim() ?? row.nominal;
            // What was billed is shared by quantity between what came and what didn't.
            const value =
              excess <= 0
                ? billed
                : request.value === undefined
                  ? receiptValue
                  : round2((billed * quantity) / asked);
            if (quantity > 0) {
              toBook.push({ grnLineId: row.id, quantity, value, receiptValue, nominal });
            }
            if (excess > 0) {
              ahead.push({
                poLineId: row.poLineId,
                quantity: excess,
                value: quantity > 0 ? round2(billed - value) : billed,
                receiptValue: aheadValue,
                nominal,
              });
            }
          }
          const lineRows =
            orderLines.length === 0
              ? []
              : yield* sql`
                  SELECT l.id, l.line_no AS "lineNo", l.po_no AS "poNo",
                         po.supplier_code AS "supplierCode", po.currency_code AS "currencyCode",
                         l.status = 'cancelled' AS cancelled, ${startingNominal} AS nominal
                  FROM purchase_order_lines l
                  JOIN purchase_orders po ON po.po_no = l.po_no
                  JOIN suppliers s ON s.code = po.supplier_code
                  WHERE l.id IN ${sql.in(orderLines.map((l) => l.poLineId))}
                `.pipe(Effect.flatMap(decodeOrderLines), Effect.orDie);
          for (const request of orderLines) {
            const row = lineRows.find((l) => l.id === request.poLineId);
            if (!row) {
              return yield* new NotFound({
                entity: "PurchaseOrderLine",
                key: String(request.poLineId),
              });
            }
            const what = `PO ${row.poNo} line ${row.lineNo}`;
            if (row.supplierCode !== input.supplierCode || row.currencyCode !== currencyCode) {
              return yield* new ValidationFailed({
                message: `${what} is from ${row.supplierCode} in ${row.currencyCode}; the invoice is from ${input.supplierCode} in ${currencyCode}`,
              });
            }
            if (row.cancelled) {
              return yield* new InvalidState({
                entity: "PurchaseOrderLine",
                key: String(row.id),
                message: `${what} is cancelled`,
              });
            }
            const quantity = round2(request.quantity);
            const receiptValue = yield* orderWorth(row.id, quantity);
            const value = round2(request.value ?? receiptValue);
            if (Math.abs(value - receiptValue) > PURCHASE_INVOICE_TOLERANCE) {
              variances.push(`${what}: ${value.toFixed(2)} against ${receiptValue.toFixed(2)}`);
            }
            ahead.push({
              poLineId: row.id,
              quantity,
              value,
              receiptValue,
              nominal: request.nominal?.trim() ?? row.nominal,
            });
          }
          // The invoice keyed in a second time would bill the same goods ahead twice.
          if (existing && ahead.length > 0) {
            const already = yield* sql`
              SELECT l.po_no AS id FROM purchase_invoice_lines il
              JOIN purchase_order_lines l ON l.id = il.po_line_id
              WHERE il.invoice_id = ${existing.id}
                AND il.po_line_id IN ${sql.in(ahead.map((l) => l.poLineId))}
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
            if (already.length > 0) {
              return yield* new ValidationFailed({
                message: `Invoice ${invoiceNo} already bills goods of PO ${already[0]!.id} that have not come: it has been entered before`,
              });
            }
          }
          const chargeLines: Array<{
            readonly description: string;
            readonly value: number;
            readonly receiptValue: number;
            readonly nominal: string;
            readonly poChargeId: number | null;
            readonly poNo: number | null;
            readonly worksOrderNo: number | null;
          }> = [];
          const poChargeIds = charges.flatMap((c) => c.poChargeId ?? []);
          if (new Set(poChargeIds).size !== poChargeIds.length) {
            return yield* new ValidationFailed({ message: "A PO charge appears twice" });
          }
          // Locked, then read in a later statement, so two invoices can't both bill one.
          if (poChargeIds.length > 0) {
            yield* sql`
              SELECT id FROM purchase_order_charges WHERE id IN ${sql.in(poChargeIds)}
              ORDER BY id FOR UPDATE
            `.pipe(Effect.orDie);
          }
          const poCharges =
            poChargeIds.length === 0
              ? []
              : yield* sql`
                  SELECT c.id, c.po_no AS "poNo", po.supplier_code AS "supplierCode",
                         po.currency_code AS "currencyCode", c.description,
                         c.value::float8 AS value, c.nominal,
                         (SELECT bi.invoice_no FROM purchase_invoice_lines bl
                          JOIN purchase_invoices bi ON bi.id = bl.invoice_id
                          WHERE bl.po_charge_id = c.id) AS "invoiceNo"
                  FROM purchase_order_charges c JOIN purchase_orders po ON po.po_no = c.po_no
                  WHERE c.id IN ${sql.in(poChargeIds)}
                `.pipe(Effect.flatMap(decodePoCharges), Effect.orDie);
          for (const charge of charges) {
            const description = charge.description.trim();
            const value = round2(charge.value);
            if (charge.poChargeId === undefined) {
              yield* checkFor(charge);
              chargeLines.push({
                description,
                value,
                receiptValue: 0,
                nominal: charge.nominal?.trim() ?? "",
                poChargeId: null,
                poNo: charge.poNo ?? null,
                worksOrderNo: charge.worksOrderNo ?? null,
              });
              continue;
            }
            const found = poCharges.find((c) => c.id === charge.poChargeId);
            if (!found) {
              return yield* new NotFound({
                entity: "PurchaseOrderCharge",
                key: String(charge.poChargeId),
              });
            }
            const what = `"${found.description}" on PO ${found.poNo}`;
            if (found.supplierCode !== input.supplierCode || found.currencyCode !== currencyCode) {
              return yield* new ValidationFailed({
                message: `${what} is from ${found.supplierCode} in ${found.currencyCode}; the invoice is from ${input.supplierCode} in ${currencyCode}`,
              });
            }
            if (found.invoiceNo !== null) {
              return yield* new InvalidState({
                entity: "PurchaseOrderCharge",
                key: String(found.id),
                message: `${what} is already on supplier invoice ${found.invoiceNo}`,
              });
            }
            if (charge.worksOrderNo !== undefined || (charge.poNo ?? found.poNo) !== found.poNo) {
              return yield* new ValidationFailed({ message: `${what} is for that PO` });
            }
            if (Math.abs(value - found.value) > PURCHASE_INVOICE_TOLERANCE) {
              variances.push(`${what}: ${value.toFixed(2)} against ${found.value.toFixed(2)}`);
            }
            chargeLines.push({
              description,
              value,
              receiptValue: found.value,
              nominal: charge.nominal?.trim() ?? found.nominal,
              poChargeId: found.id,
              poNo: found.poNo,
              worksOrderNo: null,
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
          for (const line of ahead) {
            yield* sql`
              INSERT INTO purchase_invoice_lines (invoice_id, po_line_id, quantity, value,
                                                  receipt_value, nominal)
              VALUES (${invoiceId}, ${line.poLineId}, ${line.quantity}, ${line.value},
                      ${line.receiptValue}, ${line.nominal})
            `.pipe(Effect.orDie);
          }
          yield* syncBilledAhead(sql, [
            ...locked.map((row) => row.poLineId),
            ...ahead.map((line) => line.poLineId),
          ]);
          for (const charge of chargeLines) {
            yield* sql`
              INSERT INTO purchase_invoice_lines (invoice_id, quantity, value, receipt_value,
                                                  description, nominal, po_charge_id,
                                                  charge_po_no, charge_wo_no)
              VALUES (${invoiceId}, 0, ${charge.value}, ${charge.receiptValue},
                      ${charge.description}, ${charge.nominal}, ${charge.poChargeId},
                      ${charge.poNo}, ${charge.worksOrderNo})
            `.pipe(Effect.orDie);
          }
          yield* setTaxes(invoiceId, input.taxes, 1);
          return yield* get(invoiceId).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const recordCredit = Effect.fn("PurchaseInvoices.recordCredit")(
        function* (input: RecordSupplierCreditInput) {
          const creditNo = input.creditNo.trim();
          if (creditNo === "") {
            return yield* new ValidationFailed({
              message: "Give the supplier's credit note number",
            });
          }
          const [supplier] = yield* sql`
            SELECT currency_code AS "currencyCode", payment_terms AS "paymentTerms"
            FROM suppliers WHERE code = ${input.supplierCode}
          `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
          if (!supplier) {
            return yield* new NotFound({ entity: "Supplier", key: input.supplierCode });
          }
          const taken = new ValidationFailed({
            message: `${input.supplierCode} already has an invoice or credit note numbered ${creditNo}`,
          });
          const twin = yield* sql`
            SELECT id FROM purchase_invoices
            WHERE supplier_code = ${input.supplierCode}
              AND lower(btrim(invoice_no)) = lower(${creditNo})
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (twin.length > 0) return yield* taken;
          yield* openPeriodStart(sql);
          let currencyCode = supplier.currencyCode;
          if (input.creditedInvoiceId !== undefined) {
            const [credited] = yield* sql`
              SELECT id, type, status, supplier_code AS "supplierCode",
                     currency_code AS "currencyCode"
              FROM purchase_invoices WHERE id = ${input.creditedInvoiceId}
            `.pipe(
              Effect.flatMap(
                rowsOf(Schema.Struct({ ...InvoiceLockRow.fields, supplierCode: Schema.String })),
              ),
              Effect.orDie,
            );
            if (!credited) {
              return yield* new NotFound({
                entity: "PurchaseInvoice",
                key: String(input.creditedInvoiceId),
              });
            }
            if (credited.type !== "invoice" || credited.supplierCode !== input.supplierCode) {
              return yield* new ValidationFailed({
                message: `A credit note corrects an invoice from ${input.supplierCode}`,
              });
            }
            currencyCode = credited.currencyCode;
          }

          const followUpIds = input.lines.flatMap((l) => l.followUpId ?? []);
          if (new Set(followUpIds).size !== followUpIds.length) {
            return yield* new ValidationFailed({ message: "A follow-up appears twice" });
          }
          if (followUpIds.length > 0) {
            yield* sql`
              SELECT id FROM purchase_follow_ups WHERE id IN ${sql.in(followUpIds)}
              ORDER BY id FOR UPDATE
            `.pipe(Effect.orDie);
          }
          const followUps =
            followUpIds.length === 0
              ? []
              : yield* sql`
                  SELECT f.id, f.po_line_id AS "poLineId", l.po_no AS "poNo",
                         po.supplier_code AS "supplierCode", f.reason,
                         f.cleared_at IS NOT NULL AS cleared, ${startingNominal} AS nominal
                  FROM purchase_follow_ups f
                  JOIN purchase_order_lines l ON l.id = f.po_line_id
                  JOIN purchase_orders po ON po.po_no = l.po_no
                  JOIN suppliers s ON s.code = po.supplier_code
                  WHERE f.id IN ${sql.in(followUpIds)}
                `.pipe(Effect.flatMap(decodeFollowUps), Effect.orDie);

          const [made] = yield* sql`
            INSERT INTO purchase_invoices (type, supplier_code, invoice_no, internal_ref,
                                           invoice_date, currency_code, notes, created_by,
                                           credited_invoice_id)
            VALUES ('credit_note', ${input.supplierCode}, ${creditNo},
                    ${input.internalRef?.trim() ?? ""}, ${input.creditDate}::date,
                    ${currencyCode}, ${input.notes?.trim() ?? ""}, ${yield* actorId},
                    ${input.creditedInvoiceId ?? null})
            RETURNING id
          `.pipe(
            Effect.catchIf(
              (error) => error.reason._tag === "UniqueViolation",
              () => taken,
            ),
            Effect.catchTag("SqlError", Effect.die),
            Effect.flatMap((rows) => decodeIds(rows).pipe(Effect.orDie)),
          );
          const creditId = made!.id;
          for (const line of input.lines) {
            let nominal = line.nominal?.trim();
            if (line.followUpId !== undefined) {
              const followUp = followUps.find((f) => f.id === line.followUpId);
              if (!followUp) {
                return yield* new NotFound({
                  entity: "PurchaseFollowUp",
                  key: String(line.followUpId),
                });
              }
              if (followUp.supplierCode !== input.supplierCode) {
                return yield* new ValidationFailed({
                  message: `The follow-up on PO ${followUp.poNo} is with ${followUp.supplierCode}, not ${input.supplierCode}`,
                });
              }
              if (followUp.reason === "short") {
                return yield* new ValidationFailed({
                  message: `The follow-up on PO ${followUp.poNo} asks for goods still to come, not for credit`,
                });
              }
              if (followUp.cleared) {
                return yield* new InvalidState({
                  entity: "PurchaseFollowUp",
                  key: String(followUp.id),
                  message: `The follow-up on PO ${followUp.poNo} is already cleared`,
                });
              }
              nominal ??= followUp.nominal;
              yield* sql`
                UPDATE purchase_follow_ups
                SET cleared_at = now(), cleared_by = ${yield* actorId},
                    clear_note = ${`Credit note ${creditNo}`}
                WHERE id = ${followUp.id}
              `.pipe(Effect.orDie);
            }
            yield* checkFor(line);
            yield* sql`
              INSERT INTO purchase_invoice_lines (invoice_id, quantity, value, description,
                                                  nominal, charge_po_no, charge_wo_no,
                                                  follow_up_id)
              VALUES (${creditId}, 0, ${-round2(line.value)}, ${line.description.trim()},
                      ${nominal ?? ""}, ${line.poNo ?? null}, ${line.worksOrderNo ?? null},
                      ${line.followUpId ?? null})
            `.pipe(Effect.orDie);
          }
          yield* syncBilledAhead(
            sql,
            followUps.map((f) => f.poLineId),
          );
          yield* setTaxes(creditId, input.taxes, -1);
          return yield* get(creditId).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const update = Effect.fn("PurchaseInvoices.update")(
        function* (input: UpdatePurchaseInvoicePayload) {
          const [invoice] = yield* sql`
            SELECT id, type, status, supplier_code AS "supplierCode", invoice_no AS "invoiceNo",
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
          // One counted in a period since closed may still have its number, dates, accounts and
          // notes put right: it stays in that period (`date_supplier_invoice`). Its tax would
          // change what the period closed with.
          yield* openPeriodStart(sql);
          if (input.taxes !== undefined) {
            const day = yield* closedOn(invoice.id);
            if (day !== null && (yield* taxesDiffer(invoice.id, input.taxes))) {
              return yield* new InvalidState({
                entity: "PurchaseInvoice",
                key: String(invoice.id),
                message: closedMessage(
                  `Invoice ${invoice.invoiceNo}`,
                  day,
                  "its tax stays as it is. Enter the difference as a supplier credit, or as another invoice, which counts in the open period",
                ),
              });
            }
          }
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
          yield* setTaxes(invoice.id, input.taxes, invoice.type === "credit_note" ? -1 : 1);
          return yield* get(invoice.id).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const removeLine = Effect.fn("PurchaseInvoices.removeLine")(
        function* (id: number) {
          const [invoice] = yield* sql`
            SELECT pi.id, pi.type, pi.status, pi.currency_code AS "currencyCode"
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
          yield* openPeriodStart(sql);
          const day = yield* closedOn(invoice.id);
          if (day !== null) {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(invoice.id),
              message: closedMessage(
                "It",
                day,
                "its lines stay as they are. Enter a supplier credit, which counts in the open period",
              ),
            });
          }
          const [line] = yield* sql`
            SELECT l.id AS "poLineId",
                   il.po_line_id IS NOT NULL AND coalesce((
                     SELECT sum(o.quantity) FROM purchase_invoice_lines o
                     WHERE o.po_line_id = il.po_line_id AND o.id <> il.id), 0)
                     < coalesce((
                     SELECT sum(f.quantity) FROM purchase_follow_ups f
                     WHERE f.po_line_id = il.po_line_id AND f.reason = 'billed_not_received'
                       AND f.cleared_at IS NOT NULL
                       AND EXISTS (SELECT 1 FROM purchase_invoice_lines c
                                   WHERE c.follow_up_id = f.id)), 0) AS credited
            FROM purchase_invoice_lines il
            ${billedLine}
            WHERE il.id = ${id}
          `.pipe(Effect.flatMap(decodeInvoicedLines), Effect.orDie);
          if (line?.credited) {
            return yield* new InvalidState({
              entity: "PurchaseInvoice",
              key: String(invoice.id),
              message:
                "The supplier has credited these goods, billed and not received: take that credit note's line off first",
            });
          }
          const [settled] = yield* sql`
            SELECT f.po_line_id AS id FROM purchase_invoice_lines il
            JOIN purchase_follow_ups f ON f.id = il.follow_up_id
            WHERE il.id = ${id}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          // A credit taken off is still to be had: its follow-up opens again.
          yield* sql`
            UPDATE purchase_follow_ups f
            SET cleared_at = NULL, cleared_by = NULL, clear_note = ''
            FROM purchase_invoice_lines il
            WHERE il.id = ${id} AND f.id = il.follow_up_id
          `.pipe(Effect.orDie);
          yield* sql`DELETE FROM purchase_invoice_lines WHERE id = ${id}`.pipe(Effect.orDie);
          if (line?.poLineId != null) {
            // Nothing is billed ahead any more: what was written off of it goes with it.
            yield* sql`
              DELETE FROM purchase_follow_ups f
              WHERE f.po_line_id = ${line.poLineId} AND f.reason = 'billed_not_received'
                AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines c
                                WHERE c.follow_up_id = f.id OR c.po_line_id = f.po_line_id)
            `.pipe(Effect.orDie);
          }
          yield* syncBilledAhead(sql, [
            ...(line?.poLineId != null ? [line.poLineId] : []),
            ...(settled ? [settled.id] : []),
          ]);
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
            SELECT id, type, status, currency_code AS "currencyCode" FROM purchase_invoices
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
                posting_ref = ${postingRef.trim()}, updated_at = now(),
                exported_at = now(), exported_fingerprint = supplier_invoice_fingerprint(id)
            WHERE id IN ${sql.in(unique)}
          `.pipe(Effect.orDie);
          yield* recordAccountingExport(
            sql,
            { kind: "supplier_invoices", reason: "posted", reference: postingRef.trim() },
            unique,
          );
          return yield* sql`${summarySelect} WHERE pi.id IN ${sql.in(unique)} ORDER BY pi.id`.pipe(
            Effect.flatMap(decodeSummaries),
            Effect.orDie,
          );
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const unbilledCharges = Effect.fn("PurchaseInvoices.unbilledCharges")(function* (
        input: ListUnbilledChargesInput,
      ) {
        const by = (column: Statement.Fragment) =>
          input.asOf === undefined ? sql`true` : sql`${column} <= ${input.asOf}::date`;
        return yield* sql`
          SELECT c.id, c.po_no AS "poNo", po.supplier_code AS "supplierCode",
                 s.name AS "supplierName", c.description, c.value::float8 AS value, c.nominal,
                 po.currency_code AS "currencyCode",
                 po.exchange_rate::float8 AS "exchangeRate",
                 round(c.value * CASE WHEN po.currency_code = ${HOME_CURRENCY} THEN 1
                                           ELSE po.exchange_rate END, 2)::float8 AS "homeValue",
                 r.received
          FROM purchase_order_charges c
          JOIN purchase_orders po ON po.po_no = c.po_no
          JOIN suppliers s ON s.code = po.supplier_code
          CROSS JOIN LATERAL (
            SELECT EXISTS (SELECT 1 FROM goods_receipts g
                           WHERE g.po_no = c.po_no AND g.cancelled_at IS NULL
                             AND ${by(sql`g.received_on`)}) AS received
          ) r
          WHERE po.status <> 'cancelled'
            AND NOT EXISTS (
              SELECT 1 FROM purchase_invoice_lines il
              JOIN purchase_invoices pi ON pi.id = il.invoice_id
              WHERE il.po_charge_id = c.id AND ${by(sql`pi.accounting_date`)})
            ${input.supplierCode ? sql`AND po.supplier_code = ${input.supplierCode}` : sql``}
            ${input.poNo ? sql`AND c.po_no = ${input.poNo}` : sql``}
            ${input.asOf === undefined ? sql`` : sql`AND r.received`}
          ORDER BY s.name, c.po_no, c.id
          LIMIT 5000
        `.pipe(Effect.flatMap(decodeUnbilled), Effect.orDie);
      });

      const landedCosts = Effect.fn("PurchaseInvoices.landedCosts")(function* (
        input: ListLandedCostsInput,
      ) {
        const where = [
          sql`po.status <> 'cancelled'`,
          sql`(EXISTS (SELECT 1 FROM purchase_order_charges c WHERE c.po_no = po.po_no)
               OR EXISTS (SELECT 1 FROM purchase_invoice_lines il
                          WHERE il.charge_po_no = po.po_no AND il.follow_up_id IS NULL))`,
          ...(input.supplierCode ? [sql`po.supplier_code = ${input.supplierCode}`] : []),
          ...(input.poNo ? [sql`po.po_no = ${input.poNo}`] : []),
          ...(input.orderedFrom ? [sql`po.order_date >= ${input.orderedFrom}::date`] : []),
          ...(input.orderedTo ? [sql`po.order_date <= ${input.orderedTo}::date`] : []),
        ];
        return yield* sql`
          SELECT po.po_no AS "poNo", po.supplier_code AS "supplierCode",
                 s.name AS "supplierName", po.order_date::text AS "orderDate",
                 g.jobs AS "jobNos", g.goods::float8 AS goods,
                 g.difference::float8 AS "priceDifference", c.expected::float8 AS expected,
                 c.billed::float8 AS billed, c.charges,
                 (CASE WHEN c.unrated THEN NULL ELSE g.goods + g.difference + c.expected + c.billed END)::float8
                   AS landed,
                 (h.rate IS NULL OR c.unrated) AS "noRate"
          FROM purchase_orders po
          JOIN suppliers s ON s.code = po.supplier_code
          -- With no rate its worth in C$ is not known: never one for one.
          CROSS JOIN LATERAL (
            SELECT CASE WHEN po.currency_code = ${HOME_CURRENCY} THEN 1
                        ELSE po.exchange_rate END AS rate
          ) h
          CROSS JOIN LATERAL (
            SELECT round(coalesce(sum(${receivedValue}), 0) * h.rate, 2) AS goods,
                   round(coalesce(sum(b.difference), 0) * h.rate, 2) AS difference,
                   coalesce(array_agg(DISTINCT l.works_order_no)
                              FILTER (WHERE l.works_order_no IS NOT NULL), '{}') AS jobs
            FROM purchase_order_lines l
            -- Billed off the PO price; the share of goods sent back since is credited, not a cost.
            LEFT JOIN LATERAL (
              SELECT sum(il.value - il.receipt_value)
                     * least(1, l.received_qty / nullif(sum(il.quantity), 0)) AS difference
              FROM purchase_invoice_lines il
              LEFT JOIN goods_receipt_lines gl ON gl.id = il.grn_line_id
              WHERE coalesce(gl.po_line_id, il.po_line_id) = l.id
            ) b ON true
            WHERE l.po_no = po.po_no AND l.status <> 'cancelled'
          ) g
          CROSS JOIN LATERAL (
            SELECT CASE WHEN h.rate IS NOT NULL
                        THEN coalesce(sum(x.value) FILTER (WHERE x."invoiceId" IS NULL), 0)
                   END AS expected,
                   coalesce(bool_or(x.value IS NULL), false) AS unrated,
                   coalesce(sum(x.value) FILTER (WHERE x."invoiceId" IS NOT NULL), 0) AS billed,
                   coalesce(json_agg(json_build_object(
                     'description', x.description, 'invoiceId', x."invoiceId",
                     'invoiceNo', x."invoiceNo", 'supplierCode', x.supplier,
                     'value', x.value::float8) ORDER BY x."invoiceId" NULLS FIRST, x.id),
                     '[]'::json) AS charges
            FROM (
              SELECT oc.id, oc.description, NULL::int AS "invoiceId", NULL AS "invoiceNo",
                     po.supplier_code AS supplier,
                     round(oc.value * h.rate, 2) AS value
              FROM purchase_order_charges oc
              WHERE oc.po_no = po.po_no
                AND NOT EXISTS (SELECT 1 FROM purchase_invoice_lines b
                                WHERE b.po_charge_id = oc.id)
              UNION ALL
              SELECT il.id, il.description, pi.id, pi.invoice_no, pi.supplier_code,
                     round(il.value * supplier_invoice_rate(pi.id), 2)
              FROM purchase_invoice_lines il JOIN purchase_invoices pi ON pi.id = il.invoice_id
              WHERE il.charge_po_no = po.po_no AND il.follow_up_id IS NULL
            ) x
          ) c
          WHERE ${sql.and(where)}
          ORDER BY po.po_no DESC
          LIMIT 2000
        `.pipe(Effect.flatMap(decodeLanded), Effect.orDie);
      });

      const controlTotals = Effect.fn("PurchaseInvoices.postingTotals")(function* (
        input: ListPurchaseInvoicesInput,
      ) {
        const rows = yield* sql`
          SELECT pi.id, pi.invoice_no AS "documentNo", pi.type = 'credit_note' AS "isCredit",
                 s.name, pi.accounting_date::text AS date, pi.currency_code AS "currencyCode",
                 supplier_invoice_rate(pi.id)::float8 AS rate, il.nominal AS account,
                 il.value::float8 AS net,
                 coalesce('GRN ' || gl.grn_no, 'PO ' || l.po_no || ', not received',
                          nullif(il.description, ''), '') AS "lineName"
          FROM purchase_invoices pi
          JOIN suppliers s ON s.code = pi.supplier_code
          JOIN purchase_invoice_lines il ON il.invoice_id = pi.id
          ${billedLine}
          WHERE ${matching(input)}
          ORDER BY pi.accounting_date, pi.id, il.id
        `.pipe(Effect.flatMap(decodePostings), Effect.orDie);
        const taxes = yield* sql`
          SELECT pi.id, tx.tax_code AS "taxCode", rc.description AS "taxCodeName",
                 tx.tax_value::float8 AS tax
          FROM purchase_invoices pi
          JOIN purchase_invoice_taxes tx ON tx.invoice_id = pi.id
          JOIN reference_codes rc ON rc.kind = tx.tax_code_k AND rc.code = tx.tax_code
          WHERE ${matching(input)}
          ORDER BY pi.id, tx.tax_code
        `.pipe(Effect.flatMap(decodePostingTaxes), Effect.orDie);
        const lines = rows.map(
          (row): PostingLine => ({ ...row, date: row.date as IsoDate, accountName: "" }),
        );
        // In the invoice list's own words: when accounting had it, and the day it last changed.
        const changed = yield* sql`
          SELECT pi.id, pi.invoice_no AS "documentNo", s.name, pi.accounting_date::text AS date,
                 'changed_since_export' AS problem,
                 ${businessDay("pi.exported_at")}::text || ' / '
                   || ${businessDay("pi.updated_at")}::text AS detail
          FROM purchase_invoices pi JOIN suppliers s ON s.code = pi.supplier_code
          WHERE ${matching({ ...input, changedSinceExport: true })}
        `.pipe(Effect.flatMap(decodeExceptions), Effect.orDie);
        return postingTotals(lines, { documentTaxes: taxes }, changed);
      });

      const markExported = Effect.fn("PurchaseInvoices.markExported")(
        function* (ids: ReadonlyArray<number>, corrected: boolean) {
          const unique = [...new Set(ids)];
          const locked = yield* sql`
            SELECT id FROM purchase_invoices WHERE id IN ${sql.in(unique)} ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const missing = unique.find((id) => !locked.some((row) => row.id === id));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "PurchaseInvoice", key: String(missing) });
          }
          // Another file keeps what the first one gave, so what changed since is still to be
          // corrected in QuickBooks.
          yield* sql`
            UPDATE purchase_invoices
            SET exported_at = now(), exported_fingerprint = supplier_invoice_fingerprint(id)
            WHERE id IN ${sql.in(unique)} AND (exported_at IS NOT NULL) = ${corrected}
          `.pipe(Effect.orDie);
          if (!corrected) {
            yield* recordAccountingExport(
              sql,
              { kind: "supplier_invoices", reason: "file" },
              unique,
            );
          }
          return yield* sql`${summarySelect} WHERE pi.id IN ${sql.in(unique)} ORDER BY pi.id`.pipe(
            Effect.flatMap(decodeSummaries),
            Effect.orDie,
          );
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const undoPosted = Effect.fn("PurchaseInvoices.undoPosted")(
        function* (ids: ReadonlyArray<number>, reason: string) {
          const unique = [...new Set(ids)];
          const locked = yield* sql`
            SELECT id, type, status, currency_code AS "currencyCode" FROM purchase_invoices
            WHERE id IN ${sql.in(unique)} ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeInvoiceLocks), Effect.orDie);
          const found = new Map(locked.map((row) => [row.id, row]));
          for (const id of unique) {
            const row = found.get(id);
            if (!row) return yield* new NotFound({ entity: "PurchaseInvoice", key: String(id) });
            if (row.status !== "posted") {
              return yield* new InvalidState({
                entity: "PurchaseInvoice",
                key: String(id),
                message: "The invoice is not posted",
              });
            }
          }
          yield* sql`
            UPDATE purchase_invoices
            SET status = 'entered', posted_at = NULL, posted_by = NULL, posting_ref = '',
                unposted_at = now(), unposted_by = ${yield* actorId}, unposted_reason = ${reason},
                updated_at = now()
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
        receivedNotInvoiced,
        billedNotReceived,
        variances,
        unbilledCharges,
        landedCosts,
        postingTotals: controlTotals,
        recordCredit,
        allocate,
        update,
        removeLine,
        list,
        totals,
        exportLines,
        get,
        markPosted,
        markExported,
        undoPosted,
      });
    }),
  );
}
