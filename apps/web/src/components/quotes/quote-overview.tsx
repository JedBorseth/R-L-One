import type { Quote } from "@rl-one/domain";
import { unitPriceText } from "@rl-one/domain/quoting";
import { Link } from "@tanstack/react-router";
import { ArrowLeftIcon } from "lucide-react";
import { Code, PageHeader, Panel } from "@/components/app/page";
import { PriceHistoryPanel } from "@/components/app/price-history";
import { RecordNav } from "@/components/app/record-nav";
import { CommentThread } from "@/components/comments/comment-thread";
import { condensedTable } from "@/components/data-table/condensed";
import { HistoryButton } from "@/components/history/history-sheet";
import { OrderLink, SpecLink } from "@/components/links";
import { formatBreakTotalIn } from "@/components/quotes/break-total";
import { ConvertedSpecWaiting, convertedItem } from "@/components/quotes/converted-spec";
import { QuoteCustomer } from "@/components/quotes/quote-customer";
import { useAccess } from "@/lib/access";
import { useQuoteCurrency } from "@/lib/customer-currency";
import { formatCadIn, formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import { AlsoBilled } from "./also-billed";
import { ApprovalBar } from "./approval-bar";
import {
  ApprovalBadge,
  approvalBesideStatus,
  isExpired,
  QuoteStandingBadge,
  quoteTypeTitle,
} from "./editor/badges";
import { NotesEditor } from "./notes-editor";
import { QuoteAiConversion } from "./quote-ai-conversion";
import { QuoteTimeline } from "./quote-timeline";
import { RecentQuotes } from "./recent-quotes";

/**
 * A saved quote for staff who don't see the quoting engine's workings (`seesQuoteWorkings`):
 * what was quoted, to whom, its quantities (and prices with `prices.view`), notes and
 * history. The editor, which prices quotes live from the rate tables, is never shown to them.
 */
export function QuoteOverview({
  quote,
  userId,
}: {
  readonly quote: Quote;
  readonly userId: string;
}) {
  const seePrices = useAccess().can("prices.view");
  return (
    <>
      <PageHeader
        eyebrow={
          <Link
            to="/quotes"
            className="hover:text-foreground inline-flex items-center gap-1 transition-colors"
          >
            <ArrowLeftIcon className="size-3.5" />
            All quotes
          </Link>
        }
        title={
          <span className="inline-flex items-baseline gap-2">
            Quote <Code className="text-2xl">{quote.reference}</Code>
          </span>
        }
        description={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <QuoteStandingBadge quote={quote} />
            {approvalBesideStatus(quote) && <ApprovalBadge quote={quote} />}
            {isExpired(quote) && (
              <span className="text-warning-ink text-xs font-medium">
                Expired {formatDate(quote.validUntil)}
              </span>
            )}
            <span>
              {quoteTypeTitle(quote.quoteType)}
              {quote.customerName && (
                <>
                  {" · "}
                  <QuoteCustomer quote={quote} />
                </>
              )}
            </span>
          </span>
        }
        actions={
          <>
            <RecordNav list="pageQuotes" current={String(quote.quoteNo)} />
            <RecentQuotes quote={quote} userId={userId} />
            <HistoryButton
              kind="quote"
              recordKey={quote.quoteNo}
              title={`Quote ${quote.reference}`}
            />
          </>
        }
      />

      <QuoteAiConversion quote={quote} onChanged={() => {}} />

      <ApprovalBar quote={quote} onChanged={() => {}} />

      {(quote.specNo !== null || quote.salesOrderNo !== null) && (
        <p className="bg-success-soft text-success-ink rounded-xl px-4 py-3 text-sm">
          Converted
          {quote.specNo !== null && (
            <>
              {" "}
              to item{" "}
              <SpecLink specNo={quote.specNo}>{convertedItem(quote, quote.specNo)}</SpecLink>
            </>
          )}
          {quote.salesOrderNo !== null && (
            <>
              {" "}
              with order <OrderLink orderNo={quote.salesOrderNo} />
            </>
          )}
          .
          {quote.specNo !== null && quote.salesOrderNo === null && (
            <ConvertedSpecWaiting specNo={quote.specNo} />
          )}
        </p>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(320px,380px)]">
        <div className="flex min-w-0 flex-col gap-6">
          <Panel title="Quote details">
            <QuoteFacts quote={quote} />
          </Panel>

          <Panel
            title={seePrices ? "Price by volume" : "Quantities"}
            description={seePrices ? "CAD, as last saved" : "Prices are not shown for your role"}
          >
            <QuotePrices quote={quote} />
          </Panel>

          <PriceHistoryPanel of={quote} />

          <Panel title="Notes" contentClassName="grid gap-4 md:grid-cols-2">
            <Fact label="Notes for the customer">{quote.customerNotes || "—"}</Fact>
            <Fact label="Internal notes">{quote.internalNotes || "—"}</Fact>
            <Fact label="New tooling">{quoteToolingText(quote) || "—"}</Fact>
          </Panel>
        </div>

        <aside className="flex min-w-0 flex-col gap-6">
          <Panel
            title="Comments"
            description="Feedback and questions about this quote. Type @ to mention someone."
          >
            <CommentThread kind="quote" recordKey={String(quote.quoteNo)} />
          </Panel>
          <Panel
            title="Customer requirements"
            description="What the customer needs, for whoever approves and makes it"
          >
            <NotesEditor value={quote.notesDoc} onChange={() => {}} readOnly />
          </Panel>
          <Panel title="History">
            <QuoteTimeline events={quote.events} />
          </Panel>
        </aside>
      </div>
    </>
  );
}

/** What was quoted, to whom, by whom and until when. */
export function QuoteFacts({ quote }: { readonly quote: Quote }) {
  return (
    <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      <Fact label="Title">{quote.title || "Untitled"}</Fact>
      <Fact label="Customer's name for it">{quote.yourRef || "—"}</Fact>
      <Fact label="Customer">
        {quote.customerCode !== null ? <QuoteCustomer quote={quote} /> : "No customer"}
      </Fact>
      <Fact label="What">{quote.description || "—"}</Fact>
      <Fact label="Quoted by">{quote.createdByName ?? quote.createdBy ?? "—"}</Fact>
      <Fact label="Quote date">{formatDate(quote.quoteDate)}</Fact>
      <Fact label="Valid until">{formatDate(quote.validUntil)}</Fact>
    </dl>
  );
}

/** The quote's quantities, with their prices for staff who see prices. */
export function QuotePrices({ quote }: { readonly quote: Quote }) {
  const seePrices = useAccess().can("prices.view");
  const breaks = quote.breaks.filter((b) => b.quantity > 0);
  const currency = useQuoteCurrency(quote);
  if (breaks.length === 0) {
    return <p className="text-muted-foreground text-sm">No quantities priced yet.</p>;
  }
  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-md border">
        <table data-many-lines="" className={cn("w-full text-sm", condensedTable)}>
          <thead className="text-muted-foreground bg-muted/50 text-xs">
            <tr>
              <th className="px-3 py-2 text-right font-medium">Quantity</th>
              {seePrices && (
                <>
                  <th className="px-3 py-2 text-right font-medium">Unit price</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </>
              )}
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {breaks.map((b) => (
              <tr key={b.seq} className="border-t">
                <td className="px-3 py-1.5 text-right">{formatInteger(b.quantity)}</td>
                {seePrices && (
                  <>
                    <td className="px-3 py-1.5 text-right">
                      {formatCadIn(b.unitPrice, currency, unitPriceText)}
                    </td>
                    <td className="px-3 py-1.5 text-right">{formatBreakTotalIn(b, currency)}</td>
                  </>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <AlsoBilled quote={quote} />
    </div>
  );
}

/** New tooling the quote asks for, in words; "" for none. */
export const quoteToolingText = (quote: Quote) =>
  [
    quote.tooling.newDie ? "New die needed" : "",
    quote.tooling.newPlates
      ? `New print plate needed${
          quote.tooling.plateColours.length > 0 ? ` (${quote.tooling.plateColours.join(", ")})` : ""
        }`
      : "",
  ]
    .filter((s) => s !== "")
    .join("; ");

export function Fact({
  label,
  children,
}: {
  readonly label: string;
  readonly children: React.ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 break-words whitespace-pre-wrap">{children}</dd>
    </div>
  );
}
