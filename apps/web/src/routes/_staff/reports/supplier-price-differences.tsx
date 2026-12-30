import type { IsoDate, PurchaseVariance } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { CodeFilter, codeOf, OrderReportPage, rangeText } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { date, formatMoney, formatNumber, todayIso } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { purchaseVariancesAtom } from "@/rpc/supplier-invoices";

const groupings = ["supplier", "po", "job"] as const;
type Grouping = (typeof groupings)[number];

const differencesSearch = searchParams({
  from: string,
  to: string,
  supplier: string,
  by: literal(groupings),
});

export const Route = createFileRoute("/_staff/reports/supplier-price-differences")({
  validateSearch: differencesSearch,
  component: SupplierPriceDifferencesPage,
});

const groupBy: Record<Grouping, ReportGrouping<PurchaseVariance>> = {
  supplier: {
    key: (r) => r.supplierCode,
    label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
  },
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

const columns: ReadonlyArray<ReportColumn<PurchaseVariance>> = [
  { header: "Invoiced", value: (r) => r.invoiceDate, cell: (r) => date(r.invoiceDate) },
  { header: "Supplier", value: (r) => r.supplierCode },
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
    value: (r) => (r.poNo === null ? "" : r.lineNo === null ? r.poNo : `${r.poNo}/${r.lineNo}`),
    cell: (r) =>
      r.poNo === null ? (
        "—"
      ) : (
        <PurchaseOrderLink poNo={r.poNo}>
          {r.lineNo === null ? r.poNo : `${r.poNo}/${r.lineNo}`}
        </PurchaseOrderLink>
      ),
  },
  {
    header: "Job",
    value: (r) => r.worksOrderNo ?? "",
    cell: (r) => (r.worksOrderNo === null ? "—" : <JobLink woNo={r.worksOrderNo} />),
  },
  { header: "Part", value: (r) => r.partNo ?? "" },
  { header: "Description", value: (r) => r.description, className: "max-w-xs truncate" },
  {
    header: "Quantity",
    value: (r) => (r.kind === "price" ? r.quantity : ""),
    cell: (r) => (r.kind !== "price" ? "—" : `${formatNumber(r.quantity)} ${r.unitCode ?? ""}`),
    numeric: true,
  },
  {
    header: "At PO price",
    value: (r) => r.poValue,
    cell: (r) => (r.kind === "price" || r.poValue !== 0 ? formatMoney(r.poValue) : "—"),
    numeric: true,
  },
  {
    header: "Invoiced value",
    value: (r) => r.invoicedValue,
    format: (v) => formatMoney(v),
    numeric: true,
  },
  {
    header: "Difference",
    value: (r) => r.difference,
    format: (v) => formatMoney(v),
    numeric: true,
  },
  { header: "Currency", value: (r) => r.currencyCode },
  {
    header: "Difference (CAD)",
    value: (r) => r.homeDifference,
    format: (v) => formatMoney(v),
    numeric: true,
    total: "sum",
  },
];

/** What suppliers billed off the PO price, and extra charges, over invoice dates. */
function SupplierPriceDifferencesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const from = (search.from ?? `${todayIso().slice(0, 8)}01`) as IsoDate;
  const to = search.to as IsoDate | undefined;
  const supplierCode = codeOf(search.supplier);
  const by = search.by ?? "supplier";

  return (
    <OrderReportPage
      title="Supplier price differences"
      description="Supplier invoice lines billed off the PO price, charges beside the goods, and credit notes. Stock stays at the PO price; a charge for a PO or a job is in that job's cost."
      filename="supplier-price-differences"
      atom={purchaseVariancesAtom({ supplierCode, invoicedFrom: from, invoicedTo: to })}
      columns={columns}
      rowKey={(r) => String(r.id)}
      groupBy={groupBy[by]}
      parameters={[
        ["Invoiced", rangeText(from, to)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      empty="Every invoice in these dates matches its PO prices."
      filters={
        <FilterBar>
          <DateFilter
            label="Invoiced from"
            value={from}
            onChange={(next) => setSearch({ from: next })}
          />
          <DateFilter label="Invoiced to" value={to} onChange={(next) => setSearch({ to: next })} />
          <CodeFilter
            label="Supplier"
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
          <SelectFilter
            label="Group by"
            allLabel="Supplier"
            value={by === "supplier" ? undefined : by}
            options={[
              ["po", "PO"],
              ["job", "Job"],
            ]}
            onChange={(next) => setSearch({ by: next })}
          />
        </FilterBar>
      }
    />
  );
}
