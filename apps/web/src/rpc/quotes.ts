import type { QuoteFilter, QuoteSummary } from "@rl-one/domain";
import { firstPageAtom } from "@/lib/paged-list";
import { crmTasksKey } from "@/rpc/customers";
import { queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Quotes (docs/quoting.md). A mutation that changes one passes `quoteKeys(quoteNo)`; one that only
 * adds a quote (create, duplicate) passes `[quotesKey]`.
 */

export const quotesKey = "quotes";

export const quoteKey = (quoteNo: number) => `quote:${quoteNo}`;

/** A send raises a CRM follow-up; won or lost closes it. */
export const quoteKeys = (quoteNo: number) => [quotesKey, quoteKey(quoteNo), crmTasksKey];

/** How the quotes list pages (`useInfiniteList("pageQuotes", …)`). */
export const quoteListPaging = {
  reactivityKeys: [quotesKey],
  rowKey: (quote: QuoteSummary) => quote.quoteNo,
};

export const quoteListFirstPage = firstPageAtom("pageQuotes", {}, quoteListPaging);

const query = queriesOf(quotesKey);

export const quoteFilterOptionsAtom = query("listQuoteFilterOptions");

export const quoteSummaryQuery = (filter: QuoteFilter) => query("summarizeQuotes", filter);

/** The signed-in user's quote follow-ups due by today (CRM tasks a send raised). */
export const myQuoteFollowUpsAtom = queriesOf(quotesKey, crmTasksKey)("listMyQuoteFollowUps");

/**
 * Drafts that can go to the customer now: priced, and approved or not needing it. `mine`: the
 * user's own.
 */
export const readyToSendQuery = (mine: boolean) =>
  query("listQuotes", mine ? { readyToSend: true, mine: true } : { readyToSend: true });

export const quoteQuery = (quoteNo: number) =>
  queriesOf(quoteKey(quoteNo))("getQuote", { quoteNo });

export const createQuoteMutation = RlOneClient.mutation("createQuote");
export const saveQuoteMutation = RlOneClient.mutation("saveQuote");
/** What `changeQuoteType` would do, asked again each time. */
export const quoteTypeChangeLookup = RlOneClient.lookup("previewQuoteTypeChange");
export const changeQuoteTypeMutation = RlOneClient.mutation("changeQuoteType");
export const duplicateQuoteMutation = RlOneClient.mutation("duplicateQuote");
export const deleteQuoteMutation = RlOneClient.mutation("deleteQuote");
export const sendQuoteMutation = RlOneClient.mutation("sendQuote");
export const emailQuoteMutation = RlOneClient.mutation("emailQuote");
export const requoteQuoteMutation = RlOneClient.mutation("requoteQuote");
export const rateQuoteMutation = RlOneClient.mutation("rateQuote");
