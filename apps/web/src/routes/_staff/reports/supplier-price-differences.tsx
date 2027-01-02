import { type IsoDate, type PurchaseVariance, unitCount } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { SelectFilter } from "@/components/filters";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { QueryView } from "@/components/query-view";
import { codeOf } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { bySupplier, dateColumn, money } from "@/components/report/report-columns";
import {
  DateRangeFilter,
  dayFilename,
  rangeText,
  reportRange,
} from "@/components/report/report-filters";
import { noExchangeRateNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { ReportFigure } from "@/components/report/stock-report";
import { useReportSearch } from "@/components/report/use-report-search";
import { formatMoney, formatNumber } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { purchaseVariancesAtom } from "@/rpc/supplier-invoices";

const groupings = ["supplier", "po", "job"] as const;

export const Route = createFileRoute("/_staff/reports/supplier-price-differences")({
  validateSearch: searchParams({ from: day, to: day, supplier: string, by: literal(groupings) }),
  component: SupplierPriceDifferencesPage,
});

const groupBy: Record<(typeof groupings)[number], ReportGrouping<PurchaseVariance>> = {
  supplier: bySupplier,
  po: {
    key: (r) => String(r.poNo ?? ""),
    label: (rows) =>
      rows[0]!.poNo === null ? "Charges and credits, on no PO" : `PO ${rows[0]!.poNo}`,
  },
  job: {
    key: (r) => String(r.worksOrderNo ?? ""),
    label: (rows) =>
      rows[0]!.worksOrderNo === null ? "Not bought for a job" : `Job ${rows[0]!.worksOrderNo}`,
  },
};

/** A total of amounts in the invoices' own currency: only when they are all in one. */
const sameCurrencyTotal =
  (value: (r: PurchaseVariance) => number) => (rows: ReadonlyArray<PurchaseVariance>) =>
    rows.every((r) => r.currencyCode === rows[0]?.currencyCode)
      ? rows.reduce((sum, r) => sum + value(r), 0)
      : null;

const poLineOf = ({ poNo, lineNo }: PurchaseVariance) =>
  poNo === null ? "" : lineNo === null ? poNo : `${poNo}/${lineNo}`;

const columns: ReadonlyArray<ReportColumn<PurchaseVariance>> = [
  dateColumn("Invoiced", (r) => r.invoiceDate),
  { header: "Supplier", value: (r) => r.supplierCode, priority: 2 },
  { header: "Kind", value: (r) => kindLabels[r.kind], priority: 1 },
  {
    header: "Invoice",
    value: (r) => r.invoiceNo,
    cell: (r) => (
      <Link
        to="/supplier-invoices/$id"
        params={{ id: String(r.invoiceId) }}
        className="underline-offset-4 hover:underline"
      >
        {r.invoiceNo}
      </Link>
    ),
  },
  {
    header: "PO / line",
    value: poLineOf,
    cell: (r) =>
      r.poNo === null ? "—" : <PurchaseOrderLink poNo={r.poNo}>{poLineOf(r)}</PurchaseOrderLink>,
  },
  {
    header: "Job",
    priority: 2,
    value: (r) => r.worksOrderNo ?? "",
    cell: (r) => (r.worksOrderNo === null ? "—" : <JobLink woNo={r.worksOrderNo} />),
  },
  { header: "Part", value: (r) => r.partNo ?? "", priority: 3 },
  {
    header: "Description",
    value: (r) => r.description,
    className: "max-w-xs truncate",
    priority: 1,
  },
  {
    header: "Quantity",
    priority: 3,
    value: (r) => (r.kind === "price" ? r.quantity : ""),
    cell: (r) =>
      r.kind !== "price"
        ? "—"
        : `${formatNumber(r.quantity)} ${unitCount(r.unitCode ?? "", r.quantity)}`,
    numeric: true,
  },
  {
    header: "At PO price",
    value: (r) => r.poValue,
    cell: (r) => (r.kind === "price" || r.poValue !== 0 ? formatMoney(r.poValue) : "—"),
    ...money,
    total: sameCurrencyTotal((r) => r.poValue),
    priority: 1,
  },
  {
    header: "Invoiced value",
    value: (r) => r.invoicedValue,
    ...money,
    total: sameCurrencyTotal((r) => r.invoicedValue),
    priority: 1,
  },
  {
    header: "Difference",
    value: (r) => r.difference,
    ...money,
    total: sameCurrencyTotal((r) => r.difference),
  },
  { header: "Currency", value: (r) => r.currencyCode, priority: 2 },
  { header: "Difference (CAD)", value: (r) => r.homeDifference, ...money },
];

const kindLabels: Record<PurchaseVariance["kind"], string> = {
  price: "Price",
  charge: "Charge",
  credit: "Credit",
  goods_credit: "Goods credited",
};

/** Credits for goods sent back, damaged or not received change no price: shown on their own. */
function DifferenceFigures({ rows }: { readonly rows: ReadonlyArray<PurchaseVariance> }) {
  if (!rows.some((r) => r.kind === "goods_credit")) return null;
  const total = (goods: boolean) =>
    rows
      .filter((r) => (r.kind === "goods_credit") === goods)
      .reduce((sum, r) => sum + (r.homeDifference ?? 0), 0);
  return (
    <div className="flex flex-wrap gap-8" data-testid="difference-figures">
      <ReportFigure label="Prices and charges (C$)" value={formatMoney(total(false))} />
      <ReportFigure
        label="Credits for goods returned, damaged or not received (C$)"
        value={formatMoney(total(true))}
      />
    </div>
  );
}

/** What the C$ totals leave out. */
const differenceNotes = (rows: ReadonlyArray<PurchaseVariance>) =>
  noExchangeRateNotes(rows.filter((r) => r.homeDifference === null).length, ["line", "lines"]);

/** What suppliers billed off the PO price, and extra charges, over invoice dates. */
function SupplierPriceDifferencesPage() {
  const [search, setSearch] = useReportSearch(Route);
  const { from } = reportRange(search);
  const to = search.to as IsoDate | undefined;
  const supplierCode = codeOf(search.supplier);
  const atom = purchaseVariancesAtom({ supplierCode, invoicedFrom: from, invoicedTo: to });
  return (
    <ReportPage
      title="Supplier price differences"
      description="Supplier invoice lines billed off the PO price, charges beside the goods, and credit notes. Stock stays at the PO price; a charge for a PO or a job is in that job's cost."
      filename={dayFilename("supplier-price-differences")}
      atom={atom}
      summary={
        <QueryView atom={atom} loading={null}>
          {(rows) => <DifferenceFigures rows={rows} />}
        </QueryView>
      }
      content={(rows) => ({
        rows,
        columns,
        rowKey: (r: PurchaseVariance) => String(r.id),
        groupBy: groupBy[search.by ?? "supplier"],
        notes: differenceNotes(rows),
        empty: "Every invoice in these dates matches its PO prices.",
      })}
      parameters={[
        ["Invoiced", rangeText({ from, to })],
        ["Supplier", supplierCode ?? "All"],
      ]}
      filters={
        <>
          <DateRangeFilter label="Invoiced" range={{ from, to }} onChange={setSearch} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
          <SelectFilter
            label="Group by"
            allLabel="Supplier"
            value={search.by === "supplier" ? undefined : search.by}
            options={[
              ["po", "PO"],
              ["job", "Job"],
            ]}
            onChange={(next) => setSearch({ by: next })}
          />
        </>
      }
    />
  );
}
