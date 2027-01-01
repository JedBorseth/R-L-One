import { Path, Svg, Text, View } from "@react-pdf/renderer";
import { MIN_SCALE, READABLE_PT } from "./fit";
import { measureText } from "./measure";
import { plainSpaces } from "./text";
import { COLORS, FONT, type FontWeight, LEADING, type PdfStyle, px } from "./theme";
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
export const TINT = { header: "#f9f8f6", group: "#f9f8f6", total: "#faf9f8" } as const;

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
  /**
   * Drawn before the text: ✓ and ✗ are not in the Latin cut of Inter the PDF embeds, so the
   * PDF draws them.
   */
  readonly icon?: "tick" | "cross";
}

/** A line of a cell: plain text, one run, or runs side by side. */
export type Line = string | Run | ReadonlyArray<Run>;

/** A cell: text, or lines stacked (a code with its description under it). */
export type Cell = string | ReadonlyArray<Line>;

export interface PdfColumn<T> {
  readonly header: string;
  readonly cell: (row: T) => Cell;
  readonly align?: "left" | "right" | "center";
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
  /** CSS px: a fixed width, as `w-[8rem]`. */
  readonly width?: number;
}

export type TableItem<T> =
  | { readonly kind: "row"; readonly key: string; readonly row: T }
  | { readonly kind: "group"; readonly key: string; readonly label: Cell }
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
  /** Header row height (`h-10`), or its vertical padding when null. */
  readonly headHeight: number | null;
  readonly headWeight: FontWeight;
  readonly headBorder: string;
  readonly align: "top" | "middle";
  /** The first column's left and the last column's right padding. */
  readonly firstPadLeft: number;
  readonly lastPadRight: number;
  /** Group headings and totals on a tint. */
  readonly tinted: boolean;
  /** Header text size and colour, when not the body's. */
  readonly headFontSize?: number;
  readonly headMuted?: boolean;
  /** The header in a rounded box (`DataTable`'s `border-y` with rounded ends). */
  readonly headBox?: boolean;
  /** The header row's tint. */
  readonly headTint?: string;
  /** Row height (`h-(--row-h)`), content centred. */
  readonly rowHeight?: number;
  readonly rowBorder: string;
  /** Header text may break onto two lines (a sheet's `th`, not `whitespace-nowrap`). */
  readonly headWrap?: boolean;
  /** The last row draws no rule of its own: the totals row under it draws one. */
  readonly totalsRule?: boolean;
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
  align: "middle",
  firstPadLeft: 8,
  lastPadRight: 8,
  tinted: true,
  rowBorder: COLORS.border,
  totalsRule: true,
};

/** The printed sheets' tables (outstanding jobs, work-to lists): 11px, `py-1 pr-2`, bold head. */
export const sheetLook: TableLook = {
  fontSize: 11,
  lineHeight: LEADING.snug,
  padLeft: 0,
  padRight: 8,
  padY: 4,
  headHeight: null,
  headWeight: 700,
  headBorder: COLORS.foreground,
  align: "top",
  firstPadLeft: 0,
  lastPadRight: 0,
  tinted: true,
  rowBorder: COLORS.border,
  headWrap: true,
};

/** `DataTable` (the list screens) as it printed: 12px text, a boxed, tinted header. */
export const listLook: TableLook = {
  fontSize: 12,
  lineHeight: 1.4286,
  padLeft: 8,
  padRight: 8,
  padY: 5,
  headHeight: 28,
  headWeight: 500,
  headBorder: COLORS.border,
  align: "middle",
  firstPadLeft: 10,
  lastPadRight: 10,
  tinted: true,
  headTint: TINT.header,
  headFontSize: 10,
  headMuted: true,
  headBox: true,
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

/** Widest line of a cell, in px. */
const cellWidth = (cell: Cell, base: number, weight: FontWeight) =>
  Math.max(
    0,
    ...linesOf(cell).map((line) => runsOf(line).reduce((w, r) => w + runWidth(r, base, weight), 0)),
  );

/** Longest word of a cell, in px: how narrow a wrapping column can go. */
const wordWidth = (cell: Cell, base: number, weight: FontWeight) =>
  Math.max(
    0,
    ...linesOf(cell).flatMap((line) =>
      runsOf(line).flatMap((r) =>
        breakable(r.text).map((word) => runWidth({ ...r, text: word }, base, weight)),
      ),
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

/** The smallest scale a table may be set at: its text no smaller than `READABLE_PT`. */
export const tableFloor = (look: TableLook) =>
  Math.min(1, Math.max(MIN_SCALE, READABLE_PT / px(look.fontSize)));

/**
 * How freely a table may break its text: as its columns say; every text cell at its spaces
 * (headers whole); headers too.
 */
type Freedom = "asGiven" | "cellsWrap" | "allWrap";

/**
 * Column widths in px at the table's own size, and the scale the table is set at. A table too
 * wide for `available` wraps its text cells (as a browser wraps a table short of room); when
 * that would leave them too narrow it is also set a little smaller, never below `tableFloor`;
 * past that its headers wrap too.
 */
export function layoutColumns<T>(
  columns: ReadonlyArray<PdfColumn<T>>,
  items: ReadonlyArray<TableItem<T>>,
  look: TableLook,
  available: number,
): { readonly widths: ReadonlyArray<number>; readonly scale: number } {
  const rows = items.flatMap((item) => (item.kind === "row" ? [item.row] : []));
  const labels = items.flatMap((item) => (item.kind === "totals" ? [item] : []));
  const headSize = look.headFontSize ?? look.fontSize;
  const cells = columns.map((column) => rows.map((row) => column.cell(row)));
  const bounds = (freedom: Freedom) =>
    columns.map((column, i) => {
      const pad =
        (i === 0 ? look.firstPadLeft : look.padLeft) +
        (i === columns.length - 1 ? look.lastPadRight : look.padRight);
      if (column.width !== undefined) return { min: column.width, max: column.width };
      const own = cells[i] ?? [];
      const totals = labels.map((t) => (i === 0 ? t.label : (t.values[i] ?? "")));
      const headWide = cellWidth(column.header, headSize, look.headWeight);
      const cellsWide = Math.max(
        0,
        ...own.map((c) => cellWidth(c, look.fontSize, 400)),
        ...totals.map((t) => cellWidth(t, look.fontSize, 500)),
      );
      const headMin =
        look.headWrap || freedom === "allWrap"
          ? wordWidth(column.header, headSize, look.headWeight)
          : headWide;
      let max = Math.max(headWide, cellsWide);
      let min = Math.max(headMin, cellsWide);
      // Figures never wrap; text does when the column says so or the table is short of room.
      const text = column.align !== "right";
      if (column.wrap === "wrap" || (freedom !== "asGiven" && text)) {
        min = Math.max(
          headMin,
          ...own.map((c) => wordWidth(c, look.fontSize, 400)),
          ...totals.map((t) => cellWidth(t, look.fontSize, 500)),
        );
      }
      if (column.wrap === "truncate" && column.maxWidth !== undefined) {
        // Never narrower than its longest word, which would run over the next column.
        const word = Math.max(0, ...own.map((c) => wordWidth(c, look.fontSize, 400)));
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
  const sumMin = (b: ReadonlyArray<{ min: number }>) => b.reduce((s, x) => s + x.min, 0);
  const spread = (b: ReadonlyArray<{ min: number; max: number }>, room: number) => {
    const sumMax = b.reduce((s, x) => s + x.max, 0);
    if (sumMax <= room) {
      // Full width: what is left goes to every flexible column in proportion to its width.
      const flexible = b.map((x, i) => (columns[i]?.width === undefined ? x.max : 0));
      const share = flexible.reduce((s, w) => s + w, 0);
      return b.map((x, i) => x.max + ((room - sumMax) * (flexible[i] ?? 0)) / (share || 1));
    }
    return shareLines(b, room);
  };
  /**
   * Text wraps: the room goes where it saves lines. Each column is as narrow as it can be with
   * nearly all (`MOST`) of its cells on `lines` lines, for the fewest lines that fit, so one long
   * PO number doesn't take the room every description needs. What is left goes to the columns
   * that would still like more.
   */
  const shareLines = (b: ReadonlyArray<{ min: number; max: number }>, room: number) => {
    const step = Math.max(1, Math.ceil(rows.length / SAMPLE));
    const texts = columns.map((column, i) => {
      const { min = 0, max = 0 } = b[i] ?? {};
      if (max <= min || column.align === "right") return [];
      return (cells[i] ?? [])
        .filter((_, at) => at % step === 0)
        .map((cell) =>
          linesOf(cell).map((line) =>
            runsOf(line).flatMap((run) =>
              breakable(run.text).map((word) =>
                runWidth({ ...run, text: word }, look.fontSize, 400),
              ),
            ),
          ),
        );
    });
    const space = runWidth({ text: " " }, look.fontSize, 400);
    const widthsFor = (lines: number) =>
      b.map(({ min, max }, i) => {
        const own = texts[i] ?? [];
        if (own.length === 0) return min;
        const pad =
          (i === 0 ? look.firstPadLeft : look.padLeft) +
          (i === columns.length - 1 ? look.lastPadRight : look.padRight) +
          1;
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
    const total = (w: ReadonlyArray<number>) => w.reduce((sum, x) => sum + x, 0);
    let widths = b.map((x) => x.min);
    for (let lines = 1; lines <= MOST_LINES; lines++) {
      const next = widthsFor(lines);
      if (total(next) > room) continue;
      widths = next;
      break;
    }
    const wanted = b.map((x, i) => x.max - (widths[i] ?? 0));
    const k = Math.max(0, room - total(widths)) / (total(wanted) || 1);
    return widths.map((w, i) => w + (wanted[i] ?? 0) * Math.min(1, k));
  };
  const asGiven = bounds("asGiven");
  if (sumMin(asGiven) <= available) return { widths: spread(asGiven, available), scale: 1 };
  // Text wraps, but each wrapping column keeps at least `ROOM` of the width it would like
  // (beyond its longest word); the table is set a little smaller when that takes it.
  const wrapped = bounds("cellsWrap");
  const least = sumMin(wrapped);
  const most = wrapped.reduce((sum, b) => sum + b.max, 0);
  const floor = tableFloor(look);
  const scale = Math.min(1, available / (least + ROOM * (most - least)));
  if (scale >= floor) return { widths: spread(wrapped, available / scale), scale };
  if (least * floor <= available)
    return { widths: spread(wrapped, available / floor), scale: floor };
  // Too wide even at the smallest readable size: the headers wrap too.
  return { widths: spread(bounds("allWrap"), available / floor), scale: floor };
}

/** The share of its wanted width a wrapping column keeps before the table is set smaller. */
const ROOM = 0.4;
/** Rows looked at to share the room between wrapping columns. */
const SAMPLE = 200;
/** The share of a column's cells that must fit the lines it is given. */
const MOST = 0.95;
const MOST_LINES = 12;

/** A tick or a cross, about an em high, in the text's colour. */
function Icon({
  kind,
  size,
  ink,
}: {
  readonly kind: "tick" | "cross";
  readonly size: number;
  readonly ink: string;
}) {
  return (
    <Svg
      viewBox="0 0 16 16"
      style={{ width: size * 0.7, height: size * 0.7, marginRight: size * 0.25, flexShrink: 0 }}
    >
      <Path
        d={kind === "tick" ? "M2.5 8.5 L6 12 L13.5 3.5" : "M3.5 3.5 L12.5 12.5 M12.5 3.5 L3.5 12.5"}
        stroke={ink}
        strokeWidth={2}
        fill="none"
      />
    </Svg>
  );
}

function CellText({
  cell,
  size,
  scale,
  weight,
  align,
  muted,
}: {
  readonly cell: Cell;
  /** The table's text size in px, before `scale`. */
  readonly size: number;
  readonly scale: number;
  readonly weight: FontWeight;
  readonly align: "left" | "right" | "center";
  readonly muted?: boolean;
}) {
  return (
    <>
      {linesOf(cell).map((line, i) => {
        const runs = runsOf(line);
        const icon = runs.find((run) => run.icon)?.icon;
        const text = (
          <Text
            key={i}
            {...WRAP_ANYWHERE}
            style={{ textAlign: align, ...(muted ? { color: COLORS.muted } : {}) }}
          >
            {runs.map((run, j) => (
              <Text
                key={j}
                style={{
                  fontFamily: run.mono ? FONT.mono : FONT.sans,
                  fontWeight: run.weight ?? weight,
                  ...(run.size ? { fontSize: px(run.size * scale) } : {}),
                  ...(run.color ? { color: run.color } : run.muted ? { color: COLORS.muted } : {}),
                }}
              >
                {run.text}
              </Text>
            ))}
          </Text>
        );
        if (!icon) return text;
        return (
          <View key={i} style={{ flexDirection: "row", alignItems: "center" }}>
            <Icon
              kind={icon}
              size={px(size * scale)}
              ink={muted ? COLORS.muted : COLORS.foreground}
            />
            {text}
          </View>
        );
      })}
    </>
  );
}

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
  const base: PdfStyle = { fontSize: s(look.fontSize), lineHeight: look.lineHeight };
  const cellBox = (i: number, extra: PdfStyle = {}): PdfStyle => ({
    width: s(widths[i] ?? 0),
    paddingLeft: s(i === 0 ? look.firstPadLeft : look.padLeft),
    paddingRight: s(i === columns.length - 1 ? look.lastPadRight : look.padRight),
    paddingTop: s(look.padY),
    paddingBottom: s(look.padY),
    justifyContent: look.align === "middle" ? "center" : "flex-start",
    ...extra,
  });
  const lastRow = items.findLastIndex((item) => item.kind === "row");
  const hasTotal = items.some((item) => item.kind === "totals" && item.tone === "total");
  const rule = (ink: string): PdfStyle => ({ borderBottomWidth: px(1), borderBottomColor: ink });
  return (
    <View style={base}>
      <View
        fixed
        style={{
          flexDirection: "row",
          ...(look.headBox
            ? { borderWidth: px(1), borderColor: look.headBorder, borderRadius: s(6) }
            : rule(look.headBorder)),
          ...(look.headTint ? { backgroundColor: look.headTint } : {}),
          ...(look.headHeight !== null ? { minHeight: s(look.headHeight) } : {}),
        }}
      >
        {columns.map((column, i) => (
          <View
            key={column.header}
            style={cellBox(i, look.headHeight !== null ? { paddingTop: 0, paddingBottom: 0 } : {})}
          >
            <Text
              style={{
                fontWeight: look.headWeight,
                textAlign: column.align ?? "left",
                ...(look.headFontSize
                  ? { fontSize: s(look.headFontSize), lineHeight: look.lineHeight }
                  : {}),
                ...(look.headMuted ? { color: COLORS.muted } : {}),
              }}
            >
              {column.header}
            </Text>
          </View>
        ))}
      </View>
      {items.map((item, index) => {
        if (item.kind === "group") {
          return (
            <View
              key={item.key}
              wrap={false}
              minPresenceAhead={s(40)}
              style={{
                ...(look.tinted ? { backgroundColor: TINT.group } : {}),
                ...rule(COLORS.border),
                paddingLeft: s(look.firstPadLeft || 4),
                paddingRight: s(look.lastPadRight || 4),
                paddingVertical: s(look.padY),
              }}
            >
              <CellText
                cell={item.label}
                size={look.fontSize}
                scale={scale}
                weight={600}
                align="left"
              />
            </View>
          );
        }
        if (item.kind === "totals") {
          const total = item.tone === "total";
          return (
            <View
              key={item.key}
              wrap={false}
              style={{
                flexDirection: "row",
                ...(total
                  ? {
                      ...(look.tinted ? { backgroundColor: TINT.total } : {}),
                      borderTopWidth: px(1),
                      borderTopColor: COLORS.border,
                    }
                  : rule(COLORS.border)),
              }}
            >
              {columns.map((column, i) => (
                <View key={column.header} style={cellBox(i)}>
                  <CellText
                    cell={i === 0 ? item.label : (item.values[i] ?? "")}
                    size={look.fontSize}
                    scale={scale}
                    weight={500}
                    align={i === 0 ? "left" : (column.align ?? "left")}
                    muted={!total}
                  />
                </View>
              ))}
            </View>
          );
        }
        const border = index === lastRow && look.totalsRule && hasTotal ? {} : rule(look.rowBorder);
        return (
          <View
            key={item.key}
            wrap={false}
            style={{
              flexDirection: "row",
              ...border,
              ...(look.rowHeight ? { minHeight: s(look.rowHeight) } : {}),
            }}
          >
            {columns.map((column, i) => (
              <View key={column.header} style={cellBox(i)}>
                <CellText
                  cell={column.cell(item.row)}
                  size={look.fontSize}
                  scale={scale}
                  weight={400}
                  align={column.align ?? "left"}
                />
              </View>
            ))}
          </View>
        );
      })}
    </View>
  );
}
