import type { PdfStyle } from "./theme";

/**
 * Small text rules every PDF follows.
 */

/**
 * Tabular figures (`tabular-nums`): react-pdf passes `fontFeatureSettings` to the font, but its
 * style types leave it out.
 */
export const TNUM = { fontFeatureSettings: ["tnum"] } as unknown as PdfStyle;

/**
 * Writes "×" between two numbers ("13.5 x 13.5" → "13.5 × 13.5"). In Chrome, Inter draws that
 * x as a multiplication sign by itself, from the numbers either side; react-pdf hands the
 * digits and spaces at the start of a text to the font apart from what follows, so a title
 * starting "13.5 x 13.5" would keep its first x. Writing the sign in prints the same page.
 */
export const timesSigns = (text: string) => text.replace(/(\d)( ?)x( ?)(?=\d)/g, "$1$2×$3");

/**
 * Two no-break spaces, about Tailwind's `mr-1.5` (4.5 pt at 8.5 pt type): react-pdf has no
 * margins inside a line of text, so a gap after an inline piece ("1." before a title) is
 * written as spaces that never break.
 */
export const INLINE_GAP = "\u00a0\u00a0";

/**
 * Plain spaces for no-break ones. A name pasted from a web page or a letterhead can have them,
 * and in a table it would then never wrap and print over the columns after it.
 */
export const plainSpaces = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
