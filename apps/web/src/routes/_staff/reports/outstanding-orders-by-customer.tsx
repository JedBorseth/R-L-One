import type { OutstandingOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerRangeFilter } from "@/components/account-filter";
import { SelectFilter } from "@/components/filters";
import {
  outstandingColumns as c,
  DueFilter,
  outstandingFilters,
  outstandingKey,
} from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { byCustomer } from "@/components/report/report-columns";
import { dayFilename } from "@/components/report/report-filters";
import { ReportPage } from "@/components/report/report-page";
import { useReportSearch } from "@/components/report/use-report-search";
import { useAccess } from "@/lib/access";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { outstandingOrdersQuery } from "@/rpc/order-reports";

export const Route = createFileRoute("/_staff/reports/outstanding-orders-by-customer")({
  validateSearch: searchParams({
    customerFrom: string,
    customerTo: string,
    dueFrom: day,
    dueTo: day,
    /** What the last column shows (OrderlineBOX `show`): value, or free stock. */
    show: literal(["stock", "value"] as const),
  }),
  component: OutstandingByCustomerPage,
});

/**
 * OrderlineBOX's Outstanding Orders by Customer (SOPp022): each customer's open order
 * lines, with a subtotal per customer, showing the outstanding value or the free stock.
 */
function OutstandingByCustomerPage() {
  const [search, setSearch] = useReportSearch(Route);
  const showPrices = useAccess().can("prices.view");
  // Staff who can't see prices see free stock.
  const show = showPrices ? (search.show ?? "value") : "stock";
  const { input, due, customers } = outstandingFilters(search);
  const columns: ReadonlyArray<ReportColumn<OutstandingOrderLine>> = [
    c.due,
    c.customerPo,
    c.order,
    c.part,
    c.description,
    c.quantity,
    c.despatched,
    c.outstanding,
    show === "value" ? c.value : c.freeStock,
  ];

  return (
    <ReportPage
      title="Outstanding orders by customer"
      description="Each customer's open order lines, totalled per customer."
      filename={dayFilename("outstanding-orders-by-customer")}
      atom={outstandingOrdersQuery(input)}
      content={(rows) => ({
        rows,
        columns,
        rowKey: outstandingKey,
        groupBy: byCustomer,
        empty: "No outstanding order lines match.",
      })}
      parameters={[
        customers,
        due,
        ["Showing", show === "value" ? "Outstanding value" : "Free stock"],
      ]}
      filters={
        <>
          <CustomerRangeFilter value={search} onChange={setSearch} />
          <DueFilter search={search} setSearch={setSearch} />
          {showPrices && (
            <SelectFilter
              label="Show"
              value={search.show === "stock" ? "stock" : undefined}
              options={[["stock", "Free stock"]]}
              allLabel="Outstanding value"
              onChange={(next) => setSearch({ show: next })}
            />
          )}
        </>
      }
    />
  );
}
