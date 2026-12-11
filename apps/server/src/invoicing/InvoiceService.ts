import type {
  CreateCreditNotePayload,
  CreateManualInvoicePayload,
  CurrentUser,
  InvoiceDetail,
  InvoiceStatus,
  InvoiceSummary,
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
const decodePartRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, description: Schema.String })),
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
 * `posted` once it is in the ledger. OrderlineBOX tracks "printed" instead; see
 * docs/orderline-departures.md ("Invoices are issued, not printed").
 */
export class InvoiceService extends Context.Service<
  InvoiceService,
  {
    readonly createManualInvoice: (
      input: CreateManualInvoicePayload,
    ) => Effect.Effect<InvoiceDetail, NotFound | ValidationFailed | UnknownReference, CurrentUser>;
    readonly createCreditNote: (
      input: CreateCreditNotePayload,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly issue: (
      invoiceNos: ReadonlyArray<number>,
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

          const lines: Array<Omit<InvoiceLineInput, "invoiceId" | "lineNo" | "isCharge">> = [];
          for (const [index, line] of input.lines.entries()) {
            yield* references.check(`lines[${index}].priceUnitCode`, "unit", line.priceUnitCode);
            yield* references.check(`lines[${index}].taxCode`, "tax_code", line.taxCode);
            let description = line.description.trim();
            if (line.partId !== undefined) {
              const [part] = yield* sql`
                SELECT id, description FROM parts WHERE id = ${line.partId}
              `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
              if (!part) return yield* new NotFound({ entity: "Part", key: String(line.partId) });
              if (description === "") description = part.description;
            }
            if (description === "") {
              return yield* new ValidationFailed({
                message: `Line ${index + 1} needs a description or a part`,
              });
            }
            const taxCode = line.taxCode ?? defaultTaxCode;
            lines.push({
              description,
              partId: line.partId ?? null,
              quantity: line.quantity,
              price: line.price,
              priceUnitCode: line.priceUnitCode ?? "EAC",
              taxCode,
              taxRatePct: yield* store.taxRate(taxCode),
              costPrice: line.costPrice ?? 0,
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
                salesOrderNo: null,
                creditedInvoiceId: null,
                invoiceDate: input.invoiceDate ?? null,
                customerPo: input.customerPo ?? "",
                narrative: input.narrative ?? "",
                currencyCode: customer.currencyCode,
                returnGoods: false,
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
                       coalesce(cr.qty, 0)::float8 AS "creditedQty",
                       coalesce(cr.goods, 0)::float8 AS "creditedGoods",
                       coalesce(cr.tax, 0)::float8 AS "creditedTax"
                FROM invoice_lines l
                LEFT JOIN LATERAL (
                  SELECT sum(cl.quantity) AS qty, sum(cl.goods_value) AS goods,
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
                const remaining = cents(line.quantity) - cents(line.creditedQty);
                const quantity = cents(request.quantity);
                if (quantity > remaining) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo}: ${request.quantity} is more than the ${remaining / 100} left to credit`,
                  });
                }
                // The last credit of a line takes whatever value is left, so credits add up
                // to the invoiced value exactly; earlier ones are pro rata.
                const whole = quantity === remaining;
                const share = (value: number, credited: number) =>
                  whole
                    ? (cents(value) - cents(credited)) / 100
                    : Math.round((cents(value) * quantity) / cents(line.quantity)) / 100;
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
                  goodsValue: share(line.goodsValue, line.creditedGoods),
                  taxValue: share(line.taxValue, line.creditedTax),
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
                customerPo: invoice.customerPo,
                narrative: input.narrative,
                currencyCode: invoice.currencyCode,
                returnGoods: input.returnGoods ?? false,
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

      const issue = (invoiceNos: ReadonlyArray<number>) =>
        advance(invoiceNos, "pending", (locked) =>
          sql`
            UPDATE invoices SET status = 'issued', issued_at = now()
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
        createManualInvoice,
        createCreditNote,
        issue,
        markPosted,
        voidInvoice,
      });
    }),
  );
}
