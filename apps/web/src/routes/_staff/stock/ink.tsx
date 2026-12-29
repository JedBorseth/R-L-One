import type { Ink } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon, ShoppingCartIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { cellWithNote } from "@/components/data-table/condensed";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { QueryView } from "@/components/query-view";
import { InkDialog } from "@/components/stock/ink-dialog";
import { inkStatus, inkTypeLabels, pailsLabel, pailsText } from "@/components/stock/ink-model";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatMoney, formatNumber } from "@/lib/format";
import { boolean, searchParams } from "@/lib/search-params";
import { inksAtom } from "@/rpc/ink";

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

const qty = (n: number, unit: string) => `${formatNumber(n)} ${unit}`;

function InkPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall, can } = useAccess();
  const canEdit = canCall("upsertInk");
  const seesCosts = can("costs.view");
  const [editing, setEditing] = useState<{ readonly ink: Ink | null } | null>(null);

  const columns: ReadonlyArray<Column<Ink>> = [
    {
      header: "Colour",
      cell: (i) => (
        <div className={cellWithNote}>
          <div className="font-medium">{i.colour}</div>
          <Code>{i.partNo}</Code>
        </div>
      ),
      wrap: true,
    },
    {
      header: "Type",
      cell: (i) => (
        <div className={cellWithNote}>
          <span>{inkTypeLabels[i.inkType]}</span>
          {i.customerName && <div className="text-muted-foreground text-xs">{i.customerName}</div>}
        </div>
      ),
      wrap: true,
    },
    { header: "On hand", cell: (i) => qty(i.physical, i.unitCode), numeric: true },
    {
      header: "Pails",
      cell: (i) => pailsText(i.physical, i.pailSize) ?? "—",
      numeric: true,
    },
    {
      header: "On order",
      cell: (i) => {
        if (i.onOrder <= 0) return "—";
        const pails = pailsText(i.onOrder, i.pailSize);
        return (
          <div>
            {qty(i.onOrder, i.unitCode)}
            {pails !== null && (
              <div className="text-muted-foreground text-xs">{pailsLabel(pails)}</div>
            )}
          </div>
        );
      },
      numeric: true,
      priority: 1,
    },
    {
      header: "Jobs waiting",
      cell: (i) =>
        i.jobs === 0
          ? "—"
          : `${i.jobs} ${i.jobs === 1 ? "job" : "jobs"}${i.demand > 0 ? `, ${qty(i.demand, i.unitCode)}` : ""}`,
      numeric: true,
    },
    {
      header: "Minimum",
      cell: (i) => (i.inkType === "stock" && i.minStock > 0 ? qty(i.minStock, i.unitCode) : "—"),
      numeric: true,
      priority: 1,
    },
    {
      header: "Used (90 days)",
      cell: (i) => (i.usedLast90 !== 0 ? qty(i.usedLast90, i.unitCode) : "—"),
      numeric: true,
      priority: 2,
    },
    {
      header: "Supplier",
      cell: (i) => i.supplierName ?? "—",
      wrap: true,
      priority: 2,
    },
    ...(seesCosts
      ? [
          {
            header: "Price",
            cell: (i: Ink) =>
              i.price === null ? "—" : `${formatMoney(i.price)}/${i.priceUnitCode ?? i.unitCode}`,
            numeric: true,
            priority: 2 as const,
          },
        ]
      : []),
    {
      header: "Plates",
      cell: (i) => (i.plates.length > 0 ? i.plates.join(", ") : "—"),
      wrap: true,
      priority: 3,
    },
    {
      header: "Status",
      cell: (i) => {
        const s = inkStatus(i);
        return <StatusBadge tone={s.tone}>{s.label}</StatusBadge>;
      },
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
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
    </Page>
  );
}
