import { useAtomSet } from "@effect/atom-react";
import type { EmptyPalletSize } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { HistoryIcon, MinusIcon, PencilIcon, PlusIcon, RecycleIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Code, Page, PageHeader, Panel, StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { QueryView } from "@/components/query-view";
import {
  type PalletAction,
  PalletActionDialog,
  PalletHistoryDialog,
} from "@/components/stock/empty-pallet-actions";
import { EmptyPalletsToOrder } from "@/components/stock/empty-pallets-to-order";
import { PalletSizeDialog } from "@/components/stock/pallet-size-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { boolean, searchParams } from "@/lib/search-params";
import { countEmptyPalletsAtom, emptyPalletKeys, palletSizesAtom } from "@/rpc/empty-pallets";

/**
 * Stock, Empty pallets (Trello card 110, docs/empty-pallets.md): the physical pallets finished
 * goods are built on. One row per pallet size, with on hand, on order, the minimum and what open
 * jobs will use. Typing a new count in a row saves it at once, with who and when. Booking
 * finished goods onto pallets takes them off; Add reused and Take off cover the rest. Pallets to
 * order, below, proposes a PO per supplier.
 */
export const Route = createFileRoute("/_staff/stock/empty-pallets")({
  validateSearch: searchParams({ retired: boolean }),
  component: EmptyPalletsPage,
});

/** The on hand of a stocked size, typed over to correct the count. Enter or leaving saves it. */
function CountCell({
  size,
  canCount,
}: {
  readonly size: EmptyPalletSize;
  readonly canCount: boolean;
}) {
  const count = useAtomSet(countEmptyPalletsAtom, { mode: "promiseExit" });
  const [text, setText] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Enter saves and disables the box, which can blur it too: one save per count.
  const saving = useRef(false);
  useHoldLiveUpdates(text !== null);
  useReportEditing(text !== null);
  if (!size.stocked) return <span className="text-muted-foreground">Not stocked</span>;
  if (!canCount) return <>{formatInteger(size.onHand)}</>;

  const save = async () => {
    if (text === null || saving.current) return;
    const n = Number(text.replace(/,/g, "").trim());
    if (text.trim() === "" || n === size.onHand) return setText(null);
    if (!Number.isInteger(n) || n < 0) {
      toast.error(`Count ${size.description} in whole pallets, 0 or more`);
      return;
    }
    saving.current = true;
    setBusy(true);
    const exit = await count({
      payload: { code: size.code, count: n, was: size.onHand },
      reactivityKeys: emptyPalletKeys,
    });
    setBusy(false);
    saving.current = false;
    if (Exit.isSuccess(exit)) {
      toast.success(
        `${size.description} counted: ${formatInteger(size.onHand)} → ${formatInteger(n)}`,
      );
      setText(null);
    } else {
      toast.error(describeExit(exit));
    }
  };

  return (
    <Input
      aria-label={`Count of ${size.description}`}
      className={`ml-auto h-8 w-20 text-right ${size.onHand < 0 ? "text-critical-ink" : ""}`}
      inputMode="numeric"
      disabled={busy}
      value={text ?? String(size.onHand)}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => void save()}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void save();
        }
        if (e.key === "Escape") setText(null);
      }}
    />
  );
}

function EmptyPalletsPage() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const { canCall, can } = useAccess();
  const canEdit = canCall("upsertPalletSize");
  const canCount = canCall("countEmptyPallets");
  const seesCosts = can("costs.view");
  const [editing, setEditing] = useState<{ readonly size: EmptyPalletSize | null } | null>(null);
  const [action, setAction] = useState<{
    readonly kind: PalletAction;
    readonly code?: string;
  } | null>(null);
  const [history, setHistory] = useState<EmptyPalletSize | null>(null);
  const sizesAtom = palletSizesAtom(search.retired ?? false);

  const columns: ReadonlyArray<Column<EmptyPalletSize>> = [
    {
      header: "Size",
      cell: (s) => (
        <div>
          <div className="font-medium">{s.description}</div>
          <Code>{s.code}</Code>
          {!s.active && (
            <StatusBadge tone="neutral" className="ml-2">
              Retired
            </StatusBadge>
          )}
        </div>
      ),
      wrap: true,
    },
    {
      header: "On hand",
      cell: (s) => <CountCell size={s} canCount={canCount} />,
      numeric: true,
    },
    {
      header: "On order",
      cell: (s) => (s.stocked && s.onOrder > 0 ? formatInteger(s.onOrder) : "—"),
      numeric: true,
    },
    {
      header: "Minimum",
      cell: (s) => (s.stocked && s.minStock > 0 ? formatInteger(s.minStock) : "—"),
      numeric: true,
    },
    {
      header: "Jobs need",
      cell: (s) =>
        s.jobs === 0
          ? "—"
          : `${formatInteger(s.demand)} (${s.jobs} ${s.jobs === 1 ? "job" : "jobs"})`,
      numeric: true,
      priority: 1,
    },
    {
      header: "Last count",
      cell: (s) =>
        s.lastCount === null ? (
          "—"
        ) : (
          <div>
            {formatInteger(s.lastCount.before)} → {formatInteger(s.lastCount.after)}
            <div className="text-muted-foreground text-xs">
              {formatDate(s.lastCount.at)}, {s.lastCount.byName}
            </div>
          </div>
        ),
      wrap: true,
      priority: 1,
    },
    {
      header: "Supplier",
      cell: (s) => s.supplierName ?? "—",
      wrap: true,
      priority: 2,
    },
    ...(seesCosts
      ? [
          {
            header: "Cost",
            cell: (s: EmptyPalletSize) => (s.price === null ? "—" : formatMoney(s.price)),
            numeric: true,
            priority: 2 as const,
          },
        ]
      : []),
    {
      header: "Usual order",
      cell: (s) => (s.stocked && s.orderQty > 0 ? formatInteger(s.orderQty) : "—"),
      numeric: true,
      priority: 3,
    },
    {
      header: "Items",
      cell: (s) => (s.items > 0 ? formatInteger(s.items) : "—"),
      numeric: true,
      priority: 3,
    },
    {
      header: "Status",
      cell: (s) =>
        !s.stocked ? null : s.belowMin ? (
          <StatusBadge tone="warning">Below minimum</StatusBadge>
        ) : Math.max(s.onHand, 0) + s.onOrder < s.demand ? (
          <StatusBadge tone="critical">Short for jobs</StatusBadge>
        ) : (
          <StatusBadge tone="success">OK</StatusBadge>
        ),
      priority: 2,
    },
    {
      header: <span className="sr-only">Actions</span>,
      cell: (s) => (
        <div className="flex justify-end gap-1">
          {s.stocked && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`History of ${s.description}`}
              onClick={() => setHistory(s)}
            >
              <HistoryIcon />
            </Button>
          )}
          {canEdit && (
            <Button
              variant="ghost"
              size="icon"
              className="size-8"
              aria-label={`Edit ${s.description}`}
              onClick={() => setEditing({ size: s })}
            >
              <PencilIcon />
            </Button>
          )}
        </div>
      ),
      keep: true,
    },
  ];

  return (
    <Page>
      <PageHeader
        eyebrow="Stock"
        title="Empty pallets"
        description="The pallets finished goods go on. Type a new count in a row to correct it; booking goods onto pallets takes them off."
        actions={
          <>
            {canCount && (
              <>
                <Button variant="outline" onClick={() => setAction({ kind: "reuse" })}>
                  <RecycleIcon />
                  Add reused
                </Button>
                <Button variant="outline" onClick={() => setAction({ kind: "takeOff" })}>
                  <MinusIcon />
                  Take off
                </Button>
              </>
            )}
            {canEdit && (
              <Button onClick={() => setEditing({ size: null })}>
                <PlusIcon />
                New size
              </Button>
            )}
          </>
        }
      />
      <Panel contentClassName="space-y-4">
        <FilterBar>
          <CheckboxFilter
            label="Include retired sizes"
            checked={search.retired ?? false}
            onChange={(retired) =>
              void navigate({ search: { retired: retired || undefined }, replace: true })
            }
          />
        </FilterBar>
        <QueryView atom={sizesAtom}>
          {(sizes) => (
            <>
              <DataTable
                rows={sizes}
                columns={columns}
                rowKey={(s) => s.code}
                empty="No pallet sizes yet. Add the first with “New size”."
              />
              <PalletActionDialog
                action={action?.kind ?? null}
                sizes={sizes}
                initialCode={action?.code}
                onOpenChange={(open) => {
                  if (!open) setAction(null);
                }}
              />
            </>
          )}
        </QueryView>
      </Panel>
      <div className="grid gap-3">
        <h2 className="text-lg font-semibold">Pallets to order</h2>
        <p className="text-muted-foreground text-sm">
          Stocked sizes short for open jobs or below their minimum, less what is on hand and on
          order. Change the amounts, then raise one PO per supplier. Receiving it adds the pallets
          to stock. Also under Purchasing,{" "}
          <Link to="/to-order/empty-pallets" className="underline underline-offset-4">
            To order
          </Link>
          .
        </p>
        <EmptyPalletsToOrder />
      </div>
      <PalletSizeDialog
        open={editing !== null}
        size={editing?.size ?? null}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      />
      <PalletHistoryDialog
        size={history}
        onOpenChange={(open) => {
          if (!open) setHistory(null);
        }}
      />
    </Page>
  );
}
