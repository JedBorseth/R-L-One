import {
  autoTableWidths,
  measureText,
  type PdfFont,
  wrappedLines,
} from "@/components/pdf/kit/measure";
import { INLINE_GAP } from "@/components/pdf/kit/text";
import type { PdfItem, QuotePdfData } from "./quote-pdf-data";

/**
 * The item table's column widths, worked out the way Chrome lays out an HTML
 * `<table class="w-full">` (automatic table layout, `autoTableWidths`): react-pdf has no
 * tables, so the PDF sets its cells at these widths. Measured with the kit's width tables, so
 * it is the same in the browser and in Node.
 */

/** The table's type, as quote-pdf.tsx sets it. */
export const TABLE_SIZE = 8.5;
const HEAD: PdfFont = { family: "Inter", weight: 600, size: TABLE_SIZE };
const BODY: PdfFont = { family: "Inter", weight: 400, size: TABLE_SIZE, tnum: true };
const BODY_BOLD: PdfFont = { ...BODY, weight: 600 };
const BODY_MONO: PdfFont = { family: "JetBrains Mono", weight: 400, size: TABLE_SIZE, tnum: true };
/** `pr-2` on every cell but the last. */
export const CELL_PAD = 6;
/** The index before a title in a several-quote copy ("1."), and the gap after it. */
export const indexText = (index: string) => `${index}${INLINE_GAP}`;

export type ColumnKey =
  | "ref"
  | "product"
  | "join"
  | "printed"
  | "quantity"
  | "price"
  | "delivered"
  | "usd"
  | "unit"
  | "total"
  | "totalUsd";

export interface Column {
  readonly key: ColumnKey;
  /** Header lines are split at "\n" (the HTML's `<br>`). */
  readonly head: string;
  readonly align: "left" | "right";
  /** Width including its right padding. */
  readonly width: number;
}

const HEADS: Record<ColumnKey, { head: string; align: "left" | "right" }> = {
  ref: { head: "Our ref /\nYour ref", align: "left" },
  product: { head: "Product", align: "left" },
  join: { head: "Join", align: "left" },
  printed: { head: "Printed", align: "left" },
  quantity: { head: "Quantity", align: "right" },
  price: { head: "Unit price (CAD)", align: "right" },
  delivered: { head: "Delivered (CAD)", align: "right" },
  usd: { head: "Price (US$)", align: "right" },
  unit: { head: "Unit", align: "left" },
  total: { head: "Total (CAD)", align: "right" },
  totalUsd: { head: "Total (US$)", align: "right" },
};

/** A piece of a cell: its text and font; `nowrap` pieces never break inside. */
interface Run {
  readonly text: string;
  readonly font: PdfFont;
  readonly nowrap?: boolean;
}

/** One line (as a browser would set it unbroken) made of runs. */
type Line = ReadonlyArray<Run>;

const cellLines = (item: PdfItem, key: ColumnKey): ReadonlyArray<Line> => {
  const plain = (text: string, font = BODY): Line => [{ text, font }];
  switch (key) {
    case "ref":
      return [
        plain(item.ourRef.text, item.ourRef.mono ? BODY_MONO : BODY),
        ...(item.yourRef ? [plain(item.yourRef)] : []),
      ];
    case "product":
      return [
        [
          ...(item.index ? [{ text: indexText(item.index), font: BODY_BOLD, nowrap: true }] : []),
          { text: item.title, font: BODY_BOLD },
        ],
        ...item.lines.map((l) => plain(l)),
        ...item.customerNotes.split("\n").map((l) => plain(l)),
      ];
    case "join":
      return [plain(item.join)];
    case "printed":
      return [plain(item.printed)];
    default:
      return item.rows.flatMap((r): ReadonlyArray<Line> => {
        if (r.kind === "break") {
          const v = {
            quantity: r.quantity,
            price: r.price,
            delivered: r.delivered,
            usd: r.usd,
            unit: r.unit,
            total: r.total,
            totalUsd: r.totalUsd,
          }[key as "quantity"];
          if (v === undefined) return [];
          // "per M" never breaks (Chrome would break it in a narrow table).
          return key === "unit" ? [[{ text: v, font: BODY, nowrap: true }]] : [plain(v)];
        }
        if (r.kind === "pallet") {
          if (key === "quantity")
            return [
              [
                { text: `${r.label} `, font: BODY },
                { text: "(extra)", font: BODY, nowrap: true },
              ],
            ];
          if (key === "price") return [plain(r.price)];
          if (key === "usd") return [plain(r.usd)];
          return [];
        }
        if (r.kind === "oneTime") {
          if (key === "quantity")
            return [
              [
                { text: `${r.label} `, font: BODY },
                { text: "(one-time)", font: BODY, nowrap: true },
              ],
            ];
          if (r.price === null) return [];
          if (key === "price" || key === "total") return [plain(r.price)];
          if (key === "usd" || key === "totalUsd") return [plain(r.usd)];
          if (key === "unit") return [plain("lot")];
          return [];
        }
        return [];
      });
  }
};

/** Max-content (the longest line unbroken) and min-content (the widest unbreakable piece). */
const contentWidths = (lines: ReadonlyArray<Line>) => {
  let max = 0;
  let min = 0;
  for (const line of lines) {
    max = Math.max(
      max,
      line.reduce((w, r) => w + measureText(r.text, r.font), 0),
    );
    for (const r of line) {
      const pieces = r.nowrap ? [r.text.trim()] : r.text.split(/\s+/);
      for (const p of pieces) if (p !== "") min = Math.max(min, measureText(p, r.font));
    }
  }
  return { min, max };
};

/** The table's columns, at the widths Chrome would give them across `width` points. */
export const tableColumns = (
  data: Pick<QuotePdfData, "items" | "columns">,
  width: number,
): ReadonlyArray<Column> => {
  const keys: ReadonlyArray<ColumnKey> = [
    "ref",
    "product",
    "join",
    "printed",
    "quantity",
    "price",
    ...(data.columns.delivered ? (["delivered"] as const) : []),
    ...(data.columns.usd ? (["usd"] as const) : []),
    "unit",
    "total",
    ...(data.columns.usdTotals ? (["totalUsd"] as const) : []),
  ];
  const sized = keys.map((key, i) => {
    const pad = i === keys.length - 1 ? 0 : CELL_PAD;
    const head = HEADS[key];
    const lines: Array<Line> = head.head.split("\n").map((t) => [{ text: t, font: HEAD }]);
    for (const item of data.items) lines.push(...cellLines(item, key));
    const { min, max } = contentWidths(lines);
    return { key, ...head, min: min + pad, max: max + pad };
  });
  const widths = autoTableWidths(sized, width);
  // A hair of slack in every column that must not wrap, taken from the product column, so a
  // rounding difference never breaks "Quantity" onto two lines.
  const productAt = keys.indexOf("product");
  const slack = 0.02;
  const out = widths.map((w, i) => (i === productAt ? w - slack * (keys.length - 1) : w + slack));
  return sized.map((c, i) => ({ key: c.key, head: c.head, align: c.align, width: out[i] ?? 0 }));
};

const TABLE_LINE = TABLE_SIZE * 1.333;
const CELL_Y = 9;

/**
 * About how tall the table's header and its first item are, in points at full size: what must
 * fit on a page before the table starts there, so the header never stands alone at the foot of
 * one. Measured the way the cells will wrap, plus a margin for what it doesn't model.
 */
export const tableStartHeight = (
  data: Pick<QuotePdfData, "items">,
  columns: ReadonlyArray<Column>,
  /** When the first item parts across a page, the rows that stay with the header. */
  rowsBeforeSplit: number | null = null,
): number => {
  const width = (key: ColumnKey) =>
    (columns.find((c) => c.key === key)?.width ?? 0) - (key === columns.at(-1)?.key ? 0 : CELL_PAD);
  const lines = (text: string, key: ColumnKey, font = BODY) =>
    text === "" ? 0 : wrappedLines(text, font, width(key));
  /** A row across the price columns, from Quantity to the end. */
  const rowWidth = columns
    .slice(columns.findIndex((c) => c.key === "quantity"))
    .reduce((sum, c) => sum + c.width, 0);
  const header =
    Math.max(...columns.map((c) => c.head.split("\n").length)) * TABLE_LINE + CELL_Y + 1.5;
  const item = data.items[0];
  if (!item) return header;
  const lead = Math.max(
    1 + (item.yourRef ? 1 : 0),
    lines(`${item.index ? indexText(item.index) : ""}${item.title}`, "product", BODY_BOLD) +
      item.lines.reduce((n, l) => n + lines(l, "product"), 0) +
      lines(item.customerNotes, "product"),
    lines(item.join, "join"),
    lines(item.printed, "printed"),
  );
  const rows = item.rows.slice(0, rowsBeforeSplit ?? undefined).reduce((h, row) => {
    const label =
      row.kind === "pallet"
        ? lines(`${row.label} (extra)`, "quantity")
        : row.kind === "oneTime"
          ? lines(`${row.label} (one-time)`, "quantity")
          : row.kind === "palletCounts"
            ? Math.ceil(row.counts.length / 2)
            : row.kind === "freight"
              ? wrappedLines(row.text, BODY, rowWidth)
              : 1;
    return h + label * TABLE_LINE + (row.kind === "palletCounts" ? CELL_Y / 2 : CELL_Y);
  }, 0);
  return (header + Math.max(lead * TABLE_LINE + CELL_Y, rows)) * 1.1;
};
