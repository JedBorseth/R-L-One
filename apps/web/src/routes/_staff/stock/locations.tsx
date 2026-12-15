import type { Code, LocationStockLine } from "@rl-one/domain";
import { stockClasses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { accountCode, CustomerCodeFilter, LocationFilter } from "@/components/report/stock-filters";
import { label, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 500;

const locationSearch = searchParams({
  stock: literal(stockClasses),
  location: string,
  customer: string,
  q: string,
});

export const Route = createFileRoute("/_staff/stock/locations")({
  validateSearch: locationSearch,
  component: LocationStockPage,
});

const columns: ReadonlyArray<Column<LocationStockLine>> = [
  { header: "Part", cell: (l) => <PartLink partId={l.partId}>{l.partNo}</PartLink> },
  {
    header: "Description",
    cell: (l) => (
      <span className="block max-w-xs truncate" title={l.description}>
        {text(l.description)}
      </span>
    ),
  },
  { header: "Kind", cell: (l) => label(l.kind) },
  {
    header: "Customer",
    cell: (l) => (l.customerCode ? <CustomerLink code={l.customerCode} /> : "—"),
  },
  {
    header: "Location",
    cell: (l) => (
      <Link
        to="/stock/pallets"
        search={{ part: l.partId, location: l.locationCode }}
        className="text-primary underline-offset-4 hover:underline"
      >
        {l.locationCode}
      </Link>
    ),
  },
  { header: "Pallets", cell: (l) => qty(l.pallets), numeric: true },
  { header: "Physical", cell: (l) => qty(l.physical), numeric: true },
  { header: "Allocated", cell: (l) => qty(l.allocated), numeric: true },
  { header: "Free", cell: (l) => qty(l.free), numeric: true },
  { header: "Unit", cell: (l) => l.unitCode },
];

/** Location Stock (`PCKp046`): each part's stock summed per location, finished or material. */
function LocationStockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const customerCode = accountCode(search.customer);
  const atom = RlOneClient.query(
    "locationStock",
    {
      ...(search.stock ? { stockClass: search.stock } : {}),
      ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
      ...(customerCode ? { customerCode } : {}),
      ...(search.q ? { search: search.q } : {}),
      limit: LIMIT,
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <Page
      title="Location stock"
      description="Physical stock of each part at each location, allocated to jobs and free."
      actions={
        <Link
          to="/stock/pallets"
          className="text-primary text-sm underline-offset-4 hover:underline"
        >
          Every pallet
        </Link>
      }
    >
      <Section title="Stock by location">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Stock"
              value={search.stock}
              options={stockClasses}
              onChange={(stock) => setSearch({ stock })}
            />
            <LocationFilter
              value={search.location}
              onChange={(location) => setSearch({ location })}
            />
            <CustomerCodeFilter
              value={search.customer}
              onChange={(customer) => setSearch({ customer })}
            />
            <SearchFilter
              label="Part"
              placeholder="Part number or description"
              value={search.q ?? ""}
              onChange={(q) => setSearch({ q: q || undefined })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(lines) => (
              <DataTable
                rows={lines}
                columns={columns}
                rowKey={(l) => `${l.partId}:${l.locationCode}`}
                limit={LIMIT}
                empty="No stock matches."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
