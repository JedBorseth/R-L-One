import * as Schema from "effect/Schema";

/** Characters. */
export const REORDER_FREQUENCY_MAX = 60;

/**
 * The least of an item an order takes, how often the customer orders it and its lead time. Order
 * entry shows them and warns under the minimum; it does not refuse, since staff agree a short run
 * with a customer.
 */
export const ItemOrdering = Schema.Struct({
  /** Pieces; null for no minimum. */
  minQty: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(100_000_000)),
  ),
  /** "Monthly", "Every 6 weeks". */
  reorderFrequency: Schema.String.check(Schema.isMaxLength(REORDER_FREQUENCY_MAX)),
  /** From order to delivery; null when not agreed. */
  leadTimeDays: Schema.NullOr(
    Schema.Int.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(365)),
  ),
});
export type ItemOrdering = typeof ItemOrdering.Type;

export const NO_ORDERING: ItemOrdering = { minQty: null, reorderFrequency: "", leadTimeDays: null };

export const underMinimum = (ordering: Pick<ItemOrdering, "minQty">, quantity: number): boolean =>
  ordering.minQty !== null && quantity > 0 && quantity < ordering.minQty;

export const leadTimeText = (days: number): string => `${days} working day${days === 1 ? "" : "s"}`;
