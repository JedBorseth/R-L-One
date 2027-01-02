import type { Styles } from "@react-pdf/renderer";
import { LOGO_RED } from "@/components/app/brand-mark";

/**
 * The printed look in PDF units: the colours the HTML documents print with (the light tokens
 * of `components/print/print-page.tsx`, oklch turned into sRGB), the letter page with
 * half-inch margins, and the type families.
 *
 * The HTML documents are sized in CSS pixels; a PDF in points. Chrome prints 96 CSS pixels to
 * the inch and a PDF has 72 points, so a CSS pixel is 0.75 pt: `px(12)` is the 9 pt that
 * Tailwind's `text-xs` prints at.
 */

/** CSS pixels to points. */
export const px = (cssPx: number) => cssPx * 0.75;

/** The size of a rem on a `SheetPage` at full size: the documents' 12 px (9 pt) body text. */
export const REM = px(12);
/**
 * CSS pixels in rem: a page shrunk to fit shrinks everything sized with it, while its margins stay
 * half an inch.
 */
export const u = (cssPx: number) => `${px(cssPx) / REM}rem`;
/** `u` for gaps and padding, which a tightened page closes up to `share` of their size. */
export const gaps =
  (tight: boolean, share = 0.5) =>
  (cssPx: number) =>
    u(tight ? cssPx * share : cssPx);

/** Letter portrait with half-inch margins (`LETTER_PAGE`), in points. */
export const LETTER = {
  size: "LETTER",
  width: 612,
  height: 792,
  margin: 36,
  /** The width inside the margins: 7.5 inches. */
  contentWidth: 612 - 2 * 36,
  /** The height inside the margins: 10 inches. */
  contentHeight: 792 - 2 * 36,
} as const;

/** The print tokens as sRGB, and the foreground's opacity steps mixed onto white. */
export const COLORS = {
  /** `--foreground`, oklch(0.205 0.008 60). */
  foreground: "#1a1614",
  /** `--muted-foreground`, oklch(0.45 0.01 60). */
  muted: "#5a5450",
  /** `--border`, oklch(0.85 0.005 75): the table's row rules. */
  border: "#d0cdca",
  /** `border-foreground/20` on white. */
  foreground20: "#d1d0d0",
  /** `border-foreground/30` on white. */
  foreground30: "#bab9b8",
  /** The logo's red (brand-mark.ts). */
  logoRed: LOGO_RED,
  white: "#ffffff",
} as const;

/** The families fonts.ts registers. */
export const FONT = { sans: "Inter", mono: "JetBrains Mono" } as const;
export type FontFamily = (typeof FONT)[keyof typeof FONT];
export type FontWeight = 400 | 500 | 600 | 700;

/** Tailwind's line heights. */
export const LEADING = {
  /** `leading-tight`. */
  tight: 1.25,
  /** `leading-snug`. */
  snug: 1.375,
  /** Preflight's 1.5, what a `text-[12px]` line gets. */
  normal: 1.5,
  /** `leading-relaxed`. */
  relaxed: 1.625,
} as const;

/**
 * A font size and its line height, to set together. react-pdf turns a unitless line height
 * into points against the font size in the same style object (12 pt when that style sets
 * none) and hands the points down, so a smaller text inside inherits its parent's leading,
 * not its own. Set both in one style on every text whose size differs from its parent's.
 */
export const textSize = (size: number | string, lineHeight: number) => ({
  fontSize: size,
  lineHeight,
});

/** One react-pdf style object (the package doesn't export the type by name). */
export type PdfStyle = Styles[string];
