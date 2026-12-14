import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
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
  printBlockers,
  WithQuotingContext,
} from "@/components/quotes/workflow/print-page";
import { Button } from "@/components/ui/button";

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
                  title={`Quote ${reference} · customer copy`}
                  back={<BackToQuote quoteNo={no} reference={reference} />}
                  actions={
                    blockers.length === 0 && (
                      <>
                        <Button variant="outline" asChild>
                          <Link to="/quotes/print" search={{ nos: String(no) }}>
                            <FilesIcon />
                            Add more quotes
                          </Link>
                        </Button>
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
                    <QuoteDocument quotes={quotes} ctx={ctx} />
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
