import { useAtomValue } from "@effect/atom-react";
import { breaksByQuantity, type QuoteSummary } from "@rl-one/domain";
import { hasNoCost, unitPriceText } from "@rl-one/domain/quoting";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FlagIcon } from "lucide-react";
import { formatInteger, formatMoney } from "@/lib/format";
import { cn } from "@/lib/utils";
import { quotingSetupAtom } from "@/rpc/quoting-setup";
import { marginText } from "./price-cautions";
import { marginTone } from "./price-table";

/**
 * A quote's prices as the quotes list and the customer's Quotes tab show them: the one at the
 * smallest quantity on the quote's own row, the rest under it when it is opened.
 */

type Break = QuoteSummary["breaks"][number];
/** With `notRead`, what RL One worked the price out at, when nobody was ever quoted it. */
type ListedBreak = Pick<Break, "seq" | "quantity" | "unitPrice" | "marginPct" | "total"> & {
  readonly unitCost: Break["unitCost"];
  readonly notRead?: number;
};

/**
 * No price could be read from the original of a quote converted by AI, and nobody has checked it
 * or typed one since (docs/quote-import.md, "Prices"). What it holds is RL One's own calculation,
 * often no more than the minimum order charge over the quantity.
 */
export const noPriceRead = (q: Pick<QuoteSummary, "aiUnreviewed" | "breaks">): boolean =>
  q.aiUnreviewed &&
  q.breaks.some((b) => b.unitPrice !== null && b.unitPrice > 0) &&
  !q.breaks.some((b) => b.priceOverride);

const listed = (q: QuoteSummary): ReadonlyArray<ListedBreak> => {
  const breaks = breaksByQuantity(q.breaks);
  return noPriceRead(q)
    ? breaks.map(({ seq, quantity, unitCost, unitPrice }) => ({
        seq,
        quantity,
        unitCost,
        unitPrice: null,
        marginPct: null,
        total: null,
        ...(unitPrice === null ? {} : { notRead: unitPrice }),
      }))
    : breaks;
};

/** The price a closed row shows: the one at the smallest quantity. */
export const minBreak = (q: QuoteSummary): ListedBreak | undefined => listed(q)[0];

/** The others, up from there. */
export const otherBreaks = (q: QuoteSummary) => listed(q).slice(1);

const dash = <span className="text-muted-foreground/50">—</span>;

export const priceCells = {
  quantity: (b: ListedBreak | undefined) =>
    b && b.quantity > 0 ? formatInteger(b.quantity) : dash,
  unitPrice: (b: ListedBreak | undefined) =>
    b?.notRead !== undefined ? (
      <span
        className="text-warning-ink text-xs"
        title={`No price was read from the original quote. RL One works out ${unitPriceText(b.notRead)}.`}
      >
        Not read
      </span>
    ) : b?.unitPrice != null && b.unitPrice > 0 ? (
      unitPriceText(b.unitPrice)
    ) : (
      dash
    ),
  /** Coloured against the approval minimum, as on the quote. A price not worked out has none. */
  margin: (b: ListedBreak | undefined, minMarginPct: number) =>
    b?.marginPct != null && b.unitPrice !== null && b.unitPrice > 0 ? (
      <span
        className={cn(
          "tabular font-medium",
          hasNoCost(b) ? "text-warning-ink" : marginTone(b.marginPct, minMarginPct),
        )}
      >
        {marginText(b)}
      </span>
    ) : (
      dash
    ),
  total: (b: ListedBreak | undefined) =>
    b?.total != null && b.total > 0 ? formatMoney(b.total) : dash,
};

/** The margin a price needs a second look under (Setup › Quoting); 0 when none is set. */
export function useMinMarginPct(): number {
  const setup = useAtomValue(quotingSetupAtom);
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
  const low = listed(quote).filter(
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
