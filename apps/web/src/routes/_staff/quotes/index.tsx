import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { keepTableFilters, type TableSearch, tableSearch } from "@/components/data-table/url-state";
import { QuoteList, QuoteStats, QuoteStatsSkeleton } from "@/components/quotes/quote-list";
import { type QuoteTab, quoteTabs } from "@/components/quotes/quote-tabs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";

interface QuotesSearch extends TableSearch {
  readonly tab?: QuoteTab;
  /** On the Lost tab: a lost reason code. */
  readonly reason?: string;
  /** Every quote open to show all its prices. */
  readonly prices?: "all";
}

export const Route = createFileRoute("/_staff/quotes/")({
  validateSearch: (search: Record<string, unknown>): QuotesSearch => {
    const table: QuotesSearch = {
      ...tableSearch(search),
      ...(search.prices === "all" ? { prices: "all" as const } : {}),
    };
    if (!quoteTabs.includes(search.tab as QuoteTab) || search.tab === "all") return table;
    const tab = search.tab as QuoteTab;
    return tab === "lost" && typeof search.reason === "string" && search.reason !== ""
      ? { ...table, tab, reason: search.reason }
      : { ...table, tab };
  },
  component: QuotesPage,
});

/** What stays when the tab or the lost reason changes: search, filters, sort and open prices. */
const keepView = (s: QuotesSearch): QuotesSearch => ({
  ...keepTableFilters(s),
  ...(s.prices ? { prices: s.prices } : {}),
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
      <PageFigures page="/quotes">
        <ClientOnly fallback={<QuoteStatsSkeleton />}>
          <QuoteStats />
        </ClientOnly>
      </PageFigures>
      <ClientOnly
        fallback={
          <Panel>
            <DataTableSkeleton columns={8} />
          </Panel>
        }
      >
        <QuoteList
          tab={search.tab ?? "all"}
          onTabChange={(tab) =>
            navigate({
              search: (s) => ({ ...keepView(s), ...(tab === "all" ? {} : { tab }) }),
              replace: true,
            })
          }
          lostReason={search.reason}
          onLostReasonChange={(reason) =>
            navigate({
              search: (s) => ({
                ...keepView(s),
                ...(reason ? { tab: "lost" as const, reason } : { tab: "lost" as const }),
              }),
              replace: true,
            })
          }
          showAllPrices={search.prices === "all"}
          onShowAllPricesChange={(all) =>
            navigate({
              search: ({ prices: _, ...s }) => (all ? { ...s, prices: "all" as const } : s),
              replace: true,
              resetScroll: false,
            })
          }
          newQuoteAction={<NewQuoteButton />}
        />
      </ClientOnly>
    </Page>
  );
}
