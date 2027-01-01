import { useAtomSet } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { toast } from "sonner";
import { AiConversionNotice } from "@/components/app/ai-conversion";
import { OpenOriginalQuote } from "@/components/app/original-quote";
import { useAccess } from "@/lib/access";
import { markQuoteAiReviewedAtom, quoteWorkflowKeys } from "@/rpc/quote-workflow";
import { noPriceRead } from "./list-prices";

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
  const notRead =
    quote.aiConversion?.reviewedAt === null &&
    noPriceRead({ aiUnreviewed: true, breaks: quote.breaks });
  const notice = (
    <AiConversionNotice
      conversion={quote.aiConversion}
      what="quote"
      original={
        // Only the old quotes' files are kept with the quote.
        quote.aiConversion?.sourceFile.startsWith("04 Quotes/") && (
          <OpenOriginalQuote
            kind="quote"
            recordKey={String(quote.quoteNo)}
            conversion={quote.aiConversion}
          />
        )
      }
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
  return notRead ? (
    <div className="space-y-2">
      {notice}
      <p className="text-warning-ink px-4 text-sm font-medium">
        No price was read from the original. The prices on this quote are RL One's own calculation,
        with the minimum order charge in them where it applies: type what the customer was quoted.
      </p>
    </div>
  ) : (
    notice
  );
}
