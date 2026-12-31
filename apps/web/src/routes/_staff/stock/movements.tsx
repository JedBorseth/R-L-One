import { type IsoDate, type StockMovement, StockMovementType } from "@rl-one/domain";
import { stockMovementTypes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { PagedView } from "@/components/paged-view";
import { AdjustStockAction } from "@/components/stock/adjust-stock-action";
import { PartFilter } from "@/components/stock/part-filter";
import { useAccess } from "@/lib/access";
import { date, dateTime, label, price, qty, stockReference, text } from "@/lib/format";
import { pagedQuery } from "@/lib/paged-list";
import { literal, number, searchParams, string } from "@/lib/search-params";

const movementsSearch = searchParams({
  part: number,
  type: literal(stockMovementTypes),
  from: string,
  to: string,
});

export const Route = createFileRoute("/_staff/stock/movements")({
  validateSearch: movementsSearch,
  component: MovementsPage,
});

const columns: ReadonlyArray<Column<StockMovement>> = [
  { header: "Date", cell: (m) => date(m.movedOn), sort: (m) => m.movedOn },
  {
    header: "Keyed",
    priority: 2,
    cell: (m) => dateTime(m.occurredAt),
    sort: (m) => m.occurredAt.toISOString(),
  },
  {
    header: "Part",
    cell: (m) => (
      <OneLine text={m.partNo}>
        <PartLink partId={m.partId}>{m.partNo}</PartLink>
      </OneLine>
    ),
    sort: (m) => m.partNo,
  },
  {
    header: "Pallet",
    priority: 3,
    cell: (m) => <span className="font-mono">{m.palletId}</span>,
    sort: (m) => m.palletId,
  },
  { header: "Type", cell: (m) => <OneLine>{label(m.type)}</OneLine>, sort: (m) => label(m.type) },
  {
    header: "Unit cost",
    priority: 3,
    cell: (m) => price(m.unitCost),
    numeric: true,
    sort: (m) => m.unitCost,
  },
  {
    header: "Reference",
    cell: (m) => <OneLine>{stockReference(m.reference)}</OneLine>,
    sort: (m) => m.reference,
    priority: 2,
  },
  {
    header: "Reason code",
    cell: (m) => text(m.reasonCode),
    sort: (m) => m.reasonCode,
    priority: 3,
  },
  {
    header: "Reason",
    cell: (m) => <OneLine fill>{m.reasonText}</OneLine>,
    sort: (m) => m.reasonText,
    className: "w-full",
  },
  {
    header: "By",
    priority: 2,
    cell: (m) => <OneLine>{m.createdByName}</OneLine>,
    sort: (m) => m.createdByName,
  },
  {
    header: "Adjustment",
    cell: (m) => (m.quantityDelta > 0 ? `+${qty(m.quantityDelta)}` : qty(m.quantityDelta)),
    numeric: true,
    sort: (m) => m.quantityDelta,
  },
  {
    header: "Stock on hand",
    cell: (m) => qty(m.stockAfter),
    numeric: true,
    sort: (m) => m.stockAfter,
  },
];

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost");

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
    },
    { rowKey: (m) => m.id },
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
            <PartFilter value={search.part} onChange={(part) => setSearch({ part })} />
          </FilterBar>
          <PagedView query={list} noun="movements">
            {(rows) => (
              <DataTable
                rows={rows}
                exportAs="stock-movements"
                columns={showCosts ? columns : columnsWithoutCosts}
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
