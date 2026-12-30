import { type IsoDate, type SalesOrderLine, SalesOrderStatus } from "@rl-one/domain";
import { itemNumber, salesOrderStatuses } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { CustomerCodeQuery, typedCustomerCode } from "@/components/customer-code-query";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { ItemFlags } from "@/components/item-flags";
import { CustomerLink, JobLink, OrderRef, PartLink, SpecLink } from "@/components/links";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { StatusBadge, statusText } from "@/components/status-badge";
import { FollowFilterFields, followPayload } from "@/components/watching/follow-filters";
import { StarButton, starHeader, starredRowProps, useStarred } from "@/components/watching/stars";
import { useAccess } from "@/lib/access";
import { date, formatMoneyIn, qty } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { boolean, followSearch, literal, searchParams, string } from "@/lib/search-params";

const orderLinesSearch = searchParams({
  customer: string,
  /** Outstanding only is the default; `false` lists every line. */
  outstanding: boolean,
  status: literal(salesOrderStatuses),
  dueFrom: string,
  dueTo: string,
  orderedFrom: string,
  orderedTo: string,
  /** Converted quotes only. */
  converted: boolean,
  ...followSearch,
});

export const Route = createFileRoute("/_staff/order-lines")({
  validateSearch: orderLinesSearch,
  component: OrderLinesPage,
});

const columns: ReadonlyArray<Column<SalesOrderLine>> = [
  {
    header: starHeader,
    cell: (l) => <StarButton row={{ orderNo: l.orderNo }} name={`order ${l.orderNo}`} />,
    className: "w-9 pr-0",
  },
  {
    header: "PO / order",
    cell: (l) => (
      <span data-whole="">
        <OrderRef customerPo={l.customerPo} orderNo={l.orderNo} lineNo={l.lineNo} link />
      </span>
    ),
    sort: (l) => l.customerPo || String(l.orderNo),
    csv: [
      { header: "Customer PO", value: (l) => l.customerPo },
      { header: "Order", value: (l) => l.orderNo },
      { header: "Line", value: (l) => l.lineNo },
    ],
  },
  {
    header: "Customer",
    cell: (l) => <CustomerLink code={l.customerCode} />,
    sort: (l) => l.customerCode,
  },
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
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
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
  {
    header: "Value",
    priority: 2,
    cell: (l) => formatMoneyIn(l.lineValue, l.currencyCode),
    numeric: true,
    // In Canadian dollars, so that US$ lines fall where they belong.
    sort: (l) => (l.lineValue === null ? null : l.lineValue * (l.exchangeRate ?? 1)),
    csv: [
      { header: "Value", value: (l) => l.lineValue },
      { header: "Currency", value: (l) => l.currencyCode },
    ],
  },
  { header: "Due", cell: (l) => date(l.nextDueOn), sort: (l) => l.nextDueOn },
  {
    header: "Job",
    priority: 1,
    cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—"),
    sort: (l) => l.worksOrderNo,
  },
  {
    header: "Status",
    cell: (l) => <StatusBadge kind="order" status={l.status} />,
    sort: (l) => l.status,
    csv: (l) => statusText(l.status, "order"),
  },
];

/** Without `prices.view` the server sends no line values. */
const columnsWithoutPrices = columns.filter((c) => c.header !== "Value");

function OrderLinesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const prices = useAccess().can("prices.view");
  const starred = useStarred();
  const outstandingOnly = search.outstanding ?? true;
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
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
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
                  columns={prices ? columns : columnsWithoutPrices}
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
