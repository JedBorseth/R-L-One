import * as Schema from "effect/Schema";
import { AccountCode, Code, IsoDate } from "./Common.ts";
import { InvoiceNo, InvoiceType } from "./Invoice.ts";

/**
 * Sales by rep and the commission base (docs/finance.md, "Sales by rep"), from the rep each
 * invoice was issued under. All money is in Canadian dollars before tax; credit notes are
 * negative.
 */

export const SalesByRepPayload = Schema.Struct({ from: IsoDate, to: IsoDate });
export type SalesByRepPayload = typeof SalesByRepPayload.Type;

/** `goods` before tax, what of it earns no commission (`leftOut`), and the rest (`base`). */
const Figures = {
  goods: Schema.Number,
  leftOut: Schema.Number,
  base: Schema.Number,
};

export const RepSales = Schema.Struct({
  /** Null: invoices of customers with no rep. */
  repCode: Schema.NullOr(Code),
  repName: Schema.String,
  invoices: Schema.Int,
  creditNotes: Schema.Int,
  ...Figures,
  /** The rep's percentage in Setup as it is now; null when none is set. */
  commissionPct: Schema.NullOr(Schema.Number),
  /** `base` at that percentage; null when none is set. */
  commission: Schema.NullOr(Schema.Number),
});
export type RepSales = typeof RepSales.Type;

export const RepInvoice = Schema.Struct({
  repCode: Schema.NullOr(Code),
  invoiceNo: InvoiceNo,
  type: InvoiceType,
  invoiceDate: IsoDate,
  customerCode: AccountCode,
  customerName: Schema.String,
  ...Figures,
  /** What the lines left out are, as the invoice words them; "" for none. */
  leftOutLines: Schema.String,
});
export type RepInvoice = typeof RepInvoice.Type;

export const SalesByRep = Schema.Struct({
  reps: Schema.Array(RepSales),
  invoices: Schema.Array(RepInvoice),
  /** The words that left a charge out (`CommissionSettings`). */
  excludedWords: Schema.Array(Schema.String),
});
export type SalesByRep = typeof SalesByRep.Type;

/**
 * The words that mark a charge as earning no commission: tooling, plates, freight and pallets
 * by default. A charge is left out when its description has one as a whole word, or its plural.
 * They never leave out an item. None: only a BOL's own freight line is left out.
 */
export const CommissionSettings = Schema.Struct({
  excludedWords: Schema.Array(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
  ).check(Schema.isMaxLength(50)),
});
export type CommissionSettings = typeof CommissionSettings.Type;
