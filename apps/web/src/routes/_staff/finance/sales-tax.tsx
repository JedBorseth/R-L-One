import type { IsoDate, SalesTaxLine, SalesTaxSummary } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar } from "@/components/filters";
import { SetupGaps } from "@/components/finance/setup-gaps";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { Button } from "@/components/ui/button";
import { cents } from "@/lib/csv";
import { addDays, formatInteger, formatMoney, formatRate, monthKey, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { salesTaxAtom } from "@/rpc/finance";

export const Route = createFileRoute("/_staff/finance/sales-tax")({
  validateSearch: searchParams({ from: string, to: string }),
  component: SalesTaxPage,
});

/** The whole months from `first` to `last`, counted from this one (-1 is last month). */
const months = (first: number, last: number) => ({
  from: `${monthKey(todayIso(), first)}-01`,
  to: addDays(`${monthKey(todayIso(), last + 1)}-01`, -1),
});

/** The last calendar quarter that has ended: January to March, and so on. */
const lastQuarter = () => {
  const intoQuarter = (Number(todayIso().slice(5, 7)) - 1) % 3;
  return months(-intoQuarter - 3, -intoQuarter - 1);
};

const lineColumns: ReadonlyArray<Column<SalesTaxLine>> = [
  { header: "Tax", cell: (l) => l.name, sort: (l) => l.name },
  {
    header: "Rate",
    cell: (l) => `${formatRate(l.ratePct)}%`,
    numeric: true,
    sort: (l) => l.ratePct,
  },
  {
    header: "Tax code",
    cell: (l) => (l.taxCode ? <span className="font-mono">{l.taxCode}</span> : "—"),
    sort: (l) => l.taxCode,
  },
  { header: "Code name", priority: 1, cell: (l) => l.taxCodeName, sort: (l) => l.taxCodeName },
  {
    header: "Invoiced before tax",
    priority: 2,
    cell: (l) => formatMoney(l.invoicedGoods),
    numeric: true,
    sort: (l) => l.invoicedGoods,
    csv: (l) => cents(l.invoicedGoods),
  },
  {
    header: "Credited before tax",
    priority: 2,
    cell: (l) => formatMoney(l.creditedGoods),
    numeric: true,
    sort: (l) => l.creditedGoods,
    csv: (l) => cents(l.creditedGoods),
  },
  {
    header: "Net before tax",
    cell: (l) => formatMoney(l.goods),
    numeric: true,
    sort: (l) => l.goods,
    csv: (l) => cents(l.goods),
  },
  {
    header: "Tax invoiced",
    priority: 1,
    cell: (l) => formatMoney(l.invoicedTax),
    numeric: true,
    sort: (l) => l.invoicedTax,
    csv: (l) => cents(l.invoicedTax),
  },
  {
    header: "Tax credited",
    priority: 1,
    cell: (l) => formatMoney(l.creditedTax),
    numeric: true,
    sort: (l) => l.creditedTax,
    csv: (l) => cents(l.creditedTax),
  },
  {
    header: "Net tax",
    cell: (l) => formatMoney(l.tax),
    numeric: true,
    sort: (l) => l.tax,
    csv: (l) => cents(l.tax),
  },
];

/**
 * GST and PST charged in a filing period, for the returns. The invoice export repeats an
 * invoice's tax on each of its lines, so its tax columns can't be added up; these count each
 * invoice once.
 */
function SalesTaxPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const lastMonth = months(-1, -1);
  const from = search.from ?? lastMonth.from;
  const to = search.to ?? lastMonth.to;
  const show = (dates: { readonly from?: string; readonly to?: string }) =>
    navigate({ search: { from, to, ...dates }, replace: true });
  return (
    <Page
      title="Sales tax"
      description="GST, PST and other taxes charged in a filing period, in Canadian dollars: issued and posted invoices by invoice date, less credit notes. Each invoice counts once."
    >
      <SetupGaps show={["gst"]} />
      <FilterBar frozen={false}>
        <DateFilter label="From" value={from} onChange={(v) => v && show({ from: v })} />
        <DateFilter label="To" value={to} onChange={(v) => v && show({ to: v })} />
        <Button variant="outline" onClick={() => show(lastMonth)}>
          Last month
        </Button>
        <Button variant="outline" onClick={() => show(lastQuarter())}>
          Last quarter
        </Button>
      </FilterBar>
      <QueryView atom={salesTaxAtom(from as IsoDate, to as IsoDate)}>
        {(summary) => <Summary summary={summary} />}
      </QueryView>
    </Page>
  );
}

/** The tax on suppliers' invoices of the same dates, for staff who see costs. */
function TaxPaid({ paid }: { readonly paid: NonNullable<SalesTaxSummary["paid"]> }) {
  const { invoiceCount, withoutTax, withoutRate } = paid;
  return (
    <Section
      title="Tax paid to suppliers"
      description={`${formatInteger(invoiceCount)} supplier invoices and credit notes matched in RL One, by the day each counts on: its invoice date, or its Counted on date for one that came in after its month was closed. Bills keyed only in the accounting system aren't here, and which tax can be claimed back is accounting's to say.`}
    >
      <div className="grid gap-3">
        {withoutTax + withoutRate > 0 && (
          <p
            role="status"
            className="bg-warning-soft text-warning-ink rounded-lg px-3 py-2.5 text-sm"
          >
            {withoutTax > 0 &&
              `${formatInteger(withoutTax)} ${withoutTax === 1 ? "has" : "have"} no tax recorded. `}
            {withoutRate > 0 &&
              `${formatInteger(withoutRate)} in a foreign currency ${withoutRate === 1 ? "has" : "have"} no exchange rate and ${withoutRate === 1 ? "isn't" : "aren't"} counted. `}
            <Link to="/supplier-invoices" className="underline">
              See supplier invoices
            </Link>
          </p>
        )}
        <DataTable
          rows={paid.taxes}
          rowKey={(t) => t.name}
          empty="No tax recorded on supplier invoices in those dates."
          columns={[
            { header: "Tax", cell: (t) => t.name },
            {
              header: "Tax paid, less credits",
              cell: (t) => <span className="font-medium">{formatMoney(t.tax)}</span>,
              numeric: true,
            },
          ]}
        />
      </div>
    </Section>
  );
}

function Summary({ summary }: { readonly summary: SalesTaxSummary }) {
  const { pendingCount, withoutRate } = summary;
  return (
    <>
      {(pendingCount > 0 || withoutRate.length > 0) && (
        <div
          role="status"
          className="bg-warning-soft text-warning-ink grid gap-1 rounded-lg px-3 py-2.5 text-sm"
        >
          {pendingCount > 0 && (
            <p>
              {formatInteger(pendingCount)} pending{" "}
              {pendingCount === 1 ? "invoice or credit note is" : "invoices and credit notes are"}{" "}
              dated in this period and not counted until issued.{" "}
              <Link to="/invoices" search={{ view: "issue" }} className="underline">
                See pending invoices
              </Link>
            </p>
          )}
          {withoutRate.length > 0 && (
            <p>
              Not counted, for want of an exchange rate:{" "}
              {withoutRate.map((no, i) => (
                <span key={no}>
                  {i > 0 && ", "}
                  <Link
                    to="/invoices/$invoiceNo"
                    params={{ invoiceNo: String(no) }}
                    className="underline"
                  >
                    {no}
                  </Link>
                </span>
              ))}
              .
            </p>
          )}
        </div>
      )}
      <Section
        title="Tax to report"
        description={`${formatInteger(summary.invoiceCount)} invoices and ${formatInteger(summary.creditNoteCount)} credit notes.`}
      >
        <DataTable
          rows={[
            ...summary.taxes.map((t) => ({
              name: t.name,
              base: t.taxable,
              tax: t.tax as number | null,
            })),
            { name: "All sales, taxed or not", base: summary.sales, tax: null },
          ]}
          columns={[
            { header: "Tax", cell: (t) => t.name },
            { header: "Sales it applies to", cell: (t) => formatMoney(t.base), numeric: true },
            {
              header: "Tax charged",
              cell: (t) =>
                t.tax === null ? "" : <span className="font-medium">{formatMoney(t.tax)}</span>,
              numeric: true,
            },
          ]}
          rowKey={(t) => t.name}
        />
      </Section>
      {summary.paid && <TaxPaid paid={summary.paid} />}
      <Section
        title="By tax code"
        description="A code of two taxes has a row for each, over the same sales."
      >
        <DataTable
          rows={summary.lines}
          columns={lineColumns}
          rowKey={(l) => `${l.taxCode}|${l.name}|${l.ratePct}`}
          exportAs="sales-tax"
          empty="No issued invoices or credit notes in those dates."
        />
      </Section>
    </>
  );
}
