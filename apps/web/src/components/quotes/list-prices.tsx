import { breaksByQuantity, type QuoteSummary } from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FlagIcon } from "lucide-react";
import { formatInteger, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { marginTone } from "./price-table";
import { useQuotingSetup } from "./use-quoting";

/**
 * A quote's prices as the quotes list and the customer's Quotes tab show them: the one at the
 * smallest quantity on the quote's own row, the rest under it when it is opened.
 */

type Break = QuoteSummary["breaks"][number];

/** The price a closed row shows: the one at the smallest quantity. */
export const minBreak = (q: QuoteSummary): Break | undefined => breaksByQuantity(q.breaks)[0];

/** The others, up from there. */
export const otherBreaks = (q: QuoteSummary) => breaksByQuantity(q.breaks).slice(1);

const dash = <span className="text-muted-foreground/50">—</span>;

export const priceCells = {
  quantity: (b: Break | undefined) => (b && b.quantity > 0 ? formatInteger(b.quantity) : dash),
  unitPrice: (b: Break | undefined) =>
    b?.unitPrice != null && b.unitPrice > 0 ? unitPriceText(b.unitPrice) : dash,
  /**
   * Coloured against the approval minimum, as on the quote. A price not worked out has none, and
   * neither has one with no cost behind it: all of the price is not profit.
   */
  margin: (b: Break | undefined, minMarginPct: number) =>
    b?.marginPct != null && b.unitPrice !== null && b.unitPrice > 0 && b.marginPct >= 100 ? (
      <span className="text-warning-ink text-xs whitespace-nowrap">no cost</span>
    ) : b?.marginPct != null && b.unitPrice !== null && b.unitPrice > 0 ? (
      <span className={cn("tabular font-medium", marginTone(b.marginPct, minMarginPct))}>
        {b.marginPct.toFixed(1)}%
      </span>
    ) : (
      dash
    ),
  total: (b: Break | undefined) => (b?.total != null && b.total > 0 ? formatMoney(b.total) : dash),
};

/** The margin a price needs a second look under (Setup › Quoting); 0 when none is set. */
export function useMinMarginPct(): number {
  const setup = useQuotingSetup();
  return AsyncResult.isSuccess(setup) ? setup.value.settings.approval.minMarginPct : 0;
}

/** "3 prices", beside the title of a quote with more than one. */
export function PriceCount({
  quote,
  noun = "prices",
}: {
  readonly quote: QuoteSummary;
  readonly noun?: "prices" | "quantities";
}) {
  if (quote.breaks.length < 2) return null;
  return (
    <span className="text-muted-foreground shrink-0 text-xs font-normal">
      {quote.breaks.length} {noun}
    </span>
  );
}

/**
 * Says where a quote's margin is below the minimum, so a weak price at another quantity does
 * not hide behind the one shown. Nothing for staff who can't see margins: theirs are blank.
 */
export function LowMarginFlag({
  quote,
  minMarginPct,
}: {
  readonly quote: QuoteSummary;
  readonly minMarginPct: number;
}) {
  const low = breaksByQuantity(quote.breaks).filter(
    (b) =>
      b.marginPct !== null &&
      b.unitPrice !== null &&
      b.unitPrice > 0 &&
      (b.marginPct < 0 || b.marginPct < minMarginPct),
  );
  if (low.length === 0) return null;
  const at =
    low.length > 2
      ? `${low.length} quantities`
      : low.map((b) => formatInteger(b.quantity)).join(" and ");
  return (
    <span
      className="text-critical-ink relative inline-flex shrink-0 items-center gap-1 text-xs font-medium"
      title={`Low margin at ${at}`}
    >
      <FlagIcon aria-hidden="true" className="size-3 fill-current" />
      {/* Shorter in compact view, where it shares the title's line. */}
      <span>
        Low <span className="compact:sr-only">margin </span>at {at}
      </span>
    </span>
  );
}
