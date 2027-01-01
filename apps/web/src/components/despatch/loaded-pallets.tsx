import {
  type LinePallet,
  type OrderLinePallets,
  type PalletTake,
  takePallets,
} from "@rl-one/domain";
import { useState } from "react";
import { draftLabel } from "@/components/despatch/model";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatInteger, formatNumber } from "@/lib/format";

/** An order line on a shipment, as far as its pallets go. */
export interface LoadingLine {
  readonly salesOrderLineId: number;
  /** What ships of it from our stock: 0 for a line left behind, or sent by the supplier. */
  readonly quantity: number;
  /** The pallets said to be loaded, else the pick list's: the first the quantity comes off. */
  readonly chosen: ReadonlyArray<PalletTake>;
}

/** What comes off which pallet for a line, and the pallets it could come off. */
export interface LineLoad {
  readonly pallets: ReadonlyArray<LinePallet>;
  readonly takes: ReadonlyArray<PalletTake>;
}

const total = (takes: ReadonlyArray<PalletTake>) =>
  Math.round(takes.reduce((sum, t) => sum + t.quantity, 0) * 100) / 100;

/** The pallets each line of one shipment comes off: what a line takes, the next can't. */
export const loadsOf = (
  lines: ReadonlyArray<LoadingLine>,
  linePallets: ReadonlyArray<OrderLinePallets>,
): ReadonlyArray<LineLoad> => {
  const taken = new Map<number, number>();
  return lines.map((line) => {
    const pallets =
      linePallets.find((l) => l.salesOrderLineId === line.salesOrderLineId)?.pallets ?? [];
    const free = pallets.map((p) => ({
      ...p,
      quantity: Math.round((p.quantity - (taken.get(p.palletId) ?? 0)) * 100) / 100,
    }));
    const takes = takePallets(free, line.quantity, { chosen: line.chosen });
    for (const t of takes) taken.set(t.palletId, (taken.get(t.palletId) ?? 0) + t.quantity);
    return { pallets: free.filter((p) => p.quantity > 0), takes };
  });
};

/**
 * What the server is told was loaded: the pallets, once they come to the quantity. Before they are
 * known, or when stock is short, it is left out and the server says what is wrong.
 */
export const palletsToSend = (
  load: LineLoad | undefined,
  quantity: number,
): { readonly pallets?: Array<PalletTake> } =>
  load !== undefined && load.takes.length > 0 && Math.abs(total(load.takes) - quantity) < 0.005
    ? { pallets: [...load.takes] }
    : {};

/**
 * The pallets a line's goods come off, in walking order, each with how many: the pick list's
 * until somebody says otherwise. Changing one changes the line's quantity, so a pallet that came
 * up short is recorded on that pallet. The rest of the item's pallets are a press away.
 */
export function LoadedPallets({
  lineRef,
  load: { pallets, takes },
  whole,
  onChange,
}: {
  readonly lineRef: string;
  readonly load: LineLoad;
  /** The item is counted in whole ones. */
  readonly whole: boolean;
  /** The pallets now loaded, and what they come to. */
  readonly onChange: (takes: ReadonlyArray<PalletTake>, quantity: number) => void;
}) {
  const [all, setAll] = useState(false);
  // Pallets set to none stay on show: the one just emptied is about to be put right or replaced.
  const [touched, setTouched] = useState<ReadonlySet<number>>(new Set());
  if (pallets.length === 0) return null;
  const takenFrom = (palletId: number) => takes.find((t) => t.palletId === palletId)?.quantity ?? 0;
  const inOrder = [...pallets].sort((a, b) => a.walk - b.walk);
  const shown = inOrder.filter((p) => all || takenFrom(p.palletId) > 0 || touched.has(p.palletId));
  const others = pallets.length - shown.length;
  const set = (palletId: number, quantity: number) => {
    setTouched((now) => new Set(now).add(palletId));
    const next = [
      // A pallet newly used goes last, so typing on one never moves what is on the others.
      ...takes.filter((t) => t.palletId !== palletId),
      ...(quantity > 0 ? [{ palletId, quantity }] : []),
    ];
    onChange(next, total(next));
  };
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset's legend would not sit in the row
    <div role="group" aria-label={`Pallets loaded for line ${lineRef}`} className="grid gap-1.5">
      <div className="text-muted-foreground flex flex-wrap items-center gap-x-3 text-xs">
        <span>Pallets loaded: change any that differ from the pick list</span>
        {(others > 0 || all) && (
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0 text-xs"
            onClick={() => setAll(!all)}
          >
            {all
              ? "Only the ones loaded"
              : `${formatInteger(others)} other ${others === 1 ? "pallet" : "pallets"}`}
          </Button>
        )}
      </div>
      <ul className="flex max-h-60 flex-wrap gap-x-5 gap-y-1.5 overflow-y-auto p-0.5">
        {shown.map((p) => {
          const taken = takenFrom(p.palletId);
          return (
            <li key={p.palletId} className="flex items-center gap-2 text-sm whitespace-nowrap">
              <span>
                <span className="font-mono font-medium">#{p.palletId}</span>{" "}
                <span className="font-medium">{p.locationCode}</span>
              </span>
              <Input
                type="number"
                reads={whole ? "whole" : "number"}
                inputMode="decimal"
                className="h-8 w-20 text-right tabular"
                aria-label={`Loaded from pallet ${p.palletId} for line ${lineRef}`}
                min={0}
                step="any"
                placeholder="0"
                refuses={(value) =>
                  value < 0 || value > p.quantity
                    ? `Pallet #${p.palletId} has ${formatNumber(p.quantity)}.`
                    : null
                }
                value={taken > 0 ? taken : ""}
                onChange={(e) => {
                  const value = e.target.value === "" ? 0 : e.target.valueAsNumber;
                  set(p.palletId, value > 0 && value <= p.quantity ? value : 0);
                }}
              />
              <span className="text-muted-foreground text-xs tabular">
                of {formatNumber(p.quantity)}
                {p.onDraftNo !== null && ` · on ${draftLabel(p.onDraftNo)}'s pick list`}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
