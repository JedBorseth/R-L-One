import type { SalesOrderLine } from "@rl-one/domain";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { dateTime, formatMoneyIn } from "@/lib/format";

/**
 * What staff should know about a line's price, beside it: rolled back from a price increase
 * (who, when, why), typed by hand rather than taken from file, accepted below the break's
 * minimum order value, or carrying an increase.
 */
export function LinePriceNotes({ line }: { readonly line: SalesOrderLine }) {
  const notes: Array<{ label: string; detail: string; tone: string }> = [];
  if (line.rolledBackAt !== null) {
    notes.push({
      label: "Rolled back",
      detail: [
        `Back to the price before ${line.rolledBackIncreaseName ? `"${line.rolledBackIncreaseName}"` : "the increase"}`,
        line.rolledBackFrom !== null
          ? `(was ${formatMoneyIn(line.rolledBackFrom, line.currencyCode)})`
          : "",
        `by ${line.rolledBackBy ?? "someone"} on ${dateTime(line.rolledBackAt)}: ${line.rollbackReason}`,
      ]
        .filter(Boolean)
        .join(" "),
      tone: "text-info-ink",
    });
  } else if (line.priceIncreaseName !== null && line.preIncreasePrice !== null) {
    notes.push({
      label: "New price",
      detail: `Includes "${line.priceIncreaseName}" (was ${formatMoneyIn(line.preIncreasePrice, line.currencyCode)})`,
      tone: "text-muted-foreground",
    });
  }
  if (line.priceSource === "manual") {
    notes.push({
      label: "Price typed",
      detail:
        "Typed by hand, not the quote's or the customer's price on file. Amend the line to re-price it from file.",
      tone: "text-info-ink",
    });
  }
  if (line.belowMinOrderValue !== null) {
    notes.push({
      label: "Below minimum",
      detail: `Below the ${formatMoneyIn(line.belowMinOrderValue, line.currencyCode)} minimum order value; accepted by ${line.belowMinAcceptedBy ?? "someone"}`,
      tone: "text-warning-ink",
    });
  }
  if (notes.length === 0) return null;
  return (
    <span className="flex gap-2 text-[11px]">
      {notes.map((n) => (
        <Tooltip key={n.label}>
          <TooltipTrigger asChild>
            <button type="button" className={`${n.tone} cursor-help underline decoration-dotted`}>
              {n.label}
            </button>
          </TooltipTrigger>
          <TooltipContent className="max-w-xs">{n.detail}</TooltipContent>
        </Tooltip>
      ))}
    </span>
  );
}
