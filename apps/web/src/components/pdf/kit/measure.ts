import { INTER_CHARS, INTER_TNUM_CHARS, INTER_UPM, INTER_WIDTHS } from "./inter-widths";
import { FONT, type FontFamily, type FontWeight } from "./theme";

/**
 * How wide text sets, in points, without laying it out, so a document can size columns to
 * their contents as a browser does (react-pdf has no auto tables and no `auto` grid tracks).
 * Synchronous and the same in the browser and in Node: Inter by its advance widths
 * (inter-widths.ts), JetBrains Mono at 0.6 em a character.
 */

export interface PdfFont {
  readonly family: FontFamily;
  readonly weight: FontWeight;
  /** Points. */
  readonly size: number;
  /** Points added after every character (Tailwind's `tracking-*` × the size). */
  readonly letterSpacing?: number;
  /** Tabular figures (`tabular-nums`; set with `TNUM` in text.ts). */
  readonly tnum?: boolean;
  /** Set in capitals (`uppercase`). */
  readonly uppercase?: boolean;
}

/** JetBrains Mono is 600 units wide in every glyph, at 1000 to the em. */
const MONO_EM = 0.6;
/** A character the table lacks counts as this many ems: wide, so a column never runs short. */
const UNKNOWN_EM = 0.65;

const plainIndex = new Map([...INTER_CHARS].map((ch, i) => [ch, i]));
const tnumIndex = new Map([...INTER_TNUM_CHARS].map((ch, i) => [ch, i]));

/** How wide `chars` set in an Inter cut, by its advance widths; `tnum` for tabular figures. */
export const interWidth = (
  chars: ReadonlyArray<string>,
  size: number,
  plain: ReadonlyArray<number>,
  tnum?: ReadonlyArray<number>,
): number => {
  let units = 0;
  for (const ch of chars) {
    const t = tnum && tnumIndex.get(ch);
    const i = plainIndex.get(ch);
    units +=
      (t !== undefined ? tnum?.[t] : i !== undefined ? plain[i] : UNKNOWN_EM * INTER_UPM) ?? 0;
  }
  return (units / INTER_UPM) * size;
};

/** The width in points `text` sets in `font`, on one line. */
export const measureText = (text: string, font: PdfFont): number => {
  const chars = [...(font.uppercase ? text.toUpperCase() : text)];
  const spacing = (font.letterSpacing ?? 0) * chars.length;
  if (font.family === FONT.mono) return chars.length * MONO_EM * font.size + spacing;
  const widths = INTER_WIDTHS[font.weight];
  return interWidth(chars, font.size, widths.plain, font.tnum ? widths.tnum : undefined) + spacing;
};

/** The widest of several texts set alike. */
export const widest = (texts: ReadonlyArray<string>, font: PdfFont): number =>
  texts.reduce((w, t) => Math.max(w, measureText(t, font)), 0);

/** The narrowest `text` can wrap to: its longest word (CSS min-content). */
export const minContentWidth = (text: string, font: PdfFont): number =>
  widest(text.split(/\s+/), font);

/**
 * How many lines `text` takes in `width` points, broken between words as a browser breaks
 * them; a "\n" starts a new line. A word wider than `width` takes a line of its own.
 */
export const wrappedLines = (text: string, font: PdfFont, width: number): number => {
  const space = measureText(" ", font);
  let lines = 0;
  for (const paragraph of text.split("\n")) {
    lines += 1;
    let line = 0;
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const w = measureText(word, font);
      if (line > 0 && line + space + w > width) {
        lines += 1;
        line = w;
      } else line += (line > 0 ? space : 0) + w;
    }
  }
  return lines;
};

/** A column's narrowest (its widest unbreakable piece) and widest (unbroken) width. */
export interface ColumnContent {
  readonly min: number;
  readonly max: number;
}

/**
 * Column widths of a `width: 100%` table with `table-layout: auto`, as Chrome shares the room
 * out: every column its unbroken width and the spare in proportion to it when they all fit;
 * else every column its narrowest and the rest in proportion to how much more each would
 * like; and when not even the narrowest widths fit, those, shrunk in proportion.
 */
export const autoTableWidths = (
  columns: ReadonlyArray<ColumnContent>,
  available: number,
): ReadonlyArray<number> => {
  const sumMax = columns.reduce((s, c) => s + c.max, 0);
  if (sumMax <= available) {
    const spare = available - sumMax;
    return columns.map((c) => c.max + (sumMax === 0 ? 0 : (spare * c.max) / sumMax));
  }
  const sumMin = columns.reduce((s, c) => s + c.min, 0);
  if (sumMin >= available) return columns.map((c) => (c.min * available) / sumMin);
  const want = sumMax - sumMin;
  const spare = available - sumMin;
  return columns.map((c) => c.min + (want === 0 ? 0 : (spare * (c.max - c.min)) / want));
};
