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
