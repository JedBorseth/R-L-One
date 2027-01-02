import type { OutstandingOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerRangeFilter } from "@/components/account-filter";
import { CheckboxFilter, SelectFilter } from "@/components/filters";
import {
  outstandingColumns as c,
  DueFilter,
  outstandingFilters,
  outstandingKey,
} from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { dayFilename } from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { boolean, day, literal, searchParams, string } from "@/lib/search-params";
import { outstandingOrdersQuery } from "@/rpc/order-reports";

export const Route = createFileRoute("/_staff/reports/outstanding-orders")({
  validateSearch: searchParams({
    dueFrom: day,
    dueTo: day,
    customerFrom: string,
    customerTo: string,
    partDespatched: boolean,
    routing: boolean,
    /** Due date is the default order. */
    sort: literal(["ordered"] as const),
  }),
  component: OutstandingOrdersPage,
});

/**
 * OrderlineBOX's Outstanding Orders (PCKp050): open order lines with quantity left to
 * despatch, by due or order date, with the part's free stock and, when asked, each job's
 * routing.
 */
function OutstandingOrdersPage() {
  const [search, setSearch] = useReportSearch(Route);
  const showPrices = useAccess().can("prices.view");
  const byOrdered = search.sort === "ordered";
  const { input, due, customers } = outstandingFilters(search);
  const columns: ReadonlyArray<ReportColumn<OutstandingOrderLine>> = [
    ...(byOrdered ? [c.ordered, c.due] : [c.due, c.ordered]),
    c.customerPo,
    c.order,
    c.customer,
    c.customerName,
    c.part,
    c.description,
    c.quantity,
    c.despatched,
    c.outstanding,
    c.freeStock,
    ...(showPrices ? [c.value] : []),
    c.job,
    ...(search.routing ? [c.routing] : []),
  ];

  return (
    <ReportPage
      title="Outstanding orders"
      description="Open order lines with quantity still to ship, with free finished stock of each part."
      filename={dayFilename("outstanding-orders")}
      atom={outstandingOrdersQuery({
        ...input,
        ...(search.partDespatched ? { partDespatchedOnly: true } : {}),
        ...(search.routing ? { includeRouting: true } : {}),
        ...(search.sort ? { sortBy: search.sort } : {}),
      })}
      content={(rows) => ({
        rows,
        columns,
        rowKey: outstandingKey,
        empty: "No outstanding order lines match.",
      })}
      parameters={[
        due,
        customers,
        ["Sorted by", byOrdered ? "Order date" : "Due date"],
        ...(search.partDespatched ? [["Lines", "Part shipped only"] as const] : []),
      ]}
      filters={
        <>
          <DueFilter search={search} setSearch={setSearch} />
          <CustomerRangeFilter value={search} onChange={setSearch} />
          <SelectFilter
            label="Sort by"
            value={search.sort}
            options={[["ordered", "Order date"]]}
            allLabel="Due date"
            onChange={(sort) => setSearch({ sort })}
          />
          <CheckboxFilter
            label="Part shipped only"
            checked={search.partDespatched ?? false}
            onChange={(checked) => setSearch({ partDespatched: checked || undefined })}
          />
          <CheckboxFilter
            label="Show routing"
            checked={search.routing ?? false}
            onChange={(checked) => setSearch({ routing: checked || undefined })}
          />
        </>
      }
    />
  );
}
