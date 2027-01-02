import { Path, Svg, Text, View } from "@react-pdf/renderer";
import { MIN_SCALE, READABLE_PT } from "./fit";
import { measureText } from "./measure";
import { plainSpaces } from "./text";
import { COLORS, FONT, type FontWeight, LEADING, type PdfStyle, px, textSize } from "./theme";
import { breakable, WRAP_ANYWHERE } from "./wrap";

/**
 * The one table every printed report and list draws with: column headers repeated at the top
 * of every page, rows that never split across pages, group headings, subtotal and total rows,
 * and column widths worked out from the contents as a browser's table works them out (each
 * column as wide as its widest cell, the room left shared out, wrapping columns narrowed
 * first). A table that cannot fit the page's width is set smaller, never below a readable size
 * (`READABLE_PT`); past that its widest columns wrap.
 *
 * Pure: no hooks and no data loading. Cells are plain text, one or more lines of runs. Sizes
 * are CSS pixels, as the screens' classes give them; `px` turns them into points.
 */

/** The table's tints: `bg-muted/40` and `/50` over white. */
export const TINT = { header: "#f9f8f6", total: "#faf9f8" } as const;

/** Ink for a figure that is good or bad news (a stocktake's variance). */
export const INK = { critical: "#b7191c", positive: "#047857" } as const;

/** A piece of text in one style. */
export interface Run {
  readonly text: string;
  readonly weight?: FontWeight;
  readonly muted?: boolean;
  readonly mono?: boolean;
  /** Font size in CSS px; the table's own by default. */
  readonly size?: number;
  /** Text colour; overrides `muted`. */
  readonly color?: string;
  /** Drawn before the text: ✓ and ✗ are not in the Latin cut of Inter the PDF embeds. */
  readonly icon?: "tick" | "cross";
}

export const bold = (text: string): Run => ({ text, weight: 600 });
export const muted = (text: string): Run => ({ text, muted: true });
export const mono = (text: string): Run => ({ text, mono: true });

/** A line of a cell: plain text, one run, or runs side by side. */
export type Line = string | Run | ReadonlyArray<Run>;

/** A cell: text, or lines stacked (a code with its description under it). */
export type Cell = string | ReadonlyArray<Line>;

export interface PdfColumn<T> {
  readonly header: string;
  readonly cell: (row: T) => Cell;
  readonly align?: "left" | "right";
  /**
   * `nowrap` (the default, as `whitespace-nowrap` table cells): one line, the column as wide
   * as its widest cell. `wrap`: lines break at spaces when the page is short of room.
   * `truncate` (a screen's `truncate max-w-56`): no wider than `maxWidth`. Paper cannot show
   * what an ellipsis hides, so the text wraps there instead of being cut short.
   */
  readonly wrap?: "nowrap" | "wrap" | "truncate";
  /** CSS px, as `max-w-56` (224px). */
  readonly maxWidth?: number;
  /** CSS px, as `min-w-48` (192px). */
  readonly minWidth?: number;
}

export type TableItem<T> =
  | { readonly kind: "row"; readonly key: string; readonly row: T }
  | { readonly kind: "group"; readonly key: string; readonly label: string }
  | {
      readonly kind: "totals";
      readonly key: string;
      readonly label: string;
      /** One per column; the first column shows the label instead. */
      readonly values: ReadonlyArray<string | null>;
      readonly tone: "subtotal" | "total";
    };

/** Rows as table items, keyed. */
export const rowItems = <T,>(
  rows: ReadonlyArray<T>,
  key: (row: T) => string,
): ReadonlyArray<TableItem<T>> => rows.map((row) => ({ kind: "row", key: key(row), row }));

/** How a table is set, in CSS px: the report screens' table, or a printed sheet's. */
export interface TableLook {
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly padLeft: number;
  readonly padRight: number;
  readonly padY: number;
  /** Header row height (`h-10`); its cells are padded like the rest without one. */
  readonly headHeight?: number;
  readonly headWeight: FontWeight;
  readonly headBorder: string;
  readonly align: "center" | "flex-start";
  /** The first column's left and the last column's right padding. */
  readonly firstPadLeft: number;
  readonly lastPadRight: number;
  /** The header small and muted in a rounded, tinted box (`DataTable`), at this size. */
  readonly headBox?: number;
  readonly rowBorder: string;
  /** Header text may break onto two lines (a sheet's `th`, not `whitespace-nowrap`). */
  readonly headWrap?: boolean;
}

/**
 * `ReportTable` on paper: its 10px text and 8px cell sides, with less height to each row than
 * the screen's `p-2` (5px, a 32px head), so a page holds more rows.
 */
export const reportLook: TableLook = {
  fontSize: 10,
  lineHeight: 1.4286,
  padLeft: 8,
  padRight: 8,
  padY: 5,
  headHeight: 32,
  headWeight: 500,
  headBorder: COLORS.border,
  align: "center",
  firstPadLeft: 8,
  lastPadRight: 8,
  rowBorder: COLORS.border,
};

/** The printed sheets' tables (outstanding jobs, work-to lists): 11px, `py-1 pr-2`, bold head. */
export const sheetLook: TableLook = {
  fontSize: 11,
  lineHeight: LEADING.snug,
  padLeft: 0,
  padRight: 8,
  padY: 4,
  headWeight: 700,
  headBorder: COLORS.foreground,
  align: "flex-start",
  firstPadLeft: 0,
  lastPadRight: 0,
  rowBorder: COLORS.border,
  headWrap: true,
};

/** `DataTable` (the list screens) as it printed: 12px text, a boxed, tinted header. */
export const listLook: TableLook = {
  ...reportLook,
  fontSize: 12,
  headHeight: 28,
  firstPadLeft: 10,
  lastPadRight: 10,
  headBox: 10,
  rowBorder: "#dedcda",
};

/** A line's runs, with plain spaces: text pasted with no-break ones would run over its column. */
const runsOf = (line: Line): ReadonlyArray<Run> =>
  (typeof line === "string"
    ? [{ text: line }]
    : "text" in line
      ? [line as Run]
      : (line as ReadonlyArray<Run>)
  ).map((run) => ({ ...run, text: plainSpaces(run.text) }));

const linesOf = (cell: Cell): ReadonlyArray<Line> => (typeof cell === "string" ? [cell] : cell);

/** A run's width in CSS px (measureText is linear in the size, so px in gives px out). */
const runWidth = (run: Run, base: number, weight: FontWeight) => {
  const size = run.size ?? base;
  return (
    measureText(run.text, {
      family: run.mono ? FONT.mono : FONT.sans,
      weight: run.weight ?? weight,
      size,
    }) + (run.icon ? size * 0.95 : 0)
  );
};

const sum = (values: ReadonlyArray<number>) => values.reduce((total, x) => total + x, 0);
const most = (values: ReadonlyArray<number>) => values.reduce((a, b) => Math.max(a, b), 0);

/** Widest line of a cell, in px. */
const cellWidth = (cell: Cell, base: number, weight: FontWeight) =>
  most(linesOf(cell).map((line) => sum(runsOf(line).map((r) => runWidth(r, base, weight)))));

/** The widths of the words of each of a cell's lines, in px. */
const wordWidths = (cell: Cell, base: number, weight: FontWeight) =>
  linesOf(cell).map((line) =>
    runsOf(line).flatMap((run) =>
      breakable(run.text).map((text) => runWidth({ ...run, text }, base, weight)),
    ),
  );

/** How many lines a cell takes in `width` px. */
const cellLines = (words: ReadonlyArray<ReadonlyArray<number>>, space: number, width: number) =>
  words.reduce((count, line) => {
    let lines = 1;
    let used = 0;
    for (const word of line) {
      if (used > 0 && used + space + word > width) {
        lines += 1;
        used = word;
      } else used += (used > 0 ? space : 0) + word;
    }
    return count + lines;
  }, 0);

/** The left and right padding of column `i`, in CSS px. */
const padding = (look: TableLook, i: number, count: number) =>
  [
    i === 0 ? look.firstPadLeft : look.padLeft,
    i === count - 1 ? look.lastPadRight : look.padRight,
  ] as const;

/**
 * How freely a table may break its text: as its columns say; every text cell at its spaces
 * (headers whole); headers too.
 */
type Freedom = "asGiven" | "cellsWrap" | "allWrap";

/**
 * Column widths in px at the table's own size, and the scale the table is set at. A table too
 * wide for `available` wraps its text cells (as a browser wraps a table short of room); when
 * that would leave them too narrow it is also set a little smaller, its text never under
 * `READABLE_PT`; past that its headers wrap too.
 */
export function layoutColumns<T>(
  columns: ReadonlyArray<PdfColumn<T>>,
  items: ReadonlyArray<TableItem<T>>,
  look: TableLook,
  available: number,
): { readonly widths: ReadonlyArray<number>; readonly scale: number } {
  const rows = items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
  const labels = items.flatMap((item) => (item.kind === "totals" ? [item] : []));
  const headSize = look.headBox ?? look.fontSize;
  const measured = columns.map((column, i) => {
    const own = rows.map(column.cell);
    const words = own.map((cell) => wordWidths(cell, look.fontSize, 400));
    const totals = most(
      labels.map((t) => cellWidth(i === 0 ? t.label : (t.values[i] ?? ""), look.fontSize, 500)),
    );
    return {
      column,
      words,
      totals,
      pad: sum(padding(look, i, columns.length)),
      head: cellWidth(column.header, headSize, look.headWeight),
      headWord: most(wordWidths(column.header, headSize, look.headWeight).flat()),
      cells: most([totals, ...own.map((cell) => cellWidth(cell, look.fontSize, 400))]),
      word: most(words.flat(2)),
    };
  });
  const bounds = (freedom: Freedom) =>
    measured.map(({ column, totals, pad, head, headWord, cells, word }) => {
      const headMin = look.headWrap || freedom === "allWrap" ? headWord : head;
      let max = Math.max(head, cells);
      let min = Math.max(headMin, cells);
      // Figures never wrap; text does when the column says so or the table is short of room.
      if (column.wrap === "wrap" || (freedom !== "asGiven" && column.align !== "right"))
        min = Math.max(headMin, word, totals);
      if (column.wrap === "truncate" && column.maxWidth !== undefined) {
        // Never narrower than its longest word, which would run over the next column.
        max = Math.max(Math.min(max, column.maxWidth - pad), word);
        min = freedom === "asGiven" ? max : Math.min(max, min);
      }
      if (column.minWidth !== undefined) {
        min = Math.max(min, column.minWidth - pad);
        max = Math.max(max, min);
      }
      // A pixel to spare, so a line measured to fit is never wrapped by rounding.
      return { min: min + pad + 1, max: max + pad + 1 };
    });
  type Bounds = ReturnType<typeof bounds>;
  const sumMin = (b: Bounds) => sum(b.map((x) => x.min));
  const sumMax = (b: Bounds) => sum(b.map((x) => x.max));
  const spread = (b: Bounds, room: number) => {
    const wide = sumMax(b);
    // Full width: what is left goes to every column in proportion to its width.
    return wide <= room
      ? b.map((x) => x.max + ((room - wide) * x.max) / (wide || 1))
      : shareLines(b, room);
  };
  /**
   * Text wraps: the room goes where it saves lines. Each column is as narrow as it can be with
   * nearly all (`MOST`) of its cells on `lines` lines, for the fewest lines that fit, so one long
   * PO number doesn't take the room every description needs. What is left goes to the columns
   * that would still like more.
   */
  const shareLines = (b: Bounds, room: number) => {
    const step = Math.max(1, Math.ceil(rows.length / SAMPLE));
    const space = runWidth({ text: " " }, look.fontSize, 400);
    const texts = measured.map(({ column, words }) =>
      column.align === "right" ? [] : words.filter((_, at) => at % step === 0),
    );
    const widthsFor = (lines: number) =>
      b.map(({ min, max }, i) => {
        const own = texts[i] ?? [];
        if (max <= min || own.length === 0) return min;
        const pad = (measured[i]?.pad ?? 0) + 1;
        // A cell of stacked lines can't take fewer than it has.
        const fits = (width: number) =>
          own.filter(
            (words) => cellLines(words, space, width - pad) <= Math.max(lines, words.length),
          ).length >=
          own.length * MOST;
        let [low, high] = [min, max];
        if (fits(low)) return low;
        while (high - low > 1) {
          const middle = (low + high) / 2;
          if (fits(middle)) high = middle;
          else low = middle;
        }
        return high;
      });
    let widths = b.map((x) => x.min);
    for (let lines = 1; lines <= MOST_LINES; lines++) {
      const next = widthsFor(lines);
      if (sum(next) > room) continue;
      widths = next;
      break;
    }
    const wanted = b.map((x, i) => x.max - (widths[i] ?? 0));
    const k = Math.max(0, room - sum(widths)) / (sum(wanted) || 1);
    return widths.map((w, i) => w + (wanted[i] ?? 0) * Math.min(1, k));
  };
  const asGiven = bounds("asGiven");
  if (sumMin(asGiven) <= available) return { widths: spread(asGiven, available), scale: 1 };
  // Text wraps, but each wrapping column keeps at least `ROOM` of the width it would like
  // (beyond its longest word); the table is set a little smaller when that takes it.
  const wrapped = bounds("cellsWrap");
  const least = sumMin(wrapped);
  const floor = Math.min(1, Math.max(MIN_SCALE, READABLE_PT / px(look.fontSize)));
  const scale = Math.min(1, available / (least + ROOM * (sumMax(wrapped) - least)));
  if (scale >= floor) return { widths: spread(wrapped, available / scale), scale };
  // Too wide even at the smallest readable size: the headers wrap too.
  const last = least * floor <= available ? wrapped : bounds("allWrap");
  return { widths: spread(last, available / floor), scale: floor };
}

/** The share of its wanted width a wrapping column keeps before the table is set smaller. */
const ROOM = 0.4;
/** Rows looked at to share the room between wrapping columns. */
const SAMPLE = 200;
/** The share of a column's cells that must fit the lines it is given. */
const MOST = 0.95;
const MOST_LINES = 12;

const ICONS = {
  tick: "M2.5 8.5 L6 12 L13.5 3.5",
  cross: "M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5",
};

/** A tick or a cross, `size` points of text high. */
export const Icon = ({
  kind,
  ink,
  style,
}: {
  readonly kind: keyof typeof ICONS;
  readonly ink: string;
  readonly style: PdfStyle;
}) => (
  <Svg viewBox="0 0 16 16" style={{ flexShrink: 0, ...style }}>
    <Path d={ICONS[kind]} stroke={ink} strokeWidth={2} fill="none" />
  </Svg>
);

/**
 * A table of `items`, `available` CSS px wide. The header row repeats on every page the table
 * runs onto; rows, group headings and totals never split. A group heading keeps at least a row
 * under it on its page.
 */
export function PdfTable<T>({
  columns,
  items,
  look,
  available,
}: {
  readonly columns: ReadonlyArray<PdfColumn<T>>;
  readonly items: ReadonlyArray<TableItem<T>>;
  readonly look: TableLook;
  /** The width the table fills, in CSS px. */
  readonly available: number;
}) {
  const { widths, scale } = layoutColumns(columns, items, look, available);
  const s = (value: number) => px(value * scale);
  const rule = (ink: string): PdfStyle => ({ borderBottomWidth: px(1), borderBottomColor: ink });
  const box = (i: number): PdfStyle => {
    const [left, right] = padding(look, i, columns.length);
    return {
      width: s(widths[i] ?? 0),
      paddingLeft: s(left),
      paddingRight: s(right),
      paddingVertical: s(look.padY),
      justifyContent: look.align,
    };
  };
  const text = (
    cell: Cell,
    weight: FontWeight,
    align: "left" | "right" = "left",
    ink: string = COLORS.foreground,
  ) =>
    linesOf(cell).map((line, i) => {
      const runs = runsOf(line);
      const icon = runs.find((run) => run.icon)?.icon;
      const words = (
        <Text key={i} {...WRAP_ANYWHERE} style={{ textAlign: align, color: ink }}>
          {runs.map((run, j) => (
            <Text
              key={j}
              style={{
                fontFamily: run.mono ? FONT.mono : FONT.sans,
                fontWeight: run.weight ?? weight,
                color: run.color ?? (run.muted ? COLORS.muted : ink),
                ...(run.size ? { fontSize: s(run.size) } : {}),
              }}
            >
              {run.text}
            </Text>
          ))}
        </Text>
      );
      if (!icon) return words;
      const size = s(look.fontSize);
      return (
        <View key={i} style={{ flexDirection: "row", alignItems: "center" }}>
          <Icon
            kind={icon}
            ink={ink}
            style={{ width: size * 0.7, height: size * 0.7, marginRight: size * 0.25 }}
          />
          {words}
        </View>
      );
    });
  const lastRow = items.findLastIndex((item) => item.kind === "row");
  const hasTotal = items.some((item) => item.kind === "totals" && item.tone === "total");
  return (
    <View style={{ fontSize: s(look.fontSize), lineHeight: look.lineHeight }}>
      <View
        fixed
        style={{
          flexDirection: "row",
          ...(look.headBox
            ? {
                borderWidth: px(1),
                borderColor: look.headBorder,
                borderRadius: s(6),
                backgroundColor: TINT.header,
              }
            : rule(look.headBorder)),
          ...(look.headHeight ? { minHeight: s(look.headHeight) } : {}),
        }}
      >
        {columns.map((column, i) => (
          <View
            key={column.header}
            style={{ ...box(i), ...(look.headHeight ? { paddingVertical: 0 } : {}) }}
          >
            <Text
              style={{
                fontWeight: look.headWeight,
                textAlign: column.align ?? "left",
                ...(look.headBox
                  ? { ...textSize(s(look.headBox), look.lineHeight), color: COLORS.muted }
                  : {}),
              }}
            >
              {column.header}
            </Text>
          </View>
        ))}
      </View>
      {items.map((item, index) => {
        if (item.kind === "group")
          return (
            <View
              key={item.key}
              wrap={false}
              minPresenceAhead={s(40)}
              style={{
                backgroundColor: TINT.header,
                ...rule(COLORS.border),
                paddingLeft: s(look.firstPadLeft || 4),
                paddingRight: s(look.lastPadRight || 4),
                paddingVertical: s(look.padY),
              }}
            >
              {text(item.label, 600)}
            </View>
          );
        const totals = item.kind === "totals";
        // The total draws the rule between it and the last row.
        const over: PdfStyle = {
          backgroundColor: TINT.total,
          borderTopWidth: px(1),
          borderTopColor: COLORS.border,
        };
        const ruled = totals
          ? item.tone === "total"
            ? over
            : rule(COLORS.border)
          : index === lastRow && hasTotal
            ? {}
            : rule(look.rowBorder);
        return (
          <View key={item.key} wrap={false} style={{ flexDirection: "row", ...ruled }}>
            {columns.map((column, i) => (
              <View key={column.header} style={box(i)}>
                {totals
                  ? text(
                      i === 0 ? item.label : (item.values[i] ?? ""),
                      500,
                      i === 0 ? "left" : column.align,
                      item.tone === "total" ? COLORS.foreground : COLORS.muted,
                    )
                  : text(column.cell(item.row), 400, column.align)}
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}
