import { COLORS, FONT, LETTER } from "@/components/pdf/kit/theme";

export { LETTER };

/**
 * What the production paperwork PDFs share beyond the kit's theme: their pages (the browser's
 * `DOCKET_PAGE` and `LABEL_PAGE`), and the colours a printed page keeps.
 *
 * The web documents were laid out in CSS pixels (96 an inch); a PDF is laid out in points (72
 * an inch). A `Scale` turns CSS pixels into points at a zoom, so every size reads as the
 * Tailwind class it came from: `s(12)` is `text-[12px]`, zoomed.
 */

/** CSS pixels to points at a zoom: `s(12)` is 12 CSS pixels, scaled. */
export type Scale = (cssPx: number) => number;
export const scaleOf =
  (zoom: number): Scale =>
  (n) =>
    n * 0.75 * zoom;

/**
 * Job sheets: letter portrait, a quarter inch top and bottom, half an inch each side
 * (`DOCKET_PAGE`): 7.5 × 10.5 inches to lay out in.
 */
export const DOCKET_MARGIN = { vertical: 18, horizontal: 36 } as const;
export const DOCKET_CONTENT = {
  width: LETTER.width - 2 * DOCKET_MARGIN.horizontal,
  height: LETTER.height - 2 * DOCKET_MARGIN.vertical,
} as const;

/**
 * Labels and tags: letter portrait, a quarter inch all round (`LABEL_PAGE`), the 4 × 6 inch
 * label enlarged 1.7 times (`LABEL_PRINT_SCALE`) to 6.8 × 10.2 inches, centred across.
 */
export const LABEL_MARGIN = 18;
export const LABEL_PRINT_SCALE = 1.7;

/**
 * The job sheet prints every word in black (a laser printer dithers grey into dots:
 * `JOB_SHEET_PRINT_CSS`); borders keep the light `--border`.
 */
export const INK = "#000000";
export const FOREGROUND = COLORS.foreground;
/** Only the labels' fold line keeps the muted grey. */
export const MUTED_FOREGROUND = COLORS.muted;
export const BORDER = COLORS.border;
export const PAPER = COLORS.white;

/** Tailwind's palette for the item flags' dots (`ITEM_FLAG_DOT`). */
export const FLAG_DOT: Record<string, string> = {
  yellow: "#facc15",
  orange: "#f97316",
  red: "#dc2626",
  pink: "#f472b6",
  purple: "#9333ea",
  blue: "#2563eb",
  sky: "#38bdf8",
  teal: "#14b8a6",
  green: "#16a34a",
  lime: "#a3e635",
  brown: "#92400e",
  grey: "#a1a1aa",
};

export const SANS = FONT.sans;
export const MONO = FONT.mono;
