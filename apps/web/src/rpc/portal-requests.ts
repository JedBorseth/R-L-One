import type { CustomerRequestFilter } from "@rl-one/domain";
import { salesOrdersKey } from "@/rpc/orders";
import { quotesKey } from "@/rpc/quotes";
import { RlOneClient } from "@/rpc-client";

/** Deciding a request passes this key so the lists and the dashboard refetch. */
export const customerRequestsKey = "customerRequests";

/** What deciding a request changes: the requests, and the quote or order it raises. */
export const decideKeys = [customerRequestsKey, quotesKey, salesOrdersKey];

// Staff

export const customerRequestsQuery = (filter: CustomerRequestFilter) =>
  RlOneClient.query("listCustomerRequests", filter, { reactivityKeys: [customerRequestsKey] });

export const customerRequestQuery = (id: number) =>
  RlOneClient.query("getCustomerRequest", { id }, { reactivityKeys: [customerRequestsKey] });

export const acceptQuoteRequestAtom = RlOneClient.mutation("acceptQuoteRequest");
export const acceptOrderRequestAtom = RlOneClient.mutation("acceptOrderRequest");
export const declineCustomerRequestAtom = RlOneClient.mutation("declineCustomerRequest");

// The customer's page

/** Sending a request passes this key so the customer's list refetches. */
export const portalKey = "portalRequests";

export const portalRequestsQuery = (token: string) =>
  RlOneClient.query("getPortalRequests", { token }, { reactivityKeys: [portalKey] });

export const requestQuoteAtom = RlOneClient.mutation("requestQuote");
export const requestOrderAtom = RlOneClient.mutation("requestOrder");
