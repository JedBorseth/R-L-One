import { type IsoDate, type StockMovement, StockMovementType } from "@rl-one/domain";
import { stockMovementTypes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { PeriodFilter } from "@/components/period-filter";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartFilter } from "@/components/stock/part-filter";
import { SheetPartLink } from "@/components/stock/sheet-part-link";
import { wide } from "@/components/tooling/columns";
import { useAccess } from "@/lib/access";
import { cents } from "@/lib/csv";
import { date, dateTime, label, money, price, qty, stockReference, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { boolean, day, literal, number, searchParams } from "@/lib/search-params";

const movementsSearch = searchParams({
  part: number,
  type: literal(stockMovementTypes),
  from: day,
  to: day,
  oldest: boolean,
});

export const Route = createFileRoute("/_staff/stock/movements")({
  validateSearch: movementsSearch,
  component: MovementsPage,
});

const movementValue = (m: StockMovement) =>
  m.unitCost === null ? null : m.quantityDelta * m.unitCost;

const columns: ReadonlyArray<Column<StockMovement>> = [
  column("Date", (m) => m.movedOn, date),
  column("Keyed", (m) => m.occurredAt, dateTime, { priority: 2 }),
  { header: "Part", cell: (m) => <SheetPartLink part={m} />, sort: (m) => m.partNo },
  column(
    "Pallet",
    (m) => m.palletId,
    (id) => <span className="font-mono">{id}</span>,
  ),
  column("Location", (m) => m.locationCode ?? ""),
  column("Type", (m) => label(m.type), oneLine),
  column("Unit cost", (m) => m.unitCost, price, { numeric: true, priority: 3 }),
  {
    header: "Reference",
    cell: (m) => <OneLine>{stockReference(m.reference)}</OneLine>,
    sort: (m) => m.reference,
    priority: 2,
  },
  column("Reason code", (m) => m.reasonCode, text, { priority: 3 }),
  wide("Reason", (m) => m.reasonText),
  column("By", (m) => m.createdByName, oneLine),
  // What the movement put on or took off the books: the total of a list of adjustments.
  column("Value", movementValue, money, { numeric: true, csv: (m) => cents(movementValue(m)) }),
  figures(
    "Adjustment",
    (m) => m.quantityDelta,
    (n) => (n > 0 ? `+${qty(n)}` : qty(n)),
  ),
  figures("Stock on hand", (m) => m.stockAfter, qty, { priority: "phone" }),
];

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost" && c.header !== "Value");

function MovementsPage() {
  const showCosts = useAccess().can("costs.view");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const list = pagedQuery(
    "pageStockMovements",
    {
      ...(search.part ? { partId: search.part } : {}),
      ...(search.type ? { type: search.type } : {}),
      ...(search.from ? { from: search.from as IsoDate } : {}),
      ...(search.to ? { to: search.to as IsoDate } : {}),
      ...(search.oldest ? { oldestFirst: true } : {}),
    },
    { rowKey: (m) => m.id },
  );

  const shown = (showCosts ? columns : columnsWithoutCosts).map((column) =>
    column.header === "Date"
      ? {
          ...column,
          serverSort: {
            sorted: search.oldest ? ("asc" as const) : ("desc" as const),
            onSort: () => setSearch({ oldest: search.oldest ? undefined : true }),
          },
        }
      : column,
  );

  return (
    <Page
      title="Inventory audit"
      description="Every stock movement, newest first: goods in, production, shipping, issues, adjustments, warehouse use and transfers. This screen only shows them: to correct a quantity, use Adjust stock."
      actions={<AdjustStockAction />}
    >
      <Section title="Movements">
        <div className="space-y-4">
          <FilterBar>
            <SelectFilter
              label="Type"
              value={search.type}
              options={StockMovementType.literals}
              onChange={(type) => setSearch({ type })}
            />
            <DateFilter label="From" value={search.from} onChange={(from) => setSearch({ from })} />
            <DateFilter label="To" value={search.to} onChange={(to) => setSearch({ to })} />
            <PeriodFilter
              from={search.from}
              to={search.to}
              onChange={setSearch}
              onClear={() => setSearch({ from: undefined, to: undefined })}
            />
            <PartFilter value={search.part} onChange={(part) => setSearch({ part })} />
          </FilterBar>
          <PagedView query={list} noun="movements">
            {(rows) => (
              <DataTable
                rows={rows}
                exportAs="stock-movements"
                columns={shown}
                rowKey={(m) => m.id}
                empty="No movements match."
              />
            )}
          </PagedView>
        </div>
      </Section>
    </Page>
  );
}
