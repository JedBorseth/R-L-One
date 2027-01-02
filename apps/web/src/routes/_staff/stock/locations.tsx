import { useAtomValue } from "@effect/atom-react";
import type { Code, LocatedStockLine, LocationStockLine } from "@rl-one/domain";
import { stockClasses } from "@rl-one/domain/literals";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { customerColumn } from "@/components/account-column";
import { CustomerFilter } from "@/components/account-filter";
import { type Column, DataTable } from "@/components/data-table";
import { ListHead } from "@/components/data-table/frozen";
import { FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { fillColumn, OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { ListReportBar } from "@/components/report/list-report-bar";
import type { ReportColumn } from "@/components/report/report";
import { accountCode, LocationFilter } from "@/components/report/stock-filters";
import { column, figures } from "@/components/setup/setup-parts";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { FinishedStockTabs } from "@/components/stock/finished-stock-tabs";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { Badge } from "@/components/ui/badge";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { formatDate, label, qty, text } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { literal, searchParams, string } from "@/lib/search-params";
import { countWord, describePart, describePartNo } from "@/lib/units";
import { stockKey, warehouseCodesAtom } from "@/rpc/stock";

/** `part`: each part's total at each location (PCKp046). `bin`: warehouse, bin, part (PCKp078). */
const views = ["part", "bin"] as const;
type View = (typeof views)[number];
const viewLabels: Record<View, string> = { part: "By part", bin: "By warehouse bin" };

const locationSearch = searchParams({
  view: literal(views),
  stock: literal(stockClasses),
  warehouse: string,
  location: string,
  customer: string,
  q: string,
});

export const Route = createFileRoute("/_staff/stock/locations")({
  validateSearch: locationSearch,
  component: StockByLocationPage,
});

/** The location, linking to its pallets of the part. */
const locationCell = (l: { readonly partId: number; readonly locationCode: string }) => (
  <Link
    to="/stock/pallets"
    search={{ part: l.partId, location: l.locationCode }}
    className="text-primary font-mono underline-offset-4 hover:underline"
  >
    {l.locationCode}
  </Link>
);

/** Columns both views have: what the stock is, then how much. */
const partColumns: ReadonlyArray<Column<LocationStockLine | LocatedStockLine>> = [
  { header: "Part", cell: (l) => <SheetPartLink part={l} />, sort: (l) => l.partNo },
  {
    header: "Description",
    cell: (l) => <OneLine fill>{describePartNo(l.description)}</OneLine>,
    sort: (l) => l.description,
    className: fillColumn,
  },
  column("Kind", (l) => label(l.kind), text, { priority: 3 }),
  customerColumn,
];
const stockColumns: ReadonlyArray<Column<LocationStockLine | LocatedStockLine>> = [
  figures("Pallets", (l) => l.pallets, qty, { priority: "phone" }),
  figures("Physical", (l) => l.physical),
  figures("Allocated", (l) => l.allocated),
  figures("Free", (l) => l.free),
  { header: "Unit", priority: 3, cell: (l) => countWord(l.unitCode), sort: (l) => l.unitCode },
];

const byPartColumns: ReadonlyArray<Column<LocationStockLine>> = [
  ...partColumns,
  { header: "Location", cell: locationCell, sort: (l) => l.locationCode },
  ...stockColumns,
];

const byBinColumns: ReadonlyArray<Column<LocatedStockLine>> = [
  column("Warehouse", (l) => l.warehouseCode, text, { priority: 0 }),
  {
    header: "Location",
    cell: (l) => (
      <span className="flex items-center gap-2">
        {locationCell(l)}
        {l.locationCustomerCode !== null && (
          <Badge variant="secondary">At customer {l.locationCustomerCode}</Badge>
        )}
      </span>
    ),
    sort: (l) => l.locationCode,
  },
  ...partColumns,
  ...stockColumns,
  column("Oldest pallet", (l) => l.oldestPalletAt, formatDate, { priority: 1 }),
];

/** A quantity on paper: right-aligned, with commas. The CSV has the plain number. */
const figure = { numeric: true, format: qty } as const;

/**
 * Each view as a CSV: the columns on screen, as plain values. On paper board reads as its grade
 * and size (`cell`); the file keeps its part number.
 */
const partCsv: ReadonlyArray<ReportColumn<LocationStockLine | LocatedStockLine>> = [
  { header: "Part", value: (l) => l.partNo, cell: describePart },
  {
    header: "Description",
    value: (l) => l.description,
    cell: (l) => describePartNo(l.description),
  },
  { header: "Kind", value: (l) => label(l.kind) },
  { header: "Customer code", value: (l) => l.customerCode },
  { header: "Customer", value: (l) => l.customerName },
];
const stockCsv: ReadonlyArray<ReportColumn<LocationStockLine | LocatedStockLine>> = [
  { header: "Pallets", value: (l) => l.pallets, ...figure },
  { header: "Physical", value: (l) => l.physical, ...figure },
  { header: "Allocated", value: (l) => l.allocated, ...figure },
  { header: "Free", value: (l) => l.free, ...figure },
  { header: "Unit", value: (l) => countWord(l.unitCode) },
];

const byPartCsv: ReadonlyArray<ReportColumn<LocationStockLine>> = [
  ...partCsv,
  { header: "Location", value: (l) => l.locationCode },
  ...stockCsv,
];

/** "At customer" is the badge beside the location. */
const byBinCsv: ReadonlyArray<ReportColumn<LocatedStockLine>> = [
  { header: "Warehouse", value: (l) => l.warehouseCode },
  { header: "Location", value: (l) => l.locationCode },
  { header: "At customer", value: (l) => l.locationCustomerCode },
  ...partCsv,
  ...stockCsv,
  { header: "Oldest pallet", value: (l) => l.oldestPalletAt.toISOString().slice(0, 10) },
];

const byPartKey = (l: LocationStockLine) => `${l.partId}:${l.locationCode}`;
const byBinKey = (l: LocatedStockLine) => `${l.warehouseCode}:${l.locationCode}:${l.partId}`;

/**
 * Stock by location: where stock is, summed from its pallets. One screen for OrderlineBOX's
 * Location Stock (`PCKp046`, the By part view) and Located Stock (`PCKp078`, the By warehouse
 * bin view), which staff could not tell apart (docs/departures.md, "One stock by
 * location screen"). Both views list every row, a page at a time, download as CSV and print
 * (the old reports' CSV and PDF).
 */
function StockByLocationPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
  const view: View = search.view ?? "part";

  return (
    <Page
      tabs={<FinishedStockTabs current="locations" />}
      title="Inventory by location"
      description="Where stock is, added up from its pallets. By part lists each part's stock at each location; By warehouse bin goes warehouse, then bin, then part, with the oldest pallet in each bin."
      actions={
        <div className="flex flex-wrap items-center gap-2 print:hidden">
          <AdjustStockAction />
        </div>
      }
    >
      <Section
        title={viewLabels[view]}
        actions={
          <ToggleGroup
            type="single"
            variant="outline"
            aria-label="View"
            className="print:hidden"
            value={view}
            onValueChange={(next) =>
              next && setSearch({ view: next === "part" ? undefined : (next as View) })
            }
          >
            {views.map((v) => (
              <ToggleGroupItem key={v} value={v}>
                {viewLabels[v]}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
      >
        <div className="space-y-4">
          {/* The filters do not print: the line over the table says what was asked for. */}
          <ListHead className="print:hidden">
            <FilterBar>
              <SelectFilter
                label="Stock"
                value={search.stock}
                options={stockClasses}
                onChange={(stock) => setSearch({ stock })}
              />
              {view === "bin" && (
                <WarehouseFilter
                  value={search.warehouse}
                  onChange={(warehouse) => setSearch({ warehouse })}
                />
              )}
              <LocationFilter
                value={search.location}
                onChange={(location) => setSearch({ location })}
              />
              <CustomerFilter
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
          </ListHead>
          {view === "bin" ? <ByBin search={search} /> : <ByPart search={search} />}
        </div>
      </Section>
    </Page>
  );
}

type Search = ReturnType<typeof Route.useSearch>;

/** The filters both views take. */
const commonQuery = (search: Search) => {
  const customerCode = accountCode(search.customer);
  return {
    ...(search.stock ? { stockClass: search.stock } : {}),
    ...(search.location ? { locationCode: search.location as typeof Code.Type } : {}),
    ...(customerCode ? { customerCode } : {}),
    ...(search.q ? { search: search.q } : {}),
  };
};

/** What the report was run for: printed over the table, where the filters do not print. */
const criteriaOf = (view: View, search: Search): ReadonlyArray<string> => {
  const customerCode = accountCode(search.customer);
  return [
    viewLabels[view],
    search.stock && `${label(search.stock)} stock`,
    view === "bin" && search.warehouse && `Warehouse ${search.warehouse}`,
    search.location && `Location ${search.location}`,
    customerCode && `Customer ${customerCode}`,
    search.q && `Part "${search.q}"`,
  ].filter((words) => typeof words === "string");
};

function ByPart({ search }: { readonly search: Search }) {
  // Every row that matches, a page at a time: the list has no cap.
  const atom = wholeListAtom("pageLocationStock", commonQuery(search), {
    reactivityKeys: [stockKey],
    rowKey: byPartKey,
  });
  return (
    <Lines
      atom={atom}
      name="inventory-by-location"
      criteria={criteriaOf("part", search)}
      csv={byPartCsv}
      columns={byPartColumns}
      rowKey={byPartKey}
    />
  );
}

function ByBin({ search }: { readonly search: Search }) {
  const atom = wholeListAtom(
    "pageLocatedStock",
    {
      ...commonQuery(search),
      ...(search.warehouse ? { warehouseCode: search.warehouse as typeof Code.Type } : {}),
    },
    { reactivityKeys: [stockKey], rowKey: byBinKey },
  );
  return (
    <Lines
      atom={atom}
      name="inventory-by-warehouse-bin"
      criteria={criteriaOf("bin", search)}
      csv={byBinCsv}
      columns={byBinColumns}
      rowKey={byBinKey}
    />
  );
}

function Lines<T, E>({
  atom,
  columns,
  csv,
  ...report
}: {
  readonly atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T>, E>>;
  readonly name: string;
  readonly criteria: ReadonlyArray<string>;
  readonly csv: ReadonlyArray<ReportColumn<T>>;
  readonly columns: ReadonlyArray<Column<T>>;
  readonly rowKey: (line: T) => string;
}) {
  return (
    <QueryView atom={atom}>
      {(lines) => (
        <div className="space-y-3">
          <ListReportBar
            atom={atom}
            title="Inventory by location"
            rows={lines}
            columns={csv}
            {...report}
          />
          <DataTable
            rows={lines}
            columns={columns}
            rowKey={report.rowKey}
            empty="No stock matches."
          />
        </div>
      )}
    </QueryView>
  );
}

interface WarehouseFilterProps {
  readonly value: string | undefined;
  readonly onChange: (value: string | undefined) => void;
}

function WarehouseFilter(props: WarehouseFilterProps) {
  const { value } = props;
  return (
    <ClientOnly
      fallback={<SelectFilter label="Warehouse" options={value ? [value] : []} {...props} />}
    >
      <LoadedWarehouseFilter {...props} />
    </ClientOnly>
  );
}

function LoadedWarehouseFilter(props: WarehouseFilterProps) {
  const codes = AsyncResult.getOrElse(useAtomValue(warehouseCodesAtom), () => []);
  const options = codes.map(
    (c) => [c.code, c.description ? `${c.code} · ${c.description}` : c.code] as const,
  );
  return <SelectFilter label="Warehouse" options={options} {...props} />;
}
