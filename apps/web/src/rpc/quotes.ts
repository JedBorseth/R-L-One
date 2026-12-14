import type { QuoteFilter } from "@rl-one/domain";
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

/** The keys to pass when a quote changes: the lists and its record. */
export const quoteKeys = (quoteNo: number) => [quotesKey, quoteKey(quoteNo)];

/** Quotes matching a filter. Identical filters share one atom. */
export const quotesQuery = (filter: QuoteFilter) =>
  RlOneClient.query("listQuotes", filter, { reactivityKeys: [quotesKey] });

export const quoteQuery = (quoteNo: number) =>
  RlOneClient.query("getQuote", { quoteNo }, { reactivityKeys: [quoteKey(quoteNo)] });

export const createQuoteMutation = RlOneClient.mutation("createQuote");
export const saveQuoteMutation = RlOneClient.mutation("saveQuote");
export const duplicateQuoteMutation = RlOneClient.mutation("duplicateQuote");
export const deleteQuoteMutation = RlOneClient.mutation("deleteQuote");
export const setQuoteStatusMutation = RlOneClient.mutation("setQuoteStatus");
export const sendQuoteMutation = RlOneClient.mutation("sendQuote");
export const requoteQuoteMutation = RlOneClient.mutation("requoteQuote");
