import type { Stocktake } from "@rl-one/domain";
import { stocktakeStatuses } from "@rl-one/domain/literals";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { NeedsRole } from "@/components/app/needs-role";
import { type Column, DataTable } from "@/components/data-table";
import { FilterBar, SelectFilter } from "@/components/filters";
import { CustomerLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Page, Section } from "@/components/page";
import { QueryView } from "@/components/query-view";
import { StatusBadge, statusText } from "@/components/status-badge";

import { scopeLabels } from "@/components/stock/stocktake";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { dateTime, money, qty } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { literal, searchParams } from "@/lib/search-params";
import { stocktakesAtom } from "@/rpc/stocktakes";

const NewStocktakeDialog = openedLater(() =>
  import("@/components/stock/new-stocktake-dialog").then((m) => m.NewStocktakeDialog),
);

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
    sort: (s) => s.id,
  },
  {
    header: "Description",
    cell: (s) => <OneLine fill>{s.description}</OneLine>,
    sort: (s) => s.description,
    className: "w-full",
  },
  {
    header: "Counts",
    cell: (s) => scopeLabels[s.scope],
    sort: (s) => scopeLabels[s.scope],
    priority: 3,
  },
  {
    header: "Location",
    cell: (s) => s.locationCode ?? "All",
    sort: (s) => s.locationCode ?? "All",
  },
  {
    header: "Customer",
    cell: (s) => (s.customerCode ? <CustomerLink code={s.customerCode} /> : "All"),
    sort: (s) => s.customerCode ?? "All",
    priority: 3,
  },
  {
    header: "Status",
    cell: (s) => <StatusBadge status={s.status} />,
    sort: (s) => s.status,
    csv: (s) => statusText(s.status),
  },
  {
    header: "Frozen",
    cell: (s) => dateTime(s.frozenAt),
    sort: (s) => s.frozenAt.toISOString(),
    priority: "phone",
  },
  {
    header: "Counted",
    cell: (s) => `${qty(s.countedLines)} of ${qty(s.lineCount)}`,
    numeric: true,
    sort: (s) => s.countedLines,
    csv: [
      { header: "Counted", value: (s) => s.countedLines },
      { header: "Parts to count", value: (s) => s.lineCount },
    ],
  },
  {
    header: "Variances",
    cell: (s) => qty(s.varianceLines),
    numeric: true,
    sort: (s) => s.varianceLines,
  },
  ...(showCosts
    ? [
        {
          header: "Variance value",
          cell: (s: Stocktake) => money(s.varianceValue),
          numeric: true,
          sort: (s: Stocktake) => s.varianceValue,
          priority: "phone" as const,
        },
      ]
    : []),
  {
    header: "Posted",
    cell: (s) => dateTime(s.postedAt),
    sort: (s) => s.postedAt?.toISOString(),
    priority: "phone",
  },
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
        canCall("createStocktake") ? (
          <Button onClick={() => setCreating(true)}>
            <PlusIcon />
            New stocktake
          </Button>
        ) : (
          <NeedsRole what="Starting a stocktake" permission="stock.edit" />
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
              exportAs="stocktakes"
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
