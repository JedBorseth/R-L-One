import { InvoiceStatus, type InvoiceSummary, InvoiceType, type IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink, OrderLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, label, money } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const InvoicesSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  type: Schema.optional(InvoiceType),
  status: Schema.optional(InvoiceStatus),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/invoices/")({
  validateSearch: Schema.toStandardSchemaV1(InvoicesSearch),
  component: InvoicesPage,
});

const columns: ReadonlyArray<Column<InvoiceSummary>> = [
  { header: "Number", cell: (i) => <InvoiceLink invoiceNo={i.invoiceNo} /> },
  { header: "Type", cell: (i) => label(i.type) },
  { header: "Date", cell: (i) => date(i.invoiceDate) },
  {
    header: "Customer",
    cell: (i) => (
      <span className="flex flex-col">
        <CustomerLink code={i.customerCode} />
        <span className="text-muted-foreground text-xs">{i.customerName}</span>
      </span>
    ),
  },
  {
    header: "Despatch",
    cell: (i) => (i.despatchNo ? <DespatchLink despatchNo={i.despatchNo} /> : "—"),
  },
  {
    header: "Order",
    cell: (i) => (i.salesOrderNo ? <OrderLink orderNo={i.salesOrderNo} /> : "—"),
  },
  {
    header: "Credits",
    cell: (i) => (i.creditedInvoiceNo ? <InvoiceLink invoiceNo={i.creditedInvoiceNo} /> : "—"),
  },
  { header: "Goods", cell: (i) => money(i.goodsTotal), numeric: true },
  { header: "Tax", cell: (i) => money(i.taxTotal), numeric: true },
  { header: "Total", cell: (i) => money(i.total), numeric: true },
  { header: "Currency", cell: (i) => i.currencyCode },
  { header: "Status", cell: (i) => <StatusBadge status={i.status} /> },
];

function InvoicesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listInvoices", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Invoices and credits"
      description='Invoices, manual invoices and credit notes (SOPe002). "Invoices not updated" (PCKe013) is status Issued: sent to the customer but not yet posted to accounting.'
    >
      <Section title="Invoices">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Customer"
              placeholder="Account code"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <SelectFilter
              label="Type"
              value={search.type}
              options={InvoiceType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <SelectFilter
              label="Status"
              value={search.status}
              options={InvoiceStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(i) => i.invoiceNo}
                limit={LIMIT}
                empty="No invoices match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
