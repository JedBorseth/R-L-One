import { asTyped, readTyped } from "./typed-number";

/** The most a quantity typed by a customer can be, as the server allows. */
export const MAX_ASKED_QUANTITY = 10_000_000;

/** Said by a quantity box that holds something else. */
export const WHOLE_QUANTITY = "Enter a whole number, like 2500";

/** Why a quantity box's text can't be used: too big, or no whole number. Without a full stop. */
export const quantityProblem = (text: string): string => {
  const problem = readTyped(asTyped(text), "quantity")?.problem ?? "";
  return problem.includes("too big") ? problem.replace(/\.$/, "") : WHOLE_QUANTITY;
};

const WHOLE = /^(\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?: \d{3})+)(\.\d+)?(k?)$/i;

/**
 * A quantity as people write one: "2500", "2,500", "2 500", "2.5k". Null for anything that is not a
 * whole number above 0, so nothing is guessed: "700.5" and "1,50" are refused, not read as
 * some other quantity.
 */
export const parseWholeQuantity = (text: string): number | null => {
  const match = WHOLE.exec(text.trim());
  if (!match) return null;
  const typed = Number(`${match[1]!.replace(/[, ]/g, "")}${match[2] ?? ""}`);
  // Whole to within rounding: 2.3 × 1000 is 2299.9999….
  const value = Math.round(typed * (match[3] ? 1000 : 1) * 1e6) / 1e6;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
};

/**
 * Several quantities: "500, 1000", "2,500 and 5,000", "5k/10k". A comma with exactly three
 * digits after it is a thousands separator, as in "2,500"; one with a space after it is not.
 * Null when any part can't be read.
 */
export const parseQuantityList = (text: string): ReadonlyArray<number> | null => {
  const parts = text
    .split(/\s*(?:[/;&\n]|\band\b|\bor\b)\s*|,?\s+|,(?!\d{3}(?!\d))/i)
    // "1000,250": no thousands separator follows four digits, so these are two quantities.
    .flatMap((part) => (/^\d{4,}(?:,\d+)+$/.test(part) ? part.split(",") : [part]))
    .filter((part) => part !== "");
  const values = parts.map(parseWholeQuantity);
  return values.length > 0 && values.every((v) => v !== null) ? values : null;
};
