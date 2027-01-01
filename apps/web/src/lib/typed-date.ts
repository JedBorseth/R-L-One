/**
 * What somebody typed in a date box, read once for every screen (`Input type="date"`). Staff
 * write dates as 1/15/27, 01/15/2027, 1-15-27, 1.15.27, 011527 or only 1/15. The browser's own
 * date box drops the "/" and reads 1/15/27 as November 5, so the box reads the text itself: it is
 * the date meant or it says why not, and never another date.
 *
 * No imports: `Input` is on every page, the sign-in page included.
 */

export type TypedDate =
  | {
      readonly iso: string;
      /** What was left out, to show after what is typed: "/27" for "1/15". */
      readonly rest: string;
      /** Typing on can't make it another date, as "1/1" becomes "1/15" and "1/15/20" "1/15/2027". */
      readonly settled: boolean;
      readonly problem: null;
    }
  | { readonly iso: null; readonly problem: string };

const two = (n: number) => String(n).padStart(2, "0");

/** The ISO date, or null when the calendar has no such day. */
const isoOf = (year: number, month: number, day: number): string | null => {
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCMonth() === month - 1 && at.getUTCDate() === day
    ? at.toISOString().slice(0, 10)
    : null;
};

const ISO = /^(\d{4})-(\d\d)-(\d\d)$/;
const daysOf = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;

/**
 * Today at the plant, which has been 7 hours behind UTC all year since March 2026: `todayIso`
 * without what that imports. A test holds the two together.
 */
export const plantToday = (now = Date.now()): string =>
  new Date(now - 7 * 3_600_000).toISOString().slice(0, 10);

/** The year that puts a month and day nearest to today; null when none of them has that day. */
const nearestYear = (month: number, day: number, today: string): number | null => {
  const year = Number(today.slice(0, 4));
  const near = [year + 1, year, year - 1].flatMap((y) => {
    const iso = isoOf(y, month, day);
    return iso === null ? [] : [{ y, off: Math.abs(daysOf(iso) - daysOf(today)) }];
  });
  return near.sort((a, b) => a.off - b.off)[0]?.y ?? null;
};

/** A date as its box shows it, MM/DD/YY as everywhere; the whole year when it isn't 20xx. */
export const shownDate = (iso: string): string => {
  const [, year, month, day] = ISO.exec(iso) ?? [];
  return year === undefined
    ? iso
    : `${month}/${day}/${year.startsWith("20") ? year.slice(2) : year}`;
};

/** The same with the whole year, which reads as that date whatever day it is read on. */
export const wholeDate = (iso: string): string => {
  const [, year, month, day] = ISO.exec(iso) ?? [];
  return year === undefined ? iso : `${month}/${day}/${year}`;
};

/** "011527" as "01/15/27"; the rest as it is. */
const withSlashes = (t: string) =>
  /^(?:19|20)\d{6}$/.test(t)
    ? `${t.slice(0, 4)}-${t.slice(4, 6)}-${t.slice(6)}`
    : /^(?:\d{4}|\d{6}|\d{8})$/.test(t)
      ? [t.slice(0, 2), t.slice(2, 4), t.slice(4)].filter((part) => part !== "").join("/")
      : t;

const YEAR_FIRST = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/;
const MONTH_FIRST = /^(\d{1,2})\s*[-/. ]\s*(\d{1,2})(?:\s*[-/. ]\s*(\d{4}|\d{2}))?$/;
/** The start of a date: "1", "1/", "1/15/", "1/15/2", "11527", "2027-01". */
const PART =
  /^(?:\d{1,7}|\d{1,2}\s*[-/. ]\s*(?:\d{1,2}\s*[-/. ]\s*\d{0,3})?|\d{4}[-/.]\d{0,2}[-/.]?)$/;

/** Reads `text`; null when the box is empty. `today` is the plant's, for a date with no year. */
export const readDate = (text: string, today: string): TypedDate | null => {
  const t = text.trim();
  if (t === "") return null;
  const like = shownDate(today);
  const refuse = (problem: string): TypedDate => ({ iso: null, problem });

  const slashed = withSlashes(t);
  const yearFirst = YEAR_FIRST.exec(slashed);
  const monthFirst = yearFirst === null ? MONTH_FIRST.exec(slashed) : null;
  const [month, day, typedYear] = yearFirst
    ? [yearFirst[2], yearFirst[3], yearFirst[1]]
    : monthFirst
      ? [monthFirst[1], monthFirst[2], monthFirst[3]]
      : [];
  if (month === undefined || day === undefined) {
    return refuse(
      PART.test(t)
        ? `Finish the date, like ${like}.`
        : `"${t}" isn't a date. Type one like ${like}.`,
    );
  }

  const [m, d] = [Number(month), Number(day)];
  if (m < 1 || m > 12)
    return refuse(`There is no month ${month}. Type the month first, like ${like}.`);
  if (d < 1 || d > 31) return refuse(`There is no day ${day}. Type a date like ${like}.`);
  if (typedYear === undefined) {
    const year = nearestYear(m, d, today);
    const iso = year === null ? null : isoOf(year, m, d);
    if (iso === null) return refuse(`Type the year too: not every year has a ${two(m)}/${two(d)}.`);
    // In the way the rest is typed: "1-15" goes on "-27", "0115" goes on "27".
    const between = /\D/.exec(t)?.[0] ?? "";
    return { iso, rest: `${between}${iso.slice(2, 4)}`, settled: false, problem: null };
  }
  const year = typedYear.length === 2 ? 2000 + Number(typedYear) : Number(typedYear);
  if (year < 1900 || year > 2199) return refuse(`Check the year ${typedYear}.`);
  const iso = isoOf(year, m, d);
  if (iso === null) return refuse(`There is no ${two(m)}/${two(d)} in ${year}.`);
  const settled = yearFirst ? day.length === 2 : !/^(?:19|20|21)$/.test(typedYear);
  return { iso, rest: "", settled, problem: null };
};

/** Why a box can't have a date its form limits; null when it can. */
export const dateLimitProblem = (
  iso: string,
  limits: {
    readonly min?: string | number | undefined;
    readonly max?: string | number | undefined;
  },
): string | null => {
  const at = (limit: string | number | undefined) =>
    typeof limit === "string" && ISO.test(limit) ? limit : null;
  const [min, max] = [at(limits.min), at(limits.max)];
  if (min !== null && iso < min) return `Enter ${shownDate(min)} or later.`;
  if (max !== null && iso > max) return `Enter ${shownDate(max)} or earlier.`;
  return null;
};

export type DatePart = "month" | "day" | "year";

/** The part of a shown date ("01/15/27") the cursor is in, and where it starts and ends. */
export const partAt = (text: string, cursor: number) => {
  const first = text.indexOf("/");
  const second = text.indexOf("/", first + 1);
  const part: DatePart = cursor <= first ? "month" : cursor <= second ? "day" : "year";
  const range = { month: [0, first], day: [first + 1, second], year: [second + 1, text.length] };
  return { part, start: range[part][0]!, end: range[part][1]! };
};

/** The date with one part moved on or back, as the arrow keys do; a short month ends it early. */
export const stepDate = (iso: string, part: DatePart, by: number): string => {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  if (part === "day") return new Date((daysOf(iso) + by) * 86_400_000).toISOString().slice(0, 10);
  const months = year * 12 + month - 1 + (part === "month" ? by : by * 12);
  const [y, m] = [Math.floor(months / 12), (months % 12) + 1];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${two(m)}-${two(Math.min(day, last))}`;
};
