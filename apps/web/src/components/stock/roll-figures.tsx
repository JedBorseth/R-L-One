import {
  HOME_PRICE_CURRENCY,
  LB_PER_TON,
  type PriceCurrency,
  perTonToPerMsf,
  rollFigures,
} from "@rl-one/domain";
import { formatInteger, formatMoneyIn } from "@/lib/format";
import { cn } from "@/lib/utils";

/**
 * Roll stock is held in pounds and bought by the ton; the floor works in linear feet and
 * costing in MSF. Everywhere a roll quantity shows, it shows all of them.
 */

const tonsFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
const msfFormat = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 1 });

/** 1.475 t */
export const formatTons = (tons: number) => `${tonsFormat.format(tons)} t`;
/** 29.5 MSF */
export const formatMsf = (msf: number) => `${msfFormat.format(msf)} MSF`;
/** 9,833 lin ft */
export const formatLinFt = (linFt: number) => `${formatInteger(linFt)} lin ft`;
/** 42" */
export const formatRollWidth = (inches: number) => `${Math.round(inches * 10_000) / 10_000}"`;

/** The roll properties a weight is converted with. */
export interface RollSpec {
  readonly rollWidthIn: number;
  readonly lbPerMsf: number;
}

/** A part or PO line: a roll when it carries a width and a basis weight. */
export const isRoll = <
  T extends { readonly rollWidthIn: number | null; readonly lbPerMsf: number | null },
>(
  x: T,
): x is T & RollSpec => x.rollWidthIn !== null && x.lbPerMsf !== null;

/** "2,950 lb · 29.5 MSF · 9,833 lin ft" */
export const rollDetailText = (lbs: number, spec: RollSpec) => {
  const f = rollFigures(lbs, spec.rollWidthIn, spec.lbPerMsf);
  return `${formatInteger(f.lbs)} lb · ${formatMsf(f.msf)} · ${formatLinFt(f.linFt)}`;
};

/** "1.475 t · 2,950 lb · 29.5 MSF · 9,833 lin ft" */
export const rollQuantityText = (lbs: number, spec: RollSpec) =>
  `${formatTons(lbs / LB_PER_TON)} · ${rollDetailText(lbs, spec)}`;

/** A price per ton with what it comes to per MSF: "$800.00 / t ($40.00 / MSF)". */
export const rollPriceText = (
  perTon: number,
  lbPerMsf: number | null,
  currency: PriceCurrency = HOME_PRICE_CURRENCY,
) =>
  `${formatMoneyIn(perTon, currency)} / t${
    lbPerMsf ? ` (${formatMoneyIn(perTonToPerMsf(perTon, lbPerMsf), currency)} / MSF)` : ""
  }`;

/** A weight of roll stock on one line for a table: tons, with the pounds, MSF and feet in its title. */
export function RollTons({ lbs, spec }: { readonly lbs: number; readonly spec: RollSpec }) {
  if (lbs === 0) return <span className="text-muted-foreground/60">—</span>;
  return <span title={rollQuantityText(lbs, spec)}>{formatTons(lbs / LB_PER_TON)}</span>;
}

/** A weight of roll stock: tons on top, then pounds, MSF and linear feet. */
export function RollQuantity({
  lbs,
  spec,
  className,
}: {
  readonly lbs: number;
  readonly spec: RollSpec;
  readonly className?: string;
}) {
  return (
    <span className={cn("inline-flex flex-col tabular", className)}>
      <span>{formatTons(lbs / LB_PER_TON)}</span>
      <span className="text-muted-foreground text-[11px] font-normal whitespace-nowrap">
        {rollDetailText(lbs, spec)}
      </span>
    </span>
  );
}
