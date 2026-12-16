import type { Stocktake } from "@rl-one/domain";
import { stocktakeStatuses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge } from "@/components/status-badge";
import { NewStocktakeDialog } from "@/components/stock/new-stocktake-dialog";
import { scopeLabels } from "@/components/stock/stocktake";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, money, qty } from "@/lib/format";
import { literal, searchParams } from "@/lib/search-params";
import { stocktakesAtom } from "@/rpc/stocktakes";

const stocktakesSearch = searchParams({ status: literal(stocktakeStatuses) });

export const Route = createFileRoute("/_staff/stock/stocktakes/")({
  validateSearch: stocktakesSearch,
  component: StocktakesPage,
});

/** Without `costs.view` the server sends zero values, so their column is left out. */
const columnsFor = (showCosts: boolean): ReadonlyArray<Column<Stocktake>> => [
  {
    header: "No.",
    cell: (s) => (
      <Link
        to="/stock/stocktakes/$stocktakeId"
        params={{ stocktakeId: String(s.id) }}
        className="font-mono font-medium underline-offset-4 hover:underline"
      >
        {s.id}
      </Link>
    ),
  },
  { header: "Description", cell: (s) => s.description },
  { header: "Counts", cell: (s) => scopeLabels[s.scope] },
  { header: "Location", cell: (s) => s.locationCode ?? "All" },
  { header: "Customer", cell: (s) => s.customerCode ?? "All" },
  { header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
  { header: "Frozen", cell: (s) => dateTime(s.frozenAt) },
  {
    header: "Counted",
    cell: (s) => `${qty(s.countedLines)} of ${qty(s.lineCount)}`,
    numeric: true,
  },
  { header: "Variances", cell: (s) => qty(s.varianceLines), numeric: true },
  ...(showCosts
    ? [
        {
          header: "Variance value",
          cell: (s: Stocktake) => money(s.varianceValue),
          numeric: true,
        },
      ]
    : []),
  { header: "Posted", cell: (s) => dateTime(s.postedAt) },
];

function StocktakesPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const [creating, setCreating] = useState(false);
  const { can, canCall } = useAccess();

  return (
    <Page
      title="Stocktakes"
      description="Freeze a count list, count on phones and tablets, then post the differences in one step."
      actions={
        canCall("createStocktake") && (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New stocktake
          </Button>
        )
      }
    >
      <FilterBar>
        <SelectFilter
          label="Status"
          value={search.status}
          options={stocktakeStatuses}
          onChange={(value) =>
            navigate({ search: (prev) => ({ ...prev, status: value }), replace: true })
          }
        />
      </FilterBar>
      <Section title="Stocktakes">
        <QueryView atom={stocktakesAtom(search.status)}>
          {(rows) => (
            <DataTable
              rows={rows}
              columns={columnsFor(can("costs.view"))}
              rowKey={(s) => s.id}
              linkRows
              empty="No stocktakes yet. Start one to freeze a count list."
            />
          )}
        </QueryView>
      </Section>
      <NewStocktakeDialog open={creating} onOpenChange={setCreating} />
    </Page>
  );
}
