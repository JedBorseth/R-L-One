import type { CustomerRequestFilter } from "@rl-one/domain";
import { pagedQuery } from "@/lib/paged-list";
import { salesOrdersKey } from "@/rpc/orders";
import { quotesKey } from "@/rpc/quotes";
import { RlOneClient } from "@/rpc-client";

/** Deciding a request passes this key so the lists and the dashboard refetch. */
export const customerRequestsKey = "customerRequests";

/** What deciding a request changes: the requests, and the quote or order it raises. */
export const decideKeys = [customerRequestsKey, quotesKey, salesOrdersKey];

export const customerRequestsList = (filter: CustomerRequestFilter) =>
  pagedQuery("pageCustomerRequests", filter, {
    reactivityKeys: [customerRequestsKey],
    rowKey: (request) => request.id,
  });

export const customerRequestQuery = (id: number) =>
  RlOneClient.query("getCustomerRequest", { id }, { reactivityKeys: [customerRequestsKey] });

export const acceptQuoteRequestAtom = RlOneClient.mutation("acceptQuoteRequest");
export const acceptOrderRequestAtom = RlOneClient.mutation("acceptOrderRequest");
export const declineCustomerRequestAtom = RlOneClient.mutation("declineCustomerRequest");
