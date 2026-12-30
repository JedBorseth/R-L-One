import {
  type AmendIssuedInvoicePayload,
  type CurrentUser,
  InvalidState,
  InvoiceAmendment,
  type InvoiceAmendmentField,
  type InvoiceDetail,
  type IssuedInvoiceLineChange,
  NotFound,
  roundLinePrice,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { typedLinePrice } from "../sales/priceUnits.ts";
import { actorId } from "../shared/Actor.ts";
import { type ReferenceCheck, References } from "../shared/References.ts";
import { assignPeriods } from "./periods.ts";

const HeaderRow = Schema.Struct({
  customerPo: Schema.String,
  narrative: Schema.String,
  invoiceDate: Schema.String,
});
const LineRow = Schema.Struct({
  id: Schema.Int,
  lineNo: Schema.Int,
  quantity: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  taxCode: Schema.NullOr(Schema.String),
  costPrice: Schema.Number,
  customerPo: Schema.String,
  incomeAccount: Schema.NullOr(Schema.String),
  credited: Schema.Boolean,
  billsAhead: Schema.Boolean,
  isCharge: Schema.Boolean,
  partId: Schema.NullOr(Schema.Int),
  partNo: Schema.NullOr(Schema.String),
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(HeaderRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));
const decodeAmendments = Schema.decodeUnknownEffect(Schema.Array(InvoiceAmendment));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

interface Change {
  readonly lineId: number | null;
  readonly field: InvoiceAmendmentField;
  readonly oldValue: string;
  readonly newValue: string;
}

/** How a value is written in the amendment history. */
const shown = (value: number | string | null) => (value === null ? "" : String(value));

/** A quantity as an invoice line keeps it: to 2 decimals. */
const billedQuantity = (quantity: number | undefined) =>
  quantity === undefined ? undefined : Math.round(quantity * 100) / 100;

/** The fields that change what was billed, refused on a line a credit note has credited. */
const MONEY_FIELDS: ReadonlySet<InvoiceAmendmentField> = new Set([
  "quantity",
  "price",
  "priceUnit",
  "taxCode",
]);

/**
 * PCKs025 Maintain Printed/Updated Invoices: amend an issued (not yet posted) invoice in
 * place, recording each changed value with who changed it and why. A changed quantity changes
 * what is billed only: the BOL, the order and stock keep theirs. docs/finance.md.
 */
export class InvoiceAmendments extends Context.Service<
  InvoiceAmendments,
  {
    readonly amend: (
      input: AmendIssuedInvoicePayload,
    ) => Effect.Effect<
      InvoiceDetail,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly list: (
      invoiceNo: number,
    ) => Effect.Effect<ReadonlyArray<typeof InvoiceAmendment.Type>, NotFound>;
  }
>()("rl-one/finance/InvoiceAmendments") {
  static readonly layer = Layer.effect(
    InvoiceAmendments,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;
      const references = yield* References;

      /**
       * A change with its price as the line keeps it: to 3 decimals, and a price per area,
       * weight or pallet as one per 1,000 pieces. A new unit alone is a new unit for the price
       * the line has. A price sent back as it was stays, fourth decimal and all.
       */
      const asSaved = Effect.fn("InvoiceAmendments.asSaved")(function* (
        line: typeof LineRow.Type,
        change: IssuedInvoiceLineChange,
      ) {
        const unit = change.priceUnitCode ?? line.priceUnitCode;
        // A charge has no other unit: the caller refuses one.
        if (line.isCharge || unit === line.priceUnitCode) {
          return change.price === undefined || change.price === line.price
            ? change
            : { ...change, price: roundLinePrice(change.price) };
        }
        const priced = yield* typedLinePrice(sql, {
          price: change.price ?? line.price,
          priceUnitCode: unit,
          partId: line.partId,
          partNo: line.partNo,
          where: `Line ${line.lineNo}`,
        });
        return { ...change, ...priced };
      });

      const amend = Effect.fn("InvoiceAmendments.amend")(
        function* (input: AmendIssuedInvoicePayload) {
          const lineChanges = input.lines ?? [];
          yield* references.checkAll(
            lineChanges.flatMap(
              (change, index): ReadonlyArray<ReferenceCheck> => [
                [`lines[${index}].taxCode`, "tax_code", change.taxCode],
                [`lines[${index}].priceUnitCode`, "unit", change.priceUnitCode],
                [`lines[${index}].incomeAccount`, "income_account", change.incomeAccount],
              ],
            ),
          );
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(input.invoiceNo);
              const key = String(invoice.invoiceNo);
              if (invoice.type === "credit_note") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key,
                  message: "A credit note is not amended: raise another against the invoice",
                });
              }
              if (invoice.status !== "issued") {
                const message =
                  invoice.status === "pending"
                    ? `Invoice ${key} is not issued yet: edit it instead`
                    : invoice.status === "posted"
                      ? `Invoice ${key} is posted to accounting: correct it with a credit note`
                      : `Invoice ${key} is void`;
                return yield* new InvalidState({ entity: "Invoice", key, message });
              }
              const [header] = yield* sql`
                SELECT customer_po AS "customerPo", narrative, invoice_date::text AS "invoiceDate"
                FROM invoices WHERE id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
              const lines = yield* sql`
                SELECT l.id, l.line_no AS "lineNo", l.is_charge AS "isCharge",
                       l.quantity::float8 AS quantity,
                       l.price::float8 AS price,
                       l.price_unit_code AS "priceUnitCode", l.tax_code AS "taxCode",
                       l.cost_price::float8 AS "costPrice", l.customer_po AS "customerPo",
                       l.income_account AS "incomeAccount",
                       EXISTS (SELECT 1 FROM invoice_lines cl
                               JOIN invoices cn ON cn.id = cl.invoice_id
                               WHERE cl.credited_line_id = l.id AND cn.status <> 'void')
                         AS credited,
                       l.bills_ahead AS "billsAhead", l.part_id AS "partId", p.part_no AS "partNo"
                FROM invoice_lines l LEFT JOIN parts p ON p.id = l.part_id
                WHERE l.invoice_id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
              const byId = new Map(lines.map((line) => [line.id, line]));

              const changes: Array<Change> = [];
              const header_ = header!;
              const headerChange = (
                field: InvoiceAmendmentField,
                before: string,
                after: string | undefined,
              ) => {
                if (after !== undefined && after !== before) {
                  changes.push({ lineId: null, field, oldValue: before, newValue: after });
                }
              };
              headerChange("customerPo", header_.customerPo, input.customerPo?.trim());
              headerChange("narrative", header_.narrative, input.narrative?.trim());
              headerChange("invoiceDate", header_.invoiceDate, input.invoiceDate);

              const seen = new Set<number>();
              /** The changes as saved: prices to 3 decimals, per a number of pieces. */
              const saved: Array<IssuedInvoiceLineChange> = [];
              for (const given of lineChanges) {
                const line = byId.get(given.invoiceLineId);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${given.invoiceLineId} is not on invoice ${key}`,
                  });
                }
                if (seen.has(line.id)) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${line.lineNo} is listed more than once`,
                  });
                }
                seen.add(line.id);
                const change = yield* asSaved(line, given);
                saved.push(change);
                const candidates: ReadonlyArray<
                  readonly [
                    InvoiceAmendmentField,
                    number | string | null,
                    number | string | undefined,
                  ]
                > = [
                  ["quantity", line.quantity, billedQuantity(change.quantity)],
                  ["price", line.price, change.price],
                  ["priceUnit", line.priceUnitCode, change.priceUnitCode],
                  ["taxCode", line.taxCode, change.taxCode],
                  ["costPrice", line.costPrice, change.costPrice],
                  ["customerPo", line.customerPo, change.customerPo?.trim()],
                  ["incomeAccount", line.incomeAccount, change.incomeAccount],
                ];
                for (const [field, before, after] of candidates) {
                  if (after === undefined || after === before) continue;
                  if (line.isCharge && field === "priceUnit") {
                    return yield* new ValidationFailed({
                      message: `Line ${line.lineNo} is a charge: its quantity times its price, so it has no other unit`,
                    });
                  }
                  // Its order counts that quantity as invoiced, and despatches use it up.
                  if (line.billsAhead && field === "quantity") {
                    return yield* new InvalidState({
                      entity: "Invoice",
                      key,
                      message: `Line ${line.lineNo} bills an order line ahead of shipping, so its quantity stays as billed: credit it, or invoice more on another manual invoice`,
                    });
                  }
                  if (line.credited && MONEY_FIELDS.has(field)) {
                    return yield* new InvalidState({
                      entity: "Invoice",
                      key,
                      message: `Line ${line.lineNo} has been credited, so its quantity, price, unit and tax code stay as billed`,
                    });
                  }
                  changes.push({
                    lineId: line.id,
                    field,
                    oldValue: shown(before),
                    newValue: shown(after),
                  });
                }
              }
              if (changes.length === 0) {
                return yield* new ValidationFailed({ message: "Nothing was changed" });
              }

              for (const change of saved) {
                const changed = new Set(
                  changes.filter((c) => c.lineId === change.invoiceLineId).map((c) => c.field),
                );
                if (changed.size === 0) continue;
                // Goods are worked out again only when the quantity, price or unit changed,
                // and tax only when the goods or the tax code did: a line whose PO or cost
                // alone changed keeps the values it was billed at (an imported line's goods may
                // not come from its price and unit).
                const regoods =
                  changed.has("quantity") || changed.has("price") || changed.has("priceUnit");
                const retax = regoods || changed.has("taxCode");
                const rate =
                  change.taxCode === undefined || !changed.has("taxCode")
                    ? null
                    : yield* store.requireTaxRate(change.taxCode);
                yield* sql`
                  UPDATE invoice_lines l
                  SET quantity = v.quantity, price = v.price, price_unit_code = v.unit,
                      tax_code = v.tax_code, tax_rate_pct = v.rate, cost_price = v.cost, customer_po = v.customer_po,
                      income_account = v.income_account,
                      goods_value = v.goods,
                      tax_value = CASE WHEN ${retax} THEN round(v.goods * v.rate / 100, 2)
                                       ELSE l.tax_value END
                  FROM (
                    SELECT x.*,
                           CASE WHEN NOT ${regoods} THEN x.goods_value
                                WHEN x.is_charge THEN round(x.quantity * x.price, 2)
                                -- None of a lot is nothing; priced_value gives a lot's price
                                -- whatever the quantity.
                                WHEN x.quantity = 0 THEN 0
                                ELSE round(priced_value(x.quantity, x.price, x.unit)
                                           * (1 + x.plussage_pct / 100)
                                           * (1 - x.discount_pct / 100), 2)
                           END AS goods
                    FROM (
                      SELECT id, is_charge, plussage_pct, discount_pct, goods_value,
                             coalesce(${billedQuantity(change.quantity) ?? null}::numeric, quantity)
                               AS quantity,
                             round(coalesce(${change.price ?? null}::numeric, price), 4)
                               AS price,
                             coalesce(${change.priceUnitCode ?? null}::text, price_unit_code)
                               AS unit,
                             coalesce(${change.taxCode ?? null}::text, tax_code) AS tax_code,
                             coalesce(${rate}::numeric, tax_rate_pct) AS rate,
                             coalesce(${change.costPrice ?? null}::numeric, cost_price) AS cost,
                             coalesce(${change.customerPo?.trim() ?? null}::text, customer_po)
                               AS customer_po,
                             coalesce(${change.incomeAccount ?? null}::text, income_account)
                               AS income_account
                      FROM invoice_lines WHERE id = ${change.invoiceLineId}
                    ) x
                  ) v
                  WHERE l.id = v.id
                `.pipe(Effect.orDie);
              }
              yield* sql`
                UPDATE invoices
                SET customer_po = coalesce(${input.customerPo?.trim() ?? null}::text, customer_po),
                    narrative = coalesce(${input.narrative?.trim() ?? null}::text, narrative),
                    invoice_date = coalesce(${input.invoiceDate ?? null}::date, invoice_date)
                WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
              if (changes.some((c) => c.field === "invoiceDate")) {
                yield* assignPeriods(sql, [invoice.id]);
              }
              yield* store.refreshTotals(invoice.id);
              const amendedBy = yield* actorId;
              for (const change of changes) {
                yield* sql`
                  INSERT INTO invoice_amendments (invoice_id, invoice_line_id, field, old_value,
                                                  new_value, reason, amended_by)
                  VALUES (${invoice.id}, ${change.lineId}, ${change.field}, ${change.oldValue},
                          ${change.newValue}, ${input.reason}, ${amendedBy})
                `.pipe(Effect.orDie);
              }
            }),
          );
          return yield* store.get(input.invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const list = Effect.fn("InvoiceAmendments.list")(function* (invoiceNo: number) {
        const [invoice] = yield* sql`SELECT id FROM invoices WHERE invoice_no = ${invoiceNo}`.pipe(
          Effect.flatMap(decodeIds),
          Effect.orDie,
        );
        if (!invoice) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
        return yield* sql`
          SELECT a.id, a.invoice_line_id AS "invoiceLineId", l.line_no AS "lineNo", a.field,
                 a.old_value AS "oldValue", a.new_value AS "newValue", a.reason,
                 coalesce(u.name, '') AS "amendedBy", a.amended_at AS "amendedAt"
          FROM invoice_amendments a
          LEFT JOIN invoice_lines l ON l.id = a.invoice_line_id
          LEFT JOIN auth_user u ON u.id = a.amended_by
          WHERE a.invoice_id = ${invoice.id}
          ORDER BY a.amended_at DESC, a.id
        `.pipe(Effect.flatMap(decodeAmendments), Effect.orDie);
      });

      return InvoiceAmendments.of({ amend, list });
    }),
  );
}
