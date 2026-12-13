import { salesOrdersKey } from "@/rpc/orders";
import { quoteKeys, quotesKey } from "@/rpc/quotes";
import { specsKey } from "@/rpc/specs";
import { RlOneClient } from "@/rpc-client";

/**
 * Atoms for the quote workflow (docs/quoting.md: approval, lost, convert, the customer's
 * copy). Mutations pass `quoteWorkflowKeys(quoteNo)`, the same keys as `rpc/quotes.ts`, so
 * the quotes list and the quote's editor refetch after a decision.
 */

export { quoteQuery } from "@/rpc/quotes";
export { quotingSetupAtom } from "@/rpc/quoting-setup";

/** The keys a workflow mutation on one quote invalidates: the lists and its record. */
export const quoteWorkflowKeys = quoteKeys;

/** A conversion also refreshes the specs and orders lists. */
export const convertQuoteKeys = (quoteNo: number) => [
  ...quoteKeys(quoteNo),
  specsKey,
  salesOrdersKey,
];

/** A customer's quotes, for adding more items to a combined customer copy. */
export const customerQuotesQuery = (customerCode: string) =>
  RlOneClient.query("listQuotes", { customerCode }, { reactivityKeys: [quotesKey] });

/** Reasons a quote is lost (Setup → Codes, kind `lost_reason`). */
export const lostReasonsAtom = RlOneClient.query("listReferenceCodes", {
  kind: "lost_reason",
  limit: 500,
});

export const submitQuoteAtom = RlOneClient.mutation("submitQuote");
export const withdrawQuoteAtom = RlOneClient.mutation("withdrawQuote");
export const decideQuoteAtom = RlOneClient.mutation("decideQuote");
export const setQuoteStatusAtom = RlOneClient.mutation("setQuoteStatus");
export const convertQuoteAtom = RlOneClient.mutation("convertQuote");
