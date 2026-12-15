import type { IsoDate, OutstandingOrderLine } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import {
  CodeFilter,
  outstandingColumns as c,
  codeOf,
  OrderReportPage,
  outstandingKey,
  rangeText,
} from "@/components/report/order-report";
import type { ReportColumn } from "@/components/report/report";
import { useAccess } from "@/lib/access";
import { boolean, literal, searchParams, string } from "@/lib/search-params";
import { outstandingOrdersQuery } from "@/rpc/order-reports";

const outstandingOrdersSearch = searchParams({
  dueFrom: string,
  dueTo: string,
  customerFrom: string,
  customerTo: string,
  partDespatched: boolean,
  routing: boolean,
  /** Due date is the default order. */
  sort: literal(["ordered"] as const),
});

export const Route = createFileRoute("/_staff/reports/outstanding-orders")({
  validateSearch: outstandingOrdersSearch,
  component: OutstandingOrdersPage,
});

/**
 * OrderlineBOX's Outstanding Orders (PCKp050): open order lines with quantity left to
 * despatch, by due or order date, with the part's free stock and, when asked, each job's
 * routing.
 */
function OutstandingOrdersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const showPrices = useAccess().can("prices.view");

  const customerFrom = codeOf(search.customerFrom);
  const customerTo = codeOf(search.customerTo);
  const atom = outstandingOrdersQuery({
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(customerFrom ? { customerFrom } : {}),
    ...(customerTo ? { customerTo } : {}),
    ...(search.partDespatched ? { partDespatchedOnly: true } : {}),
    ...(search.routing ? { includeRouting: true } : {}),
    ...(search.sort ? { sortBy: search.sort } : {}),
  });

  const columns: ReadonlyArray<ReportColumn<OutstandingOrderLine>> = [
    search.sort === "ordered" ? c.ordered : c.due,
    search.sort === "ordered" ? c.due : c.ordered,
    c.order,
    c.customer,
    c.customerName,
    c.customerPo,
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
    <OrderReportPage
      title="Outstanding orders"
      description="Open order lines with quantity still to despatch, with free finished stock of each part."
      filename="outstanding-orders"
      atom={atom}
      columns={columns}
      rowKey={outstandingKey}
      parameters={[
        ["Due", rangeText(search.dueFrom, search.dueTo)],
        [
          "Customers",
          customerFrom || customerTo
            ? `${customerFrom ?? "first"} to ${customerTo ?? "last"}`
            : "All",
        ],
        ["Sorted by", search.sort === "ordered" ? "Order date" : "Due date"],
        ...(search.partDespatched ? [["Lines", "Part despatched only"] as const] : []),
      ]}
      empty="No outstanding order lines match."
      filters={
        <FilterBar>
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
          <CodeFilter
            label="Customer from"
            value={search.customerFrom}
            onChange={(customerFrom) => setSearch({ customerFrom })}
          />
          <CodeFilter
            label="Customer to"
            value={search.customerTo}
            onChange={(customerTo) => setSearch({ customerTo })}
          />
          <SelectFilter
            label="Sort by"
            value={search.sort}
            options={[["ordered", "Order date"]]}
            allLabel="Due date"
            onChange={(sort) => setSearch({ sort })}
          />
          <CheckboxFilter
            label="Part despatched only"
            checked={search.partDespatched ?? false}
            onChange={(checked) => setSearch({ partDespatched: checked || undefined })}
          />
          <CheckboxFilter
            label="Show routing"
            checked={search.routing ?? false}
            onChange={(checked) => setSearch({ routing: checked || undefined })}
          />
        </FilterBar>
      }
    />
  );
}
