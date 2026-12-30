import type { QuoteFilter, QuoteSummary } from "@rl-one/domain";
import { firstPageAtom } from "@/lib/paged-list";
import { crmTasksKey } from "@/rpc/customers";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the quote screens (docs/quoting.md). Every mutation that changes a quote passes
 * `quoteKeys(quoteNo)` so the lists and that quote's editor refetch; a mutation that only
 * adds a quote (create, duplicate) passes `[quotesKey]`.
 */

/** Every quote list refetches on this key. */
export const quotesKey = "quotes";

/** One quote's record. */
export const quoteKey = (quoteNo: number) => `quote:${quoteNo}`;

/**
 * The keys to pass when a quote changes: the lists, its record, and the CRM task list (a
 * send raises a follow-up; won or lost closes it).
 */
export const quoteKeys = (quoteNo: number) => [quotesKey, quoteKey(quoteNo), crmTasksKey];

/** How the quotes list pages (`useInfiniteList("pageQuotes", …)`). */
export const quoteListPaging = {
  reactivityKeys: [quotesKey],
  rowKey: (quote: QuoteSummary) => quote.quoteNo,
};

/** The quotes list's first page, as the screen first asks for it (to prefetch). */
export const quoteListFirstPage = firstPageAtom("pageQuotes", {}, quoteListPaging);

/** The customers and authors of every quote on file: the list's filters. */
export const quoteFilterOptionsAtom = RlOneClient.query("listQuoteFilterOptions", undefined, {
  reactivityKeys: [quotesKey],
});

/** Totals, counts and lost reasons over every quote a filter matches. */
export const quoteSummaryQuery = (filter: QuoteFilter) =>
  RlOneClient.query("summarizeQuotes", filter, { reactivityKeys: [quotesKey] });

/** The signed-in user's quote follow-ups due by today (CRM tasks a send raised). */
export const myQuoteFollowUpsAtom = RlOneClient.query("listMyQuoteFollowUps", undefined, {
  reactivityKeys: [quotesKey, crmTasksKey],
});

/**
 * Drafts that can go to the customer now: priced, and approved or not needing it. `mine`
 * keeps the signed-in user's own (the quotes they started).
 */
export const readyToSendQuery = (mine: boolean) =>
  RlOneClient.query(
    "listQuotes",
    mine ? { readyToSend: true, mine: true } : { readyToSend: true },
    { reactivityKeys: [quotesKey] },
  );

export const quoteQuery = (quoteNo: number) =>
  RlOneClient.query("getQuote", { quoteNo }, { reactivityKeys: [quoteKey(quoteNo)] });

export const createQuoteMutation = RlOneClient.mutation("createQuote");
export const saveQuoteMutation = RlOneClient.mutation("saveQuote");
/** Changes nothing: what `changeQuoteType` would do. Asked again each time, never cached. */
export const previewQuoteTypeChangeMutation = RlOneClient.mutation("previewQuoteTypeChange");
export const changeQuoteTypeMutation = RlOneClient.mutation("changeQuoteType");
export const duplicateQuoteMutation = RlOneClient.mutation("duplicateQuote");
export const deleteQuoteMutation = RlOneClient.mutation("deleteQuote");
export const setQuoteStatusMutation = RlOneClient.mutation("setQuoteStatus");
export const sendQuoteMutation = RlOneClient.mutation("sendQuote");
export const emailQuoteMutation = RlOneClient.mutation("emailQuote");
export const requoteQuoteMutation = RlOneClient.mutation("requoteQuote");
export const rateQuoteMutation = RlOneClient.mutation("rateQuote");
