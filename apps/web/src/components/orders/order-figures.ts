import type { IsoDate, KitComponentChange, SalesOrder, SalesOrderLine } from "@rl-one/domain";
import type { PriceUnits } from "@/hooks/use-price-units";
import { formatDate, formatInteger } from "@/lib/format";
import { isClosedShort, shippedOf, wholePercent } from "./order-status";

/** Whether a date box holds a whole date. */
export const isDate = (text: string): text is IsoDate => /^\d{4}-\d{2}-\d{2}$/.test(text);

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

/** Some of the order is still to ship, or never will be: a line with no price counts too. */
const notAllShipped = (live: ReadonlyArray<SalesOrderLine>) =>
  live.some((l) => isClosedShort(l) || (l.status === "open" && l.outstandingQty > 0));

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
  const shipped = ordered > 0 ? sum(live, (l) => weight(l) * shippedShare(l)) / ordered : 0;
  return {
    live,
    total,
    outstanding,
    shippedPct: notAllShipped(live) ? Math.min(shipped, 0.99) : shipped,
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
  const closed = short.map((l) => `line ${l.lineNo} closed short at ${shippedOf(l)}`);
  return [`${wholePercent(shippedPct * 100)}% shipped`, ...closed].join(", ");
};

/**
 * The lines a despatch can still bill, with the order's charges and their pallets: open, and not
 * made without invoicing.
 */
export const billableLines = (order: SalesOrder) =>
  order.lines.filter((l) => l.status === "open" && l.orderType !== "works_only");

/** One thing an amendment does, or did, to a kit's component. */
export function kitChangeText(c: KitComponentChange): string {
  const qty = `${formatInteger(c.quantityFrom)} → ${formatInteger(c.quantityTo)}`;
  switch (c.kind) {
    case "job": {
      if (c.quantityTo === 0) return `${c.partNo}: job ${c.worksOrderNo} cancelled`;
      const changes = [
        c.quantityFrom !== c.quantityTo ? `qty ${qty}` : null,
        c.dueFrom !== null && c.dueTo !== null
          ? `due ${formatDate(c.dueFrom)} → ${formatDate(c.dueTo)}`
          : null,
      ].filter((text) => text !== null);
      return `${c.partNo}: job ${c.worksOrderNo} ${changes.join(", ")}`;
    }
    case "new_job":
      return `${c.partNo}: new job${c.worksOrderNo === null ? "" : ` ${c.worksOrderNo}`} for ${formatInteger(c.quantityTo)}`;
    case "stock":
      return `${c.partNo}: held from stock ${qty}`;
    case "to_order":
      return `${c.partNo}: to order ${qty}`;
  }
}
