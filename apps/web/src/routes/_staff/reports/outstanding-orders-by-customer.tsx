import type { IsoDate, OutstandingOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerRangeFilter } from "@/components/account-filter";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PeriodFilter } from "@/components/period-filter";
import {
  outstandingColumns as c,
  codeOf,
  OrderReportPage,
  outstandingKey,
  rangeText,
} from "@/components/report/order-report";
import type { ReportColumn, ReportGrouping } from "@/components/report/report";
import { useAccess } from "@/lib/access";
import { day, literal, searchParams, string } from "@/lib/search-params";
import { outstandingOrdersQuery } from "@/rpc/order-reports";

const byCustomerSearch = searchParams({
  customerFrom: string,
  customerTo: string,
  dueFrom: day,
  dueTo: day,
  /** What the last column shows (OrderlineBOX `show`): value, or free stock. */
  show: literal(["stock", "value"] as const),
});

export const Route = createFileRoute("/_staff/reports/outstanding-orders-by-customer")({
  validateSearch: byCustomerSearch,
  component: OutstandingByCustomerPage,
});

const byCustomer: ReportGrouping<OutstandingOrderLine> = {
  key: (l) => l.customerCode,
  label: (rows) => `${rows[0]!.customerCode} ${rows[0]!.customerName}`,
};

/**
 * OrderlineBOX's Outstanding Orders by Customer (SOPp022): each customer's open order
 * lines, with a subtotal per customer, showing the outstanding value or the free stock.
 */
function OutstandingByCustomerPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showPrices = useAccess().can("prices.view");
  // Staff who can't see prices see free stock.
  const show = showPrices ? (search.show ?? "value") : "stock";

  const customerFrom = codeOf(search.customerFrom);
  const customerTo = codeOf(search.customerTo);
  const atom = outstandingOrdersQuery({
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(customerFrom ? { customerFrom } : {}),
    ...(customerTo ? { customerTo } : {}),
  });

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
    <OrderReportPage
      title="Outstanding orders by customer"
      description="Each customer's open order lines, totalled per customer."
      filename="outstanding-orders-by-customer"
      atom={atom}
      columns={columns}
      rowKey={outstandingKey}
      groupBy={byCustomer}
      parameters={[
        [
          "Customers",
          customerFrom || customerTo
            ? `${customerFrom ?? "first"} to ${customerTo ?? "last"}`
            : "All",
        ],
        ["Due", rangeText(search.dueFrom, search.dueTo)],
        ["Showing", show === "value" ? "Outstanding value" : "Free stock"],
      ]}
      empty="No outstanding order lines match."
      filters={
        <FilterBar>
          <CustomerRangeFilter value={search} onChange={setSearch} />
          <DateFilter
            label="Due from"
            value={search.dueFrom}
            onChange={(dueFrom) => setSearch({ dueFrom })}
          />
          <DateFilter
            label="Due to"
            value={search.dueTo}
            onChange={(dueTo) => setSearch({ dueTo })}
          />
          <PeriodFilter
            from={search.dueFrom}
            to={search.dueTo}
            onChange={({ from, to }) => setSearch({ dueFrom: from, dueTo: to })}
            onClear={() => setSearch({ dueFrom: undefined, dueTo: undefined })}
          />
          {showPrices && (
            <SelectFilter
              label="Show"
              value={search.show === "stock" ? "stock" : undefined}
              options={[["stock", "Free stock"]]}
              allLabel="Outstanding value"
              onChange={(next) => setSearch({ show: next })}
            />
          )}
        </FilterBar>
      }
    />
  );
}
