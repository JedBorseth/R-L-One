import type { Quote } from "@rl-one/domain";
import { SendIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

/** The drafts on a customer's copy that can be marked sent, for staff who may. */
export const useDraftsToMark = (quotes: ReadonlyArray<Quote>): ReadonlyArray<Quote> => {
  const canMark = useAccess().canCall("sendQuote");
  return canMark ? quotes.filter((q) => q.status === "draft" && !q.needsApproval) : [];
};

/** The button that opens the dialog. */
export function MarkSentButton({
  drafts,
  onClick,
}: {
  readonly drafts: ReadonlyArray<Quote>;
  readonly onClick: () => void;
}) {
  if (drafts.length === 0) return null;
  return (
    <Button variant="outline" onClick={onClick}>
      <SendIcon />
      {drafts.length === 1 ? "Mark sent" : `Mark ${drafts.length} sent`}
    </Button>
  );
}
