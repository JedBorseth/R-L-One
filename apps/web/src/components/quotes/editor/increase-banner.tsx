import type { Quote } from "@rl-one/domain";
import { roundUnitPrice } from "@rl-one/domain/quoting";
import { TrendingUpIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatDate, formatInteger } from "@/lib/format";
import { formatQuotedUnitPrice } from "../price-table";
import { increasePctText } from "../requote-dialog";

/**
 * A sent or won quote dated before a customer price increase that has since taken effect
 * (rl-erp round 26, `incBanner`): what a reorder would cost now, at the quantity won (else
 * the largest break), and a button to requote with the increase. The quote itself is
 * unchanged. Prices show only to staff who see them.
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
  if (inc === null || !(quote.status === "sent" || quote.status === "won")) return null;
  if (quote.replacedBy !== null) return null;
  const wonQty = quote.versions.find((v) => v.quoteNo === quote.quoteNo)?.wonQuantity ?? null;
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
        {at && at.unitPrice !== null && (
          <>
            {" "}
            → reorders price at{" "}
            <b>{formatQuotedUnitPrice(roundUnitPrice(at.unitPrice * inc.factor))}</b> each at{" "}
            {formatInteger(at.quantity)}, quoted {formatQuotedUnitPrice(at.unitPrice)}
          </>
        )}
        <span className="opacity-80"> · {names} · the quote itself is unchanged.</span>
      </span>
      {canRequote && (
        <Button size="sm" variant="outline" onClick={onRequote}>
          Requote with the increase
        </Button>
      )}
    </div>
  );
}
