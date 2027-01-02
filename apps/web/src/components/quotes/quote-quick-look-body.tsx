import { useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowUpRightIcon, CalculatorIcon } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyMessage } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import { SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { formatDate } from "@/lib/format";
import { quoteQuery } from "@/rpc/quotes";
import { ApprovalBar } from "./approval-bar";
import {
  ApprovalBadge,
  approvalBesideStatus,
  approvalKey,
  isExpired,
  QuoteStandingBadge,
  quoteTypeTitle,
} from "./editor/badges";
import { QuoteAiConversion } from "./quote-ai-conversion";
import { QuoteCustomer } from "./quote-customer";
import { Fact, QuoteFacts, QuotePrices, quoteToolingText } from "./quote-overview";
import { LoadingQuote } from "./quote-quick-look";

export function QuoteQuickLookBody({
  quoteNo,
  onAnswered,
}: {
  readonly quoteNo: number;
  readonly onAnswered: () => void;
}) {
  const result = useAtomValue(quoteQuery(quoteNo));
  return AsyncResult.builder(result)
    .onInitial(() => <LoadingQuote />)
    .onFailure((cause) => (
      <>
        <SheetHeader className="border-b p-5">
          <SheetTitle>Quote</SheetTitle>
          <SheetDescription>Not available</SheetDescription>
        </SheetHeader>
        <EmptyMessage
          icon={CalculatorIcon}
          title="This quote couldn't be loaded"
          description={describeCause(cause)}
        />
      </>
    ))
    .onSuccess((quote) => <QuoteQuickLookView quote={quote} onAnswered={onAnswered} />)
    .render();
}

/** An approver's answer, which takes the quote off the list of those waiting. */
const isAnswer = (status: Quote["approvalStatus"]) =>
  status === "approved" || status === "changes" || status === "rejected";

function QuoteQuickLookView({
  quote,
  onAnswered,
}: {
  readonly quote: Quote;
  readonly onAnswered: () => void;
}) {
  const access = useAccess();
  // The approver's panel has the prices beside their costs and margins.
  const pricesInApproval =
    access.can("margins.view") &&
    access.can("prices.view") &&
    access.canCall("decideQuote") &&
    quote.canApprove &&
    !quote.aiUnreviewed &&
    (quote.status === "draft" || quote.status === "sent") &&
    approvalKey(quote) !== null;
  const tooling = quoteToolingText(quote);
  return (
    <>
      <SheetHeader className="space-y-1 border-b p-5">
        <div className="flex flex-wrap items-center gap-2.5 pr-40">
          <SheetTitle className="text-lg tracking-tight">
            Quote <span className="font-mono">{quote.reference}</span>
          </SheetTitle>
          <QuoteStandingBadge quote={quote} />
          {approvalBesideStatus(quote) && <ApprovalBadge quote={quote} />}
        </div>
        <SheetDescription className="text-foreground text-sm">
          {quote.title || "Untitled"}
        </SheetDescription>
        <div className="text-muted-foreground flex flex-wrap items-baseline gap-x-2 text-xs">
          <span>{quoteTypeTitle(quote.quoteType)}</span>
          {quote.customerName && (
            <>
              <span aria-hidden>·</span>
              <QuoteCustomer quote={quote} />
            </>
          )}
          {isExpired(quote) && (
            <span className="text-warning-ink font-medium">
              Expired {formatDate(quote.validUntil)}
            </span>
          )}
        </div>
      </SheetHeader>
      <div className="space-y-6 p-5">
        <QuoteAiConversion quote={quote} onChanged={() => {}} />
        <ApprovalBar
          quote={quote}
          onChanged={(next) => {
            if (quote.approvalStatus === "submitted" && isAnswer(next.approvalStatus)) onAnswered();
          }}
        />
        <Section title="Quote details">
          <QuoteFacts quote={quote} />
        </Section>
        {!pricesInApproval && (
          <Section title={access.can("prices.view") ? "Price by volume" : "Quantities"}>
            <QuotePrices quote={quote} />
          </Section>
        )}
        {(quote.customerNotes || quote.internalNotes || tooling) && (
          <Section title="Notes">
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {quote.customerNotes && (
                <Fact label="Notes for the customer">{quote.customerNotes}</Fact>
              )}
              {quote.internalNotes && <Fact label="Internal notes">{quote.internalNotes}</Fact>}
              {tooling && <Fact label="New tooling">{tooling}</Fact>}
            </dl>
          </Section>
        )}
      </div>
      <SheetFooter className="bg-background/90 sticky bottom-0 mt-auto border-t p-4 backdrop-blur">
        <Button asChild>
          <Link to="/quotes/$quoteNo" params={{ quoteNo: String(quote.quoteNo) }}>
            Open full quote
            <ArrowUpRightIcon />
          </Link>
        </Button>
      </SheetFooter>
    </>
  );
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-2.5 text-[13px] font-semibold tracking-[-0.01em]">{title}</h3>
      {children}
    </section>
  );
}
