import type { ListQuoteRequestsInput } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";
import { quotesKey } from "./quotes";

/** Quote requests: what somebody asked us to price, and who has it. */
export const quoteRequestsKey = "quoteRequests";

// Where a request stands follows from its quotes, so it follows them.
const keys = { reactivityKeys: [quoteRequestsKey, quotesKey] };

/** The queue: soonest due first. */
export const quoteRequestsList = (filter: ListQuoteRequestsInput) =>
  pagedQuery("pageQuoteRequests", filter, { ...keys, rowKey: (r) => r.requestNo });

export const quoteRequestAtom = (requestNo: number) =>
  RlOneClient.query("getQuoteRequest", { requestNo }, keys);

export const createQuoteRequestAtom = RlOneClient.mutation("createQuoteRequest");
export const updateQuoteRequestAtom = RlOneClient.mutation("updateQuoteRequest");
