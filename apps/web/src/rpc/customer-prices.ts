import { pagedQuery, wholeListAtom } from "@/lib/paged-list";
import { codesQuery, filled, RlOneClient } from "@/rpc-client";

/**
 * Customer price lists. Saving bands, or a customer price increase, refetches lists and history.
 */
export const customerPricesKey = "customerPrices";

const keys = { reactivityKeys: [customerPricesKey] };
const paging = { ...keys, rowKey: (row: { readonly id: number }) => row.id };

interface CustomerPricesFilter {
  readonly customerCode?: string;
  /** Only the deliver-to prices of this delivery address. */
  readonly deliveryAddressId?: number;
  readonly includeInactive?: boolean;
  readonly search?: string;
}
const payloadOf = ({ deliveryAddressId, ...input }: CustomerPricesFilter) => ({
  ...filled({ ...input, includeInactive: input.includeInactive || undefined }),
  ...(deliveryAddressId === undefined ? {} : { deliveryAddressId }),
});

/** Price lists: one customer's, one delivery address's, or with those no longer live. */
export const customerPricesList = (input: CustomerPricesFilter) =>
  pagedQuery("pageCustomerPrices", payloadOf(input), paging);

/** The same lists with every page loaded, to match one against another. */
export const customerPricesAtom = (input: CustomerPricesFilter) =>
  wholeListAtom("pageCustomerPrices", payloadOf(input), paging);

export const customerPriceHistoryList = (
  input: Pick<CustomerPricesFilter, "customerCode" | "search">,
) => pagedQuery("pageCustomerPriceHistory", payloadOf(input), paging);

export const priceCurrenciesAtom = codesQuery("currency");

export const setCustomerPriceBandsAtom = RlOneClient.mutation("setCustomerPriceBands");

/** A deliver-to list against cost: each band's price, today's cost and its approved cost. */
export const deliverToPricingAtom = (customerPriceId: number) =>
  RlOneClient.query("getDeliverToPricing", { customerPriceId }, keys);

export const approveDeliverToPricesAtom = RlOneClient.mutation("approveDeliverToPrices");
