import { type CalcResult, type CellFormat, intText, priceBreaks } from "@rl-one/domain/quoting";
import { Fragment } from "react";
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
 * The full cost breakdown (rl-erp quotetpl.js `table`): the engine's rows down, a column per
 * quantity break, then the quoted price per break (with the calculated one when it was typed),
 * the real margin and the break total. It only shows them: quantities, margins and prices are
 * set in "Quantities and prices" (editor/price-panel.tsx). Without `showCosts` only the quoted
 * price and total show: the engine's rows are its cost workings, and the margin compares price
 * with cost.
 */
export function PriceTable({
  result,
  overrides,
  minMarginPct,
  unit,
  showCosts = true,
  unsent = [],
}: {
  readonly result: CalcResult;
  readonly overrides: Readonly<Record<string, number>>;
  readonly minMarginPct: number;
  /** What a unit is called, for the column sub-headings. */
  readonly unit: string;
  /** Show the engine's cost rows and the margin (staff with `costs.view`). */
  readonly showCosts?: boolean | undefined;
  /** Column keys of the breaks not sent to the customer. */
  readonly unsent?: ReadonlyArray<string> | undefined;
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
                {unsent.includes(c.key) && (
                  <span className="text-muted-foreground block text-[11px] font-normal">
                    not sent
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
                {cols.map((c) => (
                  <td key={c.key} className={cellBase}>
                    {formatCell(c.values[r.key], r.fmt)}
                  </td>
                ))}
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
              Price each
            </th>
            {breaks.map((b, i) => (
              <td key={cols[i]?.key ?? i} className={cn(cellBase, "font-semibold")}>
                {formatUnitPrice(b.unitPrice)}
                {b.priceOverride && (
                  <span className="text-muted-foreground block text-[11px] font-normal">
                    typed, calc {formatUnitPrice(b.calcUnitPrice)}
                  </span>
                )}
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
