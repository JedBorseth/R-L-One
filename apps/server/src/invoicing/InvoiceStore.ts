import {
  type InvoiceDetail,
  InvoiceLine,
  InvoiceStatus,
  InvoiceSummary,
  InvoiceType,
  type ListInvoicesPayload,
  NotFound,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

export interface InvoiceHeaderInput {
  readonly invoiceNo: number;
  readonly type: InvoiceType;
  readonly customerCode: string;
  readonly deliveryAddressId: number | null;
  readonly despatchNo: number | null;
  readonly salesOrderNo: number | null;
  readonly creditedInvoiceId: number | null;
  /** `null` = today. */
  readonly invoiceDate: string | null;
  readonly customerPo: string;
  readonly narrative: string;
  readonly currencyCode: string;
  readonly returnGoods: boolean;
}

export interface InvoiceLineInput {
  readonly invoiceId: number;
  readonly lineNo: number;
  readonly salesOrderLineId?: number | null;
  readonly despatchLineId?: number | null;
  readonly creditedLineId?: number | null;
  readonly salesOrderChargeId?: number | null;
  readonly partId?: number | null;
  readonly description: string;
  readonly quantity: number;
  readonly price: number;
  readonly priceUnitCode: string;
  readonly taxCode: string | null;
  readonly taxRatePct: number;
  readonly costPrice: number;
  readonly isCharge: boolean;
  /**
   * Fixed values (charges, credit notes). Omitted: goods = round(quantity / per * price, 2)
   * with the unit's per-value (0 or missing = 1), tax = round(goods * rate / 100, 2).
   */
  readonly goodsValue?: number;
  readonly taxValue?: number;
}

/** An invoice row locked for update. */
export const LockedInvoice = Schema.Struct({
  id: Schema.Int,
  invoiceNo: Schema.Int,
  type: InvoiceType,
  status: InvoiceStatus,
  customerCode: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  salesOrderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  currencyCode: Schema.String,
});
export type LockedInvoice = typeof LockedInvoice.Type;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeRates = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ rate: Schema.NullOr(Schema.Number) })),
);
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(InvoiceSummary));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(InvoiceLine));
const decodeLocked = Schema.decodeUnknownEffect(Schema.Array(LockedInvoice));
const DetailExtra = Schema.Struct({
  id: Schema.Int,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  narrative: Schema.String,
  returnGoods: Schema.Boolean,
});
const decodeExtras = Schema.decodeUnknownEffect(Schema.Array(DetailExtra));

/**
 * Invoice persistence shared by invoicing and despatch: headers, lines with their values,
 * totals, locking and reads. Methods join the caller's transaction.
 */
export class InvoiceStore extends Context.Service<
  InvoiceStore,
  {
    /** The rate of a tax code (`attributes.ratePct`); no code or no rate = 0. */
    readonly taxRate: (taxCode: string | null) => Effect.Effect<number>;
    /** Insert a header; returns the invoice id. */
    readonly insertHeader: (input: InvoiceHeaderInput) => Effect.Effect<number>;
    readonly insertLine: (input: InvoiceLineInput) => Effect.Effect<number>;
    /** Recompute goods, tax and total from the lines. */
    readonly refreshTotals: (invoiceId: number) => Effect.Effect<void>;
    /** Read and lock invoices by number; missing numbers are absent from the result. */
    readonly lockMany: (
      invoiceNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<LockedInvoice>>;
    readonly lock: (invoiceNo: number) => Effect.Effect<LockedInvoice, NotFound>;
    readonly summaries: (
      invoiceNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>>;
    readonly get: (invoiceNo: number) => Effect.Effect<InvoiceDetail, NotFound>;
    readonly list: (input: ListInvoicesPayload) => Effect.Effect<ReadonlyArray<InvoiceSummary>>;
  }
>()("rl-one/invoicing/InvoiceStore") {
  static readonly layer = Layer.effect(
    InvoiceStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const summarySelect = sql`
        SELECT i.invoice_no AS "invoiceNo", i.type, i.status,
               i.customer_code AS "customerCode", c.name AS "customerName",
               i.invoice_date::text AS "invoiceDate", i.despatch_no AS "despatchNo",
               i.sales_order_no AS "salesOrderNo", ci.invoice_no AS "creditedInvoiceNo",
               i.customer_po AS "customerPo", i.currency_code AS "currencyCode",
               i.goods_total::float8 AS "goodsTotal", i.tax_total::float8 AS "taxTotal",
               i.total::float8 AS total, i.printed_at AS "printedAt", i.posted_at AS "postedAt",
               i.posting_ref AS "postingRef", i.created_at AS "createdAt"
        FROM invoices i
        JOIN customers c ON c.code = i.customer_code
        LEFT JOIN invoices ci ON ci.id = i.credited_invoice_id
      `;

      const taxRate = Effect.fn("InvoiceStore.taxRate")(function* (taxCode: string | null) {
        if (taxCode === null) return 0;
        const rows = yield* sql`
          SELECT (attributes->>'ratePct')::float8 AS rate
          FROM reference_codes WHERE kind = 'tax_code' AND code = ${taxCode}
        `.pipe(Effect.flatMap(decodeRates), Effect.orDie);
        return rows[0]?.rate ?? 0;
      });

      const insertHeader = Effect.fn("InvoiceStore.insertHeader")(function* (
        input: InvoiceHeaderInput,
      ) {
        const rows = yield* sql`
          INSERT INTO invoices (invoice_no, type, customer_code, delivery_address_id, despatch_no,
                                sales_order_no, credited_invoice_id, invoice_date, customer_po,
                                narrative, currency_code, return_goods)
          VALUES (${input.invoiceNo}, ${input.type}, ${input.customerCode},
                  ${input.deliveryAddressId}, ${input.despatchNo}, ${input.salesOrderNo},
                  ${input.creditedInvoiceId},
                  coalesce(${input.invoiceDate}::date, current_date), ${input.customerPo},
                  ${input.narrative}, ${input.currencyCode}, ${input.returnGoods})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows[0]!.id;
      });

      const insertLine = Effect.fn("InvoiceStore.insertLine")(function* (input: InvoiceLineInput) {
        const rows = yield* sql`
          INSERT INTO invoice_lines (invoice_id, line_no, sales_order_line_id, despatch_line_id,
                                     credited_line_id, sales_order_charge_id, part_id,
                                     description, quantity, price, price_unit_code, goods_value,
                                     tax_code, tax_rate_pct, tax_value, cost_price, is_charge)
          SELECT ${input.invoiceId}, ${input.lineNo}, ${input.salesOrderLineId ?? null},
                 ${input.despatchLineId ?? null}, ${input.creditedLineId ?? null},
                 ${input.salesOrderChargeId ?? null}, ${input.partId ?? null},
                 ${input.description}, ${input.quantity}, ${input.price}, ${input.priceUnitCode},
                 g.goods, ${input.taxCode}, ${input.taxRatePct},
                 coalesce(${input.taxValue ?? null}::numeric,
                          round(g.goods * ${input.taxRatePct}::numeric / 100, 2)),
                 ${input.costPrice}, ${input.isCharge}
          FROM (
            SELECT coalesce(
                     ${input.goodsValue ?? null}::numeric,
                     round(${input.quantity}::numeric
                           / coalesce((SELECT nullif((attributes->>'perValue')::numeric, 0)
                                       FROM reference_codes
                                       WHERE kind = 'unit' AND code = ${input.priceUnitCode}), 1)
                           * ${input.price}::numeric, 2)) AS goods
          ) g
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows[0]!.id;
      });

      const refreshTotals = (invoiceId: number) =>
        sql`
          UPDATE invoices
          SET goods_total = s.goods, tax_total = s.tax, total = s.goods + s.tax
          FROM (SELECT coalesce(sum(goods_value), 0) AS goods, coalesce(sum(tax_value), 0) AS tax
                FROM invoice_lines WHERE invoice_id = ${invoiceId}) s
          WHERE id = ${invoiceId}
        `.pipe(Effect.asVoid, Effect.orDie, Effect.withSpan("InvoiceStore.refreshTotals"));

      const lockMany = (invoiceNos: ReadonlyArray<number>) =>
        invoiceNos.length === 0
          ? Effect.succeed([] as ReadonlyArray<LockedInvoice>)
          : sql`
              SELECT id, invoice_no AS "invoiceNo", type, status, customer_code AS "customerCode",
                     delivery_address_id AS "deliveryAddressId",
                     sales_order_no AS "salesOrderNo", customer_po AS "customerPo",
                     currency_code AS "currencyCode"
              FROM invoices WHERE invoice_no IN ${sql.in(invoiceNos)}
              ORDER BY invoice_no
              FOR UPDATE
            `.pipe(
              Effect.flatMap(decodeLocked),
              Effect.orDie,
              Effect.withSpan("InvoiceStore.lockMany"),
            );

      const lock = Effect.fn("InvoiceStore.lock")(function* (invoiceNo: number) {
        const [row] = yield* lockMany([invoiceNo]);
        if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
        return row;
      });

      const summaries = (invoiceNos: ReadonlyArray<number>) =>
        invoiceNos.length === 0
          ? Effect.succeed([] as ReadonlyArray<InvoiceSummary>)
          : sql`${summarySelect} WHERE i.invoice_no IN ${sql.in(invoiceNos)} ORDER BY i.invoice_no`.pipe(
              Effect.flatMap(decodeSummaries),
              Effect.orDie,
            );

      const get = Effect.fn("InvoiceStore.get")(function* (invoiceNo: number) {
        const [summary] = yield* summaries([invoiceNo]);
        const [extra] = yield* sql`
          SELECT id, delivery_address_id AS "deliveryAddressId", narrative,
                 return_goods AS "returnGoods"
          FROM invoices WHERE invoice_no = ${invoiceNo}
        `.pipe(Effect.flatMap(decodeExtras), Effect.orDie);
        if (!summary || !extra) {
          return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
        }
        const lines = yield* sql`
          SELECT l.id, l.line_no AS "lineNo", l.sales_order_line_id AS "salesOrderLineId",
                 l.despatch_line_id AS "despatchLineId", l.credited_line_id AS "creditedLineId",
                 l.sales_order_charge_id AS "salesOrderChargeId", l.part_id AS "partId",
                 p.part_no AS "partNo", l.description, l.quantity::float8 AS quantity,
                 l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                 l.goods_value::float8 AS "goodsValue", l.tax_code AS "taxCode",
                 l.tax_rate_pct::float8 AS "taxRatePct", l.tax_value::float8 AS "taxValue",
                 l.cost_price::float8 AS "costPrice", l.is_charge AS "isCharge"
          FROM invoice_lines l LEFT JOIN parts p ON p.id = l.part_id
          WHERE l.invoice_id = ${extra.id}
          ORDER BY l.line_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
        const creditNotes = yield* sql`
          ${summarySelect} WHERE i.credited_invoice_id = ${extra.id} ORDER BY i.invoice_no
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);
        const detail: InvoiceDetail = {
          ...summary,
          deliveryAddressId: extra.deliveryAddressId,
          narrative: extra.narrative,
          returnGoods: extra.returnGoods,
          lines,
          creditNotes,
        };
        return detail;
      });

      const list = (input: ListInvoicesPayload) => {
        const filters = [
          ...(input.customerCode === undefined
            ? []
            : [sql`i.customer_code = ${input.customerCode}`]),
          ...(input.type === undefined ? [] : [sql`i.type = ${input.type}`]),
          ...(input.status === undefined ? [] : [sql`i.status = ${input.status}`]),
          ...(input.from === undefined ? [] : [sql`i.invoice_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`i.invoice_date <= ${input.to}::date`]),
        ];
        return sql`
          ${summarySelect}
          WHERE ${sql.and(filters)}
          ORDER BY i.invoice_date DESC, i.created_at DESC, i.invoice_no DESC
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie, Effect.withSpan("InvoiceStore.list"));
      };

      return InvoiceStore.of({
        taxRate,
        insertHeader,
        insertLine,
        refreshTotals,
        lockMany,
        lock,
        summaries,
        get,
        list,
      });
    }),
  );
}
