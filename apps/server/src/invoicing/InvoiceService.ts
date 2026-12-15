import type {
  CreateCreditNotePayload,
  CreateManualInvoicePayload,
  CurrentUser,
  InvoiceDetail,
  InvoiceStatus,
  InvoiceSummary,
  ManualInvoiceLineDefaults,
  ManualInvoiceLineDefaultsPayload,
} from "@rl-one/domain";
import { InvalidState, NotFound, type UnknownReference, ValidationFailed } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { References } from "../shared/References.ts";
import { Sequences } from "../shared/Sequences.ts";
import { type InvoiceLineInput, InvoiceStore, type LockedInvoice } from "./InvoiceStore.ts";

const CustomerRow = Schema.Struct({
  code: Schema.String,
  taxCode: Schema.NullOr(Schema.String),
  currencyCode: Schema.String,
});
const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(CustomerRow));
const PartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  specVersionId: Schema.NullOr(Schema.Int),
  sheetCost: Schema.Number,
  priceUnitCode: Schema.String,
});
const decodePartRows = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodePrices = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ price: Schema.Number })),
);
const decodeCosts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ cost: Schema.NullOr(Schema.Number) })),
);
const decodeGoods = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ goods: Schema.Number })),
);
const decodeOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ customerCode: Schema.String })),
);
const decodeAddressRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ customerCode: Schema.String, taxCode: Schema.NullOr(Schema.String) }),
  ),
);
const CreditableLine = Schema.Struct({
  id: Schema.Int,
  lineNo: Schema.Int,
  salesOrderLineId: Schema.NullOr(Schema.Int),
  partId: Schema.NullOr(Schema.Int),
  description: Schema.String,
  quantity: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  goodsValue: Schema.Number,
  taxCode: Schema.NullOr(Schema.String),
  taxRatePct: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
  isCharge: Schema.Boolean,
  plussagePct: Schema.Number,
  discountPct: Schema.Number,
  creditedQty: Schema.Number,
  creditedGoods: Schema.Number,
  creditedTax: Schema.Number,
});
const decodeCreditable = Schema.decodeUnknownEffect(Schema.Array(CreditableLine));

/** Money and quantities in integer hundredths, to compare and split without float drift. */
const cents = (value: number) => Math.round(value * 100);

const statusLabel: Record<InvoiceStatus, string> = {
  pending: "pending",
  issued: "issued",
  posted: "posted",
  void: "void",
};

/**
 * Manual invoices, credit notes and the issue / post / void lifecycle. An invoice is
 * `pending` until accounting issues it (sends or prints it, however they do that), then
 * `posted` once it is in the ledger (docs/orderline-departures.md, "Invoices are issued,
 * not printed").
 */
export class InvoiceService extends Context.Service<
  InvoiceService,
  {
    /** What a manual invoice line for a part starts from: description, price, unit, cost. */
    readonly lineDefaults: (
      input: ManualInvoiceLineDefaultsPayload,
    ) => Effect.Effect<ManualInvoiceLineDefaults, NotFound | ValidationFailed>;
    readonly createManualInvoice: (
      input: CreateManualInvoicePayload,
    ) => Effect.Effect<InvoiceDetail, NotFound | ValidationFailed | UnknownReference, CurrentUser>;
    readonly createCreditNote: (
      input: CreateCreditNotePayload,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly issue: (
      invoiceNos: ReadonlyArray<number>,
      invoiceDate?: string,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState>;
    readonly markPosted: (
      invoiceNos: ReadonlyArray<number>,
      postingRef: string,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState>;
    readonly voidInvoice: (
      invoiceNo: number,
      reason: string,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState>;
  }
>()("rl-one/invoicing/InvoiceService") {
  static readonly layer = Layer.effect(
    InvoiceService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;
      const references = yield* References;
      const sequences = yield* Sequences;

      const findPart = Effect.fn("InvoiceService.findPart")(function* (
        partId: number,
        customerCode: string,
      ) {
        const [part] = yield* sql`
          SELECT p.id, p.part_no AS "partNo", p.kind, p.description,
                 p.customer_code AS "customerCode", p.spec_version_id AS "specVersionId",
                 p.sheet_cost::float8 AS "sheetCost",
                 coalesce(sv.price_unit_code, 'EAC') AS "priceUnitCode"
          FROM parts p LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
          WHERE p.id = ${partId}
        `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
        if (!part) return yield* new NotFound({ entity: "Part", key: String(partId) });
        // Board and other stocked parts belong to nobody; a finished part to its customer.
        if (part.customerCode !== null && part.customerCode !== customerCode) {
          return yield* new ValidationFailed({
            message: `Part ${part.partNo} belongs to another customer`,
          });
        }
        return part;
      });

      /**
       * The price of a part for a customer, as a sales order line prices it: the spec's
       * break quoted for exactly that quantity, else the customer's band price (a deliver-to
       * price for the address first), each as it stood on `asOf`.
       */
      const partPrice = Effect.fn("InvoiceService.partPrice")(function* (
        part: typeof PartRow.Type,
        customerCode: string,
        quantity: number,
        asOf: string | null,
        deliveryAddressId: number | null,
      ) {
        if (part.specVersionId !== null) {
          const [fromBreak] = yield* sql`
            SELECT p.price::float8 AS price
            FROM spec_qty_breaks b
            CROSS JOIN LATERAL price_on('spec_break', b.spec_version_id, b.seq, b.price_each,
                                        coalesce(${asOf}::date, current_date)) p
            WHERE b.spec_version_id = ${part.specVersionId} AND b.quantity = ${quantity}
              AND b.price_each IS NOT NULL
            ORDER BY b.seq LIMIT 1
          `.pipe(Effect.flatMap(decodePrices), Effect.orDie);
          if (fromBreak) return { price: fromBreak.price, source: "break" as const };
        }
        const [fromBand] = yield* sql`
          SELECT p.price::float8 AS price
          FROM customer_prices cp
          JOIN customer_price_bands b ON b.customer_price_id = cp.id
          CROSS JOIN LATERAL price_on('customer_band', cp.id, b.from_qty, b.price_each,
                                      coalesce(${asOf}::date, current_date)) p
          WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${part.id} AND cp.live
            AND (cp.delivery_address_id IS NULL
                 OR cp.delivery_address_id = ${deliveryAddressId}::int)
            AND b.from_qty <= ${quantity}
          ORDER BY cp.delivery_address_id IS NULL, b.from_qty DESC, cp.id LIMIT 1
        `.pipe(Effect.flatMap(decodePrices), Effect.orDie);
        if (fromBand) return { price: fromBand.price, source: "band" as const };
        return null;
      });

      /**
       * A part's cost per each: a finished part's from its spec's break at or below the
       * quantity (as sales order lines cost it), a board part's sheet cost. Null = none.
       */
      const partCost = Effect.fn("InvoiceService.partCost")(function* (
        part: typeof PartRow.Type,
        quantity: number,
      ) {
        if (part.specVersionId !== null) {
          const [row] = yield* sql`
            SELECT (total_cost_per_1000 / 1000)::float8 AS cost FROM spec_qty_breaks
            WHERE spec_version_id = ${part.specVersionId} AND quantity <= ${quantity}
            ORDER BY quantity DESC LIMIT 1
          `.pipe(Effect.flatMap(decodeCosts), Effect.orDie);
          return row?.cost !== null && row?.cost !== undefined && row.cost > 0 ? row.cost : null;
        }
        return part.sheetCost > 0 ? part.sheetCost : null;
      });

      const defaultsFor = Effect.fn("InvoiceService.defaultsFor")(function* (
        part: typeof PartRow.Type,
        customerCode: string,
        quantity: number,
        asOf: string | undefined,
        deliveryAddressId: number | null,
      ) {
        const priced = yield* partPrice(
          part,
          customerCode,
          quantity,
          asOf ?? null,
          deliveryAddressId,
        );
        const defaults: ManualInvoiceLineDefaults = {
          partId: part.id,
          partNo: part.partNo,
          description: part.description,
          price: priced?.price ?? null,
          priceSource: priced?.source ?? null,
          priceUnitCode: part.priceUnitCode,
          costPrice: yield* partCost(part, quantity),
        };
        return defaults;
      });

      const lineDefaults = Effect.fn("InvoiceService.lineDefaults")(function* (
        input: ManualInvoiceLineDefaultsPayload,
      ) {
        const [customer] = yield* sql`
          SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode"
          FROM customers WHERE code = ${input.customerCode}
        `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
        if (!customer) return yield* new NotFound({ entity: "Customer", key: input.customerCode });
        const part = yield* findPart(input.partId, customer.code);
        return yield* defaultsFor(
          part,
          customer.code,
          input.quantity,
          input.invoiceDate,
          input.deliveryAddressId ?? null,
        );
      });

      const createManualInvoice = Effect.fn("InvoiceService.createManualInvoice")(
        function* (input: CreateManualInvoicePayload) {
          const [customer] = yield* sql`
            SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode"
            FROM customers WHERE code = ${input.customerCode}
          `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
          if (!customer) {
            return yield* new NotFound({ entity: "Customer", key: input.customerCode });
          }
          // Tax follows where the goods go: a line's own code, else the delivery
          // address's, else the customer's.
          let defaultTaxCode = customer.taxCode;
          if (input.deliveryAddressId !== undefined) {
            const [address] = yield* sql`
              SELECT customer_code AS "customerCode", tax_code AS "taxCode"
              FROM delivery_addresses
              WHERE id = ${input.deliveryAddressId}
            `.pipe(Effect.flatMap(decodeAddressRows), Effect.orDie);
            if (address?.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `Delivery address ${input.deliveryAddressId} is not an address of ${customer.code}`,
              });
            }
            defaultTaxCode = address.taxCode ?? defaultTaxCode;
          }
          // 'Our order no': one of our sales orders, for this customer (ValidateOrder).
          if (input.salesOrderNo !== undefined) {
            const [order] = yield* sql`
              SELECT customer_code AS "customerCode" FROM sales_orders
              WHERE order_no = ${input.salesOrderNo}
            `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);
            if (!order) {
              return yield* new NotFound({
                entity: "SalesOrder",
                key: String(input.salesOrderNo),
              });
            }
            if (order.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `Sales order ${input.salesOrderNo} is not an order of ${customer.code}`,
              });
            }
          }

          const lines: Array<Omit<InvoiceLineInput, "invoiceId" | "lineNo" | "isCharge">> = [];
          for (const [index, line] of input.lines.entries()) {
            yield* references.check(`lines[${index}].priceUnitCode`, "unit", line.priceUnitCode);
            yield* references.check(`lines[${index}].taxCode`, "tax_code", line.taxCode);
            let description = line.description.trim();
            let price = line.price;
            let priceUnitCode = line.priceUnitCode ?? "EAC";
            let costPrice = line.costPrice ?? 0;
            if (line.partId !== undefined) {
              const part = yield* findPart(line.partId, customer.code);
              const defaults = yield* defaultsFor(
                part,
                customer.code,
                line.quantity,
                input.invoiceDate,
                input.deliveryAddressId ?? null,
              );
              if (description === "") description = defaults.description;
              price = line.price ?? defaults.price ?? undefined;
              priceUnitCode = line.priceUnitCode ?? defaults.priceUnitCode;
              const cost = line.costPrice ?? defaults.costPrice;
              if (cost === null) {
                return yield* new ValidationFailed({
                  message: `Line ${index + 1}: part ${part.partNo} has no cost price; enter one`,
                });
              }
              costPrice = cost;
              if (price === undefined) {
                return yield* new ValidationFailed({
                  message: `Line ${index + 1}: part ${part.partNo} has no price for ${line.quantity}; enter one`,
                });
              }
            }
            if (description === "") {
              return yield* new ValidationFailed({
                message: `Line ${index + 1} needs a description or a part`,
              });
            }
            if (price === undefined) {
              return yield* new ValidationFailed({ message: `Line ${index + 1} needs a price` });
            }
            const taxCode = line.taxCode ?? defaultTaxCode;
            lines.push({
              description,
              partId: line.partId ?? null,
              quantity: line.quantity,
              price,
              priceUnitCode,
              taxCode,
              taxRatePct: yield* store.taxRate(taxCode),
              costPrice,
              plussagePct: line.plussagePct ?? 0,
              discountPct: line.discountPct ?? 0,
            });
          }

          const invoiceNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoiceNo = yield* sequences.next("manual_invoice");
              const invoiceId = yield* store.insertHeader({
                invoiceNo,
                type: "manual_invoice",
                customerCode: customer.code,
                deliveryAddressId: input.deliveryAddressId ?? null,
                despatchNo: null,
                salesOrderNo: input.salesOrderNo ?? null,
                creditedInvoiceId: null,
                invoiceDate: input.invoiceDate ?? null,
                customerPo: input.customerPo ?? "",
                narrative: input.narrative ?? "",
                currencyCode: customer.currencyCode,
                returnGoods: false,
                haulier: input.haulier?.trim() ?? "",
                noteNo: input.noteNo?.trim() ?? "",
              });
              for (const [index, line] of lines.entries()) {
                yield* store.insertLine({ ...line, invoiceId, lineNo: index + 1, isCharge: false });
              }
              yield* store.refreshTotals(invoiceId);
              return invoiceNo;
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const createCreditNote = Effect.fn("InvoiceService.createCreditNote")(
        function* (input: CreateCreditNotePayload) {
          const creditNoteNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(input.invoiceNo);
              if (invoice.type === "credit_note") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: "A credit note cannot be credited",
                });
              }
              if (invoice.status === "pending") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message:
                    "Not issued yet: void the manual invoice or cancel the despatch instead of crediting it",
                });
              }
              if (invoice.status === "void") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: "The invoice is void",
                });
              }

              const creditable = yield* sql`
                SELECT l.id, l.line_no AS "lineNo", l.sales_order_line_id AS "salesOrderLineId",
                       l.part_id AS "partId", l.description, l.quantity::float8 AS quantity,
                       l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                       l.goods_value::float8 AS "goodsValue", l.tax_code AS "taxCode",
                       l.tax_rate_pct::float8 AS "taxRatePct", l.tax_value::float8 AS "taxValue",
                       l.cost_price::float8 AS "costPrice", l.is_charge AS "isCharge",
                       l.plussage_pct::float8 AS "plussagePct",
                       l.discount_pct::float8 AS "discountPct",
                       coalesce(cr.qty, 0)::float8 AS "creditedQty",
                       coalesce(cr.goods, 0)::float8 AS "creditedGoods",
                       coalesce(cr.tax, 0)::float8 AS "creditedTax"
                FROM invoice_lines l
                LEFT JOIN LATERAL (
                  SELECT sum(cl.quantity) FILTER (WHERE NOT cl.price_credit) AS qty,
                         sum(cl.goods_value) AS goods,
                         sum(cl.tax_value) AS tax
                  FROM invoice_lines cl JOIN invoices ci ON ci.id = cl.invoice_id
                  WHERE cl.credited_line_id = l.id AND ci.status <> 'void'
                ) cr ON true
                WHERE l.invoice_id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeCreditable), Effect.orDie);
              const byId = new Map(creditable.map((line) => [line.id, line]));

              const seen = new Set<number>();
              const creditLines = [];
              for (const request of input.lines) {
                const line = byId.get(request.invoiceLineId);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${request.invoiceLineId} is not on invoice ${invoice.invoiceNo}`,
                  });
                }
                if (seen.has(line.id)) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${line.lineNo} is listed more than once`,
                  });
                }
                seen.add(line.id);
                const goodsLeft = cents(line.goodsValue) - cents(line.creditedGoods);
                const taxLeft = cents(line.taxValue) - cents(line.creditedTax);
                const quantity = cents(request.quantity);
                if (request.price !== undefined) {
                  // A price credit: `quantity` at its own price, up to the value left.
                  if (quantity > cents(line.quantity)) {
                    return yield* new ValidationFailed({
                      message: `Line ${line.lineNo}: ${request.quantity} is more than the ${line.quantity} invoiced`,
                    });
                  }
                  const [priced] = yield* sql`
                    SELECT round(priced_value(${request.quantity}::numeric,
                                              ${request.price}::numeric,
                                              ${line.priceUnitCode}), 2)::float8 AS goods
                  `.pipe(Effect.flatMap(decodeGoods), Effect.orDie);
                  const goods = cents(priced!.goods);
                  if (goods > goodsLeft) {
                    return yield* new ValidationFailed({
                      message: `Line ${line.lineNo}: a credit of ${goods / 100} is more than the ${goodsLeft / 100} left to credit`,
                    });
                  }
                  const tax = Math.min(Math.round((goods * line.taxRatePct) / 100), taxLeft);
                  creditLines.push({
                    creditedLineId: line.id,
                    salesOrderLineId: line.salesOrderLineId,
                    partId: line.partId,
                    description: line.description,
                    quantity: request.quantity,
                    price: request.price,
                    priceUnitCode: line.priceUnitCode,
                    taxCode: line.taxCode,
                    taxRatePct: line.taxRatePct,
                    costPrice: line.costPrice,
                    isCharge: line.isCharge,
                    plussagePct: 0,
                    discountPct: 0,
                    priceCredit: true,
                    goodsValue: goods / 100,
                    taxValue: tax / 100,
                  });
                  continue;
                }
                const remaining = cents(line.quantity) - cents(line.creditedQty);
                if (quantity > remaining) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo}: ${request.quantity} is more than the ${remaining / 100} left to credit`,
                  });
                }
                // The last credit of a line takes whatever value is left, so credits add up
                // to the invoiced value exactly; earlier ones are pro rata, never more than
                // is left (a price credit may have taken some).
                const whole = quantity === remaining;
                const share = (value: number, left: number) =>
                  whole
                    ? left / 100
                    : Math.min(Math.round((cents(value) * quantity) / cents(line.quantity)), left) /
                      100;
                creditLines.push({
                  creditedLineId: line.id,
                  salesOrderLineId: line.salesOrderLineId,
                  partId: line.partId,
                  description: line.description,
                  quantity: request.quantity,
                  price: line.price,
                  priceUnitCode: line.priceUnitCode,
                  taxCode: line.taxCode,
                  taxRatePct: line.taxRatePct,
                  costPrice: line.costPrice,
                  isCharge: line.isCharge,
                  plussagePct: line.plussagePct,
                  discountPct: line.discountPct,
                  priceCredit: false,
                  goodsValue: share(line.goodsValue, goodsLeft),
                  taxValue: share(line.taxValue, taxLeft),
                });
              }

              const creditNoteNo = yield* sequences.next("credit_note");
              const creditId = yield* store.insertHeader({
                invoiceNo: creditNoteNo,
                type: "credit_note",
                customerCode: invoice.customerCode,
                deliveryAddressId: invoice.deliveryAddressId,
                despatchNo: null,
                salesOrderNo: invoice.salesOrderNo,
                creditedInvoiceId: invoice.id,
                invoiceDate: input.creditDate ?? null,
                customerPo: input.customerPo?.trim() ?? invoice.customerPo,
                narrative: input.narrative,
                currencyCode: invoice.currencyCode,
                returnGoods: input.returnGoods ?? false,
                creditRef: input.creditRef?.trim() ?? "",
              });
              for (const [index, line] of creditLines.entries()) {
                yield* store.insertLine({ ...line, invoiceId: creditId, lineNo: index + 1 });
              }
              yield* store.refreshTotals(creditId);
              return creditNoteNo;
            }),
          );
          return yield* store.get(creditNoteNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /** All-or-nothing status move: every invoice must exist and be in `from`. */
      const advance = (
        invoiceNos: ReadonlyArray<number>,
        from: InvoiceStatus,
        apply: (locked: ReadonlyArray<LockedInvoice>) => Effect.Effect<void>,
      ) =>
        Effect.gen(function* () {
          const unique = [...new Set(invoiceNos)];
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const locked = yield* store.lockMany(unique);
              const found = new Map(locked.map((row) => [row.invoiceNo, row]));
              for (const invoiceNo of unique) {
                const row = found.get(invoiceNo);
                if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
                if (row.status !== from) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key: String(invoiceNo),
                    message: `Invoice ${invoiceNo} is ${statusLabel[row.status]}, not ${statusLabel[from]}`,
                  });
                }
              }
              yield* apply(locked);
            }),
          );
          return yield* store.summaries(unique);
        }).pipe(Effect.catchTag("SqlError", Effect.die));

      /** Issue: `invoiceDate` given, every invoice takes it; omitted, each keeps its own. */
      const issue = (invoiceNos: ReadonlyArray<number>, invoiceDate?: string) =>
        advance(invoiceNos, "pending", (locked) =>
          sql`
            UPDATE invoices
            SET status = 'issued', issued_at = now(),
                invoice_date = coalesce(${invoiceDate ?? null}::date, invoice_date)
            WHERE id IN ${sql.in(locked.map((row) => row.id))}
          `.pipe(Effect.asVoid, Effect.orDie),
        ).pipe(Effect.withSpan("InvoiceService.issue"));

      const markPosted = (invoiceNos: ReadonlyArray<number>, postingRef: string) =>
        advance(invoiceNos, "issued", (locked) =>
          sql`
            UPDATE invoices SET status = 'posted', posted_at = now(), posting_ref = ${postingRef}
            WHERE id IN ${sql.in(locked.map((row) => row.id))}
          `.pipe(Effect.asVoid, Effect.orDie),
        ).pipe(Effect.withSpan("InvoiceService.markPosted"));

      const voidInvoice = Effect.fn("InvoiceService.voidInvoice")(
        function* (invoiceNo: number, reason: string) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(invoiceNo);
              if (invoice.type === "invoice") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: "A despatch invoice is voided by cancelling its despatch",
                });
              }
              if (invoice.status !== "pending") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: `Only a pending invoice can be voided; this one is ${statusLabel[invoice.status]}`,
                });
              }
              yield* sql`
                UPDATE invoices
                SET status = 'void',
                    narrative = concat_ws(E'\n', nullif(narrative, ''), ${`Void: ${reason}`}::text)
                WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return InvoiceService.of({
        lineDefaults,
        createManualInvoice,
        createCreditNote,
        issue,
        markPosted,
        voidInvoice,
      });
    }),
  );
}
