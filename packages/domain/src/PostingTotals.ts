import * as Schema from "effect/Schema";
import { IsoDate, RowId } from "./Common.ts";

/**
 * Control totals for what accounting keys into QuickBooks: how many documents there are and what
 * they come to by day, account and tax code, to check against QuickBooks after keying them, and
 * the documents to look at first. Worked out from the same lines as the accounting file, so the
 * two agree. Credit notes count below zero, and money is never added across currencies.
 */

/** One day, account or tax code, in one currency. */
export const PostingTotal = Schema.Struct({
  /** The day, account code or tax code; "" for lines with none. */
  key: Schema.String,
  /** The account's or tax code's description. */
  name: Schema.String,
  currencyCode: Schema.String,
  /** Documents with a line in it. */
  documents: Schema.Int,
  /** Before tax. */
  net: Schema.Number,
  /** Null by account: a supplier invoice's tax is on the invoice, not on its lines. */
  tax: Schema.NullOr(Schema.Number),
  /** Both in Canadian dollars, each document at its own rate; null when one of them has none. */
  netCad: Schema.NullOr(Schema.Number),
  taxCad: Schema.NullOr(Schema.Number),
});
export type PostingTotal = typeof PostingTotal.Type;

/** Why a document needs a look before it is keyed. */
export const PostingProblem = Schema.Literals([
  /** A line is charged to no account. */
  "no_account",
  /** A line has no tax code, or a supplier's invoice has no tax recorded. */
  "no_tax_code",
  /** It changed after accounting was given it: QuickBooks has its old values. */
  "changed_since_export",
  /** A foreign-currency document has no exchange rate. */
  "no_rate",
  /** Its lines and tax do not add up to its total. */
  "out_of_balance",
]);
export type PostingProblem = typeof PostingProblem.Type;

export const PostingException = Schema.Struct({
  /** The supplier invoice's id; the invoice's own number for a customer's. */
  id: RowId,
  documentNo: Schema.String,
  /** The customer's or supplier's name. */
  name: Schema.String,
  date: IsoDate,
  problem: PostingProblem,
  /** The line; for `changed_since_export`, the day it was given and the day it changed. */
  detail: Schema.String,
});
export type PostingException = typeof PostingException.Type;

/** Customers' invoices, or suppliers'. */
export const AccountingExportKind = Schema.Literals(["invoices", "supplier_invoices"]);
export type AccountingExportKind = typeof AccountingExportKind.Type;

/**
 * Something accounting was given: an export file noted as given to them, or documents marked
 * posted, with what in it has changed since (docs/finance.md, "Files given to accounting").
 */
export const AccountingExport = Schema.Struct({
  id: RowId,
  kind: AccountingExportKind,
  reason: Schema.Literals(["file", "posted"]),
  /** The accounting reference it was posted with; "" for a file. */
  reference: Schema.String,
  madeAt: Schema.Date,
  madeByName: Schema.NullOr(Schema.String),
  /** How many documents were in it. */
  documents: Schema.Int,
  /** Those that changed after it and are not noted as corrected in QuickBooks. */
  changed: Schema.Array(
    Schema.Struct({
      /** The supplier invoice's id; the invoice's own number for a customer's. */
      id: RowId,
      documentNo: Schema.String,
    }),
  ),
  /** Suppliers' invoices taken off RL One since, by number and supplier: "1001 (ZZSUP)". */
  removed: Schema.Array(Schema.String),
});
export type AccountingExport = typeof AccountingExport.Type;

export const PostingTotals = Schema.Struct({
  /** Each currency's invoices, credit notes and totals. */
  currencies: Schema.Array(
    Schema.Struct({
      currencyCode: Schema.String,
      invoices: Schema.Int,
      creditNotes: Schema.Int,
      net: Schema.Number,
      tax: Schema.Number,
      total: Schema.Number,
      netCad: Schema.NullOr(Schema.Number),
      taxCad: Schema.NullOr(Schema.Number),
      totalCad: Schema.NullOr(Schema.Number),
    }),
  ),
  byDay: Schema.Array(PostingTotal),
  byAccount: Schema.Array(PostingTotal),
  byTaxCode: Schema.Array(PostingTotal),
  exceptions: Schema.Array(PostingException),
});
export type PostingTotals = typeof PostingTotals.Type;
