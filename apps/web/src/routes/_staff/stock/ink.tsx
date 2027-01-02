import { type Ink, inkPails, unitCount, unitPer } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon, ShoppingCartIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { QueryView } from "@/components/query-view";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { inkStatus, inkTypeLabels, pailsText } from "@/components/stock/ink-model";
import { only, some } from "@/components/tooling/columns";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatMoney, formatNumber, text } from "@/lib/format";
import { openedLater } from "@/lib/preloadable";
import { boolean, searchParams } from "@/lib/search-params";
import { inksAtom } from "@/rpc/ink";

const InkDialog = openedLater(() =>
  import("@/components/stock/ink-dialog").then((m) => m.InkDialog),
);

/**
 * Stock, Ink (docs/ink.md): every ink colour with its stock on hand, on order and used, what
 * open jobs need of it, its minimum and the supplier and price on file. Ink bought in pails also
 * shows its stock as pails. Stock ink is kept above a minimum; customer ink is ordered as its
 * jobs need it. Clicking a row edits the ink.
 */
export const Route = createFileRoute("/_staff/stock/ink")({
  validateSearch: searchParams({ inactive: boolean }),
  component: InkPage,
});

const qty = (n: number, unit: string) => `${formatNumber(n)} ${unitCount(unit, n)}`;

function InkPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall, can } = useAccess();
  const canEdit = canCall("upsertInk");
  const [editing, setEditing] = useState<{ readonly ink: Ink | null } | null>(null);

  const columns: ReadonlyArray<Column<Ink>> = [
    {
      header: "Colour",
      cell: (i) => <span className="font-medium">{i.colour}</span>,
      sort: (i) => i.colour,
    },
    column(
      "Part",
      (i) => i.partNo,
      (partNo) => <Code>{partNo}</Code>,
      { priority: 3 },
    ),
    column("Type", (i) => inkTypeLabels[i.inkType], text, { priority: 1 }),
    column("Customer", (i) => i.customerName, oneLine, { priority: 2 }),
    {
      header: "On hand",
      cell: (i) => qty(i.physical, i.unitCode),
      numeric: true,
      sort: (i) => i.physical,
    },
    {
      header: "Pails",
      cell: (i) => pailsText(i.physical, i.pailSize) ?? "—",
      numeric: true,
      sort: (i) => inkPails(i.physical, i.pailSize),
    },
    {
      header: "On order",
      cell: (i) => (i.onOrder > 0 ? qty(i.onOrder, i.unitCode) : "—"),
      numeric: true,
      sort: (i) => i.onOrder,
    },
    {
      header: "Pails on order",
      cell: (i) => (i.onOrder > 0 ? (pailsText(i.onOrder, i.pailSize) ?? "—") : "—"),
      numeric: true,
      sort: (i) => inkPails(i.onOrder, i.pailSize),
      priority: 3,
    },
    figures("Jobs waiting", (i) => i.jobs, some(formatNumber)),
    {
      header: "Jobs need",
      cell: (i) => (i.jobs > 0 && i.demand > 0 ? qty(i.demand, i.unitCode) : "—"),
      numeric: true,
      sort: (i) => i.demand,
    },
    {
      header: "Minimum",
      cell: (i) => (i.inkType === "stock" && i.minStock > 0 ? qty(i.minStock, i.unitCode) : "—"),
      numeric: true,
      sort: (i) => (i.inkType === "stock" ? i.minStock : null),
      priority: "phone",
    },
    {
      header: "Used (90 days)",
      cell: (i) => (i.usedLast90 !== 0 ? qty(i.usedLast90, i.unitCode) : "—"),
      numeric: true,
      sort: (i) => i.usedLast90,
      priority: 3,
    },
    column("Supplier", (i) => i.supplierName, oneLine, { priority: 3 }),
    ...only<Column<Ink>>(can("costs.view"), {
      header: "Price",
      cell: (i) =>
        i.price === null
          ? "—"
          : `${formatMoney(i.price)} ${unitPer(i.priceUnitCode ?? i.unitCode)}`,
      numeric: true,
      sort: (i) => i.price,
      priority: "phone",
    }),
    column("Plates", (i) => i.plates.join(", "), oneLine, { priority: 3 }),
    {
      header: "Status",
      cell: (i) => {
        const s = inkStatus(i);
        return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
      },
      sort: (i) => inkStatus(i).label,
    },
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Stock"
        title="Ink"
        description="Every ink colour: on hand, on order and used, what open jobs need and the minimum kept. Plates' colours link to these inks."
        actions={
          <>
            <Button variant="outline" asChild>
              <Link to="/stock/ink-to-order">
                <ShoppingCartIcon />
                Ink to order
              </Link>
            </Button>
            {canEdit && (
              <Button onClick={() => setEditing({ ink: null })}>
                <PlusIcon />
                New ink
              </Button>
            )}
          </>
        }
      />
      <Panel contentClassName="space-y-4">
        <FilterBar>
          <CheckboxFilter
            label="Include inks not in use"
            checked={search.inactive ?? false}
            onChange={(inactive) =>
              void navigate({ search: { inactive: inactive || undefined }, replace: true })
            }
          />
        </FilterBar>
        <QueryView atom={inksAtom(search.inactive ?? false)}>
          {(inks) => (
            <DataTable
              rows={inks}
              exportAs="ink"
              columns={columns}
              rowKey={(i) => i.partId}
              onRowClick={canEdit ? (ink) => setEditing({ ink }) : undefined}
              empty="No inks yet. Add the first with “New ink”."
            />
          )}
        </QueryView>
      </Panel>
      <InkDialog
        open={editing !== null}
        ink={editing?.ink ?? null}
        onOpenChange={(open) => !open && setEditing(null)}
      />
    </Page>
  );
}
