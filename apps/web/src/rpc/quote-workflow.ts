import { estimatingKey } from "@/rpc/estimating";
import { salesOrdersKey } from "@/rpc/orders";
import { quoteKey, quoteKeys, quotesKey } from "@/rpc/quotes";
import { specsKey } from "@/rpc/specs";
import { codesQuery, queriesOf, RlOneClient } from "@/rpc-client";

/** The quote workflow (docs/quoting.md): approval, lost, convert, the customer's copy. */

export { quoteQuery } from "@/rpc/quotes";
export { quotingSetupAtom } from "@/rpc/quoting-setup";

export const quoteWorkflowKeys = quoteKeys;

/** A conversion also refreshes the specs and orders lists. */
export const convertQuoteKeys = (quoteNo: number) => [
  ...quoteKeys(quoteNo),
  specsKey,
  salesOrdersKey,
];

export const conversionPreviewQuery = (quoteNo: number, otherPrice = false) =>
  queriesOf(quoteKey(quoteNo), estimatingKey)("previewQuoteConversion", { quoteNo, otherPrice });

/** What the items, bought-in parts and quoted parts of a kitted quote cost each. */
export const kitPartCostsQuery = (
  itemNos: ReadonlyArray<string>,
  partIds: ReadonlyArray<number>,
  quoteNos: ReadonlyArray<number>,
) => queriesOf(specsKey, quotesKey)("getKitPartCosts", { itemNos, partIds, quoteNos });

/** The quote a spec was converted from (none for a spec made any other way). */
export const specSourceQuoteQuery = (specNo: string) =>
  queriesOf(quotesKey)("listQuotes", { specNo });

export const customerQuotesQuery = (customerCode: string) =>
  queriesOf(quotesKey)("listQuotes", { customerCode });

/** Reasons a quote is lost (Setup → Codes, kind `lost_reason`). */
export const lostReasonsAtom = codesQuery("lost_reason");

/** The inks kept in bulk (Setup → Codes, kind `ink`), suggested while naming print colours. */
export const stockInksAtom = codesQuery("ink");

export const submitQuoteAtom = RlOneClient.mutation("submitQuote");
export const withdrawQuoteAtom = RlOneClient.mutation("withdrawQuote");
export const decideQuoteAtom = RlOneClient.mutation("decideQuote");
export const takeBackQuoteApprovalAtom = RlOneClient.mutation("takeBackQuoteApproval");
/** Multi-part quotes: quotes put together as parts, and taken apart. */
export const saveQuoteSetAtom = RlOneClient.mutation("saveQuoteSet");
export const deleteQuoteSetAtom = RlOneClient.mutation("deleteQuoteSet");
export const setQuoteStatusAtom = RlOneClient.mutation("setQuoteStatus");
export const convertQuoteAtom = RlOneClient.mutation("convertQuote");
export const markQuoteAiReviewedAtom = RlOneClient.mutation("markQuoteAiReviewed");
