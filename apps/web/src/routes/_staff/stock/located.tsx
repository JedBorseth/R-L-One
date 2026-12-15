import { useAtomValue } from "@effect/atom-react";
import type { Code, LocatedStockLine } from "@rl-one/domain";
import { stockClasses } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { CustomerLink, PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { LocationFilter } from "@/components/report/stock-filters";
import { Badge } from "@/components/ui/badge";
import { formatDate, label, qty, text } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { stockKey, warehouseCodesAtom } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 500;

const locatedSearch = searchParams({
  stock: literal(stockClasses),
  warehouse: string,
  location: string,
});

export const Route = createFileRoute("/_staff/stock/located")({
  validateSearch: locatedSearch,
  component: LocatedStockPage,
});

const columns: ReadonlyArray<Column<LocatedStockLine>> = [
  { header: "Warehouse", cell: (l) => l.warehouseCode ?? "—" },
  {
    header: "Location",
    cell: (l) => (
      <span className="flex items-center gap-2">
        <Link
          to="/stock/pallets"
          search={{ part: l.partId, location: l.locationCode }}
          className="text-primary font-mono underline-offset-4 hover:underline"
        >
          {l.locationCode}
        </Link>
        {l.locationCustomerCode !== null && (
          <Badge variant="secondary">At customer {l.locationCustomerCode}</Badge>
        )}
      </span>
    ),
  },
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
  { header: "Pallets", cell: (l) => qty(l.pallets), numeric: true },
  { header: "Physical", cell: (l) => qty(l.physical), numeric: true },
  { header: "Allocated", cell: (l) => qty(l.allocated), numeric: true },
  { header: "Free", cell: (l) => qty(l.free), numeric: true },
  { header: "Unit", cell: (l) => l.unitCode },
  { header: "Oldest pallet", cell: (l) => formatDate(l.oldestPalletAt) },
];

/** Located Stock (`PCKp078`): stock per warehouse and location bin, finished or material. */
function LocatedStockPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query(
    "locatedStock",
    {
      ...(search.stock ? { stockClass: search.stock } : {}),
      ...(search.warehouse ? { warehouseCode: search.warehouse as typeof Code.Type } : {}),
      ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
      limit: LIMIT,
    },
    { reactivityKeys: [stockKey] },
  );

  return (
    <Page
      title="Located stock"
      description="Stock in each warehouse bin: warehouse, then location, then part. Locations at a customer's own site are marked."
      actions={
        <Link
          to="/stock/customer-locations"
          className="text-primary text-sm underline-offset-4 hover:underline"
        >
          Customer location stock
        </Link>
      }
    >
      <Section title="Stock by bin">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Stock"
              value={search.stock}
              options={stockClasses}
              onChange={(stock) => setSearch({ stock })}
            />
            <WarehouseFilter
              value={search.warehouse}
              onChange={(warehouse) => setSearch({ warehouse })}
            />
            <LocationFilter
              value={search.location}
              onChange={(location) => setSearch({ location })}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(lines) => (
              <DataTable
                rows={lines}
                columns={columns}
                rowKey={(l) => `${l.warehouseCode}:${l.locationCode}:${l.partId}`}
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

function WarehouseFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const fallback = (
    <SelectFilter
      label="Warehouse"
      value={value}
      options={value ? [value] : []}
      onChange={onChange}
    />
  );
  return (
    <ClientOnly fallback={fallback}>
      <LoadedWarehouseFilter value={value} onChange={onChange} />
    </ClientOnly>
  );
}

function LoadedWarehouseFilter({
  value,
  onChange,
}: {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}) {
  const codes = AsyncResult.getOrElse(useAtomValue(warehouseCodesAtom), () => []);
  const options = codes.map(
    (c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const,
  );
  return <SelectFilter label="Warehouse" value={value} options={options} onChange={onChange} />;
}
