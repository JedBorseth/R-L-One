import type { SalesOrderLine } from "@rl-one/domain";
import type { PriceUnits } from "@/hooks/use-price-units";
import { isClosedShort, shippedOf } from "./order-status";

/**
 * The value still to ship on a line: its share by quantity, except that a lot price is billed
 * whole on the line's first despatch, so a lot line owes nothing once anything has shipped.
 */
const valueToShip = (l: SalesOrderLine, units: PriceUnits) => {
  if (l.quantity <= 0) return 0;
  if (units.isLot(l.priceUnitCode)) return l.despatchedQty > 0 ? 0 : (l.lineValue ?? 0);
  return ((l.lineValue ?? 0) * l.outstandingQty) / l.quantity;
};

/** How much of a line's quantity has shipped, 0 to 1, whatever became of the rest. */
const shippedShare = (l: SalesOrderLine) =>
  l.quantity > 0 ? Math.min(Math.max(l.despatchedQty / l.quantity, 0), 1) : 1;

/**
 * What is still to ship of the order, by value, or by quantity for staff who can't see prices
 * (the server sends them no line values). A make-only line ships but is never invoiced, so it
 * counts towards what has shipped and not towards the value outstanding.
 *
 * `shippedPct` is what shipped of what was ordered, each line by its value. It is not what is left
 * of `outstanding`: a line closed short has nothing outstanding, and never shipped in full.
 */
export const orderFigures = (
  lines: ReadonlyArray<SalesOrderLine>,
  prices: boolean,
  units: PriceUnits,
) => {
  const live = lines.filter((l) => l.status !== "cancelled");
  const open = live.filter((l) => l.status === "open");
  const sum = (rows: ReadonlyArray<SalesOrderLine>, f: (l: SalesOrderLine) => number) =>
    rows.reduce((s, l) => s + f(l), 0);
  const pieces = (l: SalesOrderLine) => l.quantity;
  const value = (l: SalesOrderLine) => l.lineValue ?? 0;
  const total = sum(live, prices ? value : pieces);
  const outstanding = prices
    ? sum(
        open.filter((l) => l.orderType !== "works_only"),
        (l) => valueToShip(l, units),
      )
    : sum(open, (l) => l.outstandingQty);
  // An order with no prices on it goes by its pieces.
  const weight = prices && total > 0 ? value : pieces;
  const ordered = sum(live, weight);
  return {
    live,
    total,
    outstanding,
    shippedPct: ordered > 0 ? sum(live, (l) => weight(l) * shippedShare(l)) / ordered : 0,
  };
};

/**
 * How much of the order has shipped, in words: a percentage, 100% only when all that was ordered
 * went. A line closed short says what shipped of what was ordered.
 */
export const shippedText = (live: ReadonlyArray<SalesOrderLine>, shippedPct: number): string => {
  const short = live.filter(isClosedShort);
  const [only] = live.length === 1 ? short : [];
  if (only) return `${shippedOf(only)} shipped, closed short`;
  const notAll = short.length > 0 || live.some((l) => l.status === "open" && l.outstandingQty > 0);
  const pct = Math.min(Math.round(shippedPct * 100), notAll ? 99 : 100);
  const closed = short.map((l) => `line ${l.lineNo} closed short at ${shippedOf(l)}`);
  return [`${pct}% shipped`, ...closed].join(", ");
};
