import { DespatchStatus, type DespatchSummary, type IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, DespatchLink, InvoiceLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { date, money, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const DespatchesSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  status: Schema.optional(DespatchStatus),
  order: Schema.optional(Schema.Number),
  from: Schema.optional(Schema.String),
  to: Schema.optional(Schema.String),
});

export const Route = createFileRoute("/_staff/despatches/")({
  validateSearch: Schema.toStandardSchemaV1(DespatchesSearch),
  component: DespatchesPage,
});

const columns: ReadonlyArray<Column<DespatchSummary>> = [
  { header: "Note", cell: (d) => <DespatchLink despatchNo={d.despatchNo} /> },
  { header: "Date", cell: (d) => date(d.despatchDate) },
  {
    header: "Customer",
    cell: (d) => (
      <span className="flex flex-col">
        <CustomerLink code={d.customerCode} />
        <span className="text-muted-foreground text-xs">{d.customerName}</span>
      </span>
    ),
  },
  { header: "Lines", cell: (d) => d.lineCount, numeric: true },
  { header: "Quantity", cell: (d) => qty(d.totalQuantity), numeric: true },
  { header: "Haulier", cell: (d) => text(d.haulier) },
  {
    header: "Invoice",
    cell: (d) =>
      d.invoiceNo ? (
        <span className="flex items-center gap-1">
          <InvoiceLink invoiceNo={d.invoiceNo} />
          {d.invoiceStatus && <StatusBadge status={d.invoiceStatus} />}
        </span>
      ) : (
        "—"
      ),
  },
  { header: "Invoice total", cell: (d) => money(d.invoiceTotal), numeric: true },
  { header: "Status", cell: (d) => <StatusBadge status={d.status} /> },
];

function DespatchesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listDespatches", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.status ? { status: search.status } : {}),
    ...(search.order ? { orderNo: search.order } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page title="Despatch notes" description="Despatch History (SOPe018), newest first.">
      <Section title="Despatches">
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
              label="Status"
              value={search.status}
              options={DespatchStatus.literals}
              onChange={(status) => setSearch({ status })}
            />
            <SearchFilter
              label="Sales order"
              placeholder="Order number"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.order ? String(search.order) : ""}
              onChange={(order) => {
                const n = Number(order);
                setSearch({ order: Number.isInteger(n) && n > 0 ? n : undefined });
              }}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(d) => d.despatchNo}
                limit={LIMIT}
                empty="No despatches match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
