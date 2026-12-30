import type { CollectedPallets, ShortLine, StopDelivery, StopLine } from "@rl-one/domain";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { qty } from "@/lib/format";

/**
 * What is counted at the door (docs/transport.md, "Quantities and empty pallets"): how many of
 * each line arrived when a load is short, and the empty pallets handed back. In driver mode, on
 * the office's Record delivery and when a record is changed.
 */

/** An empty pallet size that can be counted. */
export interface PalletSizeChoice {
  readonly code: string;
  readonly description: string;
}

export interface Counts {
  readonly shortLines: ReadonlyArray<ShortLine>;
  readonly emptyPallets: ReadonlyArray<CollectedPallets>;
}

/** The boxes as typed: nothing typed for a line means it arrived in full. */
export function useDeliveryCounts(was?: StopDelivery) {
  const [lines, setLines] = useState<Readonly<Record<number, string>>>(() =>
    Object.fromEntries((was?.shortLines ?? []).map((l) => [l.despatchLineId, String(l.delivered)])),
  );
  const [pallets, setPallets] = useState<Readonly<Record<string, string>>>(() =>
    Object.fromEntries((was?.emptyPallets ?? []).map((p) => [p.code, String(p.quantity)])),
  );
  return { lines, setLines, pallets, setPallets };
}
export type DeliveryCountsState = ReturnType<typeof useDeliveryCounts>;

/** What was typed, or what is wrong with it. Short lines count only on a short delivery. */
export const readCounts = (
  state: Pick<DeliveryCountsState, "lines" | "pallets">,
  bolLines: ReadonlyArray<StopLine>,
  short: boolean,
): Counts | string => {
  const shortLines: Array<ShortLine> = [];
  for (const line of short ? bolLines : []) {
    const typed = state.lines[line.despatchLineId]?.trim() ?? "";
    if (typed === "") continue;
    const delivered = Number(typed);
    if (!Number.isFinite(delivered) || delivered < 0)
      return `Enter how many of ${line.partNo} arrived as a number.`;
    if (delivered > line.quantity)
      return `Only ${qty(line.quantity)} of ${line.partNo} were shipped.`;
    if (delivered < line.quantity)
      shortLines.push({ despatchLineId: line.despatchLineId, delivered });
  }
  const emptyPallets: Array<CollectedPallets> = [];
  for (const [code, value] of Object.entries(state.pallets)) {
    const typed = value.trim();
    if (typed === "" || Number(typed) === 0) continue;
    const quantity = Number(typed);
    if (!Number.isInteger(quantity) || quantity < 0 || quantity > 999)
      return "Enter the empty pallets as a whole number, up to 999.";
    emptyPallets.push({ code, quantity });
  }
  return { shortLines, emptyPallets };
};

/** How many of each line arrived, on a short delivery. */
export function ShortLineFields({
  lines,
  state,
}: {
  readonly lines: ReadonlyArray<StopLine>;
  readonly state: DeliveryCountsState;
}) {
  if (lines.length === 0) return null;
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">How many arrived?</legend>
      <p className="text-muted-foreground text-xs">
        Leave a line blank if all of it came, or if nobody counted.
      </p>
      {lines.map((line) => {
        const id = `short-${line.despatchLineId}`;
        return (
          <div key={line.despatchLineId} className="flex items-center gap-3">
            <Label htmlFor={id} className="grid min-w-0 flex-1 gap-0.5 font-normal">
              <span className="truncate font-medium">{line.partNo}</span>
              <span className="text-muted-foreground truncate text-xs">{line.description}</span>
            </Label>
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={0}
              max={line.quantity}
              className="h-11 w-24 text-right text-base"
              aria-label={`${line.partNo} delivered`}
              value={state.lines[line.despatchLineId] ?? ""}
              onChange={(e) => {
                const { value } = e.currentTarget;
                state.setLines((all) => ({ ...all, [line.despatchLineId]: value }));
              }}
            />
            <span className="text-muted-foreground w-20 text-sm">of {qty(line.quantity)}</span>
          </div>
        );
      })}
    </fieldset>
  );
}

/** Empty pallets handed back, by size; closed until someone has some to count. */
export function EmptyPalletFields({
  sizes,
  state,
}: {
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
  readonly state: DeliveryCountsState;
}) {
  const [open, setOpen] = useState(() => Object.keys(state.pallets).length > 0);
  // One counted before stays there to change, even when RL no longer stocks that size.
  const others = Object.keys(state.pallets)
    .filter((code) => !sizes.some((size) => size.code === code))
    .map((code) => ({ code, description: code }));
  const all = [...sizes, ...others];
  if (all.length === 0) return null;
  if (!open)
    return (
      <div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          Count empty pallets collected
        </Button>
      </div>
    );
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-1 text-sm font-medium">Empty pallets collected</legend>
      {all.map((size) => {
        const id = `pallets-${size.code}`;
        return (
          <div key={size.code} className="flex items-center gap-3">
            <Label htmlFor={id} className="min-w-0 flex-1 truncate font-normal">
              {size.description || size.code}
            </Label>
            <Input
              id={id}
              type="number"
              inputMode="numeric"
              min={0}
              max={999}
              placeholder="0"
              className="h-11 w-24 text-right text-base"
              aria-label={`Empty pallets ${size.description || size.code}`}
              value={state.pallets[size.code] ?? ""}
              onChange={(e) => {
                const { value } = e.currentTarget;
                state.setPallets((before) => ({ ...before, [size.code]: value }));
              }}
            />
          </div>
        );
      })}
    </fieldset>
  );
}

/** What was counted, a line of text each: "ZZ-1: 8 of 10 arrived", "Empty pallets: 4 × 40 x 48". */
export const countLines = (
  counts: Pick<StopDelivery, "shortLines" | "emptyPallets">,
  bolLines: ReadonlyArray<StopLine>,
  sizes: ReadonlyArray<PalletSizeChoice>,
): ReadonlyArray<string> => {
  const pallets = counts.emptyPallets ?? [];
  return [
    ...(counts.shortLines ?? []).map((short) => {
      const line = bolLines.find((l) => l.despatchLineId === short.despatchLineId);
      return line
        ? `${line.partNo}: ${qty(short.delivered)} of ${qty(line.quantity)} arrived`
        : `One line: ${qty(short.delivered)} arrived`;
    }),
    ...(pallets.length === 0
      ? []
      : [
          `Empty pallets collected: ${pallets
            .map(
              (p) =>
                `${p.quantity} × ${sizes.find((s) => s.code === p.code)?.description || p.code}`,
            )
            .join(", ")}`,
        ]),
  ];
};

export function CountedLines({
  delivery,
  lines,
  sizes,
}: {
  readonly delivery: StopDelivery;
  readonly lines: ReadonlyArray<StopLine>;
  readonly sizes: ReadonlyArray<PalletSizeChoice>;
}) {
  const said = countLines(delivery, lines, sizes);
  if (said.length === 0) return null;
  return (
    <ul className="grid gap-0.5 text-sm">
      {said.map((text) => (
        <li key={text}>{text}</li>
      ))}
    </ul>
  );
}
