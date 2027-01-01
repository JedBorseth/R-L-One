import { formatNumber } from "./format";

/** More than this many times what the record explains is asked about: a digit or two too many. */
const TIMES = 10;
/** With nothing on record to go by, this many of anything is asked about. */
const MANY = 100_000;

/**
 * What to ask when a typed quantity is far more than the record it belongs to can explain, with
 * the figures; null when it isn't. `explains` is the largest figure on that record, 0 when there
 * is none, and `what` names it: "the 400 in stock".
 */
export const surprising = (
  typed: number,
  explains: number,
  what: (figure: string) => string,
): string | null => {
  if (!Number.isFinite(typed)) return null;
  const size = Math.abs(typed);
  const known = Math.abs(explains);
  if (known > 0) {
    return size > known * TIMES
      ? `${formatNumber(size)} is ${formatNumber(Math.floor(size / known))} times ${what(formatNumber(known))}.`
      : null;
  }
  return size > MANY ? `${formatNumber(size)} is a lot, with nothing on record to go by.` : null;
};

/** More hours than one booking can hold without somebody working round the clock. */
export const longHours = (hours: number): string | null =>
  hours > 24 ? `${formatNumber(hours)} hours is more than a day.` : null;
