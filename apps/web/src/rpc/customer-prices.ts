import { RlOneClient } from "@/rpc-client";

/**
 * Customer price lists (Customer prices, and the Prices tab of a customer). Every query passes
 * `customerPricesKey`, so saving a list's bands (or a customer price increase) refetches the
 * lists and their history.
 */
export const customerPricesKey = "customerPrices";

const keys = { reactivityKeys: [customerPricesKey] };

/**
 * Price lists, optionally for one customer (or one delivery address's deliver-to prices) and
 * including those that are no longer live.
 */
export const customerPricesAtom = (input: {
  readonly customerCode?: string;
  /** Only the deliver-to prices of this delivery address. */
  readonly deliveryAddressId?: number;
  readonly includeInactive?: boolean;
  readonly limit: number;
}) =>
  RlOneClient.query(
    "listCustomerPrices",
    {
      ...(input.customerCode ? { customerCode: input.customerCode } : {}),
      ...(input.deliveryAddressId === undefined
        ? {}
        : { deliveryAddressId: input.deliveryAddressId }),
      ...(input.includeInactive ? { includeInactive: true } : {}),
      limit: input.limit,
    },
    keys,
  );

/** Band changes, newest first, optionally for one customer. */
export const customerPriceHistoryAtom = (input: {
  readonly customerCode?: string;
  readonly limit: number;
}) =>
  RlOneClient.query(
    "listCustomerPriceHistory",
    {
      ...(input.customerCode ? { customerCode: input.customerCode } : {}),
      limit: input.limit,
    },
    keys,
  );

/** Currency codes a price list can be in. */
export const priceCurrenciesAtom = RlOneClient.query("listReferenceCodes", { kind: "currency" });

export const setCustomerPriceBandsAtom = RlOneClient.mutation("setCustomerPriceBands");

/** A deliver-to list against cost: each band's price, today's cost and its approved cost. */
export const deliverToPricingAtom = (customerPriceId: number) =>
  RlOneClient.query("getDeliverToPricing", { customerPriceId }, keys);

export const approveDeliverToPricesAtom = RlOneClient.mutation("approveDeliverToPrices");
