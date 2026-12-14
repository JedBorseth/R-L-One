import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { QuoteList, QuoteStats, QuoteStatsSkeleton } from "@/components/quotes/quote-list";
import { type QuoteTab, quoteTabs } from "@/components/quotes/quote-tabs";
import { Button } from "@/components/ui/button";

interface QuotesSearch {
  readonly tab?: QuoteTab;
}

export const Route = createFileRoute("/_staff/quotes/")({
  validateSearch: (search: Record<string, unknown>): QuotesSearch =>
    quoteTabs.includes(search.tab as QuoteTab) && search.tab !== "all"
      ? { tab: search.tab as QuoteTab }
      : {},
  component: QuotesPage,
});

function NewQuoteButton() {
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
        description="Price work from the board price books and real labour, get it approved, then turn the winner into a spec."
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
          onOpen={(quoteNo) =>
            navigate({ to: "/quotes/$quoteNo", params: { quoteNo: String(quoteNo) } })
          }
          newQuoteAction={<NewQuoteButton />}
        />
      </ClientOnly>
    </Page>
  );
}
