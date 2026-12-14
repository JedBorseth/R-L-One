import { type IsoDate, type StockMovement, StockMovementType } from "@rl-one/domain";
import { stockMovementTypes } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SearchFilter, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { useAccess } from "@/lib/access";
import { dateTime, label, price, qty, text } from "@/lib/format";
import { literal, number, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const LIMIT = 200;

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
  { header: "When", cell: (m) => dateTime(m.occurredAt) },
  { header: "Part", cell: (m) => <PartLink partId={m.partId}>{m.partNo}</PartLink> },
  { header: "Pallet", cell: (m) => <span className="font-mono">{m.palletId}</span> },
  { header: "Type", cell: (m) => label(m.type) },
  {
    header: "Quantity",
    cell: (m) => (m.quantityDelta > 0 ? `+${qty(m.quantityDelta)}` : qty(m.quantityDelta)),
    numeric: true,
  },
  { header: "Unit cost", cell: (m) => price(m.unitCost), numeric: true },
  { header: "Reference", cell: (m) => text(m.reference) },
  {
    header: "Reason",
    cell: (m) => text([m.reasonCode, m.reasonText].filter(Boolean).join(" — ")),
    className: "max-w-xs whitespace-normal",
  },
  { header: "Stock after", cell: (m) => qty(m.stockAfter), numeric: true },
];

/** Columns for staff who can't see costs. */
const columnsWithoutCosts = columns.filter((c) => c.header !== "Unit cost");

function MovementsPage() {
  const showCosts = useAccess().can("costs.view");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const atom = RlOneClient.query("listStockMovements", {
    ...(search.part ? { partId: search.part } : {}),
    ...(search.type ? { type: search.type } : {}),
    ...(search.from ? { from: search.from as IsoDate } : {}),
    ...(search.to ? { to: search.to as IsoDate } : {}),
    limit: LIMIT,
  });

  return (
    <Page
      title="Stock audit"
      description="Every stock movement, newest first: goods in, production, despatch, issues, adjustments and transfers."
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
            <SearchFilter
              label="Part id"
              placeholder="Part id"
              className="grid w-full gap-1.5 sm:w-28"
              value={search.part ? String(search.part) : ""}
              onChange={(part) => {
                const n = Number(part);
                setSearch({ part: Number.isInteger(n) && n > 0 ? n : undefined });
              }}
            />
          </FilterBar>
          <QueryView atom={atom}>
            {(rows) => (
              <DataTable
                rows={rows}
                columns={showCosts ? columns : columnsWithoutCosts}
                rowKey={(m) => m.id}
                limit={LIMIT}
                empty="No movements match."
              />
            )}
          </QueryView>
        </div>
      </Section>
    </Page>
  );
}
