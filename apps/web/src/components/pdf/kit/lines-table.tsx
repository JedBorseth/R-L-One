import { Text, View } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import type { TableFit } from "./fit-table";
import {
  autoTableWidths,
  type ColumnContent,
  measureText,
  minContentWidth,
  type PdfFont,
  widest,
} from "./measure";
import { TNUM } from "./text";
import {
  COLORS,
  FONT,
  type FontWeight,
  LEADING,
  LETTER,
  type PdfStyle,
  px,
  textSize,
  u,
} from "./theme";
import { anywhereMinWidth, WRAP_ANYWHERE } from "./wrap";

/**
 * The table of lines on an invoice, an acknowledgement, a purchase order, a price letter and the
 * BOLs, with what closes the document under it. react-pdf has no tables: the columns are measured
 * and shared out as a browser sizes the HTML table's.
 */

/** A line of text in a cell and how it is set; an empty one prints nothing. */
export interface Piece {
  readonly text: string;
  /** CSS pixels; 12 when left out. */
  readonly size?: number;
  readonly weight?: FontWeight;
  readonly mono?: boolean;
  readonly muted?: boolean;
  /** Tabular figures. */
  readonly tnum?: boolean;
  /** Small and muted after it: "per 1,000". */
  readonly note?: string | undefined;
}

/** "1,200" in tabular figures. */
export const figure = (text: string, weight: FontWeight = 400): Piece => ({
  text,
  weight,
  tnum: true,
});
/** Small muted words under a cell's first line. */
export const under = (text: string, size = 11): Piece => ({ text, size, muted: true });

export interface LinesColumn<L> {
  readonly head: string;
  readonly right?: boolean;
  /** As wide as its widest text and this many points more: it never wraps. */
  readonly nowrap?: number;
  /** Exactly so many CSS pixels wide, whatever is in it. */
  readonly fixed?: number;
  readonly cell: (line: L) => ReadonlyArray<Piece>;
  /** Drawn in place of `cell`, which still sizes the column. */
  readonly draw?: (line: L) => ReactNode;
  /** Its figure in the "Total" row. */
  readonly total?: Piece | undefined;
}

/** How a table looks. */
export interface LinesLook {
  /** The headings' size, weight, capitals and rule. */
  readonly head: PdfStyle;
  /** The font the headings are measured in. */
  readonly headFont: PdfFont;
  readonly headRule: number;
  /** The colour of the rule under each line. */
  readonly rule: string;
  /** How a line's cells stand beside each other: at its top when left out. */
  readonly rowsAlign?: "stretch";
  /** The line height of a piece that isn't 12 px. */
  readonly leading: number;
  /** Padding at both sides of every cell, in CSS px; else 8 px right of every column but the last. */
  readonly inset?: number;
  /** Long words in it may break, and the columns are measured so (wrap.ts). */
  readonly anywhere?: boolean;
  /** Points before a `note`; a space when left out. */
  readonly noteGap?: number;
}

const headingFont = (size: number, spacing: number): PdfFont => ({
  family: FONT.sans,
  weight: 600,
  size: px(size),
  ...(spacing > 0 ? { letterSpacing: px(size) * spacing, uppercase: true } : { tnum: true }),
});

/** Small capitals over a 2px rule; `leading` is the small type's. */
export const capitalsLook = (leading: number = LEADING.normal): LinesLook => ({
  head: {
    ...textSize(u(11), leading),
    fontWeight: 600,
    letterSpacing: u(0.44),
    textTransform: "uppercase",
  },
  headFont: headingFont(11, 0.04),
  headRule: 2,
  rule: COLORS.foreground20,
  leading,
});

/** Headings in the table's own type over a 1px rule. */
export const PLAIN_LOOK: LinesLook = {
  head: { fontWeight: 600 },
  headFont: headingFont(12, 0),
  headRule: 1,
  rule: COLORS.border,
  leading: LEADING.normal,
};

const pieceFont = (p: Piece): PdfFont => ({
  family: p.mono ? FONT.mono : FONT.sans,
  weight: p.weight ?? 400,
  size: px(p.size ?? 12),
  tnum: p.tnum === true,
});

const NOTE: PdfFont = { family: FONT.sans, weight: 400, size: px(10) };

/** The padding of column `i`: left and right, in CSS px. */
const padding = ({ inset }: LinesLook, i: number, count: number) =>
  inset === undefined ? [0, i === count - 1 ? 0 : 8] : [inset, inset];

/** How narrow each column can go and how wide it would like to be, in points, padding included. */
export const linesContent = <L,>(
  columns: ReadonlyArray<LinesColumn<L>>,
  lines: ReadonlyArray<L>,
  look: LinesLook,
): ReadonlyArray<ColumnContent> =>
  columns.map((c, i) => {
    if (c.fixed !== undefined) return { min: px(c.fixed), max: px(c.fixed) };
    const pieces = [...lines.flatMap(c.cell), ...(c.total ? [c.total] : [])];
    const noteWidth = (note: string) =>
      (look.noteGap ?? measureText(" ", NOTE)) + measureText(note, NOTE);
    const pad = px(padding(look, i, columns.length).reduce((a, b) => a + b));
    const max = pieces.reduce(
      (w, p) => Math.max(w, measureText(p.text, pieceFont(p)) + (p.note ? noteWidth(p.note) : 0)),
      widest([c.head], look.headFont),
    );
    if (c.nowrap !== undefined) return { min: max + pad + c.nowrap, max: max + pad + c.nowrap };
    const narrowest = look.anywhere ? anywhereMinWidth : minContentWidth;
    const min = pieces.reduce(
      (w, p) => Math.max(w, narrowest(p.text, pieceFont(p))),
      minContentWidth(c.head, look.headFont),
    );
    return { min: min + pad, max: max + pad };
  });

const PieceText = ({
  piece: p,
  look,
  right = false,
}: {
  readonly piece: Piece;
  readonly look: LinesLook;
  readonly right?: boolean | undefined;
}) => (
  <Text
    {...(look.anywhere ? WRAP_ANYWHERE : {})}
    style={{
      textAlign: right ? "right" : "left",
      ...(p.size === undefined ? {} : textSize(u(p.size), look.leading)),
      ...(p.weight === undefined ? {} : { fontWeight: p.weight }),
      ...(p.mono ? { fontFamily: FONT.mono } : {}),
      ...(p.muted ? { color: COLORS.muted } : {}),
      ...(p.tnum ? TNUM : {}),
    }}
  >
    {p.text}
    {p.note ? <Text style={{ color: COLORS.muted, fontSize: u(10) }}> {p.note}</Text> : null}
  </Text>
);

/** A row under the lines: a charge, the total. */
export interface SumRow {
  /** Against the right of the columns before `from`. */
  readonly label: string;
  readonly from: number;
  /** What column `c` prints. */
  readonly cell: (c: number) => Piece | undefined;
  readonly above?: string;
  readonly style: PdfStyle;
}

/** The columns' totals, bold under a 2px rule. */
export const totalRow = (
  columns: ReadonlyArray<{ readonly total?: Piece | undefined }>,
  label = "Total",
  from = columns.findIndex((c) => c.total !== undefined),
): SumRow => ({
  label,
  from,
  cell: (c) => columns[c]?.total,
  style: { borderTopWidth: u(2), borderTopColor: COLORS.foreground, fontWeight: 600 },
});

/**
 * The lines, then `children` (the totals, notes, signatures and footer). The headings repeat on
 * every page the lines run onto and a line never parts. The last `fit.carry` lines stay with the
 * `children`, which so never stand alone on a page.
 */
export function LinesTable<L>({
  columns,
  lines,
  look,
  fit,
  widths = autoTableWidths(linesContent(columns, lines, look), LETTER.contentWidth / fit.scale),
  headPad,
  rowPad,
  style,
  gapOver,
  underLast = () => false,
  sums = [],
  children,
}: {
  readonly columns: ReadonlyArray<LinesColumn<L>>;
  readonly lines: ReadonlyArray<L>;
  readonly look: LinesLook;
  readonly fit: Pick<TableFit, "scale" | "carry" | "loose">;
  /** Points at full size, padding included; shared out as a browser does when left out. */
  readonly widths?: ReadonlyArray<number>;
  /** Over and under the headings, and each line. */
  readonly headPad: string;
  readonly rowPad: string;
  readonly style: PdfStyle;
  /** A gap over a line. */
  readonly gapOver?: (line: L) => string | null;
  /** The line goes with the one before it: never on another page. */
  readonly underLast?: (line: L) => boolean;
  readonly sums?: ReadonlyArray<SumRow>;
  readonly children?: ReactNode;
}) {
  const cell = (i: number, paddingVertical: string): PdfStyle => {
    const [left = 0, right = 0] = padding(look, i, columns.length);
    return {
      width: u((widths[i] ?? 0) / px(1)),
      paddingLeft: u(left),
      paddingRight: u(right),
      paddingVertical,
    };
  };
  const row = (line: L, n: number) => {
    const gap = gapOver?.(line);
    return (
      <View key={n} wrap={false}>
        {gap ? <View style={{ height: gap }} /> : null}
        <View
          style={{
            flexDirection: "row",
            ...(look.rowsAlign === "stretch" ? {} : { alignItems: "flex-start" }),
            borderBottomWidth: u(1),
            borderBottomColor: look.rule,
          }}
        >
          {columns.map((c, i) => (
            <View key={c.head} style={cell(i, rowPad)}>
              {c.draw
                ? c.draw(line)
                : c
                    .cell(line)
                    .map((p, j) =>
                      p.text === "" ? null : (
                        <PieceText key={j} piece={p} look={look} right={c.right} />
                      ),
                    )}
            </View>
          ))}
        </View>
      </View>
    );
  };
  const carried = Math.max(0, lines.length - fit.carry);
  const first = lines[carried];
  const split = first !== undefined && underLast(first) ? carried - 1 : carried;
  const groups: Array<Array<ReactNode>> = [];
  for (const [n, line] of lines.slice(0, split).entries()) {
    if (underLast(line)) groups.at(-1)?.push(row(line, n));
    else groups.push([row(line, n)]);
  }
  return (
    <View style={style}>
      <View
        fixed
        style={{
          flexDirection: "row",
          borderBottomWidth: u(look.headRule),
          borderBottomColor: COLORS.foreground,
          ...look.head,
        }}
      >
        {columns.map((c, i) => (
          <Text key={c.head} style={{ ...cell(i, headPad), textAlign: c.right ? "right" : "left" }}>
            {c.head}
          </Text>
        ))}
      </View>
      {groups.map((group, i) => (
        <View key={i} wrap={false}>
          {group}
        </View>
      ))}
      <View wrap={fit.loose}>
        {lines.slice(split).map((line, n) => row(line, split + n))}
        {sums.map((sum, n) => (
          <View
            key={n}
            wrap={false}
            style={{ flexDirection: "row", marginTop: sum.above ?? 0, ...TNUM, ...sum.style }}
          >
            <Text
              style={{
                width: u(widths.slice(0, sum.from).reduce((a, b) => a + b, 0) / px(1)),
                paddingRight: u(8),
                paddingVertical: rowPad,
                textAlign: "right",
              }}
            >
              {sum.label}
            </Text>
            {columns.slice(sum.from).map((c, i) => {
              const p = sum.cell(sum.from + i);
              return (
                <View key={c.head} style={cell(sum.from + i, rowPad)}>
                  {p ? <PieceText piece={p} look={look} right /> : null}
                </View>
              );
            })}
          </View>
        ))}
        {children}
      </View>
    </View>
  );
}
