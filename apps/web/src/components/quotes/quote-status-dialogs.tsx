import type { Quote, QuoteSummary } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { createContext, type ReactNode, useContext, useState } from "react";
import { SubmitDialog, TakeBackDialog } from "./approval-bar";
import { ConvertQuoteDialog } from "./convert-dialog";
import { LostQuoteDialog } from "./lost-dialog";
import { type QuoteStatusAction, QuoteStatusMenu, useUndoDecision } from "./quote-status-menu";
import { SendQuoteDialog } from "./send-dialog";
import { WonQuoteDialog } from "./won-dialog";

interface StatusHost {
  readonly pick: (action: QuoteStatusAction, quote: Quote) => void;
  readonly canReview: boolean;
}

const StatusHostContext = createContext<StatusHost | null>(null);

/**
 * Lets every quote in a list change its status in place. The dialogs live here, around the list,
 * not in the rows: a quote leaves the tab it was on as its status changes, and its row with it.
 */
export function QuoteStatusHost({
  onReview,
  children,
}: {
  /** Opens a quote for an approver to look over; left out, approving is not offered. */
  readonly onReview?: (quoteNo: number) => void;
  readonly children: ReactNode;
}) {
  const navigate = useNavigate();
  const [quote, setQuote] = useState<Quote | null>(null);
  const [action, setAction] = useState<QuoteStatusAction | null>(null);
  const { undo } = useUndoDecision(() => {});
  const close = () => setAction(null);
  const dialog = (a: QuoteStatusAction) => ({
    open: action === a,
    onOpenChange: (open: boolean) => setAction(open ? a : null),
  });
  const onRequoted = (q: Quote) => {
    close();
    void navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(q.quoteNo) } });
  };
  const host: StatusHost = {
    canReview: onReview !== undefined,
    pick: (picked, q) => {
      if (picked === "undo") return void undo(q);
      if (picked === "approve") return onReview?.(q.quoteNo);
      setQuote(q);
      setAction(picked);
    },
  };
  return (
    <StatusHostContext.Provider value={host}>
      {children}
      {quote !== null && (
        // One quote at a time: what was typed for another is not kept.
        <div key={quote.quoteNo} className="contents">
          <WonQuoteDialog quote={quote} {...dialog("won")} onDone={close} />
          <LostQuoteDialog quote={quote} {...dialog("lost")} onDone={close} />
          <SendQuoteDialog
            quote={quote}
            {...dialog("send")}
            onDone={close}
            onChanged={setQuote}
            onRequoted={onRequoted}
          />
          <SubmitDialog quote={quote} {...dialog("submit")} onChanged={close} />
          <TakeBackDialog quote={quote} {...dialog("takeBack")} onChanged={close} />
          <ConvertQuoteDialog
            quote={quote}
            {...dialog("convert")}
            onConverted={close}
            onChanged={setQuote}
            onRequoted={onRequoted}
          />
        </div>
      )}
    </StatusHostContext.Provider>
  );
}

/** A quote's status on a list, changed from there (inside a `QuoteStatusHost`). */
export function QuoteStatusCell({ quote }: { readonly quote: QuoteSummary }) {
  const host = useContext(StatusHostContext);
  if (host === null) throw new Error("QuoteStatusCell needs a QuoteStatusHost around it");
  return <QuoteStatusMenu quote={quote} canReview={host.canReview} onPick={host.pick} />;
}
