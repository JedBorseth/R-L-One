import { estimatingKey } from "@/rpc/estimating";
import { salesOrdersKey } from "@/rpc/orders";
import { quoteKey, quoteKeys, quotesKey } from "@/rpc/quotes";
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

/** What converting a quote will carry to the spec, and what the convert dialog must ask. */
export const conversionPreviewQuery = (quoteNo: number, otherPrice = false) =>
  RlOneClient.query(
    "previewQuoteConversion",
    { quoteNo, otherPrice },
    { reactivityKeys: [quoteKey(quoteNo), estimatingKey] },
  );

/** What the items, bought-in parts and quoted parts of a kitted quote cost each. */
export const kitPartCostsQuery = (
  itemNos: ReadonlyArray<string>,
  partIds: ReadonlyArray<number>,
  quoteNos: ReadonlyArray<number>,
) =>
  RlOneClient.query(
    "getKitPartCosts",
    { itemNos, partIds, quoteNos },
    { reactivityKeys: [specsKey, quotesKey] },
  );

/** The quote a spec was converted from (none for a spec made any other way). */
export const specSourceQuoteQuery = (specNo: string) =>
  RlOneClient.query("listQuotes", { specNo }, { reactivityKeys: [quotesKey] });

/** A customer's quotes, for adding more items to a combined customer copy. */
export const customerQuotesQuery = (customerCode: string) =>
  RlOneClient.query("listQuotes", { customerCode }, { reactivityKeys: [quotesKey] });

/** Reasons a quote is lost (Setup → Codes, kind `lost_reason`). */
export const lostReasonsAtom = RlOneClient.query("listReferenceCodes", {
  kind: "lost_reason",
});

/** The inks kept in bulk (Setup → Codes, kind `ink`), suggested while naming print colours. */
export const stockInksAtom = RlOneClient.query("listReferenceCodes", { kind: "ink" });

export const submitQuoteAtom = RlOneClient.mutation("submitQuote");
export const withdrawQuoteAtom = RlOneClient.mutation("withdrawQuote");
export const decideQuoteAtom = RlOneClient.mutation("decideQuote");
/** An approver puts an approved quote back to waiting for approval. */
export const takeBackQuoteApprovalAtom = RlOneClient.mutation("takeBackQuoteApproval");
/** Multi-part quotes: quotes put together as parts, and taken apart. */
export const saveQuoteSetAtom = RlOneClient.mutation("saveQuoteSet");
export const deleteQuoteSetAtom = RlOneClient.mutation("deleteQuoteSet");
export const setQuoteStatusAtom = RlOneClient.mutation("setQuoteStatus");
export const convertQuoteAtom = RlOneClient.mutation("convertQuote");
/** Marks a quote converted by AI as checked. */
export const markQuoteAiReviewedAtom = RlOneClient.mutation("markQuoteAiReviewed");
