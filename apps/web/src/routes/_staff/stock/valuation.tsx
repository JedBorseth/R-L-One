import {
  type IsoDate,
  type MinimumStockLine,
  StockPartKind,
  type StockValuationLine,
} from "@rl-one/domain";
import { stockPartKinds } from "@rl-one/domain/literals";
import { createFileRoute } from "@tanstack/react-router";
import { type Column, DataTable } from "@/components/data-table";
import { DateFilter, FilterBar, SelectFilter } from "@/components/filters";
import { PartLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { isBelowMinimum } from "@/components/stock/below-minimum";
import { PartNo } from "@/components/stock/part-no";
import { useAccess } from "@/lib/access";
import { date, label, money, qty, todayIso } from "@/lib/format";
import { literal, searchParams, string } from "@/lib/search-params";
import { RlOneClient } from "@/rpc-client";

const valuationSearch = searchParams({
  asAt: string,
  kind: literal(stockPartKinds),
});

export const Route = createFileRoute("/_staff/stock/valuation")({
  validateSearch: valuationSearch,
  component: ValuationPage,
});

/** The columns both tables start with. */
const partColumns: ReadonlyArray<Column<StockValuationLine | MinimumStockLine>> = [
  {
    header: "Part",
    cell: (l) => (
      <PartLink partId={l.partId}>
        <PartNo partNo={l.partNo} inline plain />
      </PartLink>
    ),
    sort: (l) => l.partNo,
  },
  { header: "Kind", cell: (l) => label(l.kind), sort: (l) => label(l.kind), priority: 3 },
  {
    header: "Description",
    cell: (l) => <OneLine fill>{l.description}</OneLine>,
    sort: (l) => l.description,
    className: "w-full",
  },
];

const valuationColumns: ReadonlyArray<Column<StockValuationLine>> = [
  ...partColumns,
  { header: "Quantity", cell: (l) => qty(l.quantity), numeric: true, sort: (l) => l.quantity },
  { header: "Value", cell: (l) => money(l.value), numeric: true, sort: (l) => l.value },
];

const minimumColumns: ReadonlyArray<Column<MinimumStockLine>> = [
  ...partColumns,
  { header: "Minimum", cell: (l) => qty(l.minStock), numeric: true, sort: (l) => l.minStock },
  {
    header: "Re-order",
    cell: (l) => qty(l.reorderLevel),
    numeric: true,
    sort: (l) => l.reorderLevel,
    priority: 2,
  },
  { header: "Physical", cell: (l) => qty(l.physical), numeric: true, sort: (l) => l.physical },
  { header: "Free", cell: (l) => qty(l.free), numeric: true, sort: (l) => l.free },
  { header: "On order", cell: (l) => qty(l.onOrder), numeric: true, sort: (l) => l.onOrder },
  { header: "Shortfall", cell: (l) => qty(l.shortfall), numeric: true, sort: (l) => l.shortfall },
];

function ValuationPage() {
  // The valuation needs `costs.view`; everyone with the screen sees the minimums.
  const showValuation = useAccess().canCall("stockValuation");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const setSearch = (patch: Partial<typeof search>) =>
    navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });

  const asAt = (search.asAt ?? todayIso()) as IsoDate;
  const kind = search.kind ? { kind: search.kind } : {};
  const valuationAtom = RlOneClient.query("stockValuation", { asAt, ...kind });
  const minimumAtom = RlOneClient.query("minimumStockList", kind);

  return (
    <Page
      title="Valuation and minimums"
      description={
        showValuation
          ? "Stock value as at any date, and the parts below their minimum."
          : "Parts below their minimum stock."
      }
    >
      <FilterBar>
        {showValuation && (
          <DateFilter label="As at" value={asAt} onChange={(value) => setSearch({ asAt: value })} />
        )}
        <SelectFilter
          label="Kind"
          value={search.kind}
          options={StockPartKind.literals}
          onChange={(value) => setSearch({ kind: value })}
        />
      </FilterBar>
      {showValuation && (
        <Section title={`Stock valuation as at ${date(asAt)}`}>
          <QueryView atom={valuationAtom}>
            {(valuation) => (
              <div className="space-y-4">
                <p className="text-sm">
                  <span className="text-2xl font-semibold tabular-nums">
                    {money(valuation.totalValue)}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    across {valuation.lines.length} parts
                  </span>
                </p>
                <DataTable
                  rows={valuation.lines}
                  exportAs="stock-valuation"
                  columns={valuationColumns}
                  rowKey={(l) => l.partId}
                  empty="No stock held at that date."
                />
              </div>
            )}
          </QueryView>
        </Section>
      )}
      <Section
        title="Below minimum"
        description="Parts whose free stock plus stock on order is below their minimum."
      >
        <QueryView atom={minimumAtom}>
          {(rows) => (
            <DataTable
              rows={rows.filter(isBelowMinimum)}
              exportAs="below-minimum"
              columns={minimumColumns}
              rowKey={(l) => l.partId}
              empty="No parts are below their minimum."
            />
          )}
        </QueryView>
      </Section>
    </Page>
  );
}
