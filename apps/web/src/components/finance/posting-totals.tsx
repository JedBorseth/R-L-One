import type { PostingException, PostingProblem, PostingTotal, PostingTotals } from "@rl-one/domain";
import type { ReactNode } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { OneLine } from "@/components/one-line";
import { date, formatInteger, formatTotalIn } from "@/lib/format";

const problems: Record<PostingProblem, string> = {
  no_account: "No account",
  no_tax_code: "No tax code",
  changed_since_export: "Changed since export",
  no_rate: "No exchange rate",
  out_of_balance: "Lines and tax don't add up to its total",
};

/** What QuickBooks has wrong already comes first; lines with no account, the most, come last. */
const problemOrder: ReadonlyArray<PostingProblem> = [
  "changed_since_export",
  "out_of_balance",
  "no_rate",
  "no_tax_code",
  "no_account",
];

/** One row for each document and problem, naming the lines it is on. */
const byDocument = (exceptions: ReadonlyArray<PostingException>) => {
  const found = new Map<string, { first: PostingException; details: Array<string> }>();
  for (const e of exceptions) {
    const key = `${e.id}|${e.problem}`;
    const group = found.get(key);
    if (group) group.details.push(e.detail);
    else found.set(key, { first: e, details: [e.detail] });
  }
  return [...found.values()]
    .map(({ first, details }) => ({
      ...first,
      detail:
        details.length === 1
          ? first.detail
          : `${formatInteger(details.length)} lines: ${details.filter(Boolean).join(", ")}`,
    }))
    .sort((a, b) => problemOrder.indexOf(a.problem) - problemOrder.indexOf(b.problem));
};

/** "Given to accounting 3 Feb 2027, changed 5 Feb 2027", from the two days. */
const changedText = (detail: string) => {
  const [given = "", changed = ""] = detail.split(" / ");
  return `Given to accounting ${date(given)}, changed ${date(changed)}`;
};

const totalColumns = (
  heading: string,
  withTax: boolean,
  nameOf: (row: PostingTotal) => ReactNode,
): ReadonlyArray<Column<PostingTotal>> => [
  { header: heading, cell: nameOf, sort: (t) => t.key },
  {
    header: "Documents",
    cell: (t) => formatInteger(t.documents),
    numeric: true,
    sort: (t) => t.documents,
  },
  {
    header: "Before tax",
    cell: (t) => formatTotalIn(t.net, t.currencyCode, t.netCad),
    numeric: true,
    sort: (t) => t.net,
  },
  ...(withTax
    ? [
        {
          header: "Tax",
          cell: (t: PostingTotal) =>
            t.tax === null ? "" : formatTotalIn(t.tax, t.currencyCode, t.taxCad),
          numeric: true,
          sort: (t: PostingTotal) => t.tax,
        },
      ]
    : []),
];

const coded = (none: string) => (row: PostingTotal) =>
  row.key === "" ? (
    <span className="text-warning-ink">{none}</span>
  ) : (
    <>
      <span className="font-mono text-xs">{row.key}</span>
      {row.name && <span className="text-muted-foreground ml-1.5 text-xs">{row.name}</span>}
    </>
  );

/**
 * What accounting is about to key comes to, by day, account and tax code, to check against
 * QuickBooks afterwards, and the documents to look at first (docs/finance.md, "Control totals").
 */
export function PostingTotalsView({
  totals,
  accountHeading,
  documentLink,
}: {
  readonly totals: PostingTotals;
  /** "Income account" on the sales side, "Expense account" on the suppliers'. */
  readonly accountHeading: string;
  readonly documentLink: (exception: PostingException) => ReactNode;
}) {
  const tables: ReadonlyArray<
    readonly [string, ReadonlyArray<PostingTotal>, ReadonlyArray<Column<PostingTotal>>]
  > = [
    ["By day", totals.byDay, totalColumns("Date", true, (t) => date(t.key))],
    ["By account", totals.byAccount, totalColumns(accountHeading, false, coded("No account"))],
    ["By tax code", totals.byTaxCode, totalColumns("Tax code", true, coded("No tax code"))],
  ];
  if (totals.currencies.length === 0) {
    return <p className="text-muted-foreground text-sm">Nothing to key in those dates.</p>;
  }
  return (
    <div className="grid min-w-0 gap-6" data-testid="posting-totals">
      <DataTable
        rows={totals.currencies}
        rowKey={(c) => c.currencyCode}
        columns={[
          { header: "Currency", cell: (c) => c.currencyCode },
          { header: "Invoices", cell: (c) => formatInteger(c.invoices), numeric: true },
          { header: "Credit notes", cell: (c) => formatInteger(c.creditNotes), numeric: true },
          {
            header: "Before tax",
            cell: (c) => formatTotalIn(c.net, c.currencyCode, c.netCad),
            numeric: true,
          },
          {
            header: "Tax",
            cell: (c) => formatTotalIn(c.tax, c.currencyCode, c.taxCad),
            numeric: true,
          },
          {
            header: "Total",
            cell: (c) => (
              <span className="font-medium">
                {formatTotalIn(c.total, c.currencyCode, c.totalCad)}
              </span>
            ),
            numeric: true,
          },
        ]}
      />
      <div className="grid min-w-0 gap-2" data-testid="posting-exceptions">
        <h3 className="text-sm font-medium">Look at these before keying</h3>
        <DataTable
          rows={byDocument(totals.exceptions)}
          rowKey={(e) => `${e.id}|${e.problem}`}
          empty="Every line has an account and a tax code, and every document adds up."
          columns={[
            { header: "Document", cell: documentLink },
            { header: "Date", cell: (e) => date(e.date) },
            { header: "Name", cell: (e) => e.name, priority: 1 },
            { header: "Problem", cell: (e) => problems[e.problem] },
            {
              header: "Detail",
              cell: (e) => (
                <OneLine>
                  {e.problem === "changed_since_export" ? changedText(e.detail) : e.detail}
                </OneLine>
              ),
            },
          ]}
        />
      </div>
      {tables.map(([title, rows, columns]) => (
        <div key={title} className="grid min-w-0 gap-2">
          <h3 className="text-sm font-medium">{title}</h3>
          <DataTable rows={rows} columns={columns} rowKey={(t) => `${t.currencyCode}|${t.key}`} />
        </div>
      ))}
    </div>
  );
}
