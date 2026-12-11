import type { CustomerPrice, CustomerPriceChange } from "@rl-one/domain";
import { createFileRoute } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar, SearchFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import { Page, ReadOnlyNote, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { dateTime, price, qty, text } from "@/lib/format";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;
const HISTORY_LIMIT = 50;

const PricesSearch = Schema.Struct({
  customer: Schema.optional(Schema.String),
  inactive: Schema.optional(Schema.Boolean),
});

export const Route = createFileRoute("/_staff/prices")({
  validateSearch: Schema.toStandardSchemaV1(PricesSearch),
  component: PricesPage,
});

const priceColumns: ReadonlyArray<Column<CustomerPrice>> = [
  { header: "Customer", cell: (p) => <CustomerLink code={p.customerCode} /> },
  { header: "Part", cell: (p) => <PartLink partId={p.partId}>{p.partNo}</PartLink> },
  { header: "Customer part", cell: (p) => text(p.customerPartNo) },
  { header: "Description", cell: (p) => text(p.description), className: "max-w-xs truncate" },
  { header: "Currency", cell: (p) => p.currencyCode },
  {
    header: "Bands",
    cell: (p) =>
      p.bands.length
        ? p.bands.map((b) => `from ${qty(b.fromQty)}: ${price(b.priceEach)}`).join(" · ")
        : "—",
    className: "whitespace-normal",
  },
  { header: "Live", cell: (p) => <StatusBadge status={p.live ? "live" : "inactive"} /> },
];

const historyColumns: ReadonlyArray<Column<CustomerPriceChange>> = [
  { header: "Changed", cell: (c) => dateTime(c.changedAt) },
  { header: "Customer", cell: (c) => <CustomerLink code={c.customerCode} /> },
  { header: "Part", cell: (c) => c.partNo },
  { header: "Customer part", cell: (c) => text(c.customerPartNo) },
  { header: "From qty", cell: (c) => qty(c.fromQty), numeric: true },
  { header: "Old price", cell: (c) => price(c.oldPrice), numeric: true },
  { header: "New price", cell: (c) => price(c.newPrice), numeric: true },
  { header: "Reason", cell: (c) => text(c.reason), className: "max-w-xs whitespace-normal" },
];

function PricesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const customer = search.customer ? { customerCode: search.customer.toUpperCase() } : {};
  const pricesAtom = RlOneClient.query("listCustomerPrices", {
    ...customer,
    ...(search.inactive ? { includeInactive: true } : {}),
    limit: LIMIT,
  });
  const historyAtom = RlOneClient.query("listCustomerPriceHistory", {
    ...customer,
    limit: HISTORY_LIMIT,
  });

  return (
    <Page
      title="Customer prices"
      description="Price bands per customer part (Stock Product Prices), with a reasoned history."
    >
      <Section title="Price lists">
        <div className="space-y-4">
          <FilterBar>
            <SearchFilter
              label="Customer code"
              className="grid w-full gap-1.5 sm:w-40"
              value={search.customer ?? ""}
              onChange={(value) => setSearch({ customer: value || undefined })}
            />
            <CheckboxFilter
              label="Include inactive"
              checked={search.inactive ?? false}
              onChange={(inactive) => setSearch({ inactive: inactive || undefined })}
            />
          </FilterBar>
          <QueryView atom={pricesAtom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={priceColumns}
                rowKey={(p) => p.id}
                limit={LIMIT}
                empty="No customer prices."
              />
            )}
          </QueryView>
        </div>
      </Section>
      <Section title="Recent price changes">
        <QueryView atom={historyAtom}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={historyColumns}
              rowKey={(c) => c.id}
              limit={HISTORY_LIMIT}
              empty="No price changes."
            />
          )}
        </QueryView>
      </Section>
      <ReadOnlyNote />
    </Page>
  );
}
