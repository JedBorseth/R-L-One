import { useAtomValue } from "@effect/atom-react";
import type { Quote } from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { FilesIcon } from "lucide-react";
import { QuoteDocument } from "@/components/quotes/quote-document";
import {
  BackToQuote,
  BackToQuotes,
  Blocked,
  DocumentSkeleton,
  LoadQuotes,
  MarkSentButton,
  PrintButton,
  PrintShell,
  printableAlone,
  printBlockers,
  quoteFileName,
  WithQuotingContext,
} from "@/components/quotes/workflow/print-page";
import { Button } from "@/components/ui/button";
import { customerQuotesQuery } from "@/rpc/quote-workflow";

/**
 * The customer's copy of one quote, ready to print (rl-erp's quote PDF). The `_` keeps it out
 * of the editor's layout so it prints on its own. OWNER: quote workflow web agent.
 */
export const Route = createFileRoute("/_staff/quotes/$quoteNo_/print")({
  component: QuotePrintPage,
});

function QuotePrintPage() {
  const { quoteNo } = Route.useParams();
  const no = Number(quoteNo);
  if (!Number.isInteger(no) || no <= 0) {
    return (
      <PrintShell title="Customer copy" back={<BackToQuotes />}>
        <Blocked reasons={[`"${quoteNo}" is not a quote number.`]} />
      </PrintShell>
    );
  }
  const loading = (
    <PrintShell title={`Quote ${no}`} back={<BackToQuote quoteNo={no} />}>
      <DocumentSkeleton />
    </PrintShell>
  );
  return (
    <ClientOnly fallback={loading}>
      <WithQuotingContext fallback={loading}>
        {(ctx) => (
          <LoadQuotes key={no} nos={[no]} fallback={loading}>
            {(quotes) => {
              const blockers = printBlockers(quotes);
              const reference = quotes[0]?.reference ?? String(no);
              return (
                <PrintShell
                  fileName={quoteFileName(quotes)}
                  title={`Quote ${reference} · customer copy`}
                  back={<BackToQuote quoteNo={no} reference={reference} />}
                  actions={
                    blockers.length === 0 && (
                      <>
                        <MarkSentButton quotes={quotes} />
                        <PrintButton />
                      </>
                    )
                  }
                >
                  {blockers.length > 0 ? (
                    <Blocked reasons={blockers}>
                      <Button variant="outline" asChild>
                        <Link to="/quotes/$quoteNo" params={{ quoteNo: String(no) }}>
                          Open quote {reference}
                        </Link>
                      </Button>
                    </Blocked>
                  ) : (
                    <>
                      {quotes[0] && <AddMoreQuotes quote={quotes[0]} />}
                      <QuoteDocument quotes={quotes} ctx={ctx} />
                    </>
                  )}
                </PrintShell>
              );
            }}
          </LoadQuotes>
        )}
      </WithQuotingContext>
    </ClientOnly>
  );
}

/**
 * Offers to put the customer's other quotes on the same document (`/quotes/print`), saying
 * how many can go on it, so a rep sending several prices at once finds it.
 */
function AddMoreQuotes({ quote }: { readonly quote: Quote }) {
  return quote.customerCode === null ? null : (
    <AddMoreQuotesFor quote={quote} customerCode={quote.customerCode} />
  );
}

function AddMoreQuotesFor({
  quote,
  customerCode,
}: {
  readonly quote: Quote;
  readonly customerCode: string;
}) {
  const others = useAtomValue(customerQuotesQuery(customerCode));
  const count = AsyncResult.isSuccess(others)
    ? others.value.filter(
        (q) => q.quoteNo !== quote.quoteNo && q.status !== "lost" && printableAlone(q),
      ).length
    : null;
  const customer = quote.customerName ?? customerCode;
  return (
    <section
      aria-label="Add more quotes"
      className="bg-card shadow-card flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between print:hidden"
    >
      <div className="flex items-start gap-3">
        <div className="bg-brand-soft flex size-9 shrink-0 items-center justify-center rounded-lg">
          <FilesIcon className="size-4" />
        </div>
        <div className="space-y-0.5">
          <h2 className="text-sm font-semibold">Sending {customer} more than one quote?</h2>
          <p className="text-muted-foreground text-sm">
            {count === null
              ? "Put several of their quotes on one document, then print it or save it as one PDF."
              : count === 0
                ? "They have no other quotes that can go on it yet (approved, checked and not lost)."
                : `They have ${count} other ${count === 1 ? "quote" : "quotes"} that can go on this document: print them together or save them as one PDF.`}
          </p>
        </div>
      </div>
      {count !== 0 && (
        <Button asChild className="shrink-0">
          <Link to="/quotes/print" search={{ nos: String(quote.quoteNo) }}>
            <FilesIcon />
            Add more quotes from this customer
          </Link>
        </Button>
      )}
    </section>
  );
}
