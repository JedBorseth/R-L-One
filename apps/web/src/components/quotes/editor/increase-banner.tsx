import type { Quote } from "@rl-one/domain";
import { roundUnitPrice, unitPriceText } from "@rl-one/domain/quoting";
import { TrendingUpIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, formatInteger } from "@/lib/format";
import { noPriceRead } from "../list-prices";
import { increasePctText } from "../requote-reason";

/**
 * A sent or won quote, or an old one read in from its letter, dated before a customer price
 * increase that has since taken effect (rl-erp round 26, `incBanner`): what a reorder would cost now, at the quantity won (else
 * the largest break), and a button to requote with the increase. The quote itself is
 * unchanged. A draft cannot be requoted: converting it, or dating it today, offers the
 * increase. Prices show only to staff who see them, and never RL One's own figure for an old quote
 * whose price was not read (`noPriceRead`): nobody quoted it.
 */
export function IncreaseBanner({
  quote,
  canRequote,
  onRequote,
}: {
  readonly quote: Quote;
  readonly canRequote: boolean;
  readonly onRequote: () => void;
}) {
  const inc = quote.priceIncreaseSince;
  if (inc === null || quote.status === "lost") return null;
  if (quote.replacedBy !== null) return null;
  const wonQty = quote.versions.find((v) => v.quoteNo === quote.quoteNo)?.wonQuantity ?? null;
  const notRead = noPriceRead(quote);
  const priced = quote.breaks.filter((b) => b.quantity > 0 && b.unitPrice !== null);
  const at =
    (wonQty !== null ? priced.find((b) => b.quantity === wonQty) : undefined) ?? priced.at(-1);
  const dates = inc.increases.map((i) => formatDate(i.effectiveDate)).join(", ");
  const names = inc.increases.map((i) => i.name).join(", ");
  return (
    <div
      role="note"
      aria-label="Price increase since this quote"
      className="bg-warning-soft text-warning-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <TrendingUpIcon className="size-4 shrink-0" />
      <span className="flex-1">
        Price increase since this quote: <b>{increasePctText(inc.pct)}</b> (from {dates})
        {notRead && ", and the price quoted was not read: see the original"}
        {!notRead && at && at.unitPrice !== null && (
          <>
            {" "}
            → reorders price at <b>{unitPriceText(roundUnitPrice(at.unitPrice * inc.factor))}</b>{" "}
            each at {formatInteger(at.quantity)}, quoted {unitPriceText(at.unitPrice)}
          </>
        )}
        <span className="opacity-80"> · {names} · the quote itself is unchanged.</span>
      </span>
      {canRequote && quote.status !== "draft" && (
        <Button size="sm" variant="outline" onClick={onRequote}>
          Requote with the increase
        </Button>
      )}
    </div>
  );
}
