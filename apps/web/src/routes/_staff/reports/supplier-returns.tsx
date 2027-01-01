import { type IsoDate, type SupplierReturn, unitCount } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { DateFilter, FilterBar } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { PeriodFilter } from "@/components/period-filter";
import { returnKind } from "@/components/purchasing/supplier-returns";
import { codeOf, OrderReportPage, rangeText } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { useAccess } from "@/lib/access";
import { date, formatNumber, todayIso } from "@/lib/format";
import { day, searchParams, string } from "@/lib/search-params";
import { supplierReturnsAtom } from "@/rpc/supplier-invoices";

const returnsSearch = searchParams({ from: day, to: day, supplier: string });

export const Route = createFileRoute("/_staff/reports/supplier-returns")({
  validateSearch: returnsSearch,
  component: SupplierReturnsReportPage,
});

const bySupplier: ReportGrouping<SupplierReturn> = {
  key: (r) => r.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

const baseColumns: ReadonlyArray<ReportColumn<SupplierReturn>> = [
  { header: "Returned", value: (r) => r.returnedOn, cell: (r) => date(r.returnedOn) },
  {
    header: "Return",
    value: (r) => r.id,
    cell: (r) => (
      <Link
        to="/supplier-returns/$returnId/print"
        params={{ returnId: String(r.id) }}
        className="underline-offset-2 hover:underline"
        title="Returns note"
      >
        {r.id}
      </Link>
    ),
    numeric: true,
  },
  { header: "GRN", value: (r) => r.grnNo, cell: (r) => <GoodsReceiptLink grnNo={r.grnNo} /> },
  {
    header: "PO / line",
    value: (r) => `${r.poNo}/${r.lineNo}`,
    cell: (r) => (
      <PurchaseOrderLink poNo={r.poNo}>
        {r.poNo}/{r.lineNo}
      </PurchaseOrderLink>
    ),
  },
  { header: "Part", value: (r) => r.partNo ?? "" },
  { header: "Description", value: (r) => r.description, className: "max-w-xs truncate" },
  { header: "Quantity", value: (r) => r.quantity, format: formatNumber, numeric: true },
  { header: "Unit", value: (r) => r.unitCode, cell: (r) => unitCount(r.unitCode) },
  { header: "How", value: returnKind },
  { header: "Reason", value: (r) => r.reason, className: "max-w-xs truncate" },
];

const valueColumn: ReportColumn<SupplierReturn> = {
  header: "Value",
  value: (r) => r.value ?? "",
  cell: (r) => moneyIn(r.value, r),
  numeric: true,
};

/** The range by default: the first of this month to today, as the other reports. */
const rangeOf = (search: {
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}) => {
  const today = todayIso();
  return {
    from: (search.from ?? `${today.slice(0, 8)}01`) as IsoDate,
    to: (search.to ?? today) as IsoDate,
  };
};

/** OrderlineBOX's Supplier Returns (`PCKp062`): goods sent back to suppliers over the dates. */
function SupplierReturnsReportPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showCosts = useAccess().can("costs.view");
  const { from, to } = rangeOf(search);
  const supplierCode = codeOf(search.supplier);
  const atom = supplierReturnsAtom({
    supplierCode,
    returnedFrom: from,
    returnedTo: to,
    cancelled: false,
  });

  return (
    <OrderReportPage
      title="Supplier returns"
      description="Goods sent back to suppliers over the dates, per supplier."
      filename="supplier-returns"
      atom={atom}
      columns={showCosts ? [...baseColumns, valueColumn] : baseColumns}
      rowKey={(r) => String(r.id)}
      groupBy={bySupplier}
      parameters={[
        ["Returned", rangeText(from, to)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      empty="Nothing was returned to a supplier on these dates."
      filters={
        <FilterBar>
          <DateFilter
            label="Returned from"
            value={from}
            onChange={(next) => setSearch({ from: next })}
          />
          <DateFilter label="Returned to" value={to} onChange={(next) => setSearch({ to: next })} />
          <PeriodFilter from={from} to={to} onChange={setSearch} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </FilterBar>
      }
    />
  );
}
