import {
  printedDescription,
  type SupplierRequestBreak,
  type SupplierRequestItem,
} from "@rl-one/domain";
import { formatNumber } from "@/lib/format";
import { sizeInches, unitQuantity } from "@/lib/units";

/** What an item is, as the supplier reads it. */
export const requestItemName = (item: SupplierRequestItem) =>
  `${item.specNo ? `${item.specNo} ` : ""}${printedDescription(item.description)}`;

/** A quantity asked for, as it is counted: "1,000 sheets", "5,000", "20 TON". */
export const requestQuantity = (
  item: Pick<SupplierRequestItem, "board"> | undefined,
  { quantity, unitCode }: Pick<SupplierRequestBreak, "quantity" | "unitCode">,
) =>
  item && item.board !== null && unitCode === "EAC"
    ? `${formatNumber(quantity)} sheets`
    : unitQuantity(quantity, unitCode);

/** The board a supplier is to price: its grade, and its flute when the grade doesn't end in it. */
const boardText = (grade: string, flute: string | null) =>
  flute && !grade.toUpperCase().split(/\s+/).includes(flute.toUpperCase())
    ? `${grade}, ${flute} flute`
    : grade;

/**
 * What the supplier needs to price an item, from the item itself: "Inside size (L × W × D)
 * 14.1875″ × 10.625″ × 13.125″", its board, and its print. Empty for one described in words only.
 */
export const requestItemDetails = ({
  details: d,
  board,
}: SupplierRequestItem): ReadonlyArray<string> => {
  if (board !== null) {
    return [
      `Board: ${board.grade}`,
      `Sheet (width × length): ${sizeInches([board.width16ths, board.length16ths])}`,
    ];
  }
  if (d === null) return [];
  const sizes = [d.length16ths, d.width16ths, d.depth16ths].filter((s) => s > 0);
  const colours = d.colours.filter((c) => c.trim() !== "");
  return [
    ...(sizes.length >= 2
      ? [`Inside size (${sizes.length === 3 ? "L × W × D" : "L × W"}): ${sizeInches(sizes)}`]
      : []),
    ...(d.grade ? [`Board: ${boardText(d.grade, d.fluteCode)}`] : []),
    d.printed || colours.length > 0
      ? `Print: ${colours.length > 0 ? `${colours.length} ${colours.length === 1 ? "colour" : "colours"} (${colours.join(", ")})` : "printed"}`
      : "Print: none",
    ...(d.dieCut ? ["Die cut"] : []),
  ];
};
