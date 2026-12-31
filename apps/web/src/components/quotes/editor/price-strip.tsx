import {
  type CalcResult,
  hasNoCost,
  intText,
  priceBreaks,
  unitPriceText,
} from "@rl-one/domain/quoting";
import { cn } from "@/lib/utils";
import { marginText } from "../price-cautions";
import { marginTone } from "../price-table";

/**
 * Each break's price and margin, pinned under the quote's header where the screen is too narrow
 * for "Quantities and prices" to stay beside the inputs (rl-erp quotes.js `summaryStrip`).
 * Pressing it goes to the panel. Without `showMargins` there are no margins.
 */
export function PriceStrip({
  result,
  overrides,
  minMarginPct,
  unit,
  showMargins = true,
  onOpen,
  className,
}: {
  readonly result: CalcResult;
  readonly overrides: Readonly<Record<string, number>>;
  readonly minMarginPct: number;
  readonly unit: string;
  readonly showMargins?: boolean;
  /** Goes to the panel where the prices are set. */
  readonly onOpen: () => void;
  readonly className?: string | undefined;
}) {
  const breaks = priceBreaks(result, overrides);
  if (!breaks.length) return null;
  return (
    <section
      aria-label="Price summary"
      className={cn(
        "-mx-1 flex snap-x gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:thin]",
        className,
      )}
    >
      {breaks.map((b, i) => (
        <button
          type="button"
          key={b.seq}
          onClick={onOpen}
          className={cn(
            "bg-primary/5 ring-primary/15 hover:bg-primary/10 flex shrink-0 snap-start flex-col rounded-lg px-2.5 py-1 text-left ring-1",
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
            {unitPriceText(b.unitPrice)}
            {showMargins && (
              <span
                className={cn(
                  "ml-1.5 text-[11px] font-medium",
                  hasNoCost(b) ? "text-warning-ink" : marginTone(b.marginPct, minMarginPct),
                )}
              >
                {marginText(b)}
              </span>
            )}
          </span>
        </button>
      ))}
    </section>
  );
}
