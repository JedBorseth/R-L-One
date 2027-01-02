import { ClientOnly, createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { PlusIcon } from "lucide-react";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { PageFigures } from "@/components/app/page-figures";
import { DataTableSkeleton } from "@/components/data-table/data-table";
import { keepTableFilters, type TableSearch, tableSearch } from "@/components/data-table/url-state";
import { QuoteList } from "@/components/quotes/quote-list";
import { QuoteQuickLook } from "@/components/quotes/quote-quick-look";
import { QuoteStats, QuoteStatsSkeleton } from "@/components/quotes/quote-stats";
import { type QuoteTab, quoteTabs } from "@/components/quotes/quote-tabs";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { given } from "@/lib/given";
import { day, onlyParams } from "@/lib/search-params";

interface QuotesSearch extends TableSearch {
  readonly tab?: QuoteTab;
  /** Only quotes the user started. */
  readonly mine?: true;
  /** Only drafts and sent quotes past their valid-until date. */
  readonly expired?: true;
  /** Only quotes dated from this day, and up to this one. */
  readonly from?: string;
  readonly to?: string;
  /** Only quotes won from this day, and up to this one: the dashboard's "Quotes won". */
  readonly wonFrom?: string;
  readonly wonTo?: string;
  /** On the Lost tab: a lost reason code. */
  readonly reason?: string;
  /** Every quote open to show all its prices. */
  readonly prices?: "all";
  /** The quote open in the quick look. */
  readonly quote?: number;
}

/** The tabs with quotes that can run out: a won or lost one is decided. */
const canExpire = (tab: unknown) => tab !== "convert" && tab !== "won" && tab !== "lost";

export const Route = createFileRoute("/_staff/quotes/")({
  validateSearch: onlyParams((search: Record<string, unknown>): QuotesSearch => {
    const table: QuotesSearch = {
      ...tableSearch(search),
      ...given({
        quote:
          typeof search.quote === "number" && Number.isInteger(search.quote) && search.quote > 0
            ? search.quote
            : undefined,
        prices: search.prices === "all" ? ("all" as const) : undefined,
        // Mine was a tab of its own: a saved link to it still opens it.
        mine: search.mine === true || search.tab === "mine" || undefined,
        expired: (search.expired === true && canExpire(search.tab)) || undefined,
        from: day(search.from),
        to: day(search.to),
        wonFrom: search.tab === "won" ? day(search.wonFrom) : undefined,
        wonTo: search.tab === "won" ? day(search.wonTo) : undefined,
      }),
    };
    if (!quoteTabs.includes(search.tab as QuoteTab) || search.tab === "all") return table;
    const tab = search.tab as QuoteTab;
    return tab === "lost" && typeof search.reason === "string" && search.reason !== ""
      ? { ...table, tab, reason: search.reason }
      : { ...table, tab };
  }),
  component: QuotesPage,
});

/**
 * What stays when the tab or the lost reason changes: search, filters, sort, Mine, Expired,
 * dates and open prices.
 */
const keepView = (s: QuotesSearch): QuotesSearch => ({
  ...keepTableFilters(s),
  ...given({ prices: s.prices, mine: s.mine, expired: s.expired, from: s.from, to: s.to }),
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
  const show = (next: (now: QuotesSearch) => QuotesSearch, resetScroll = true) =>
    void navigate({ search: next, replace: true, resetScroll });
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
            show((s) => ({ ...keepView(s), ...(tab === "all" ? {} : { tab }) }))
          }
          mine={search.mine === true}
          onMineChange={(on) => show(({ mine: _, ...s }) => (on ? { ...s, mine: true } : s))}
          expired={search.expired === true}
          onExpiredChange={
            canExpire(search.tab)
              ? (on) => show(({ expired: _, ...s }) => (on ? { ...s, expired: true } : s))
              : undefined
          }
          from={search.from}
          to={search.to}
          onDatesChange={(dates) => show(({ from: _from, to: _to, ...s }) => ({ ...s, ...dates }))}
          wonFrom={search.wonFrom}
          wonTo={search.wonTo}
          onWonDatesClear={() => show(({ wonFrom: _from, wonTo: _to, ...s }) => s)}
          lostReason={search.reason}
          onLostReasonChange={(reason) =>
            show((s) => ({ ...keepView(s), tab: "lost", ...(reason ? { reason } : {}) }))
          }
          showAllPrices={search.prices === "all"}
          onShowAllPricesChange={(all) =>
            show(({ prices: _, ...s }) => (all ? { ...s, prices: "all" } : s), false)
          }
          newQuoteAction={<NewQuoteButton />}
          // The approval queue is worked through beside the list; elsewhere a row opens the quote.
          rowLink={
            search.tab === "approval"
              ? (row) => ({
                  to: "/quotes",
                  search: { ...search, quote: row.quoteNo },
                  resetScroll: false,
                })
              : undefined
          }
          onReview={(quote) => navigate({ search: (s) => ({ ...s, quote }), resetScroll: false })}
        />
        <QuoteQuickLook
          quoteNo={search.quote}
          link={(quote) => ({ to: "/quotes", search: { ...search, quote } })}
          onNext={
            search.tab === "approval" ? (quote) => show((s) => ({ ...s, quote }), false) : undefined
          }
          onClose={() => navigate({ search: ({ quote: _, ...s }) => s, resetScroll: false })}
        />
      </ClientOnly>
    </Page>
  );
}
