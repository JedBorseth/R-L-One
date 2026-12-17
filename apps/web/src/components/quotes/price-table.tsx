import {
  type CalcColumn,
  type CalcResult,
  type CellFormat,
  gpOptions,
  intText,
  overrideKey,
  type PricedBreak,
  priceBreaks,
} from "@rl-one/domain/quoting";
import { RotateCcwIcon } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { cn } from "@/lib/utils";

const money4Format = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 3,
  maximumFractionDigits: 4,
});

const money3Format = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});

/** A unit price or cost on staff screens: 3-4 decimals under $10, else cents. */
export const formatUnitPrice = (v: number) =>
  Math.abs(v) < 10 ? money4Format.format(v) : formatMoney(v);

/**
 * A unit price as the customer gets it (rl-erp's quote PDF): 3 decimals under $10, else
 * cents.
 */
export const formatQuotedUnitPrice = (v: number) =>
  Math.abs(v) < 10 ? money3Format.format(v) : formatMoney(v);

/** A bottom-table cell as its row's `CellFormat` says. */
export const formatCell = (v: number | string | null | undefined, fmt: CellFormat): string => {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "—";
  switch (fmt) {
    case "money":
      return formatMoney(v);
    case "money4":
      return formatUnitPrice(v);
    case "int":
      return formatInteger(v);
    case "pct":
      return `${v.toFixed(Math.abs(v % 1) > 1e-9 ? 1 : 0)}%`;
    case "num":
      return formatNumber(v);
    case "text":
      return String(v);
  }
};

/** Colour of a margin against the approval minimum (`minMarginPct`, 0 = none set). */
export const marginTone = (marginPct: number, minMarginPct: number) =>
  marginPct < 0 || (minMarginPct > 0 && marginPct < minMarginPct)
    ? "text-critical-ink"
    : minMarginPct > 0 && marginPct < minMarginPct + 5
      ? "text-warning-ink"
      : "text-success-ink";

const cellBase = "px-3 py-1.5 text-right tabular-nums whitespace-nowrap";
// Row labels stay put while the columns scroll; long ones wrap so the numbers stay in view.
const firstCell =
  "bg-card sticky left-0 z-10 min-w-32 max-w-40 py-1.5 pr-3 pl-4 text-left shadow-[1px_0_0_var(--border)] sm:max-w-64";

/**
 * The price-by-volume table (rl-erp quotetpl.js `table`): the engine's rows down, a column
 * per quantity break, then the quoted price per break (typed over the engine's price as a
 * manual override keyed by quantity, with the calculated price and a reset under it), the
 * real margin and the break total. Without `showCosts` only the quoted price and total show:
 * the engine's rows are its cost workings, and the margin compares price with cost.
 * With `onGpChange`, a row the engine flags `perBreakGp` is a gross-profit choice per break.
 */
export function PriceTable({
  result,
  overrides,
  onOverridesChange,
  minMarginPct,
  unit,
  readOnly,
  showCosts = true,
  onGpChange,
}: {
  readonly result: CalcResult;
  readonly overrides: Readonly<Record<string, number>>;
  readonly onOverridesChange: (next: Readonly<Record<string, number>>) => void;
  readonly minMarginPct: number;
  /** What a unit is called, for the column sub-headings. */
  readonly unit: string;
  readonly readOnly?: boolean | undefined;
  /** Show the engine's cost rows and the margin (staff with `costs.view`). */
  readonly showCosts?: boolean | undefined;
  /** Choose one break's gross profit % (column key, %); omit to show the row as text. */
  readonly onGpChange?: ((colKey: string, gpPct: number) => void) | undefined;
}) {
  const cols = result.columns;
  if (!cols.length) {
    return (
      <p className="text-muted-foreground rounded-lg border border-dashed px-4 py-6 text-center text-sm">
        No columns to price yet.
      </p>
    );
  }
  const breaks = priceBreaks(result, overrides);
  const setOverride = (col: CalcColumn, price: number | null) => {
    const key = overrideKey(col);
    const { [key]: _, ...rest } = overrides;
    onOverridesChange(price === null ? rest : { ...rest, [key]: price });
  };
  const span = cols.length + 1;

  return (
    <div className="-mx-5 overflow-x-auto sm:mx-0 sm:rounded-lg sm:border">
      <table className="w-full border-separate border-spacing-0 text-sm">
        <thead>
          <tr>
            <th
              scope="col"
              className={cn(
                firstCell,
                "bg-muted/60 text-muted-foreground border-b text-xs font-medium",
              )}
            >
              CAD per piece
            </th>
            {cols.map((c) => (
              <th
                key={c.key}
                scope="col"
                className="bg-muted/60 border-b px-3 py-2 text-right align-bottom font-semibold whitespace-nowrap"
              >
                {c.label}
                {c.label !== intText(c.qty) && (
                  <span className="text-muted-foreground block text-[11px] font-normal">
                    {intText(c.qty)} {unit}
                  </span>
                )}
                {c.unpriced !== undefined && (
                  <span
                    className="text-destructive block text-[11px] font-medium"
                    title={c.unpriced}
                  >
                    No board price
                  </span>
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(showCosts ? result.rows : []).map((r) => (
            <Fragment key={r.key}>
              {r.section && (
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={span}
                    className="text-muted-foreground border-t px-4 pt-3 pb-1 text-left text-[11px] font-semibold tracking-wide uppercase"
                  >
                    {r.section}
                  </th>
                </tr>
              )}
              <tr className={cn(r.strong && "font-semibold")}>
                <th
                  scope="row"
                  className={cn(firstCell, "font-normal", r.strong && "font-semibold")}
                >
                  <span title={r.hint}>{r.label}</span>
                </th>
                {cols.map((c) =>
                  r.perBreakGp && onGpChange && !readOnly ? (
                    <td key={c.key} className="px-2 py-1 text-right">
                      <GpSelect
                        value={Number(c.values[r.key] ?? 0)}
                        label={`Price table ${r.label.toLowerCase()}, ${c.label}`}
                        onChange={(gp) => onGpChange(c.key, gp)}
                      />
                    </td>
                  ) : (
                    <td key={c.key} className={cellBase}>
                      {formatCell(c.values[r.key], r.fmt)}
                    </td>
                  ),
                )}
              </tr>
            </Fragment>
          ))}
          <tr>
            <th
              scope="colgroup"
              colSpan={span}
              className="text-muted-foreground border-t px-4 pt-3 pb-1 text-left text-[11px] font-semibold tracking-wide uppercase"
            >
              Quoted
            </th>
          </tr>
          <tr>
            <th scope="row" className={cn(firstCell, "font-semibold")}>
              Your price / pc
            </th>
            {cols.map((c, i) => (
              <td key={c.key} className="px-2 py-1.5 text-right align-top">
                <OverrideCell
                  col={c}
                  priced={breaks[i]}
                  readOnly={readOnly}
                  onChange={(price) => setOverride(c, price)}
                />
              </td>
            ))}
          </tr>
          {showCosts && (
            <tr>
              <th scope="row" className={cn(firstCell, "font-normal")}>
                Margin
              </th>
              {breaks.map((b, i) => (
                <td
                  key={cols[i]?.key ?? i}
                  className={cn(cellBase, "font-medium", marginTone(b.marginPct, minMarginPct))}
                >
                  {b.marginPct.toFixed(1)}%
                </td>
              ))}
            </tr>
          )}
          <tr className="font-semibold">
            <th scope="row" className={cn(firstCell, "font-semibold")}>
              Total
            </th>
            {breaks.map((b, i) => (
              <td key={cols[i]?.key ?? i} className={cellBase}>
                {formatMoney(b.total)}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** Gross-profit choices, 0–80% in 2.5s, plus the current value when it is off the list. */
export const gpChoices = (current: number): ReadonlyArray<number> => {
  const list = gpOptions(80, 2.5);
  return list.some((v) => Math.abs(v - current) < 1e-9)
    ? list
    : [...list, current].sort((a, b) => a - b);
};

/**
 * `gpByCol` with one break's gross profit set, keeping only breaks still on the quote (a
 * removed break's choice does not come back if the quantity is added again).
 */
export const withBreakGp = (
  gpByCol: Readonly<Record<string, number>> | undefined,
  columns: ReadonlyArray<CalcColumn>,
  colKey: string,
  gp: number,
): Readonly<Record<string, number>> => {
  const out: Record<string, number> = {};
  for (const c of columns) {
    const v = c.key === colKey ? gp : gpByCol?.[c.key];
    if (v !== undefined) out[c.key] = v;
  }
  return out;
};

/** One break's gross profit, chosen from a list (the bottom table's Gross profit row). */
function GpSelect({
  value,
  label,
  onChange,
}: {
  readonly value: number;
  readonly label: string;
  readonly onChange: (gp: number) => void;
}) {
  return (
    <select
      aria-label={label}
      value={String(value)}
      onChange={(e) => onChange(Number(e.target.value))}
      className="border-input bg-background focus-visible:ring-ring/50 h-8 rounded-md border px-1.5 text-right text-sm tabular-nums shadow-xs outline-none focus-visible:ring-[3px]"
    >
      {gpChoices(value).map((v) => (
        <option key={v} value={String(v)}>
          {v}%
        </option>
      ))}
    </select>
  );
}

/** The quoted price of one break: blank = the engine's price; typed = an override. */
function OverrideCell({
  col,
  priced,
  onChange,
  readOnly,
}: {
  readonly col: CalcColumn;
  readonly priced: PricedBreak | undefined;
  readonly onChange: (price: number | null) => void;
  readonly readOnly?: boolean | undefined;
}) {
  const overridden = priced?.priceOverride === true;
  const shown = overridden && priced ? String(priced.unitPrice) : "";
  const [text, setText] = useState(shown);
  const [focused, setFocused] = useState(false);
  useEffect(() => {
    if (!focused) setText(shown);
  }, [shown, focused]);
  const calc = formatUnitPrice(col.pricePerPc);
  return (
    <div className="flex flex-col items-end gap-0.5">
      <div className="relative">
        <span className="text-muted-foreground pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-xs">
          $
        </span>
        <Input
          inputMode="decimal"
          autoComplete="off"
          aria-label={`Your price per piece, ${col.label}`}
          disabled={readOnly}
          placeholder={calc.replace(/^\$/, "")}
          value={text}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setText(e.target.value);
            const clean = e.target.value.replace(/[$,\s]/g, "");
            if (clean === "") return onChange(null);
            const n = Number(clean);
            if (Number.isFinite(n) && n > 0) onChange(n);
          }}
          className={cn(
            "h-8 w-28 pl-5 text-right font-semibold tabular-nums",
            overridden && "border-brand bg-brand-soft/40",
          )}
        />
      </div>
      <span className="text-muted-foreground flex items-center gap-1 text-[11px] whitespace-nowrap">
        {overridden ? (
          <>
            calc {calc}
            {!readOnly && (
              <button
                type="button"
                onClick={() => {
                  setText("");
                  onChange(null);
                }}
                className="hover:text-foreground inline-flex items-center"
                aria-label={`Use the calculated price for ${col.label}`}
                title="Use the calculated price"
              >
                <RotateCcwIcon className="size-3" />
              </button>
            )}
          </>
        ) : (
          "calculated"
        )}
      </span>
    </div>
  );
}
