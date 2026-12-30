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
  /**
   * The lines left out, as the invoice words them, each with the rule that left it out: its
   * charge item, a BOL's freight or pallets, or the word in it. "" for none.
   */
  leftOutLines: Schema.String,
});
export type RepInvoice = typeof RepInvoice.Type;

export const SalesByRep = Schema.Struct({
  reps: Schema.Array(RepSales),
  invoices: Schema.Array(RepInvoice),
  /** The charge items that earn no commission, by code. */
  excludedItems: Schema.Array(Schema.String),
  /** The words that leave out a charge with no charge item (`CommissionSettings`). */
  excludedWords: Schema.Array(Schema.String),
});
export type SalesByRep = typeof SalesByRep.Type;

/**
 * The words that mark a charge with no charge item as earning no commission: tooling, plates,
 * freight and pallets by default. It is left out when its description has one as a whole word, or
 * its plural. They never leave out an item, and a charge item says for itself
 * (`ChargeTypeAttributes.noCommission`). None: only those charge items, and a BOL's own freight
 * and pallets, are left out.
 */
export const CommissionSettings = Schema.Struct({
  excludedWords: Schema.Array(
    Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40)),
  ).check(Schema.isMaxLength(50)),
});
export type CommissionSettings = typeof CommissionSettings.Type;
