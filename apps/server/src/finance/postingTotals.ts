import type { IsoDate, PostingException, PostingTotal, PostingTotals } from "@rl-one/domain";

/** One line accounting keys. Money is below zero on a credit note. */
export interface PostingLine {
  readonly id: number;
  readonly documentNo: string;
  readonly isCredit: boolean;
  readonly name: string;
  readonly date: IsoDate;
  readonly currencyCode: string;
  /** Canadian dollars to one of it (1 for them); null: another currency with no rate. */
  readonly rate: number | null;
  /** "" for none. */
  readonly account: string;
  readonly accountName: string;
  /** What a line with no account is called in the exceptions. */
  readonly lineName: string;
  readonly net: number;
}

/** A line's own tax: a customer's invoice has it on each line. */
export interface LineTax {
  readonly taxCode: string;
  readonly taxCodeName: string;
  readonly tax: number;
}

/** A document's tax by code: a supplier's invoice has it once, for the whole invoice. */
export interface DocumentTax extends LineTax {
  readonly id: number;
}

const cents = (value: number) => Math.round(value * 100);
/** Cents at a rate, to a hundredth of one. Not a number, and so any sum of it, with no rate. */
const atRate = (value: number, rate: number | null) =>
  rate === null ? Number.NaN : Math.round(value * rate * 100) / 100;
const cadOf = (sum: number) => (Number.isNaN(sum) ? null : Math.round(sum) / 100);
const order = new Intl.Collator("en", { numeric: true });

/** What one row of a total adds up, in cents. */
interface Sum {
  readonly key: string;
  readonly name: string;
  readonly currencyCode: string;
  readonly documents: Set<number>;
  net: number;
  tax: number;
  netCad: number;
  taxCad: number;
}

/**
 * Adds up what accounting is about to key, by day, account and tax code, and lists the documents
 * to look at first. Give `documentTaxes` when the tax is on the document, or `taxOf` when each
 * line has its own. A document taxed at two codes counts its goods under each: both were charged
 * on them.
 */
export const postingTotals = <Line extends PostingLine>(
  lines: ReadonlyArray<Line>,
  tax:
    | { readonly documentTaxes: ReadonlyArray<DocumentTax> }
    | { readonly taxOf: (line: Line) => LineTax },
  /** Exceptions the lines cannot show (an invoice changed since accounting had it). */
  others: ReadonlyArray<PostingException> = [],
): PostingTotals => {
  const days = new Map<string, Sum>();
  const accounts = new Map<string, Sum>();
  const taxCodes = new Map<string, Sum>();
  const add = (
    sums: Map<string, Sum>,
    line: PostingLine,
    key: string,
    name: string,
    net: number,
    taxValue: number,
  ) => {
    const at = `${line.currencyCode} ${key}`;
    const sum = sums.get(at) ?? {
      key,
      name,
      currencyCode: line.currencyCode,
      documents: new Set(),
      net: 0,
      tax: 0,
      netCad: 0,
      taxCad: 0,
    };
    sum.documents.add(line.id);
    sum.net += net;
    sum.tax += taxValue;
    sum.netCad += atRate(net, line.rate);
    sum.taxCad += atRate(taxValue, line.rate);
    sums.set(at, sum);
  };

  const documents = new Map<number, { readonly line: Line; net: number; tax: number }>();
  const exceptions: Array<PostingException> = [];
  const problem = (line: PostingLine, what: PostingException["problem"], detail: string) =>
    exceptions.push({
      id: line.id,
      documentNo: line.documentNo,
      name: line.name,
      date: line.date,
      problem: what,
      detail,
    });

  for (const line of lines) {
    const net = cents(line.net);
    const own = "taxOf" in tax ? tax.taxOf(line) : undefined;
    const taxValue = own ? cents(own.tax) : 0;
    const document = documents.get(line.id) ?? { line, net: 0, tax: 0 };
    document.net += net;
    document.tax += taxValue;
    documents.set(line.id, document);
    add(days, line, line.date, "", net, taxValue);
    add(accounts, line, line.account, line.accountName, net, 0);
    if (line.account === "") problem(line, "no_account", line.lineName);
    if (own) {
      add(taxCodes, line, own.taxCode, own.taxCodeName, net, taxValue);
      if (own.taxCode === "") problem(line, "no_tax_code", line.lineName);
    }
  }
  if ("documentTaxes" in tax) {
    const taxed = new Set<number>();
    for (const row of tax.documentTaxes) {
      const document = documents.get(row.id);
      if (!document) continue;
      taxed.add(row.id);
      document.tax += cents(row.tax);
      add(days, document.line, document.line.date, "", 0, cents(row.tax));
      add(taxCodes, document.line, row.taxCode, row.taxCodeName, document.net, cents(row.tax));
    }
    for (const document of documents.values()) {
      if (taxed.has(document.line.id)) continue;
      add(taxCodes, document.line, "", "", document.net, 0);
      problem(document.line, "no_tax_code", "");
    }
  }

  const currencies = new Map<
    string,
    {
      invoices: number;
      creditNotes: number;
      net: number;
      tax: number;
      netCad: number;
      taxCad: number;
    }
  >();
  for (const { line, net, tax: taxValue } of documents.values()) {
    if (line.rate === null) problem(line, "no_rate", line.currencyCode);
    const sum = currencies.get(line.currencyCode) ?? {
      invoices: 0,
      creditNotes: 0,
      net: 0,
      tax: 0,
      netCad: 0,
      taxCad: 0,
    };
    if (line.isCredit) sum.creditNotes += 1;
    else sum.invoices += 1;
    sum.net += net;
    sum.tax += taxValue;
    sum.netCad += atRate(net, line.rate);
    sum.taxCad += atRate(taxValue, line.rate);
    currencies.set(line.currencyCode, sum);
  }

  const rows = (sums: Map<string, Sum>, withTax: boolean) =>
    [...sums.values()]
      .sort((a, b) => order.compare(a.currencyCode, b.currencyCode) || order.compare(a.key, b.key))
      .map(
        (sum): PostingTotal => ({
          key: sum.key,
          name: sum.name,
          currencyCode: sum.currencyCode,
          documents: sum.documents.size,
          net: sum.net / 100,
          tax: withTax ? sum.tax / 100 : null,
          netCad: cadOf(sum.netCad),
          taxCad: withTax ? cadOf(sum.taxCad) : null,
        }),
      );
  return {
    currencies: [...currencies]
      .sort(([a], [b]) => order.compare(a, b))
      .map(([currencyCode, c]) => ({
        currencyCode,
        invoices: c.invoices,
        creditNotes: c.creditNotes,
        net: c.net / 100,
        tax: c.tax / 100,
        total: (c.net + c.tax) / 100,
        netCad: cadOf(c.netCad),
        taxCad: cadOf(c.taxCad),
        totalCad: cadOf(c.netCad + c.taxCad),
      })),
    byDay: rows(days, true),
    byAccount: rows(accounts, false),
    byTaxCode: rows(taxCodes, true),
    exceptions: [...exceptions, ...others].sort(
      (a, b) => a.date.localeCompare(b.date) || order.compare(a.documentNo, b.documentNo),
    ),
  };
};
