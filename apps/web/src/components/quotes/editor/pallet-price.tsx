import {
  type PalletPriceOption,
  type PriceCurrency,
  palletsFor,
  palletTotal,
} from "@rl-one/domain";
import { type CalcResult, intText, perPalletOfResult } from "@rl-one/domain/quoting";
import { Fragment, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatCadIn, formatMoney } from "@/lib/format";
import { countPallets } from "@/lib/pallet-charge";
import { foreignTwin } from "@/lib/price-twin";
import { NumberInput } from "../fields";

const NONE = "none";
const FREE = "free";
const OTHER = "other";

/** "Standard 40 × 48 $12.00": a kept price as the picker offers it. */
const optionText = (o: PalletPriceOption & { readonly price: number }, currency: PriceCurrency) =>
  [o.name, o.size?.trim(), formatCadIn(o.price, currency)].filter(Boolean).join(" ");

/** What a quote's pallet charge is: the price per pallet and the pallet it is for. */
export interface PalletCharge {
  readonly palletPrice: number | null;
  readonly palletSize: string;
}

/**
 * What each pallet costs the customer (docs/quoting.md, "The pallet charge"): one of the prices
 * staff keep (a new quote starts at the standard 40 × 48), free, a custom pallet with its own
 * size and price, or no pallet charge. Beside the margin, because nearly every quote has one.
 */
export function PalletPriceField({
  options,
  currency,
  value,
  onChange,
}: {
  readonly options: ReadonlyArray<PalletPriceOption>;
  /** What the customer pays in. */
  readonly currency: PriceCurrency;
  readonly value: PalletCharge;
  readonly onChange: (patch: PalletCharge) => void;
}) {
  const twin = foreignTwin(currency);
  const [typing, setTyping] = useState(false);
  const kept = options.filter(
    (o): o is PalletPriceOption & { readonly price: number } => (o.price ?? 0) > 0,
  );
  const price = value.palletPrice;
  const size = value.palletSize.trim();
  // A quote from before sizes has none: its price alone picks the kept one.
  const picked =
    kept.find((o) => o.price === price && (o.size ?? "").trim() === size) ??
    (size === "" ? kept.find((o) => o.price === price) : undefined);
  const choice = typing
    ? OTHER
    : price === null
      ? NONE
      : price === 0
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
          if (next === NONE) onChange({ palletPrice: null, palletSize: "" });
          else if (next === FREE) onChange({ palletPrice: 0, palletSize: value.palletSize });
          else if (next !== OTHER) {
            const o = kept.find((k) => `=${k.name}` === next);
            onChange({ palletPrice: o?.price ?? null, palletSize: (o?.size ?? "").trim() });
          }
        }}
        className="border-input bg-background focus-visible:ring-ring/50 h-9 max-w-56 rounded-md border px-2 text-[13px] shadow-xs outline-none focus-visible:ring-[3px] disabled:opacity-50"
      >
        {kept.map((o) => (
          <option key={o.name} value={`=${o.name}`}>
            {optionText(o, currency)}
          </option>
        ))}
        <option value={FREE}>Free</option>
        <option value={OTHER}>Custom pallet</option>
        <option value={NONE}>No pallet charge</option>
      </select>
      {choice === OTHER && (
        <>
          <Input
            aria-label="Custom pallet size"
            autoComplete="off"
            maxLength={40}
            placeholder="Size, e.g. 48 × 48"
            className="h-9 w-36 text-[13px]"
            value={value.palletSize}
            onChange={(e) => onChange({ palletPrice: price, palletSize: e.target.value })}
          />
          <NumberInput
            aria-label="Custom pallet price"
            prefix="$"
            min={0}
            allowBlank
            className={twin ? undefined : "w-24"}
            twin={twin}
            decimals={2}
            value={price}
            onChange={(p) => onChange({ palletPrice: p, palletSize: value.palletSize })}
          />
        </>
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
  const perPallet = perPalletOfResult(result);
  const rows = result.columns.flatMap((c) => {
    const pallets = palletsFor(c.qty, perPallet);
    return pallets === null ? [] : [{ key: c.key, qty: c.qty, pallets }];
  });
  if (rows.length === 0) return <>{formatMoney(price)} a pallet, beside the prices</>;
  return (
    // In the line's own flow, so the first quantity sits beside the pallet's size.
    <>
      {rows.map((r, i) => (
        <Fragment key={r.key}>
          {i > 0 && " "}
          <span className="mr-2 inline-block whitespace-nowrap">
            <span className="text-muted-foreground">{intText(r.qty)}:</span>{" "}
            {countPallets(r.pallets)} {formatMoney(palletTotal(r.pallets, price))}
          </span>
        </Fragment>
      ))}
    </>
  );
}
