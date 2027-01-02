import { type SupplierReturn, unitCount } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { returnKind } from "@/components/purchasing/supplier-returns";
import { codeOf } from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { bySupplier, dateColumn, quantity } from "@/components/report/report-columns";
import {
  DateRangeFilter,
  dayFilename,
  rangeText,
  reportRange,
} from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { day, searchParams, string } from "@/lib/search-params";
import { supplierReturnsAtom } from "@/rpc/supplier-invoices";

export const Route = createFileRoute("/_staff/reports/supplier-returns")({
  validateSearch: searchParams({ from: day, to: day, supplier: string }),
  component: SupplierReturnsReportPage,
});

const baseColumns: ReadonlyArray<ReportColumn<SupplierReturn>> = [
  dateColumn("Returned", (r) => r.returnedOn),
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
  { header: "Quantity", value: (r) => r.quantity, ...quantity },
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

/** OrderlineBOX's Supplier Returns (`PCKp062`): goods sent back to suppliers over the dates. */
function SupplierReturnsReportPage() {
  const [search, setSearch] = useReportSearch(Route);
  const showCosts = useAccess().can("costs.view");
  const range = reportRange(search);
  const supplierCode = codeOf(search.supplier);
  return (
    <ReportPage
      title="Supplier returns"
      description="Goods sent back to suppliers over the dates, per supplier."
      filename={dayFilename("supplier-returns")}
      atom={supplierReturnsAtom({
        supplierCode,
        returnedFrom: range.from,
        returnedTo: range.to,
        cancelled: false,
      })}
      content={(rows) => ({
        rows,
        columns: showCosts ? [...baseColumns, valueColumn] : baseColumns,
        rowKey: (r: SupplierReturn) => String(r.id),
        groupBy: bySupplier,
        empty: "Nothing was returned to a supplier on these dates.",
      })}
      parameters={[
        ["Returned", rangeText(range)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      filters={
        <>
          <DateRangeFilter label="Returned" range={range} onChange={setSearch} />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </>
      }
    />
  );
}
