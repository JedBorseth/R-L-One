/**
 * Display formatting shared by every page. Wire values follow `packages/domain/src/Common.ts`:
 * dates are ISO strings, instants are `Date`, money and quantities are numbers, dimensions are
 * integer sixteenths of an inch.
 */

const dash = "—";

const moneyFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const priceFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 4,
});
const qtyFormat = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const dateTimeFormat = new Intl.DateTimeFormat("en-CA", {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** A money total, two decimals ("1,234.50"). */
export const money = (value: number | null | undefined) =>
  value == null ? dash : moneyFormat.format(value);

/** A unit price, up to four decimals ("0.4125"). */
export const price = (value: number | null | undefined) =>
  value == null ? dash : priceFormat.format(value);

/** A quantity with thousands separators. */
export const qty = (value: number | null | undefined) =>
  value == null ? dash : qtyFormat.format(value);

/** A calendar date ("2026-12-11" → "Dec 11, 2026"). */
export const date = (value: string | null | undefined) =>
  value ? dateFormat.format(new Date(`${value}T00:00:00Z`)) : dash;

/** An instant in the viewer's time zone. */
export const dateTime = (value: Date | null | undefined) =>
  value ? dateTimeFormat.format(value) : dash;

/** Sixteenths of an inch as inches and a reduced fraction: 293 → `18 5/16"`. */
export const inches = (sixteenths: number | null | undefined) => {
  if (sixteenths == null) return dash;
  const whole = Math.floor(sixteenths / 16);
  let num = sixteenths % 16;
  let den = 16;
  while (num > 0 && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  if (num === 0) return `${whole}"`;
  return whole === 0 ? `${num}/${den}"` : `${whole} ${num}/${den}"`;
};

/** L x W x D in inches. */
export const size = (l: number, w: number, d: number) =>
  [l, w, d].map((v) => inches(v).replace('"', "")).join(" × ");

/** A snake_case value as words: "sales_and_works" → "Sales and works". */
export const label = (value: string | null | undefined) => {
  if (!value) return dash;
  const words = value.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A text value, or a dash when empty. */
export const text = (value: string | null | undefined) =>
  value == null || value.trim() === "" ? dash : value;

/** Today as an ISO date in the viewer's time zone. */
export const todayIso = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60_000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

/** An ISO date `days` after `iso`. */
export const addDays = (iso: string, days: number) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
