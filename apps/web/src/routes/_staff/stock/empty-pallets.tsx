import { useAtomSet } from "@effect/atom-react";
import type { EmptyPalletSize } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { HistoryIcon, MinusIcon, PencilIcon, PlusIcon, RecycleIcon } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Code, Page, PageHeader, Panel, StatusBadge, type Tone } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { CheckboxFilter, FilterBar } from "@/components/filters";
import { OneLine } from "@/components/one-line";
import { QueryView } from "@/components/query-view";
import type { PalletAction } from "@/components/stock/empty-pallet-actions";
import { EmptyPalletsToOrder } from "@/components/stock/empty-pallets-to-order";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { useReportEditing } from "@/lib/editing";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatMoney } from "@/lib/format";
import { useHoldLiveUpdates } from "@/lib/live-updates";
import { openedLater } from "@/lib/preloadable";
import { boolean, searchParams } from "@/lib/search-params";
import { countEmptyPalletsAtom, emptyPalletKeys, palletSizesAtom } from "@/rpc/empty-pallets";

const PalletHistoryDialog = openedLater(() =>
  import("@/components/stock/empty-pallet-actions").then((m) => m.PalletHistoryDialog),
);
const PalletActionDialog = openedLater(() =>
  import("@/components/stock/empty-pallet-actions").then((m) => m.PalletActionDialog),
);
const PalletSizeDialog = openedLater(() =>
  import("@/components/stock/pallet-size-dialog").then((m) => m.PalletSizeDialog),
);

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

/** A size's one status: retired, short for its minimum or its jobs, or fine; none if not stocked. */
const palletStatus = (
  s: EmptyPalletSize,
): { readonly tone: Tone; readonly label: string } | null =>
  !s.active
    ? { tone: "neutral", label: "Retired" }
    : !s.stocked
      ? null
      : s.belowMin
        ? { tone: "warning", label: "Below minimum" }
        : Math.max(s.onHand, 0) + s.onOrder < s.demand
          ? { tone: "critical", label: "Short for jobs" }
          : { tone: "success", label: "OK" };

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
      cell: (s) => <span className="font-medium">{s.description}</span>,
      sort: (s) => s.description,
    },
    { header: "Code", cell: (s) => <Code>{s.code}</Code>, sort: (s) => s.code, priority: 3 },
    {
      header: "On hand",
      cell: (s) => <CountCell size={s} canCount={canCount} />,
      numeric: true,
      sort: (s) => (s.stocked ? s.onHand : null),
    },
    {
      header: "On order",
      cell: (s) => (s.stocked && s.onOrder > 0 ? formatInteger(s.onOrder) : "—"),
      numeric: true,
      sort: (s) => (s.stocked ? s.onOrder : null),
    },
    {
      header: "Minimum",
      cell: (s) => (s.stocked && s.minStock > 0 ? formatInteger(s.minStock) : "—"),
      numeric: true,
      sort: (s) => (s.stocked ? s.minStock : null),
    },
    {
      header: "Jobs need",
      cell: (s) => (s.jobs === 0 ? "—" : formatInteger(s.demand)),
      numeric: true,
      sort: (s) => s.demand,
    },
    {
      header: "Jobs",
      cell: (s) => (s.jobs === 0 ? "—" : formatInteger(s.jobs)),
      numeric: true,
      sort: (s) => s.jobs,
      priority: 2,
    },
    {
      header: "Last count",
      cell: (s) =>
        s.lastCount === null
          ? "—"
          : `${formatInteger(s.lastCount.before)} → ${formatInteger(s.lastCount.after)}`,
      csv: [
        { header: "Before last count", value: (s) => s.lastCount?.before },
        { header: "Last count", value: (s) => s.lastCount?.after },
      ],
      numeric: true,
      priority: 1,
    },
    {
      header: "Counted",
      cell: (s) => formatDate(s.lastCount?.at),
      sort: (s) => s.lastCount?.at.toISOString(),
      priority: "phone",
    },
    {
      header: "Counted by",
      cell: (s) => <OneLine>{s.lastCount?.byName}</OneLine>,
      sort: (s) => s.lastCount?.byName,
      priority: 3,
    },
    {
      header: "Supplier",
      cell: (s) => <OneLine>{s.supplierName}</OneLine>,
      sort: (s) => s.supplierName,
      priority: 3,
    },
    ...(seesCosts
      ? [
          {
            header: "Cost",
            cell: (s: EmptyPalletSize) => (s.price === null ? "—" : formatMoney(s.price)),
            numeric: true,
            sort: (s: EmptyPalletSize) => s.price,
            priority: "phone" as const,
          },
        ]
      : []),
    {
      header: "Usual order",
      cell: (s) => (s.stocked && s.orderQty > 0 ? formatInteger(s.orderQty) : "—"),
      numeric: true,
      sort: (s) => (s.stocked ? s.orderQty : null),
      priority: 3,
    },
    {
      header: "Items",
      cell: (s) => (s.items > 0 ? formatInteger(s.items) : "—"),
      numeric: true,
      sort: (s) => s.items,
      priority: 3,
    },
    {
      header: "Status",
      cell: (s) => {
        const status = palletStatus(s);
        return status && <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
      sort: (s) => palletStatus(s)?.label,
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
                exportAs="empty-pallets"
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
