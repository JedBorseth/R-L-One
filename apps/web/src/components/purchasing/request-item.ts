import {
  printedDescription,
  type SupplierRequest,
  type SupplierRequestBreak,
  type SupplierRequestItem,
} from "@rl-one/domain";
import { formatDate, formatNumber } from "@/lib/format";
import { pricedPerWords, sizeInches, unitQuantity } from "@/lib/units";

/** What an item is, as the supplier reads it. */
export const requestItemName = (item: SupplierRequestItem) =>
  `${item.specNo ? `${item.specNo} ` : ""}${printedDescription(item.description)}`;

/** A quantity asked for, as it is counted: "1,000 sheets", "5,000", "20 tons". */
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

/** Each item of the kit list with its own quantities. */
export const itemsWithBreaks = (r: SupplierRequest) =>
  r.items.map((item) => ({ item, breaks: r.breaks.filter((b) => b.itemSeq === item.seq) }));

/** What the price is to be per, when it isn't simply each: the supplier can't guess it. */
const pricedPerLine = (breaks: SupplierRequest["breaks"]): ReadonlyArray<string> => {
  const units = [...new Set(breaks.map((b) => b.priceUnitCode))];
  return units.length === 1 && units[0] !== "EAC"
    ? [`Please give your price ${pricedPerWords(units[0]!)}.`]
    : [];
};

/**
 * The request as plain text, for an email: every item, each with its quantities, the files that
 * go with it, then `end`.
 */
export const requestText = (r: SupplierRequest, files: ReadonlyArray<string>, end: string) =>
  [
    `Request for quotation ${r.requestNo}`,
    "",
    ...(r.items.length === 1
      ? [
          `Please quote for: ${requestItemName(r.items[0]!)}`,
          ...requestItemDetails(r.items[0]!),
          ...r.breaks.map((b) => `- ${requestQuantity(r.items[0], b)}`),
          ...pricedPerLine(r.breaks),
        ]
      : [
          `Please quote for these ${r.items.length} items:`,
          ...itemsWithBreaks(r).flatMap(({ item, breaks }) => [
            "",
            `${item.seq}. ${requestItemName(item)}`,
            ...requestItemDetails(item).map((line) => `   ${line}`),
            ...breaks.map((b) => `   - ${requestQuantity(item, b)}`),
            ...pricedPerLine(breaks).map((line) => `   ${line}`),
          ]),
        ]),
    ...(files.length > 0 ? ["", `Drawings and files with this request: ${files.join(", ")}.`] : []),
    ...(r.replyBy ? ["", `Please reply by ${formatDate(r.replyBy)}.`] : []),
    ...(r.notes ? ["", r.notes] : []),
    "",
    end,
  ].join("\n");
