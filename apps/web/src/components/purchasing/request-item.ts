import { printedDescription, type SupplierRequestItem } from "@rl-one/domain";
import { sizeInches } from "@/lib/units";

/** What an item is, as the supplier reads it. */
export const requestItemName = (item: SupplierRequestItem) =>
  `${item.specNo ? `${item.specNo} ` : ""}${printedDescription(item.description)}`;

/** The board a supplier is to price: its grade, and its flute when the grade doesn't end in it. */
const boardText = (grade: string, flute: string | null) =>
  flute && !grade.toUpperCase().split(/\s+/).includes(flute.toUpperCase())
    ? `${grade}, ${flute} flute`
    : grade;

/**
 * What the supplier needs to price an item, from the item itself: "Inside size (L × W × D)
 * 14.1875″ × 10.625″ × 13.125″", its board, and its print. Empty for one described in words only.
 */
export const requestItemDetails = ({ details: d }: SupplierRequestItem): ReadonlyArray<string> => {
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
