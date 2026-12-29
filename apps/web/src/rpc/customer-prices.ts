import { pagedQuery, wholeListAtom } from "@/lib/paged-list";
import { RlOneClient } from "@/rpc-client";

/**
 * Customer price lists (Customer prices, and the Prices tab of a customer). Every query passes
 * `customerPricesKey`, so saving a list's bands (or a customer price increase) refetches the
 * lists and their history.
 */
export const customerPricesKey = "customerPrices";

const keys = { reactivityKeys: [customerPricesKey] };
const paging = { ...keys, rowKey: (row: { readonly id: number }) => row.id };

interface CustomerPricesFilter {
  readonly customerCode?: string;
  /** Only the deliver-to prices of this delivery address. */
  readonly deliveryAddressId?: number;
  readonly includeInactive?: boolean;
}
const payloadOf = (input: CustomerPricesFilter) => ({
  ...(input.customerCode ? { customerCode: input.customerCode } : {}),
  ...(input.deliveryAddressId === undefined ? {} : { deliveryAddressId: input.deliveryAddressId }),
  ...(input.includeInactive ? { includeInactive: true } : {}),
});

/**
 * Price lists, optionally for one customer (or one delivery address's deliver-to prices) and
 * including those that are no longer live, a page at a time.
 */
export const customerPricesList = (input: CustomerPricesFilter) =>
  pagedQuery("pageCustomerPrices", payloadOf(input), paging);

/** The same lists with every page loaded, to match one against another. */
export const customerPricesAtom = (input: CustomerPricesFilter) =>
  wholeListAtom("pageCustomerPrices", payloadOf(input), paging);

/** Band changes, newest first, optionally for one customer. */
export const customerPriceHistoryList = (input: { readonly customerCode?: string }) =>
  pagedQuery(
    "pageCustomerPriceHistory",
    input.customerCode ? { customerCode: input.customerCode } : {},
    paging,
  );

/** Currency codes a price list can be in. */
export const priceCurrenciesAtom = RlOneClient.query("listReferenceCodes", { kind: "currency" });

export const setCustomerPriceBandsAtom = RlOneClient.mutation("setCustomerPriceBands");

/** A deliver-to list against cost: each band's price, today's cost and its approved cost. */
export const deliverToPricingAtom = (customerPriceId: number) =>
  RlOneClient.query("getDeliverToPricing", { customerPriceId }, keys);

export const approveDeliverToPricesAtom = RlOneClient.mutation("approveDeliverToPrices");
