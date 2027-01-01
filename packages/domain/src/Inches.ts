/**
 * Sizes in inches as text. Every screen, document, message and generated description shows a
 * size in decimal inches, never as a fraction; sizes are kept to the sixteenth, so four places
 * write any of them exactly. People may still type or search for a fraction.
 */

/** Inches to the nearest sixteenth, no trailing zeros: 14.25 → "14.25", 18.3125 → "18.3125". */
export const inchesText = (inches: number): string => {
  const sixteenths = Number.isFinite(inches) ? Math.round(Math.abs(inches) * 16) : 0;
  return `${inches < 0 && sixteenths > 0 ? "-" : ""}${sixteenths / 16}`;
};

/** "18 5/16", "18-5/16" or "5/16", not part of a longer number or a date. */
const FRACTION = /(?<![\d./-])(?:(\d+)(?:\s+|-))?(\d+)\/(2|4|8|16)(?![\d/])/g;
/** "18.3125", not part of a longer number. */
const DECIMAL = /(?<![\d.])(\d+)\.(\d+)(?![\d.])/g;

/** The fractions of an inch in `text` as decimals: "18 5/16x12" → "18.3125x12". */
export const fractionsToDecimals = (text: string): string =>
  text.replace(FRACTION, (typed, whole: string | undefined, top: string, bottom: string) =>
    Number(top) < Number(bottom)
      ? String(Number(whole ?? 0) + Number(top) / Number(bottom))
      : typed,
  );

/**
 * The decimals in `text` that are whole sixteenths as fractions, `gap` after the inches, or
 * (with no `gap`) without trailing zeros.
 */
const respellDecimals = (text: string, gap?: string): string =>
  text.replace(DECIMAL, (typed, whole: string, places: string) => {
    let top = Number(`0.${places}`) * 16;
    if (top === 0 || !Number.isInteger(top)) return typed;
    if (gap === undefined) return String(Number(typed));
    let bottom = 16;
    while (top % 2 === 0) {
      top /= 2;
      bottom /= 2;
    }
    return `${Number(whole) === 0 ? "" : `${whole}${gap}`}${top}/${bottom}`;
  });

/**
 * The ways a size in `text` is written, for searching: as typed, then "18.3125x12",
 * "18 5/16x12" and "18-5/16x12". Text saved before sizes were shown in decimals, and text
 * people typed, holds fractions. Only `text` itself when it has no such size.
 */
export const sizeSpellings = (text: string): ReadonlyArray<string> => {
  const decimal = respellDecimals(fractionsToDecimals(text));
  return [
    ...new Set([text, decimal, respellDecimals(decimal, " "), respellDecimals(decimal, "-")]),
  ];
};

const literally = (text: string) => text.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");

/** What parts a size's numbers however it is typed: "14.75x11", "14.75 X 11", `14.75" × 11`. */
const BETWEEN = /(?<=\d)\s*["″”]?\s*[x×*]\s*(?=\.?\d)/gi;

/**
 * A regular expression (Postgres's and JavaScript's both read it) finding the size in `text`
 * with or without spaces and inch marks and with x, X, × or *: "14.75x11.375" finds
 * "14.75 × 11.375". Match it ignoring case. Null when `text` has no size of two numbers.
 */
export const sizePattern = (text: string): string | null => {
  const parts = text.split(BETWEEN);
  if (parts.length < 2) return null;
  return parts.map((p) => literally(p.replace(/["″”]\s*$/, ""))).join('\\s*["″”]?\\s*[x×*]\\s*');
};

/**
 * The size a search is for, in sixteenths, when it is nothing but one: "12 x 10 x 8",
 * "14 3/4x11 3/8" (any depth) or "12 10 8". Null for any other text.
 */
export const typedSize = (
  text: string,
): { readonly length: number; readonly width: number; readonly depth: number | null } | null => {
  const plain = fractionsToDecimals(text.trim()).replace(/["″”]/g, "");
  const number = String.raw`(\d{1,4}(?:\.\d+)?|\.\d+)`;
  const by = String.raw`\s*[x×*]\s*`;
  const found =
    plain.match(new RegExp(`^${number}${by}${number}(?:${by}${number})?$`, "i")) ??
    plain.match(new RegExp(`^${number}\\s+${number}\\s+${number}$`));
  if (!found) return null;
  const [length, width, depth] = found
    .slice(1)
    .map((n) => (n === undefined ? null : Math.round(Number(n) * 16)));
  return length && width ? { length, width, depth: depth ?? null } : null;
};

/** Sides longer than this with no unit are millimetres as likely as inches. */
const LONGEST_BARE_SIDE = 120;

/**
 * The inside size a customer wrote in their own words, in inches: `12 1/2 x 8 x 6 in`,
 * `L12 x W8 x D6"`. Null for one that can't be read for certain (millimetres, words), which
 * staff then type: a size guessed wrong prices the wrong box.
 */
export const sizeAsked = (
  text: string,
): { readonly length: number; readonly width: number; readonly depth: number | null } | null => {
  const inches = /["″”]|\bin(?:ch(?:es)?)?\b|\d\s*in(?:ch(?:es)?)?\b/i.test(text);
  const size = typedSize(
    text
      .replace(/(?<=\d)\s*in(?:ch(?:es)?)?\b\.?|\bin(?:ch(?:es)?)?\b\.?/gi, " ")
      .replace(/(?<![a-z])[lwdh](?![a-z])\s*[:=]?/gi, " ")
      .replace(/\s+/g, " ")
      .trim(),
  );
  if (size === null) return null;
  const sides = [size.length, size.width, size.depth].filter((side) => side !== null);
  if (!inches && Math.max(...sides) > LONGEST_BARE_SIDE * 16) return null;
  return {
    length: size.length / 16,
    width: size.width / 16,
    depth: size.depth === null ? null : size.depth / 16,
  };
};

/** Whether a text holds `search`, ignoring case and however either writes a size. */
export const sizedFinder = (search: string): ((text: string) => boolean) => {
  const written = sizeSpellings(search.trim()).map(
    (s) => new RegExp(sizePattern(s) ?? literally(s), "i"),
  );
  return (text) => written.some((w) => w.test(text));
};

/**
 * Whether a text holds every word of `search`, in any order: "ECT 32 C 48 x 96" finds
 * "48 × 96 ECT32 C". A size is one word, however it is written.
 */
export const wordsFinder = (search: string): ((text: string) => boolean) => {
  const words = fractionsToDecimals(search)
    .replace(/(?<=\d)\s*(?:"|″|in)?\s*[x×*]\s*(?=\d)/gi, "x")
    .split(/\s+/)
    .filter((word) => /[\p{L}\p{N}]/u.test(word))
    .map(sizedFinder);
  return (text) => words.every((found) => found(text));
};

/** One size in a board part number: four or more digits are sixteenths, else inches. */
export const partNoSize = (s: string) =>
  /^\d{4,}$/.test(s) ? Number(s) : Math.round(Number(s) * 16);

/** A sheet size typed in a search, and what was typed around it. */
export interface SizeSearch {
  readonly width16ths: number;
  /** The length as far as it is typed, in inches; "" for none yet. */
  readonly length: string;
  /** The rest of the search: a grade, say. */
  readonly rest: string;
}

/** A number joined to a letter is a grade's ("44C2X3 48 x 96"), never where a size starts. */
const TYPED_SIZE =
  /(?<![a-z\d.])(\d+(?:\.\d+)?)\s*(?:"|″|in)?\s*[x×*]\s*(?:(\d+(?:\.\d*)?)\s*(?:"|″|in\b)?|$)/i;

/**
 * The sheet size in a search: "48 x 96", "48x96", "48 × 96", "48 1/2 x 96" or, still being
 * typed, "48 x". Four or more digits are sixteenths, as in a board part number. Null when no
 * size is typed.
 */
export const sizeSearch = (search: string): SizeSearch | null => {
  const typed = fractionsToDecimals(search);
  const m = TYPED_SIZE.exec(typed);
  if (!m?.[1]) return null;
  const length = m[2] ?? "";
  return {
    width16ths: partNoSize(m[1]),
    length: /^\d{4,}$/.test(length)
      ? inchesText(Number(length) / 16)
      : length.includes(".")
        ? length.replace(/\.?0*$/, "")
        : length,
    rest: `${typed.slice(0, m.index)} ${typed.slice(m.index + m[0].length)}`.replace(
      /^[\s·,-]+|[\s·,-]+$/g,
      "",
    ),
  };
};

/** The sheet is the size searched for, width × length, or starts with what is typed of it. */
export const isSizeSearched = (
  size: SizeSearch,
  sheet: { readonly deckle16ths: number; readonly chop16ths: number },
) =>
  sheet.deckle16ths === size.width16ths && inchesText(sheet.chop16ths / 16).startsWith(size.length);
