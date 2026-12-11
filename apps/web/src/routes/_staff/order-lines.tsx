import { type IsoDate, type SalesOrderLine, SalesOrderStatus } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import {
  CheckboxFilter,
  DateFilter,
  FilterBar,
  SearchFilter,
  SelectFilter,
} from "@/components/filters";
import { CustomerLink, JobLink, OrderLink, PartLink, SpecLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const OrderLinesSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  /** Outstanding only is the default; `false` lists every line. */
  outstanding: Schema.optional(Schema.Boolean),
  status: Schema.optional(SalesOrderStatus),
  dueFrom: Schema.optional(Schema.String),
  dueTo: Schema.optional(Schema.String),
  orderedFrom: Schema.optional(Schema.String),
  orderedTo: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/order-lines")({
  validateSearch: Schema.toStandardSchemaV1(OrderLinesSearch),
  component: OrderLinesPage,
});

const columns: ReadonlyArray<Column<SalesOrderLine>> = [
  {
    header: "Order / line",
    cell: (l) => (
      <OrderLink orderNo={l.orderNo}>
        {l.orderNo}/{l.lineNo}
      </OrderLink>
    ),
  },
  { header: "Customer", cell: (l) => <CustomerLink code={l.customerCode} /> },
  { header: "Part", cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink> },
  {
    header: "Spec",
    cell: (l) => (l.specNo != null ? <SpecLink specNo={l.specNo} versionNo={l.versionNo} /> : "—"),
  },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Qty", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Despatched", cell: (l) => qty(l.despatchedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstandingQty), numeric: true },
  { header: "Value", cell: (l) => money(l.lineValue), numeric: true },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Status", cell: (l) => <StatusBadge status={l.status} /> },
];

function OrderLinesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const outstandingOnly = search.outstanding ?? true;
  const atom = RlOneClient.query("listOrderLines", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(outstandingOnly ? { outstandingOnly: true } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.dueFrom ? { dueFrom: search.dueFrom as IsoDate } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(search.orderedFrom ? { orderedFrom: search.orderedFrom as IsoDate } : {}),
    ...(search.orderedTo ? { orderedTo: search.orderedTo as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Order lines"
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
            <CheckboxFilter
              label="Outstanding only"
              checked={outstandingOnly}
              onChange={(checked) => setSearch({ outstanding: checked ? undefined : false })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(l) => l.id}
                limit={LIMIT}
                empty="No order lines match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
