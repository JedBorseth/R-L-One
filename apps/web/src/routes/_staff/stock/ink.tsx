import { type Ink, inkPails, unitCount, unitPer } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import { PlusIcon, ShoppingCartIcon } from "lucide-react";
import { useState } from "react";
import { Code, Page, PageHeader, Panel } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { QueryView } from "@/components/query-view";
import { column, figures, oneLine } from "@/components/setup/setup-parts";
import { inkStatus, inkTypeLabels, pailsText } from "@/components/stock/ink-model";
import { badgeColumn, only, some } from "@/components/tooling/columns";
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
 * Every ink colour and its stock (docs/ink.md). Stock ink is kept above a minimum; customer ink is
 * ordered as its jobs need it.
 */
export const Route = createFileRoute("/_staff/stock/ink")({
  validateSearch: searchParams({ inactive: boolean }),
  component: InkPage,
});

/** A dash where there `isSome` none. */
const amount = (
  header: string,
  of: (ink: Ink) => number | null,
  isSome = (ink: Ink) => (of(ink) ?? 0) > 0,
): Column<Ink> => ({
  header,
  cell: (i) =>
    isSome(i) ? `${formatNumber(of(i) ?? 0)} ${unitCount(i.unitCode, of(i) ?? 0)}` : "—",
  numeric: true,
  sort: of,
});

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
    amount(
      "On hand",
      (i) => i.physical,
      () => true,
    ),
    {
      header: "Pails",
      cell: (i) => pailsText(i.physical, i.pailSize) ?? "—",
      numeric: true,
      sort: (i) => inkPails(i.physical, i.pailSize),
    },
    amount("On order", (i) => i.onOrder),
    {
      header: "Pails on order",
      cell: (i) => (i.onOrder > 0 ? (pailsText(i.onOrder, i.pailSize) ?? "—") : "—"),
      numeric: true,
      sort: (i) => inkPails(i.onOrder, i.pailSize),
      priority: 3,
    },
    figures("Jobs waiting", (i) => i.jobs, some(formatNumber)),
    amount(
      "Jobs need",
      (i) => i.demand,
      (i) => i.jobs > 0 && i.demand > 0,
    ),
    {
      ...amount("Minimum", (i) => (i.inkType === "stock" ? i.minStock : null)),
      priority: "phone",
    },
    {
      ...amount(
        "Used (90 days)",
        (i) => i.usedLast90,
        (i) => i.usedLast90 !== 0,
      ),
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
    badgeColumn(inkStatus),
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
