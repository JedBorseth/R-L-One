/**
 * The item code after a board PO's number (Trello card 120): board bought for a customer's
 * order goes to the supplier as `70158-A1014C`, so whoever unloads it can tell from the load
 * tag which item it is for, while the supplier can't easily tell whose item it is.
 *
 * The code is the first letter of the item's letters, the rest of the item number, and the
 * last of its letters: ZZA1014 gives Z1014A, ZZQX1006 gives Z1006X, and an older number keeps
 * whatever follows its digits (ZZA342B gives Z342BA). The letters are the customer's item
 * prefix; they are taken from the item number itself, which is always the prefix and then the
 * number, so an older item whose prefix the customer no longer uses still gives its own.
 *
 * The PO number stays the PO number: RL One stores and searches the plain number, and takes the
 * full code wherever a PO number is typed (`poNoOfRef`). Two items can give the same code; the
 * PO number is what ties the board to the order.
 */

/** The disguised code for an item number, or null when it is not letters then a number. */
export const disguisedItemCode = (itemNo: string): string | null => {
  const match = /^([A-Z]+)(\d[A-Z0-9.]*)$/.exec(itemNo.trim().toUpperCase());
  if (match === null) return null;
  const letters = match[1]!;
  return `${letters[0]}${match[2]}${letters.at(-1)}`;
};

/** What a PO line's item code is worked out from. */
export interface PoLineItemCodeSource {
  /** The customer's item the line is bought for; null for stock sheets and other lines. */
  readonly itemNo: string | null;
  /**
   * The code as the supplier was sent it: "" when the PO went without one, null until the PO
   * is printed or marked sent.
   */
  readonly sentItemCode: string | null;
}

/**
 * The code a PO line goes to the supplier with: the one it was sent with, so it still matches
 * the supplier's load tag after the item is renumbered, else its item's. Null on a line with no
 * customer's item.
 */
export const poLineItemCode = (line: PoLineItemCodeSource): string | null => {
  if (line.sentItemCode !== null) return line.sentItemCode === "" ? null : line.sentItemCode;
  return line.itemNo === null ? null : disguisedItemCode(line.itemNo);
};

/** The PO number a supplier sees for a line: `70158-Z1014A`, or the plain `70158`. */
export const supplierPoRef = (poNo: number, itemCode: string | null): string =>
  itemCode === null ? String(poNo) : `${poNo}-${itemCode}`;

const SUPPLIER_PO_REF = /^\s*(\d+)\s*-\s*[A-Z]\d[A-Z0-9.]*[A-Z]\s*$/i;

/** The PO number in a supplier's PO reference (`70158-Z1014A` gives 70158), else null. */
export const poNoOfRef = (text: string): number | null => {
  const match = SUPPLIER_PO_REF.exec(text);
  return match === null ? null : Number(match[1]);
};

/** Typed text with a supplier's PO reference cut back to its PO number; else as typed. */
export const withoutItemCode = (text: string): string => {
  const poNo = poNoOfRef(text);
  return poNo === null ? text : String(poNo);
};

/** What `linesNeedingItem` reads of a PO. */
export interface PoItemCodeOrder {
  readonly type: string;
  readonly salesOrderNo: number | null;
  readonly lines: ReadonlyArray<
    PoLineItemCodeSource & {
      readonly lineNo: number;
      readonly status: string;
      readonly priceBasis: string;
      readonly worksOrderNo: number | null;
      readonly salesOrderLineId: number | null;
    }
  >;
}

/**
 * The open sheet lines of a board PO for a customer order (raised against a sales order, or
 * with any line for a job or order line) that would go to the supplier without an item code:
 * no item could be found for them. Staff are asked to give each its job. A PO of stock sheets
 * has none, and nor does a line already sent.
 */
export const linesNeedingItem = <O extends PoItemCodeOrder>(
  order: O,
): ReadonlyArray<O["lines"][number]> => {
  if (order.type !== "board") return [];
  const live = order.lines.filter((l) => l.status !== "cancelled");
  const forOrder =
    order.salesOrderNo !== null ||
    live.some((l) => l.worksOrderNo !== null || l.salesOrderLineId !== null);
  if (!forOrder) return [];
  return live.filter(
    (l) =>
      (l.status === "open" || l.status === "part_received") &&
      l.priceBasis === "per_msf" &&
      l.sentItemCode === null &&
      poLineItemCode(l) === null,
  );
};
