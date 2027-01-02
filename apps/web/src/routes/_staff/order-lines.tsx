import { type IsoDate, type SalesOrderLine, SalesOrderStatus } from "@rl-one/domain";
import { itemNumber, salesOrderStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { customerColumn } from "@/components/account-column";
import { CustomerFilter } from "@/components/account-filter";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { JobLink, OrderRef, PartLink, SpecLink } from "@/components/links";
import { moneyIn } from "@/components/money-in";
import { fillColumn, OneLine } from "@/components/one-line";
import {
  isClosedShort,
  isLateLine,
  OrderStatusBadge,
  orderLineStatusText,
} from "@/components/orders/order-status";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { FollowFilterFields, followPayload } from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { date, qty } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { boolean, day, followSearch, literal, searchParams, string } from "@/lib/search-params";

const orderLinesSearch = searchParams({
  customer: string,
  /** Outstanding only is the default; `false` lists every line. */
  outstanding: boolean,
  status: literal(salesOrderStatuses),
  dueFrom: day,
  dueTo: day,
  orderedFrom: day,
  orderedTo: day,
  /** Converted quotes only. */
  converted: boolean,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/order-lines")({
  validateSearch: orderLinesSearch,
  component: OrderLinesPage,
});

/**
 * What a line is worth. Lists of outstanding lines show what is left to ship of it, as the
 * dashboard and the orders due reports add it up; lists of every line the whole line's value.
 */
const valueColumn = (outstanding: boolean): Column<SalesOrderLine> => {
  const value = (l: SalesOrderLine) => (outstanding ? l.outstandingValue : l.lineValue);
  return {
    header: outstanding ? "Outstanding value" : "Line value",
    priority: 0,
    // The Canadian figure of a US$ line is under it: beside it, a few of them take the room of
    // every line's description.
    cell: (l) => (
      <span data-many-lines="" className="flex flex-col items-end">
        {moneyIn(value(l), l)}
      </span>
    ),
    numeric: true,
    // In Canadian dollars, so that US$ lines fall where they belong.
    sort: (l) => {
      const worth = value(l);
      return worth === null ? null : worth * (l.exchangeRate ?? 1);
    },
    csv: [
      { header: "Line value", value: (l) => cents(l.lineValue) },
      { header: "Outstanding value", value: (l) => cents(l.outstandingValue) },
      { header: "Currency", value: (l) => l.currencyCode },
    ],
  };
};

const columnsOf = (
  outstanding: boolean,
  /** Without `prices.view` the server sends no line values. */
  prices: boolean,
): ReadonlyArray<Column<SalesOrderLine>> => [
  {
    header: starHeader,
    cell: (l) => <StarButton row={{ orderNo: l.orderNo }} name={`order ${l.orderNo}`} />,
    className: "w-9 pr-0",
  },
  {
    header: "PO / order",
    cell: (l) => <OrderRef customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} link />,
    sort: (l) => l.customerPo || String(l.orderNo),
    csv: [
      { header: "Customer PO", value: (l) => l.customerPo },
      { header: "Order", value: (l) => l.orderNo },
      { header: "Line", value: (l) => l.lineNo },
    ],
  },
  customerColumn,
  {
    header: "Item",
    cell: (l) => (
      <span data-whole="" className="inline-flex items-center gap-1.5 whitespace-nowrap">
        {l.specNo != null ? (
          <SpecLink specNo={l.specNo} versionNo={l.versionNo} />
        ) : (
          <PartLink partId={l.partId}>{l.partNo}</PartLink>
        )}
        <ItemFlags ids={l.flagIds} />
      </span>
    ),
    sort: (l) => (l.specNo != null ? itemNumber(l.specNo, l.versionNo) : l.partNo),
  },
  {
    header: "Description",
    // A wide screen's cells give up some of the room around their words before a size is cut.
    cell: (l) => (
      <OneLine fill className="min-[1800px]:min-w-62">
        {l.description}
      </OneLine>
    ),
    className: fillColumn,
    sort: (l) => l.description,
  },
  {
    header: "Customer ref",
    priority: 3,
    cell: (l) => <OneLine className="max-w-32">{l.customerRef}</OneLine>,
    sort: (l) => l.customerRef,
  },
  {
    header: "Qty",
    priority: 2,
    cell: (l) => qty(l.quantity),
    numeric: true,
    sort: (l) => l.quantity,
  },
  {
    header: "Shipped",
    priority: 2,
    cell: (l) => qty(l.despatchedQty),
    numeric: true,
    sort: (l) => l.despatchedQty,
  },
  {
    header: "Outstanding",
    cell: (l) => qty(l.outstandingQty),
    numeric: true,
    sort: (l) => l.outstandingQty,
  },
  ...(prices ? [valueColumn(outstanding)] : []),
  { header: "Due", cell: (l) => date(l.nextDueOn), sort: (l) => l.nextDueOn },
  {
    header: "Job",
    priority: 1,
    cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
    sort: (l) => l.worksOrderNo,
  },
  {
    header: "Status",
    cell: (l) => (
      <OrderStatusBadge status={l.status} late={isLateLine(l)} closedShort={isClosedShort(l)} />
    ),
    sort: orderLineStatusText,
    csv: orderLineStatusText,
  },
];

function OrderLinesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const prices = useAccess().can("prices.view");
  const starred = useStarred();
  const outstandingOnly = search.outstanding ?? true;
  const columns = useMemo(() => columnsOf(outstandingOnly, prices), [outstandingOnly, prices]);
  const list = pagedQuery(
    "pageOrderLines",
    {
      ...(search.customer ? { customerCode: typedCustomerCode(search.customer) } : {}),
      ...(outstandingOnly ? { outstandingOnly: true } : {}),
      ...(search.status ? { status: search.status } : {}),
      ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
      ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
      ...(search.orderedFrom ? { orderedFrom: search.orderedFrom as IsoDate } : {}),
      ...(search.orderedTo ? { orderedTo: search.orderedTo as IsoDate } : {}),
      ...(search.converted ? { convertedQuotesOnly: true } : {}),
      ...followPayload(search),
    },
    { rowKey: (l) => l.id },
  );

  return (
    <Page
      title="Order schedule"
      description="Lines across orders: outstanding orders, orders by date, outstanding orders by customer."
    >
      <Section title="Lines">
        <div className="space-y-4">
          <FilterBar>
            <CustomerFilter
              value={search.customer}
              onChange={(customer) => setSearch({ customer })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={SalesOrderStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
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
              label="Due period"
            />
            <DateFilter
              label="Ordered from"
              value={search.orderedFrom}
              onChange={(orderedFrom) => setSearch({ orderedFrom })}
            />
            <DateFilter
              label="Ordered to"
              value={search.orderedTo}
              onChange={(orderedTo) => setSearch({ orderedTo })}
            />
            <PeriodFilter
              from={search.orderedFrom}
              to={search.orderedTo}
              onChange={({ from, to }) => setSearch({ orderedFrom: from, orderedTo: to })}
              onClear={() => setSearch({ orderedFrom: undefined, orderedTo: undefined })}
              label="Ordered period"
            />
            <FollowFilterFields search={search} onChange={setSearch} />
            <CheckboxFilter
              label="Outstanding only"
              checked={outstandingOnly}
              onChange={(checked) => setSearch({ outstanding: checked ? undefined : false })}
            />
            <CheckboxFilter
              label="Converted quotes only"
              checked={search.converted ?? false}
              onChange={(checked) => setSearch({ converted: checked ? true : undefined })}
            />
          </FilterBar>
          <CustomerCodeQuery customer={search.customer}>
            <PagedView query={list} noun="lines">
              {(rows) => (
                <DataTable
                  rows={rows}
                  exportAs="order-schedule"
                  columns={columns}
                  rowKey={(l) => l.id}
                  rowProps={(l) => starredRowProps(starred({ orderNo: l.orderNo }))}
                  empty="No order lines match."
                />
              )}
            </PagedView>
          </CustomerCodeQuery>
        </div>
      </Section>
    </Page>
  );
}
