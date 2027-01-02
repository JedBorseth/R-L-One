import type { IsoDate, PurchaseOrderBookLine } from "@rl-one/domain";
import { purchaseOrderCategories } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { SupplierFilter } from "@/components/account-filter";
import { SelectFilter } from "@/components/filters";
import { poColumns as c, codeOf, PO_TOTALS_NOTE, poKey } from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { DateRangeFilter, dayFilename, rangeText } from "@/components/report/report-filters";
import { purchaseOrderNotes } from "@/components/report/report-notes";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { label } from "@/lib/format";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { purchaseOrderReportQuery } from "@/rpc/order-reports";

export const Route = createFileRoute("/_staff/reports/outstanding-purchase-orders")({
  validateSearch: searchParams({
    from: day,
    to: day,
    supplier: string,
    category: literal(purchaseOrderCategories),
    /** The report's sequence: due date (default) or order date; the dates filter the same. */
    sort: literal(["ordered"] as const),
  }),
  component: OutstandingPurchaseOrdersPage,
});

/**
 * OrderlineBOX's Outstanding P/Orders (PCKp025): open and part-received PO lines, by due
 * date or order date, for one supplier or category or all.
 */
function OutstandingPurchaseOrdersPage() {
  const [search, setSearch] = useReportSearch(Route);
  const showCosts = useAccess().can("costs.view");
  const byOrdered = search.sort === "ordered";
  const dateName = byOrdered ? "Ordered" : "Due";
  const supplierCode = codeOf(search.supplier);
  const columns: ReadonlyArray<ReportColumn<PurchaseOrderBookLine>> = [
    ...(byOrdered ? [c.ordered, c.due] : [c.due, c.ordered]),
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

  return (
    <ReportPage
      title="Outstanding purchase orders"
      description={`Open and part-received purchase order lines: what suppliers still owe.${showCosts ? ` ${PO_TOTALS_NOTE}` : ""}`}
      filename={dayFilename("outstanding-purchase-orders")}
      atom={purchaseOrderReportQuery({
        dateBasis: byOrdered ? "ordered" : "due",
        outstandingOnly: true,
        ...(search.from ? { from: search.from as IsoDate } : {}),
        ...(search.to ? { to: search.to as IsoDate } : {}),
        ...(supplierCode ? { supplierCode } : {}),
        ...(search.category ? { category: search.category } : {}),
      })}
      content={(rows) => ({
        rows,
        columns,
        rowKey: poKey,
        notes: showCosts ? purchaseOrderNotes(rows) : [],
        empty: "No outstanding purchase order lines match.",
      })}
      parameters={[
        [dateName, rangeText(search)],
        ["Supplier", supplierCode ?? "All"],
        ["Category", search.category ? label(search.category) : "All"],
        ["Sorted by", byOrdered ? "Order date" : "Due date"],
      ]}
      filters={
        <>
          <SelectFilter
            label="Sequence"
            value={search.sort}
            options={[["ordered", "Order date"]]}
            allLabel="Due date"
            onChange={(sort) => setSearch({ sort })}
          />
          <DateRangeFilter label={dateName} range={search} onChange={setSearch} clearable />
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
        </>
      }
    />
  );
}
