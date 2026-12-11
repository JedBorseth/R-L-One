import { type IsoDate, SalesOrderStatus, type SalesOrderSummary } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, OrderLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, money, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const OrdersSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  status: Schema.optional(SalesOrderStatus),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/orders/")({
  validateSearch: Schema.toStandardSchemaV1(OrdersSearch),
  component: OrdersPage,
});

const columns: ReadonlyArray<Column<SalesOrderSummary>> = [
  { header: "Order", cell: (o) => <OrderLink orderNo={o.orderNo} /> },
  {
    header: "Customer",
    cell: (o) => (
      <span className="flex flex-col">
        <CustomerLink code={o.customerCode} />
        <span className="text-muted-foreground text-xs">{o.customerName}</span>
      </span>
    ),
  },
  { header: "Date", cell: (o) => date(o.orderDate) },
  { header: "Customer PO", cell: (o) => text(o.customerPo) },
  { header: "Lines", cell: (o) => o.lineCount, numeric: true },
  { header: "Value", cell: (o) => money(o.orderValue), numeric: true },
  { header: "Outstanding", cell: (o) => money(o.outstandingValue), numeric: true },
  { header: "Next due", cell: (o) => date(o.nextDueOn) },
  { header: "Status", cell: (o) => <StatusBadge status={o.status} /> },
];

function OrdersPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listSalesOrders", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.from ? { fromDate: search.from as IsoDate } : {}),
    ...(search.to ? { toDate: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Sales orders"
      description="Orders by customer, status and date (Sales Order, Orders by Customer)."
    >
      <Section title="Orders">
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
              label="Ordered from"
              value={search.from}
              onChange={(from) => setSearch({ from })}
            />
            <DateFilter label="Ordered to" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(o) => o.orderNo}
                limit={LIMIT}
                empty="No orders match."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
