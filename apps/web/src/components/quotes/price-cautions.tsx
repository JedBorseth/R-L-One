import type { Quote } from "@rl-one/domain";
import { hasNoCost, type PriceCaution, priceCautions } from "@rl-one/domain/quoting";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { earlierPricesOf } from "./earlier-prices";
import { copyBreaks } from "./quote-copy";

/** What is odd about the prices, one line each, with what can be done about it under them. */
export function PriceCautionList({
  cautions,
  children,
  className,
}: {
  readonly cautions: ReadonlyArray<PriceCaution>;
  readonly children?: ReactNode;
  readonly className?: string | undefined;
}) {
  if (cautions.length === 0) return null;
  return (
    <div
      role="note"
      aria-label="Check the prices"
      className={cn(
        "bg-warning-soft text-warning-ink grid gap-1.5 rounded-md px-3 py-2 text-sm",
        className,
      )}
    >
      {cautions.map((c) => (
        <p key={c.kind} className="flex items-start gap-2">
          <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{c.message}</span>
        </p>
      ))}
      {children}
    </div>
  );
}

/**
 * The same before a saved quote goes anywhere: to the customer (`sent`, only the prices that go),
 * to an approver or to an order. Nothing is refused; the prices are to be looked at first.
 */
export function QuotePriceCautions({
  quote,
  sent = false,
  named = false,
}: {
  readonly quote: Quote;
  readonly sent?: boolean;
  /** Says which quote, where several are listed together. */
  readonly named?: boolean;
}) {
  return (
    <PriceCautionList
      cautions={priceCautions(
        sent ? copyBreaks(quote) : quote.breaks,
        quote.priceOverrides,
        earlierPricesOf(quote),
      ).map((c) => (named ? { ...c, message: `${quote.reference}: ${c.message}` } : c))}
    />
  );
}

/** A margin as shown: "32.5%", or "no cost" when there is none behind the price. */
export const marginText = (b: Parameters<typeof hasNoCost>[0]) =>
  hasNoCost(b) ? "no cost" : b.marginPct == null ? "—" : `${b.marginPct.toFixed(1)}%`;
