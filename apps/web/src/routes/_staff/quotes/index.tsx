import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { QuoteList, QuoteStats, QuoteStatsSkeleton } from "@/components/quotes/quote-list";
import { type QuoteTab, quoteTabs } from "@/components/quotes/quote-tabs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

interface QuotesSearch {
  readonly tab?: QuoteTab;
  /** On the Lost tab: a lost reason code. */
  readonly reason?: string;
}

export const Route = createFileRoute("/_staff/quotes/")({
  validateSearch: (search: Record<string, unknown>): QuotesSearch => {
    if (!quoteTabs.includes(search.tab as QuoteTab) || search.tab === "all") return {};
    const tab = search.tab as QuoteTab;
    return tab === "lost" && typeof search.reason === "string" && search.reason !== ""
      ? { tab, reason: search.reason }
      : { tab };
  },
  component: QuotesPage,
});

/** Offered only to staff who can create quotes. */
function NewQuoteButton() {
  if (!useAccess().canCall("createQuote")) return null;
  return (
    <Button asChild>
      <Link to="/quotes/new">
        <PlusIcon />
        New quote
      </Link>
    </Button>
  );
}

function QuotesPage() {
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  return (
    <Page>
      <PageHeader
        title="Quotes"
        description="Price work from the board price books and real labour, get it approved, then turn the winner into an item."
        actions={<NewQuoteButton />}
      />
      <ClientOnly fallback={<QuoteStatsSkeleton />}>
        <QuoteStats />
      </ClientOnly>
      <ClientOnly
        fallback={
          <Panel>
            <DataTableSkeleton columns={8} />
          </Panel>
        }
      >
        <QuoteList
          tab={search.tab ?? "all"}
          onTabChange={(tab) => navigate({ search: tab === "all" ? {} : { tab }, replace: true })}
          lostReason={search.reason}
          onLostReasonChange={(reason) =>
            navigate({ search: reason ? { tab: "lost", reason } : { tab: "lost" }, replace: true })
          }
          onOpen={(quoteNo) =>
            navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(quoteNo) } })
          }
          newQuoteAction={<NewQuoteButton />}
        />
      </ClientOnly>
    </Page>
  );
}
