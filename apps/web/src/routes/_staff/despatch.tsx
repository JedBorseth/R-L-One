import type { DespatchableLine, IsoDate } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, DateFilter, FilterBar, SearchFilter } from "@/components/filters";
import { CustomerLink, JobLink, OrderLink, PartLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { date, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

const DespatchSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  dueTo: Schema.optional(Schema.String),
  all: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/despatch")({
  validateSearch: Schema.toStandardSchemaV1(DespatchSearch),
  component: DespatchPage,
});

const columns: ReadonlyArray<Column<DespatchableLine>> = [
  {
    header: "Order / line",
    cell: (l) => <OrderLink orderNo={l.orderNo}>{`${l.orderNo}/${l.lineNo}`}</OrderLink>,
  },
  {
    header: "Customer",
    cell: (l) => (
      <span className="flex flex-col">
        <CustomerLink code={l.customerCode} />
        <span className="text-muted-foreground text-xs">{l.customerName}</span>
      </span>
    ),
  },
  { header: "Customer PO", cell: (l) => text(l.customerPo) },
  { header: "Part", cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink> },
  { header: "Description", cell: (l) => text(l.description), className: "max-w-xs truncate" },
  { header: "Due", cell: (l) => date(l.dueOn) },
  { header: "Ordered", cell: (l) => qty(l.quantity), numeric: true },
  { header: "Despatched", cell: (l) => qty(l.despatchedQty), numeric: true },
  { header: "Outstanding", cell: (l) => qty(l.outstanding), numeric: true },
  { header: "Job", cell: (l) => (l.worksOrderNo ? <JobLink woNo={l.worksOrderNo} /> : "—") },
  { header: "Job stock", cell: (l) => qty(l.allocatedStock), numeric: true },
  { header: "Free stock", cell: (l) => qty(l.freeStock), numeric: true },
];

function DespatchPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listDespatchableLines", {
    ...(search.customer ? { customerCode: search.customer.toUpperCase() } : {}),
    ...(search.dueTo ? { dueTo: search.dueTo as IsoDate } : {}),
    ...(search.all ? { includeWithoutStock: true } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Delivery requirements"
      description="Delivery Requirements (SOPe017): open order lines with the stock that could ship against them."
    >
      <Section title="Open lines">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Customer"
              placeholder="Account code"
              className="grid w-full gap-1.5 sm:w-36"
              value={search.customer ?? ""}
              onChange={(customer) => setSearch({ customer: customer || undefined })}
            />
            <DateFilter
              label="Due on or before"
              value={search.dueTo}
              onChange={(dueTo) => setSearch({ dueTo })}
            />
            <CheckboxFilter
              label="Include lines without stock"
              checked={search.all ?? false}
              onChange={(all) => setSearch({ all: all || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={columns}
                rowKey={(l) => l.salesOrderLineId}
                limit={LIMIT}
                empty="Nothing ready to despatch."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <ReadOnlyNote>
        View only for now: shipping a despatch note (which also raises its invoice) is done through
        the backend (createDespatch); the despatch form comes next.
      </ReadOnlyNote>
    </Page>
  );
}
