import * as Schema from "effect/Schema";
import { IsoDate, RowId } from "./Common.ts";

/**
 * Control totals to check against QuickBooks after keying into it, and the documents to look at
 * first. Worked out from the same lines as the accounting file, so the two agree. Credit notes
 * count below zero, and money is never added across currencies.
 */

/** In one currency. */
export const PostingTotal = Schema.Struct({
  /** The day, account code or tax code; "" for lines with none. */
  key: Schema.String,
  name: Schema.String,
  currencyCode: Schema.String,
  documents: Schema.Int,
  /** Before tax. */
  net: Schema.Number,
  /** Null by account: a supplier invoice's tax is not on its lines. */
  tax: Schema.NullOr(Schema.Number),
  /** In Canadian dollars, each document at its own rate; null when one of them has none. */
  netCad: Schema.NullOr(Schema.Number),
  taxCad: Schema.NullOr(Schema.Number),
});
export type PostingTotal = typeof PostingTotal.Type;

/** Why it needs a look before it is keyed. */
export const PostingProblem = Schema.Literals([
  /** On a line. */
  "no_account",
  /** On a line, or no tax recorded on a supplier's invoice. */
  "no_tax_code",
  /** QuickBooks has its old values. */
  "changed_since_export",
  /** On a foreign-currency document. */
  "no_rate",
  /** Its lines and tax do not add up to its total. */
  "out_of_balance",
]);
export type PostingProblem = typeof PostingProblem.Type;

export const PostingException = Schema.Struct({
  /** The supplier invoice's id; the invoice's own number for a customer's. */
  id: RowId,
  documentNo: Schema.String,
  name: Schema.String,
  date: IsoDate,
  problem: PostingProblem,
  /** The line; for `changed_since_export`, the day it was given and the day it changed. */
  detail: Schema.String,
});
export type PostingException = typeof PostingException.Type;

export const AccountingExportKind = Schema.Literals(["invoices", "supplier_invoices"]);
export type AccountingExportKind = typeof AccountingExportKind.Type;

/**
 * An export file noted as given to accounting, or documents marked posted, with what in it has
 * changed since (docs/finance.md, "Files given to accounting").
 */
export const AccountingExport = Schema.Struct({
  id: RowId,
  kind: AccountingExportKind,
  reason: Schema.Literals(["file", "posted"]),
  /** "" for a file. */
  reference: Schema.String,
  madeAt: Schema.Date,
  madeByName: Schema.NullOr(Schema.String),
  documents: Schema.Int,
  /** After it, and not noted as corrected in QuickBooks. */
  changed: Schema.Array(
    Schema.Struct({
      id: RowId,
      documentNo: Schema.String,
    }),
  ),
  /** Suppliers' invoices taken off RL One since: "1001 (ZZSUP)". */
  removed: Schema.Array(Schema.String),
});
export type AccountingExport = typeof AccountingExport.Type;

export const PostingTotals = Schema.Struct({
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
