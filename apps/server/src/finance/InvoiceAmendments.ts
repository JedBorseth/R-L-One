import {
  type AmendIssuedInvoicePayload,
  type CurrentUser,
  dateText,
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
import { settleReturnsTakenOff } from "../despatch/returnsToCredit.ts";
import {
  type CreditableLine,
  creditableLines,
  creditDatedEarly,
  creditTooEarly,
  lotBilledAgain,
  priceCredit,
  quantityCredit,
} from "../invoicing/creditValues.ts";
import { goodsOnCredit, holdShipment } from "../invoicing/goodsOnCredit.ts";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { typedLinePrice } from "../sales/priceUnits.ts";
import { actorId } from "../shared/Actor.ts";
import { type ReferenceCheck, References } from "../shared/References.ts";
import { assignPeriods, closedDay, closedMessage, openPeriodStart } from "./periods.ts";

const HeaderRow = Schema.Struct({
  customerPo: Schema.String,
  narrative: Schema.String,
  invoiceDate: Schema.String,
  goodsBack: Schema.NullOr(Schema.String),
});
/** The account's details an issued invoice keeps, an address as one line of text. */
const AccountRow = Schema.Struct({
  billTo: Schema.String,
  shipTo: Schema.String,
  paymentTerms: Schema.String,
  customerTaxNumber: Schema.String,
});
const ACCOUNT_FIELDS = ["billTo", "shipTo", "paymentTerms", "customerTaxNumber"] as const;
/** The jsonb address `column` as one line: "ZZ Boxes, 1 Mill Road, Surrey, BC, V3S 1A1, CA". */
const addressText = (column: string) => `
  coalesce(concat_ws(', ', nullif(${column}->>'name', ''),
    (SELECT string_agg(x.line, ', ' ORDER BY x.n)
     FROM jsonb_array_elements_text(${column}->'lines') WITH ORDINALITY x(line, n)
     WHERE x.line <> ''),
    nullif(${column}->>'city', ''), nullif(${column}->>'region', ''),
    nullif(${column}->>'postcode', ''), nullif(${column}->>'country', ''),
    nullif(${column}->>'phone', '')), '')`;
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
  /** On a credit note: the invoice line it credits, at a price of its own or the invoiced one. */
  creditedLineId: Schema.NullOr(Schema.Int),
  priceCredit: Schema.Boolean,
  /** On a credit note: it credits tax alone. */
  taxCredit: Schema.Boolean,
  /** It takes a deposit off. */
  takesDeposit: Schema.Boolean,
  /** On a credit note: its goods came back into stock with it. */
  restocked: Schema.Boolean,
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(HeaderRow));
const decodeAccounts = Schema.decodeUnknownEffect(Schema.Array(AccountRow));
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));
const decodeAmendments = Schema.decodeUnknownEffect(Schema.Array(InvoiceAmendment));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeCredited = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, invoiceNo: Schema.Int })),
);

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
 * Why a credit note line's `field` stays as it is, or null when it may change. What a credit
 * takes off is worked out from the invoice line, so its unit and tax are that line's; its price
 * too, unless it is a price credit. A quantity other records rest on is not amended either.
 */
const creditRefusal = (
  line: typeof LineRow.Type,
  credited: CreditableLine,
  field: InvoiceAmendmentField,
): string | null => {
  if (!MONEY_FIELDS.has(field)) return null;
  const again = "void this credit note and raise another";
  if (line.taxCredit) return `Line ${line.lineNo} credits tax alone: to change it, ${again}`;
  if (field === "taxCode" || field === "priceUnit") {
    return `Line ${line.lineNo} is credited in the unit and tax code it was invoiced in`;
  }
  if (field === "price") {
    return line.priceCredit
      ? null
      : `Line ${line.lineNo} credits a quantity at the invoiced price: to credit an overcharge instead, ${again}`;
  }
  if (line.restocked) {
    return `Line ${line.lineNo} put its goods back into stock, so its quantity stays: ${again}`;
  }
  if (credited.billsAhead && !line.priceCredit) {
    return `Line ${line.lineNo} gave back a quantity billed ahead of shipping, so its quantity stays: ${again}`;
  }
  return null;
};

/**
 * PCKs025 Maintain Printed/Updated Invoices: amend an issued (not yet posted) invoice or credit
 * note in place, recording each changed value with who changed it and why. A changed quantity changes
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
        credited: CreditableLine | undefined,
      ) {
        if (credited !== undefined) {
          // To 3 decimals as when it was raised; the price as billed stays, decimals and all.
          return change.price === undefined ||
            change.price === line.price ||
            change.price === credited.price
            ? change
            : { ...change, price: roundLinePrice(change.price) };
        }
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

      /** The account's details as invoice `id` keeps them now. */
      const accountDetails = (id: number) =>
        sql`
          SELECT ${sql.literal(addressText("bill_to"))} AS "billTo",
                 ${sql.literal(addressText("ship_to"))} AS "shipTo",
                 payment_terms AS "paymentTerms", customer_tax_number AS "customerTaxNumber"
          FROM invoices WHERE id = ${id}
        `.pipe(
          Effect.flatMap(decodeAccounts),
          Effect.orDie,
          Effect.map((rows) => rows[0]!),
        );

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
              // A credit note's invoice is locked with it, and first, as a batch being issued or
              // posted locks them: nothing else can credit the same lines meanwhile.
              const [credits] = yield* sql`
                SELECT ci.id, ci.invoice_no AS "invoiceNo"
                FROM invoices i JOIN invoices ci ON ci.id = i.credited_invoice_id
                WHERE i.invoice_no = ${input.invoiceNo}
              `.pipe(Effect.flatMap(decodeCredited), Effect.orDie);
              if (credits) {
                yield* holdShipment(sql, credits.invoiceNo);
                yield* store.lock(credits.invoiceNo);
              }
              const invoice = yield* store.lock(input.invoiceNo);
              const key = String(invoice.invoiceNo);
              const document = invoice.type === "credit_note" ? "Credit note" : "Invoice";
              if (invoice.status !== "issued") {
                const credit = invoice.type === "credit_note";
                const message =
                  invoice.status === "pending"
                    ? `${document} ${key} is not issued yet: ${credit ? "void it and raise another" : "edit it"} instead`
                    : invoice.status === "posted"
                      ? `${document} ${key} is posted to accounting: ${credit ? "bill the amount back on a manual invoice" : "correct it with a credit note"}`
                      : `${document} ${key} is void`;
                return yield* new InvalidState({ entity: "Invoice", key, message });
              }
              const [header] = yield* sql`
                SELECT customer_po AS "customerPo", narrative, invoice_date::text AS "invoiceDate",
                       goods_back AS "goodsBack"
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
                       l.bills_ahead AS "billsAhead", l.part_id AS "partId", p.part_no AS "partNo",
                       l.credited_line_id AS "creditedLineId", l.price_credit AS "priceCredit",
                       l.tax_credit AS "taxCredit",
                       l.deposit_invoice_id IS NOT NULL AS "takesDeposit",
                       EXISTS (SELECT 1 FROM invoice_line_pallets ilp
                               WHERE ilp.invoice_line_id = l.id) AS restocked
                FROM invoice_lines l LEFT JOIN parts p ON p.id = l.part_id
                WHERE l.invoice_id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
              const byId = new Map(lines.map((line) => [line.id, line]));
              /** An invoice that takes this one off, when this is a deposit. */
              const [depositOn] = yield* sql`
                SELECT ui.id, ui.invoice_no AS "invoiceNo"
                FROM invoice_lines ul JOIN invoices ui ON ui.id = ul.invoice_id
                WHERE ul.deposit_invoice_id = ${invoice.id} AND ui.status <> 'void'
                ORDER BY ui.invoice_no LIMIT 1
              `.pipe(Effect.flatMap(decodeCredited), Effect.orDie);
              /** What each line of the invoice a credit note credits has left, without this one. */
              const creditable = credits
                ? yield* creditableLines(sql, credits.id, invoice.id)
                : new Map<number, CreditableLine>();
              const creditedOf = (line: typeof LineRow.Type) =>
                line.creditedLineId === null ? undefined : creditable.get(line.creditedLineId);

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
              if (input.accountDetails === true) {
                const kept = yield* accountDetails(invoice.id);
                // Cleared on an issued invoice, they are taken from the account again
                // (the keep_invoice_account trigger).
                yield* sql`UPDATE invoices SET bill_to = NULL WHERE id = ${invoice.id}`.pipe(
                  Effect.orDie,
                );
                const now = yield* accountDetails(invoice.id);
                for (const field of ACCOUNT_FIELDS) headerChange(field, kept[field], now[field]);
              }

              // A closed period's sales and tax stay as they were when it closed.
              const closedOn = yield* closedDay(sql, invoice.id);
              const refuseClosed = (day: string) =>
                new InvalidState({
                  entity: "Invoice",
                  key,
                  message: closedMessage(
                    `${document} ${key}`,
                    day,
                    `its date, quantities, prices and tax stay as they are. ${
                      credits || invoice.type === "credit_note"
                        ? "Bill the difference on a manual invoice, or raise another credit"
                        : "Credit it and bill it again, dated in the open period"
                    }`,
                  ),
                });
              if (changes.some((c) => c.field === "invoiceDate")) {
                if (closedOn !== null) return yield* refuseClosed(closedOn);
                const start = yield* openPeriodStart(sql);
                if (start !== null && input.invoiceDate! < start) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key,
                    message: `${dateText(input.invoiceDate!)} is in a closed accounting period: use ${dateText(start)} or later`,
                  });
                }
              }

              const seen = new Set<number>();
              /** The changes as saved: prices to 3 decimals, per a number of pieces. */
              const saved: Array<IssuedInvoiceLineChange> = [];
              for (const given of lineChanges) {
                const line = byId.get(given.invoiceLineId);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${given.invoiceLineId} is not on ${document.toLowerCase()} ${key}`,
                  });
                }
                if (seen.has(line.id)) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${line.lineNo} is listed more than once`,
                  });
                }
                seen.add(line.id);
                const credited = creditedOf(line);
                const change = yield* asSaved(line, given, credited);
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
                  const refusal = credited ? creditRefusal(line, credited, field) : null;
                  if (refusal !== null) {
                    return yield* new InvalidState({ entity: "Invoice", key, message: refusal });
                  }
                  if (MONEY_FIELDS.has(field) && (line.takesDeposit || depositOn)) {
                    return yield* new InvalidState({
                      entity: "Invoice",
                      key,
                      message: line.takesDeposit
                        ? `Line ${line.lineNo} takes off a deposit, so its amount and tax stay as they are`
                        : `Invoice ${depositOn!.invoiceNo} takes this deposit off, so its amount and tax stay as they are`,
                    });
                  }
                  if (MONEY_FIELDS.has(field) && closedOn !== null) {
                    return yield* refuseClosed(closedOn);
                  }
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
              if (credits && changes.some((c) => c.field === "quantity")) {
                const rebilled = yield* lotBilledAgain(sql, invoice.id);
                if (rebilled) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key,
                    message: `Order line ${rebilled.orderNo}/${rebilled.lineNo} has a lot price, billed again on invoice ${rebilled.invoiceNo} since this credit, so its quantities stay as credited`,
                  });
                }
              }

              // Goods scrapped on it came back: no more of them than the BOL shipped.
              if (credits && header_.goodsBack === "scrapped") {
                const more = saved.flatMap((change) => {
                  const line = byId.get(change.invoiceLineId)!;
                  const quantity = billedQuantity(change.quantity) ?? line.quantity;
                  return line.partId !== null &&
                    line.creditedLineId !== null &&
                    !line.priceCredit &&
                    quantity > line.quantity
                    ? [{ invoiceLineId: line.creditedLineId, lineNo: line.lineNo, quantity }]
                    : [];
                });
                yield* goodsOnCredit(sql, invoice.invoiceNo, more, invoice.id);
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
                const line = byId.get(change.invoiceLineId)!;
                const credited = creditedOf(line);
                // A credit takes its share of the invoice line, never more than is left of it.
                const quantity = billedQuantity(change.quantity) ?? line.quantity;
                const credit =
                  credited === undefined || !regoods
                    ? null
                    : quantity === 0
                      ? { goodsValue: 0, taxValue: 0, taxSplit: null }
                      : line.priceCredit
                        ? yield* priceCredit(sql, credited, quantity, change.price ?? line.price)
                        : yield* quantityCredit(credited, quantity);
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
                      tax_value = CASE WHEN ${credit !== null} THEN ${credit?.taxValue ?? null}::numeric
                                       WHEN ${retax} THEN round(v.goods * v.rate / 100, 2)
                                       ELSE l.tax_value END,
                      tax_split = CASE WHEN ${credit !== null}
                                       THEN ${credit?.taxSplit ? JSON.stringify(credit.taxSplit) : null}::jsonb
                                       ELSE l.tax_split END
                  FROM (
                    SELECT x.*,
                           CASE WHEN NOT ${regoods} THEN x.goods_value
                                WHEN ${credit !== null} THEN ${credit?.goodsValue ?? null}::numeric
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
                // A credit is never dated before its invoice (`createCreditNote`).
                const [early] = yield* creditDatedEarly(sql, [invoice.id]);
                if (early) {
                  return yield* new ValidationFailed({
                    message: creditTooEarly(early.creditDate, early.invoiceNo, early.invoiceDate),
                  });
                }
                yield* assignPeriods(sql, [invoice.id]);
              }
              // Its tax is worked out again only when an amendment changed what is taxed: figures
              // it was issued with otherwise stay.
              yield* store.refreshTotals(invoice.id, {
                retax: changes.some((c) => MONEY_FIELDS.has(c.field)),
              });
              if (lines.some((line) => line.takesDeposit)) {
                const [short] = yield* sql`
                  SELECT id FROM invoices WHERE id = ${invoice.id} AND total < 0
                `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
                if (short) {
                  return yield* new ValidationFailed({
                    message:
                      "That comes to less than the deposit already taken off: raise a credit note for the difference instead",
                  });
                }
              }
              if (invoice.type === "credit_note") {
                const [left] = yield* sql`
                  SELECT id FROM invoice_lines
                  WHERE invoice_id = ${invoice.id} AND (quantity > 0 OR tax_credit)
                  LIMIT 1
                `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
                if (!left) {
                  return yield* new ValidationFailed({
                    message: "That leaves nothing credited: void the credit note instead",
                  });
                }
              }
              const amendedBy = yield* actorId;
              for (const change of changes) {
                yield* sql`
                  INSERT INTO invoice_amendments (invoice_id, invoice_line_id, field, old_value,
                                                  new_value, reason, amended_by)
                  VALUES (${invoice.id}, ${change.lineId}, ${change.field}, ${change.oldValue},
                          ${change.newValue}, ${input.reason}, ${amendedBy})
                `.pipe(Effect.orDie);
              }
              if (changes.some((c) => c.field === "quantity")) {
                yield* settleReturnsTakenOff(sql, invoice, true);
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
                 coalesce(said_by(u.name, a.via_ai), '') AS "amendedBy", a.amended_at AS "amendedAt"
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
