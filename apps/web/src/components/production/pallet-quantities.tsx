import { PlusIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

/** At most this many pallets in one booking. */
export const MAX_PALLETS = 200;

/**
 * `quantity` as full pallets of `perPallet` and a part pallet for the rest; one pallet when the
 * spec gives no pallet quantity. 1,000 at 300 a pallet is 300, 300, 300 and 100.
 */
export const palletsFor = (quantity: number, perPallet: number): ReadonlyArray<number> => {
  if (quantity <= 0) return [];
  if (perPallet <= 0) return [quantity];
  const full = Math.min(Math.floor(quantity / perPallet), MAX_PALLETS);
  const rest = Math.round((quantity - full * perPallet) * 100) / 100;
  return [...Array.from({ length: full }, () => perPallet), ...(rest > 0 ? [rest] : [])];
};

const toNumber = (text: string) => (text.trim() === "" ? 0 : Number(text));

/** What goes on each pallet of a booking, and whether it adds up. */
export interface PalletSplit {
  readonly quantity: number;
  readonly perPallet: number;
  /** Each pallet's quantity as typed. */
  readonly pallets: ReadonlyArray<string>;
  readonly quantities: ReadonlyArray<number>;
  readonly total: number;
  /** The pallets add up to the quantity. */
  readonly balanced: boolean;
  /** Every pallet has something on it and they add up. */
  readonly valid: boolean;
  /** Someone typed pallets of their own, so they no longer follow the quantity. */
  readonly own: boolean;
  readonly setPallets: (pallets: ReadonlyArray<string>) => void;
  /** Back to full pallets and a part pallet for the rest, following the quantity again. */
  readonly refill: () => void;
}

/**
 * The pallets of a booking of `quantity`: full pallets of `perPallet` and a part pallet for the
 * rest (gap 5.6), following the quantity until someone types one of their own.
 */
export function usePalletSplit(quantity: number, perPallet: number): PalletSplit {
  const [own, setOwn] = useState<ReadonlyArray<string> | null>(null);
  const pallets = own ?? palletsFor(quantity, perPallet).map(String);
  const quantities = pallets.map(toNumber);
  const total = quantities.reduce((sum, q) => sum + q, 0);
  const balanced = Math.abs(total - quantity) < 0.005;
  return {
    quantity,
    perPallet,
    pallets,
    quantities,
    total,
    balanced,
    valid: quantity > 0 && pallets.length > 0 && quantities.every((q) => q > 0) && balanced,
    own: own !== null,
    setPallets: setOwn,
    refill: () => setOwn(null),
  };
}

/** "What goes on each pallet": one box per pallet, with pallets to add, remove or refill. */
export function PalletQuantities({ split }: { readonly split: PalletSplit }) {
  const { pallets, quantity, total, balanced } = split;
  const change = (index: number, text: string) =>
    split.setPallets(pallets.map((p, i) => (i === index ? text : p)));
  return (
    <fieldset className="grid gap-2">
      <legend className="mb-2 text-sm font-medium">What goes on each pallet</legend>
      <ol className="grid max-h-56 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
        {pallets.map((value, index) => (
          // The position is the pallet's number on the receipt, so it is the key.
          <li key={index} className="flex items-center gap-1">
            <span className="text-muted-foreground w-5 text-right text-xs tabular">
              {index + 1}
            </span>
            <Input
              type="number"
              inputMode="numeric"
              min={1}
              step="1"
              aria-label={`Pallet ${index + 1}`}
              className="h-8 tabular"
              value={value}
              onChange={(e) => change(index, e.target.value)}
            />
            {pallets.length > 1 && (
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-7 shrink-0"
                aria-label={`Remove pallet ${index + 1}`}
                onClick={() => split.setPallets(pallets.filter((_, i) => i !== index))}
              >
                <XIcon />
              </Button>
            )}
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pallets.length >= MAX_PALLETS}
          onClick={() =>
            split.setPallets([...pallets, String(Math.max(0, quantity - total) || "")])
          }
        >
          <PlusIcon />
          Add pallet
        </Button>
        {split.own && (
          <Button type="button" variant="ghost" size="sm" onClick={split.refill}>
            {split.perPallet > 0 ? "Refill full pallets" : "One pallet"}
          </Button>
        )}
        <span
          className={cn(
            "ml-auto text-xs tabular",
            balanced ? "text-muted-foreground" : "text-critical-ink font-medium",
          )}
        >
          {pallets.length} {pallets.length === 1 ? "pallet" : "pallets"} · {formatInteger(total)} of{" "}
          {formatInteger(quantity)}
        </span>
      </div>
    </fieldset>
  );
}
