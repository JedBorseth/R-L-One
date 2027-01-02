import { awaitsConversion, type Quote } from "@rl-one/domain";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { useUndoDecision } from "./quote-status-menu";

/** What a won quote waiting for conversion says of itself: who won it, their note, and undo. */
export function AwaitingConversion({
  quote,
  onChanged,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
}) {
  const access = useAccess();
  const { undo, pending } = useUndoDecision(onChanged);
  if (!awaitsConversion(quote)) return null;
  const won = quote.events.findLast((e) => e.action === "won");
  return (
    <>
      <span className="min-w-0 flex-1">
        Won
        {won
          ? ` ${formatDate(won.createdAt)}${won.createdByName ? ` by ${won.createdByName}` : ""}`
          : ""}
        , waiting to be converted to an item and order.
        {won && won.note.trim() !== "" && (
          <span className="mt-0.5 block font-medium whitespace-pre-wrap">{won.note}</span>
        )}
      </span>
      {access.canCall("setQuoteStatus") && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => void undo(quote)}>
          Not won yet
        </Button>
      )}
    </>
  );
}
