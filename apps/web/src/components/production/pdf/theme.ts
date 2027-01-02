import { COLORS, FONT, LETTER } from "@/components/pdf/kit/theme";

export { LETTER };

/**
 * What the production paperwork PDFs share beyond the kit's theme. The web documents were laid out
 * in CSS pixels (96 an inch), a PDF in points (72): a `Scale` turns one into the other at a zoom,
 * so `s(12)` is Tailwind's `text-[12px]`, zoomed.
 */

export type Scale = (cssPx: number) => number;
export const scaleOf =
  (zoom: number): Scale =>
  (n) =>
    n * 0.75 * zoom;

/** `DOCKET_PAGE`: a quarter inch top and bottom, half an inch each side. */
export const DOCKET_MARGIN = { vertical: 18, horizontal: 36 } as const;
export const DOCKET_CONTENT = {
  width: LETTER.width - 2 * DOCKET_MARGIN.horizontal,
  height: LETTER.height - 2 * DOCKET_MARGIN.vertical,
} as const;

/** `LABEL_PAGE`, with the 4 × 6 inch label enlarged 1.7 times to fill it. */
export const LABEL_MARGIN = 18;
export const LABEL_PRINT_SCALE = 1.7;

/** A laser printer dithers grey into dots, so the job sheet prints every word in black. */
export const INK = "#000000";
export const FOREGROUND = COLORS.foreground;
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
