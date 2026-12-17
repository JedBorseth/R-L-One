import { type CalcResult, intText, priceBreaks } from "@rl-one/domain/quoting";
import { cn } from "@/lib/utils";
import { formatUnitPrice, marginTone } from "../price-table";

/**
 * The strip pinned under the quote's header (rl-erp quotes.js `summaryStrip`): the engine's
 * facts (blank, sheet to order, board, $/MSF, ...) and each break's price and margin, so the
 * spec and the price stay in view while the inputs scroll. Without `showCosts` (staff who
 * can't see costs) only the prices show: no margins and no costing facts.
 */
export function PriceStrip({
  result,
  overrides,
  minMarginPct,
  unit,
  showCosts = true,
}: {
  readonly result: CalcResult;
  readonly overrides: Readonly<Record<string, number>>;
  readonly minMarginPct: number;
  readonly unit: string;
  readonly showCosts?: boolean;
}) {
  const breaks = priceBreaks(result, overrides);
  const summary = showCosts ? result.summary : [];
  if (!summary.length && !breaks.length) return null;
  return (
    <section
      aria-label="Price summary"
      className="-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:thin]"
    >
      {breaks.map((b, i) => (
        <div
          key={b.seq}
          className={cn(
            "bg-primary/5 ring-primary/15 flex shrink-0 snap-start flex-col rounded-lg px-2.5 py-1 ring-1",
            b.priceOverride && "ring-info-ink/40",
          )}
        >
          <span className="text-muted-foreground text-[11px] leading-tight whitespace-nowrap">
            {intText(b.quantity)} {unit}
            {result.columns[i]?.unpriced !== undefined && (
              <span
                className="text-destructive ml-1 font-medium"
                title={result.columns[i]?.unpriced}
              >
                · no board price
              </span>
            )}
          </span>
          <span className="text-sm leading-tight font-semibold whitespace-nowrap tabular-nums">
            {formatUnitPrice(b.unitPrice)}
            {showCosts && (
              <span
                className={cn(
                  "ml-1.5 text-[11px] font-medium",
                  marginTone(b.marginPct, minMarginPct),
                )}
              >
                {b.marginPct.toFixed(1)}%
              </span>
            )}
          </span>
        </div>
      ))}
      {breaks.length > 0 && summary.length > 0 && (
        <div aria-hidden className="bg-border mx-1 w-px shrink-0 self-stretch" />
      )}
      {summary.map((s) => (
        <div
          key={s.label}
          className="bg-muted/60 flex max-w-72 shrink-0 snap-start flex-col rounded-lg px-2.5 py-1"
        >
          <span className="text-muted-foreground truncate text-[11px] leading-tight">
            {s.label}
          </span>
          <span className="truncate text-sm leading-tight font-medium tabular-nums" title={s.value}>
            {s.value}
          </span>
        </div>
      ))}
    </section>
  );
}
