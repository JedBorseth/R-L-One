import type { QuoteTypeId } from "../Quote.ts";
import { num } from "./common.ts";
import { missingBoxSize } from "./types/boxes/geometry.ts";
import { CUSTOM_BLANK_STYLES } from "./types/custom.ts";

/**
 * The sizes a quote cannot go out without (docs/quoting.md, "Sizes a quote needs"): a job with a
 * side at 0 is priced and described without it. Kitting is labour and has none.
 */

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The named sides that are not above 0: "length", "length and depth"; null with all of them. */
const missingOf = (sides: Readonly<Record<string, unknown>>): string | null => {
  const missing = Object.entries(sides).flatMap(([name, v]) => (num(v) > 0 ? [] : [name]));
  return missing.length === 0 ? null : missing.join(" and ");
};

const says = (what: string, missing: string | null) =>
  missing === null ? null : `${what} has no ${missing}`;

/**
 * What the quote's size is missing, as a sentence without its stop ("The box has no length"), or
 * null when it has all it needs. Reads stored inputs tolerantly (`unknown` JSON).
 */
export const missingQuoteSize = (type: QuoteTypeId, inputs: unknown): string | null => {
  if (!isRecord(inputs)) return null;
  const I = inputs;
  switch (type) {
    case "partition": {
      const [length, width, height] = I.metric === true ? [I.mmL, I.mmW, I.mmH] : [I.L, I.W, I.H];
      const pad = typeof I.cellType === "string" && /^pad\b/i.test(I.cellType.trim());
      const own = isRecord(I.custom) ? I.custom : {};
      if (I.cellType === "custom" && !(num(own.long) > 0 || num(own.short) > 0)) {
        return "The partition has no cells";
      }
      return pad
        ? says("The pad", missingOf({ length, width }))
        : says("The partition", missingOf({ length, width, height }));
    }
    case "sheeter":
      return says("The sheet", missingOf({ width: I.sheetW, length: I.sheetL }));
    case "lamination":
      return I.sizeBy === "blank"
        ? says("The blank", missingOf({ width: I.blankW, length: I.blankL }))
        : says("The box", missingOf({ length: I.L, width: I.W, depth: I.D }));
    case "custom_lamination":
      return says("The blank", missingOf({ width: I.blankW, length: I.blankL }));
    case "custom": {
      // Anything can be quoted free-form (a repair, a display), so only a box is held to a box's
      // sizes. A board line priced by area with no sheet size is refused as unpriced.
      if (typeof I.style !== "string" || !CUSTOM_BLANK_STYLES.includes(I.style)) return null;
      const d = isRecord(I.dims) ? I.dims : {};
      return says("The box", missingOf({ length: d.L, width: d.W, depth: d.D }));
    }
    case "kitting":
      return null;
    default:
      return says("The box", missingBoxSize(inputs));
  }
};
