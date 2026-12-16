import { useAtomSet } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { AiConversionNotice } from "@/components/app/ai-conversion";
import { useAccess } from "@/lib/access";
import { markQuoteAiReviewedAtom, quoteWorkflowKeys } from "@/rpc/quote-workflow";

/** Where a quote converted by AI came from, and marking it checked. */
export function QuoteAiConversion({
  quote,
  onChanged,
}: {
  readonly quote: Quote;
  readonly onChanged: (quote: Quote) => void;
}) {
  const { canCall } = useAccess();
  const mark = useAtomSet(markQuoteAiReviewedAtom, { mode: "promiseExit" });
  return (
    <AiConversionNotice
      conversion={quote.aiConversion}
      what="quote"
      canCheck={canCall("markQuoteAiReviewed")}
      onCheck={async () => {
        const exit = await mark({
          payload: { quoteNo: quote.quoteNo },
          reactivityKeys: quoteWorkflowKeys(quote.quoteNo),
        });
        if (Exit.isSuccess(exit)) {
          toast.success(`Quote ${quote.reference} is checked`);
          onChanged(exit.value);
        }
        return exit;
      }}
    />
  );
}
