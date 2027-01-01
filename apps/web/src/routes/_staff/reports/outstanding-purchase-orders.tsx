import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { purchaseOrderCategories } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import {
  poColumns as c,
  codeOf,
  OrderReportPage,
  PO_TOTALS_NOTE,
  poKey,
  rangeText,
} from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { purchaseOrderNotes } from "@/components/report/report-notes";
import { useAccess } from "@/lib/access";
import { label } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { purchaseOrderReportQuery } from "@/rpc/order-reports";

const outstandingPoSearch = searchParams({
  from: day,
  to: day,
  supplier: string,
  category: literal(purchaseOrderCategories),
  /** The report's sequence: due date (default) or order date; the dates filter the same. */
  sort: literal(["ordered"] as const),
});

export const Route = createFileRoute("/_staff/reports/outstanding-purchase-orders")({
  validateSearch: outstandingPoSearch,
  component: OutstandingPurchaseOrdersPage,
});

/**
 * OrderlineBOX's Outstanding P/Orders (PCKp025): open and part-received PO lines, by due
 * date or order date, for one supplier or category or all.
 */
function OutstandingPurchaseOrdersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showCosts = useAccess().can("costs.view");
  const byOrdered = search.sort === "ordered";

  const supplierCode = codeOf(search.supplier);
  const atom = purchaseOrderReportQuery({
    dateBasis: byOrdered ? "ordered" : "due",
    outstandingOnly: true,
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    ...(supplierCode ? { supplierCode } : {}),
    ...(search.category ? { category: search.category } : {}),
  });

  const columns: ReadonlyArray<ReportColumn<PurchaseOrderBookLine>> = [
    byOrdered ? c.ordered : c.due,
    byOrdered ? c.due : c.ordered,
    c.po,
    c.supplier,
    c.supplierName,
    c.category,
    c.part,
    c.description,
    c.quantity,
    c.received,
    c.outstanding,
    c.unit,
    ...(showCosts ? [c.outstandingValue, c.currency] : []),
    c.job,
    c.customer,
  ];
  const dateName = byOrdered ? "Ordered" : "Due";

  return (
    <OrderReportPage
      title="Outstanding purchase orders"
      description={`Open and part-received purchase order lines: what suppliers still owe.${showCosts ? ` ${PO_TOTALS_NOTE}` : ""}`}
      filename="outstanding-purchase-orders"
      atom={atom}
      columns={columns}
      rowKey={poKey}
      {...(showCosts ? { notes: purchaseOrderNotes } : {})}
      parameters={[
        [dateName, rangeText(search.from, search.to)],
        ["Supplier", supplierCode ?? "All"],
        ["Category", search.category ? label(search.category) : "All"],
        ["Sorted by", byOrdered ? "Order date" : "Due date"],
      ]}
      empty="No outstanding purchase order lines match."
      filters={
        <FilterBar>
          <SelectFilter
            label="Sequence"
            value={search.sort}
            options={[["ordered", "Order date"]]}
            allLabel="Due date"
            onChange={(sort) => setSearch({ sort })}
          />
          <DateFilter
            label={`${dateName} from`}
            value={search.from}
            onChange={(from) => setSearch({ from })}
          />
          <DateFilter
            label={`${dateName} to`}
            value={search.to}
            onChange={(to) => setSearch({ to })}
          />
          <PeriodFilter
            from={search.from}
            to={search.to}
            onChange={setSearch}
            onClear={() => setSearch({ from: undefined, to: undefined })}
          />
          <SupplierFilter
            value={search.supplier}
            onChange={(supplier) => setSearch({ supplier })}
          />
          <SelectFilter
            label="Category"
            value={search.category}
            options={purchaseOrderCategories}
            onChange={(category) => setSearch({ category })}
          />
        </FilterBar>
      }
    />
  );
}
