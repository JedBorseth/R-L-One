import type { RepInvoice, RepSales, SalesByRep } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { InvoiceLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import type { ReportColumn } from "@/components/report/report";
import { customerColumn, dateColumn, money, quantity } from "@/components/report/report-columns";
import { DateRangeFilter, rangeText, reportRange } from "@/components/report/report-filters";
import { StockReportPage, StockReportResult } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { formatNumber } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { salesByRepQuery } from "@/rpc/finance";

export const Route = createFileRoute("/_staff/reports/sales-by-rep")({
  validateSearch: searchParams({ from: day, to: day, rep: string }),
  component: SalesByRepPage,
});

/** `?rep=` for the invoices of customers with no rep: no code is a dash. */
const NO_REP = "-";
const repKey = (row: { readonly repCode: string | null }) => row.repCode ?? NO_REP;

const figures = <T extends Pick<RepSales, "goods" | "leftOut" | "base">>(): ReadonlyArray<
  ReportColumn<T>
> => [
  { header: "Sales before tax", value: (r) => r.goods, ...money },
  { header: "Left out", value: (r) => r.leftOut, ...money },
  { header: "Commission base", value: (r) => r.base, ...money },
];

const repColumns: ReadonlyArray<ReportColumn<RepSales>> = [
  {
    header: "Rep",
    value: (r) => r.repName,
    cell: (r) => (
      <Link
        to="/reports/sales-by-rep"
        search={(prev) => ({ ...prev, rep: repKey(r) })}
        replace
        className="text-primary underline-offset-4 hover:underline"
      >
        {r.repName}
      </Link>
    ),
  },
  { header: "Invoices", value: (r) => r.invoices, ...quantity, total: "sum" },
  { header: "Credit notes", value: (r) => r.creditNotes, ...quantity, total: "sum" },
  ...figures<RepSales>(),
];

/** Shown once a rep has a percentage: with none set there is no commission to speak of. */
const commissionColumns: ReadonlyArray<ReportColumn<RepSales>> = [
  {
    header: "Commission %",
    value: (r) => r.commissionPct,
    cell: (r) => (r.commissionPct === null ? "" : `${formatNumber(r.commissionPct)}%`),
  },
  { header: "Commission", value: (r) => r.commission, ...money },
];

const invoiceColumns: ReadonlyArray<ReportColumn<RepInvoice & { repName: string }>> = [
  {
    header: "Invoice",
    value: (i) => i.invoiceNo,
    cell: (i) => (
      <>
        <InvoiceLink invoiceNo={i.invoiceNo} />
        {i.type === "credit_note" && " credit"}
      </>
    ),
  },
  dateColumn("Date", (i) => i.invoiceDate),
  { header: "Rep", value: (i) => i.repName },
  customerColumn,
  {
    header: "Customer name",
    value: (i) => i.customerName,
    cell: (i) => <OneLine className="max-w-48">{i.customerName}</OneLine>,
  },
  ...figures<RepInvoice & { repName: string }>(),
  {
    header: "What was left out",
    value: (i) => i.leftOutLines,
    cell: (i) => <OneLine className="max-w-xs">{i.leftOutLines}</OneLine>,
  },
];

function SalesByRepPage() {
  const { search, setSearch } = useReportSearch(Route);
  const range = reportRange(search);

  return (
    <StockReportPage
      title="Sales by rep"
      description="Issued invoices by the rep each was issued under, before tax and in Canadian dollars, with credit notes taken off. Tooling, plates, freight and pallets are left out of the commission base."
      filters={<DateRangeFilter label="Invoiced" range={range} onChange={setSearch} />}
    >
      <QueryView atom={salesByRepQuery(range)}>
        {(report) => <Report report={report} rep={search.rep} dates={rangeText(range)} />}
      </QueryView>
    </StockReportPage>
  );
}

function Report({
  report: { reps, invoices, excludedItems, excludedWords },
  rep,
  dates,
}: {
  readonly report: SalesByRep;
  readonly rep: string | undefined;
  readonly dates: string;
}) {
  const names = new Map(reps.map((r) => [r.repCode, r.repName]));
  const shown = invoices
    .filter((i) => rep === undefined || repKey(i) === rep)
    .map((i) => ({ ...i, repName: names.get(i.repCode) ?? "" }));
  const picked = rep === undefined ? undefined : reps.find((r) => repKey(r) === rep);
  return (
    <>
      <StockReportResult
        name="sales-by-rep"
        title="Sales by rep"
        rows={reps}
        columns={
          reps.some((r) => r.commissionPct !== null)
            ? [...repColumns, ...commissionColumns]
            : repColumns
        }
        rowKey={repKey}
        criteria={[dates]}
        empty="No invoices issued in those dates."
      />
      <StockReportResult
        name="sales-by-rep-invoices"
        title="Invoices"
        rows={shown}
        columns={invoiceColumns}
        rowKey={(i) => i.invoiceNo}
        criteria={[dates, rep === undefined ? "All reps" : (picked?.repName ?? rep)]}
        summary={
          rep !== undefined && (
            <Link
              to="/reports/sales-by-rep"
              search={({ rep: _rep, ...rest }) => rest}
              replace
              className="text-primary text-sm underline-offset-4 hover:underline print:hidden"
            >
              Show every rep's invoices
            </Link>
          )
        }
        empty="No invoices issued in those dates."
      />
      <p className="text-muted-foreground text-sm">
        A charge that is a charge item is left out when the item is ticked Earns no commission on
        Setup → Codes → Charge items:{" "}
        {excludedItems.length === 0 ? "none ticked" : excludedItems.join(", ")}. A charge with no
        item is left out when its description has one of these words:{" "}
        {excludedWords.length === 0 ? "none set" : excludedWords.join(", ")}. A BOL's freight and
        pallets are always left out. Items sold never are, whatever they are called. What was left
        out says which of these left it out. The words are on Setup →{" "}
        <Link to="/setup/sequences" className="text-primary underline-offset-4 hover:underline">
          Document numbers
        </Link>
        , each rep's percentage on Setup → Codes → Reps. A change to any of them applies to past
        dates too.
      </p>
    </>
  );
}
