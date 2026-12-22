import type { DeliveryBoardItem, DeliveryCard } from "@rl-one/domain";

/**
 * The order of cards in a delivery board lane (Trello card 75; docs/transport.md, "Delivery
 * board"): low first, then those nobody has put in order, as the board lists them (by due date).
 */
export const byPosition = <T>(
  cards: ReadonlyArray<T>,
  positionOf: (card: T) => number | null,
): Array<T> =>
  cards
    .map((card, i) => ({ card, i, at: positionOf(card) }))
    .sort((a, b) =>
      a.at === null
        ? b.at === null
          ? a.i - b.i
          : 1
        : b.at === null
          ? -1
          : a.at - b.at || a.i - b.i,
    )
    .map((x) => x.card);

/** A lane with `card` taken out and put in front of the card keyed `before`, or last (null). */
export const putBefore = <T>(
  lane: ReadonlyArray<T>,
  card: T,
  before: string | null,
  keyOf: (card: T) => string,
): Array<T> => {
  const key = keyOf(card);
  const rest = lane.filter((c) => keyOf(c) !== key);
  const at = before === null ? -1 : rest.findIndex((c) => keyOf(c) === before);
  return at < 0 ? [...rest, card] : [...rest.slice(0, at), card, ...rest.slice(at)];
};

export const sameKeys = <T>(a: ReadonlyArray<T>, b: ReadonlyArray<T>, keyOf: (card: T) => string) =>
  a.length === b.length && a.every((c, i) => keyOf(c) === keyOf(b[i]!));

/** A lane's cards as the server takes an order. */
export const placeItems = (cards: ReadonlyArray<DeliveryCard>): Array<DeliveryBoardItem> =>
  cards.map((c) => ({
    kind: "delivery",
    salesOrderLineId: c.salesOrderLineId,
    callOffSeq: c.callOffSeq,
  }));
