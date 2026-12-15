import type { IsoDate, UnallocatedReceipt } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { DateFilter, FilterBar } from "@/components/filters";
import { GoodsReceiptLink, PurchaseOrderLink } from "@/components/links";
import { CodeFilter, codeOf, OrderReportPage } from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { date, formatMoney, formatNumber, todayIso } from "@/lib/format";
import { searchParams, string } from "@/lib/search-params";
import { unallocatedReceiptsAtom } from "@/rpc/supplier-invoices";

const unallocatedSearch = searchParams({ asOf: string, supplier: string });

export const Route = createFileRoute("/_staff/reports/unallocated-purchase-receipts")({
  validateSearch: unallocatedSearch,
  component: UnallocatedPurchaseReceiptsPage,
});

const bySupplier: ReportGrouping<UnallocatedReceipt> = {
  key: (r) => r.supplierCode,
  label: (rows) => `${rows[0]!.supplierCode} ${rows[0]!.supplierName}`,
};

const columns: ReadonlyArray<ReportColumn<UnallocatedReceipt>> = [
  { header: "Received", value: (r) => r.receivedOn, cell: (r) => date(r.receivedOn) },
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
  { header: "Advice no.", value: (r) => r.supplierAdviceNo },
  { header: "Part", value: (r) => r.partNo ?? "" },
  { header: "Description", value: (r) => r.description, className: "max-w-xs truncate" },
  { header: "Received qty", value: (r) => r.receivedQty, format: formatNumber, numeric: true },
  { header: "Invoiced qty", value: (r) => r.allocatedQty, format: formatNumber, numeric: true },
  { header: "Not invoiced", value: (r) => r.unallocatedQty, format: formatNumber, numeric: true },
  { header: "Unit", value: (r) => r.unitCode },
  {
    header: "Value",
    value: (r) => r.unallocatedValue,
    cell: (r) => `${formatMoney(r.unallocatedValue)} ${r.currencyCode}`,
    numeric: true,
  },
  {
    header: "Home value",
    value: (r) => r.homeValue,
    format: (v) => formatMoney(v),
    numeric: true,
    total: "sum",
  },
];

/**
 * OrderlineBOX's Unallocated Purchase Receipts (`PCKp066`): goods received that no supplier
 * invoice covers yet, as at a day, per supplier: the goods-received-not-invoiced accrual.
 */
function UnallocatedPurchaseReceiptsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const asOf = (search.asOf ?? todayIso()) as IsoDate;
  const supplierCode = codeOf(search.supplier);
  const atom = unallocatedReceiptsAtom({ supplierCode, asOf });

  return (
    <OrderReportPage
      title="Unallocated purchase receipts"
      description="Goods received that no supplier invoice covers yet, as at the day, valued at the PO price."
      filename="unallocated-purchase-receipts"
      atom={atom}
      columns={columns}
      rowKey={(r) => String(r.grnLineId)}
      groupBy={bySupplier}
      parameters={[
        ["As at", date(asOf)],
        ["Supplier", supplierCode ?? "All"],
      ]}
      empty="Every receipt to this day is on a supplier invoice."
      filters={
        <FilterBar>
          <DateFilter label="As at" value={asOf} onChange={(next) => setSearch({ asOf: next })} />
          <CodeFilter
            label="Supplier"
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
        </FilterBar>
      }
    />
  );
}
