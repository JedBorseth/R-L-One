import { useAtomValue } from "@effect/atom-react";
import type { StockMovement, StockPallet } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftRightIcon,
  ExternalLinkIcon,
  LayersIcon,
  LinkIcon,
  PencilIcon,
  SlidersHorizontalIcon,
  WarehouseIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Code, EmptyMessage, StatusBadge } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { formatDate, formatInteger, formatMoney, formatNumber, stockReference } from "@/lib/format";
import { cn } from "@/lib/utils";
import { partMovementsAtom, partPalletsAtom } from "@/rpc/stock";
import { categoryLabels, levelLabels, levelTones, movementLabels, type StockRow } from "./model";
import { isRoll, RollQuantity, type RollSpec, RollTons } from "./roll-figures";
import { offersWarehouseUse } from "./warehouse-use-dialog";

/** What can be done to the part from its sheet; a missing action hides its button. */
export interface PartActions {
  readonly onAdjust?: (row: StockRow) => void;
  /** Used in warehouse; shown only on stock boxes and parts used in our warehouse. */
  readonly onWarehouseUse?: (row: StockRow) => void;
  readonly onTransfer?: (row: StockRow) => void;
  readonly onAllocate?: (row: StockRow) => void;
  readonly onEdit?: (row: StockRow) => void;
}

/** A part's pallets and latest movements, opened from a row of the stock list. */
export function PartSheet({
  row,
  onOpenChange,
  actions,
}: {
  readonly row: StockRow | null;
  readonly onOpenChange: (open: boolean) => void;
  readonly actions: PartActions;
}) {
  return (
    <Sheet open={row !== null} onOpenChange={onOpenChange}>
      <SheetContent
        className="w-full gap-0 p-0 sm:max-w-xl"
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        {row && <PartSheetBody row={row} actions={actions} />}
      </SheetContent>
    </Sheet>
  );
}

function PartSheetBody({
  row,
  actions,
}: {
  readonly row: StockRow;
  readonly actions: PartActions;
}) {
  const roll = isRoll(row.part) ? row.part : null;
  const amount = (value: number) =>
    roll ? <RollQuantity lbs={value} spec={roll} /> : formatNumber(value);
  const { onAdjust, onWarehouseUse, onTransfer, onAllocate, onEdit } = actions;
  const showCosts = useAccess().can("costs.view");
  return (
    <>
      <SheetHeader className="gap-3 border-b px-6 pt-6 pb-5">
        <div className="flex flex-wrap items-center gap-2 pr-8">
          <StatusBadge tone="neutral">{categoryLabels[row.part.category]}</StatusBadge>
          {row.part.warehouseUse && <StatusBadge tone="info">Used in our warehouse</StatusBadge>}
          {row.part.overrun > 0 && (
            <StatusBadge tone="info">{amount(row.part.overrun)} overrun</StatusBadge>
          )}
          {row.level !== "ok" && (
            <StatusBadge tone={levelTones[row.level]}>{levelLabels[row.level]}</StatusBadge>
          )}
        </div>
        <div className="space-y-1">
          <SheetTitle className="font-mono text-lg tracking-tight">{row.partNo}</SheetTitle>
          <SheetDescription>
            {row.description || "No description"}
            {row.customerCode && (
              <>
                {" · "}
                <span className="text-foreground">{row.customerName ?? row.customerCode}</span>
              </>
            )}
          </SheetDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" asChild>
            <Link to="/stock/$partId" params={{ partId: String(row.id) }}>
              <ExternalLinkIcon />
              Open full page
            </Link>
          </Button>
          {onAdjust && (
            <Button size="sm" variant="outline" onClick={() => onAdjust(row)}>
              <SlidersHorizontalIcon />
              Adjust stock
            </Button>
          )}
          {onWarehouseUse && offersWarehouseUse(row.part) && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onWarehouseUse(row)}
              disabled={row.part.free <= 0}
            >
              <WarehouseIcon />
              Used in warehouse
            </Button>
          )}
          {onTransfer && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onTransfer(row)}
              disabled={row.free <= 0}
            >
              <ArrowLeftRightIcon />
              Transfer
            </Button>
          )}
          {onAllocate && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => onAllocate(row)}
              disabled={row.physical <= 0}
            >
              <LinkIcon />
              Allocate
            </Button>
          )}
          {onEdit && (
            <Button size="sm" variant="ghost" onClick={() => onEdit(row)}>
              <PencilIcon />
              Edit part
            </Button>
          )}
        </div>
      </SheetHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div className="space-y-7 px-6 py-5">
          <dl className="grid grid-cols-3 gap-px overflow-hidden rounded-lg border bg-border">
            <Figure label="On hand" value={amount(row.physical)} />
            <Figure label="Allocated" value={amount(row.allocated)} />
            <Figure label="Free" value={amount(row.free)} />
            <Figure label="On order" value={amount(row.onOrder)} />
            <Figure
              label="Minimum"
              value={row.minStock > 0 ? amount(row.minStock) : "—"}
              tone={row.level === "below" ? "text-warning-ink" : undefined}
            />
            {showCosts && <Figure label="Value" value={formatMoney(row.value)} />}
          </dl>
          <Pallets partId={row.id} roll={roll} showCosts={showCosts} />
          <Movements partId={row.id} />
        </div>
      </ScrollArea>
    </>
  );
}

function Figure({
  label,
  value,
  tone,
}: {
  readonly label: string;
  readonly value: ReactNode;
  readonly tone?: string | undefined;
}) {
  return (
    <div className="bg-card px-3.5 py-3">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={cn("mt-1 text-[15px] font-semibold tabular", tone)}>{value}</dd>
    </div>
  );
}

function SectionTitle({ children, count }: { children: ReactNode; count?: number | undefined }) {
  return (
    <h3 className="mb-2.5 flex items-center gap-2 text-sm font-semibold tracking-[-0.01em]">
      {children}
      {count !== undefined && (
        <span className="text-muted-foreground font-mono text-xs font-normal tabular">{count}</span>
      )}
    </h3>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-2">
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full opacity-70" />
      <Skeleton className="h-9 w-full opacity-40" />
    </div>
  );
}

type RollSpecOrNull = RollSpec | null;

function Pallets({
  partId,
  roll,
  showCosts,
}: {
  readonly partId: number;
  readonly roll: RollSpecOrNull;
  readonly showCosts: boolean;
}) {
  const result = useAtomValue(partPalletsAtom(partId));
  return (
    <section>
      {AsyncResult.builder(result)
        .onInitial(() => (
          <>
            <SectionTitle>Pallets</SectionTitle>
            <ListSkeleton />
          </>
        ))
        .onFailure(() => (
          <>
            <SectionTitle>Pallets</SectionTitle>
            <p className="text-critical-ink text-sm">Couldn't load the pallets.</p>
          </>
        ))
        .onSuccess((pallets) => (
          <>
            <SectionTitle count={pallets.length}>Pallets</SectionTitle>
            {pallets.length === 0 ? (
              <div className="rounded-lg border border-dashed">
                <EmptyMessage
                  icon={LayersIcon}
                  title="No pallets on hand"
                  description="Pallets show here when stock is received, made or added by an adjustment."
                />
              </div>
            ) : (
              <PalletTable pallets={pallets} roll={roll} showCosts={showCosts} />
            )}
          </>
        ))
        .render()}
    </section>
  );
}

function PalletTable({
  pallets,
  roll,
  showCosts,
}: {
  readonly pallets: ReadonlyArray<StockPallet>;
  readonly roll: RollSpecOrNull;
  readonly showCosts: boolean;
}) {
  // Pallet types are optional: the column is there once a pallet has one.
  const showTypes = pallets.some((p) => p.palletTypeCode !== null);
  const showReferences = pallets.some((p) => p.reference);
  return (
    <div className="overflow-hidden rounded-lg border">
      <table className={cn("w-full text-sm", condensedTable)}>
        <thead className="bg-muted/40 text-muted-foreground text-xs">
          <tr className="[&>th]:h-8 [&>th]:px-3 [&>th]:font-medium">
            <th className="text-left">Pallet</th>
            {showReferences && <th className="text-left">Reference</th>}
            <th className="text-left">Location</th>
            {showTypes && <th className="text-left">Type</th>}
            <th className="text-left">Job</th>
            <th className="text-right">Qty</th>
            {showCosts && <th className="text-right">Unit cost</th>}
          </tr>
        </thead>
        <tbody>
          {pallets.map((p) => (
            <tr key={p.id} className="border-t [&>td]:h-10 [&>td]:px-3">
              <td>
                <span className="flex items-center gap-1.5">
                  <Code>#{p.id}</Code>
                  {p.overrun && <StatusBadge tone="neutral">Overrun</StatusBadge>}
                </span>
              </td>
              {showReferences && (
                <td className="text-muted-foreground">
                  <OneLine className="max-w-32">{stockReference(p.reference)}</OneLine>
                </td>
              )}
              <td className="text-muted-foreground">{p.locationCode}</td>
              {showTypes && <td className="text-muted-foreground">{p.palletTypeCode}</td>}
              <td>
                {p.worksOrderNo !== null ? (
                  <StatusBadge tone="info">Job {p.worksOrderNo}</StatusBadge>
                ) : (
                  <span className="text-muted-foreground text-xs">Free</span>
                )}
              </td>
              <td className="text-right font-medium tabular">
                {roll ? <RollTons lbs={p.quantity} spec={roll} /> : formatNumber(p.quantity)}
              </td>
              {showCosts && (
                <td className="text-muted-foreground text-right tabular">
                  {formatMoney(p.unitCost)}
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Movements({ partId }: { readonly partId: number }) {
  const result = useAtomValue(partMovementsAtom(partId));
  return (
    <section>
      <SectionTitle>Recent movements</SectionTitle>
      {AsyncResult.builder(result)
        .onInitial(() => <ListSkeleton />)
        .onFailure(() => <p className="text-critical-ink text-sm">Couldn't load the movements.</p>)
        .onSuccess((movements) =>
          movements.length === 0 ? (
            <div className="rounded-lg border border-dashed">
              <EmptyMessage icon={ArrowLeftRightIcon} title="No movements yet" />
            </div>
          ) : (
            <ol className="relative space-y-0">
              {movements.map((m, i) => (
                <MovementItem key={m.id} movement={m} last={i === movements.length - 1} />
              ))}
            </ol>
          ),
        )
        .render()}
    </section>
  );
}

function MovementItem({
  movement: m,
  last,
}: {
  readonly movement: StockMovement;
  readonly last: boolean;
}) {
  const inbound = m.quantityDelta > 0;
  const note = [m.reasonCode, m.reasonText || m.reference, m.createdByName]
    .filter(Boolean)
    .join(" · ");
  return (
    <li className="relative flex gap-3 pb-4">
      {!last && <span className="bg-border absolute top-4 bottom-0 left-[5px] w-px" aria-hidden />}
      <span
        className={cn(
          "ring-card relative mt-1.5 size-[11px] shrink-0 rounded-full ring-[3px]",
          inbound ? "bg-success" : "bg-muted-foreground/50",
        )}
        aria-hidden
      />
      <div className="flex min-w-0 flex-1 items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-medium">{movementLabels[m.type]}</p>
          <p className="text-muted-foreground truncate text-xs">
            {formatDate(m.movedOn)}
            {note && ` · ${note}`}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p
            className={cn(
              "text-sm font-medium tabular",
              inbound ? "text-success-ink" : "text-foreground",
            )}
          >
            {inbound ? "+" : "−"}
            {formatNumber(Math.abs(m.quantityDelta))}
          </p>
          <p className="text-muted-foreground text-xs tabular">
            {formatInteger(m.stockAfter)} after
          </p>
        </div>
      </div>
    </li>
  );
}
