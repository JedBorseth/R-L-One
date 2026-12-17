import { type PalletPriceOption, palletsFor, palletTotal } from "@rl-one/domain";
import { type CalcResult, intText } from "@rl-one/domain/quoting";
import { useState } from "react";
import { formatMoney } from "@/lib/format";
import { countPallets } from "@/lib/pallet-charge";
import { NumberInput } from "../fields";

const NONE = "none";
const FREE = "free";
const OTHER = "other";

/**
 * What each pallet costs the customer (docs/quoting.md, "The pallet charge"): one of the prices
 * staff keep, free, or another price typed for this quote. Beside the margin, because nearly
 * every quote has one.
 */
export function PalletPriceField({
  options,
  value,
  onChange,
}: {
  readonly options: ReadonlyArray<PalletPriceOption>;
  readonly value: number | null;
  readonly onChange: (price: number | null) => void;
}) {
  const [typing, setTyping] = useState(false);
  const kept = options.filter(
    (o): o is PalletPriceOption & { readonly price: number } => (o.price ?? 0) > 0,
  );
  const picked = kept.find((o) => o.price === value);
  const choice = typing
    ? OTHER
    : value === null
      ? NONE
      : value === 0
        ? FREE
        : picked
          ? `=${picked.name}`
          : OTHER;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
      <span className="text-muted-foreground" aria-hidden>
        Each pallet
      </span>
      <select
        aria-label="Price per pallet"
        value={choice}
        onChange={(e) => {
          const next = e.target.value;
          setTyping(next === OTHER);
          if (next === NONE) onChange(null);
          else if (next === FREE) onChange(0);
          else if (next !== OTHER) {
            onChange(kept.find((o) => `=${o.name}` === next)?.price ?? null);
          }
        }}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 max-w-48 rounded-md border px-2 text-[13px] shadow-xs outline-none focus-visible:ring-[3px] disabled:opacity-50"
      >
        {kept.map((o) => (
          <option key={o.name} value={`=${o.name}`}>
            {o.name} {formatMoney(o.price)}
          </option>
        ))}
        <option value={FREE}>Free</option>
        <option value={OTHER}>Another price</option>
        <option value={NONE}>No pallet charge</option>
      </select>
      {choice === OTHER && (
        <NumberInput
          aria-label="Other price per pallet"
          prefix="$"
          min={0}
          allowBlank
          className="w-24"
          value={value}
          onChange={onChange}
        />
      )}
    </div>
  );
}

/**
 * The pallets of each quantity and what they come to: a figure of its own, in neither the unit
 * price nor the margin.
 */
export function PalletChargeText({
  result,
  price,
}: {
  readonly result: CalcResult;
  readonly price: number;
}) {
  if (price === 0) return <>Free</>;
  const perPallet = result.pallet?.perPallet ?? null;
  const rows = result.columns.flatMap((c) => {
    const pallets = palletsFor(c.qty, perPallet);
    return pallets === null ? [] : [{ key: c.key, qty: c.qty, pallets }];
  });
  if (rows.length === 0) return <>{formatMoney(price)} a pallet, beside the prices</>;
  return (
    <span className="flex flex-wrap gap-x-3">
      {rows.map((r) => (
        <span key={r.key} className="whitespace-nowrap">
          <span className="text-muted-foreground">{intText(r.qty)}:</span> {countPallets(r.pallets)}{" "}
          {formatMoney(palletTotal(r.pallets, price))}
        </span>
      ))}
    </span>
  );
}
