/**
 * Display formatting shared by every screen. Amounts are Canadian dollars; dates on the
 * wire are ISO strings ("2026-12-11") and are shown as MM/DD/YY ("12/11/26"). Spell a date
 * out ("Dec 11, 2026", `formatLongDate`) only where a heading or letter reads better for it.
 */

import {
  businessDate,
  businessFormat,
  dateText,
  HOME_CURRENCY,
  inchesText,
  type PriceCurrency,
  plantMinute,
} from "@rl-one/domain";
import { readTyped } from "@/lib/typed-number";

const currency = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  maximumFractionDigits: 2,
  minimumFractionDigits: 2,
});

const currencyWhole = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  maximumFractionDigits: 0,
});

const compact = new Intl.NumberFormat("en-CA", {
  notation: "compact",
  maximumFractionDigits: 1,
});

const compactCurrency = new Intl.NumberFormat("en-CA", {
  style: "currency",
  currency: "CAD",
  currencyDisplay: "narrowSymbol",
  notation: "compact",
  maximumFractionDigits: 1,
});

const integer = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 2 });
const decimal4 = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 4 });
const decimal3 = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 3 });
const percent = new Intl.NumberFormat("en-CA", { style: "percent", maximumFractionDigits: 1 });

/** No figure to show: none given, or a sum with a box in it that isn't a number yet. */
const unknown = (value: number | null | undefined): value is null | undefined =>
  value == null || Number.isNaN(value);

/**
 * $1,234.50, or a dash when the value is unknown or hidden (no `prices.view` / `costs.view`), or
 * comes from a number box holding something that can't be read ("1 1/2" gives no "$NaN").
 */
export const formatMoney = (value: number | null | undefined) =>
  unknown(value) ? dash : currency.format(value);
/** What a price converted to Canadian dollars is shown to: it is worked out, not charged. */
export const CAD_DECIMALS = 3;
const toCadDecimals = (value: number) => Number(value.toFixed(CAD_DECIMALS));
/**
 * The Canadian figure beside one in another currency, " ($1,703.61 CAD)"; "" for a figure that
 * is in Canadian dollars already, or with no rate to convert at. Never past `CAD_DECIMALS`,
 * however many the other currency's price has.
 */
export const besideInCad = (
  value: number | null | undefined,
  { currencyCode, exchangeRate }: PriceCurrency,
  show: (value: number) => string = formatMoney,
) =>
  unknown(value) || currencyCode === HOME_CURRENCY || !exchangeRate
    ? ""
    : ` (${show(toCadDecimals(value * exchangeRate))} ${HOME_CURRENCY})`;
/**
 * Money of an order, invoice or PO: as `formatMoney` in Canadian dollars, else with its currency
 * and what it comes to in Canadian ("$1,234.50 USD ($1,703.61 CAD)"). Staff always see both. The
 * rate is the document's own; `useCadRates` gives today's for a price that has none. `show` writes
 * the figures another way: `money` in a table, `price` for a unit price.
 */
export const formatMoneyIn = (
  value: number | null | undefined,
  inCurrency: PriceCurrency,
  show: (value: number) => string = formatMoney,
) =>
  unknown(value)
    ? dash
    : inCurrency.currencyCode === HOME_CURRENCY
      ? show(value)
      : `${show(value)} ${inCurrency.currencyCode}${besideInCad(value, inCurrency, show)}`;
/**
 * The other way round: a Canadian figure, kept as that, with what it is in the customer's
 * currency beside it ("$1.380 ($1.000 USD)"). Alone when that is Canadian too.
 */
export const formatCadIn = (
  value: number | null | undefined,
  { currencyCode, exchangeRate }: PriceCurrency,
  show: (value: number) => string = formatMoney,
) =>
  unknown(value)
    ? dash
    : currencyCode === HOME_CURRENCY || !exchangeRate
      ? show(value)
      : `${show(value)} (${show(value / exchangeRate)} ${currencyCode})`;
/**
 * A total of documents, each at its own rate, so its Canadian figure is added up beside it:
 * "$1,234.50 USD ($1,703.61 CAD)"; without it when one had no rate (`cad` null).
 */
export const formatTotalIn = (value: number, currencyCode: string, cad: number | null) =>
  currencyCode === HOME_CURRENCY
    ? formatMoney(value)
    : `${formatMoney(value)} ${currencyCode}${cad === null ? "" : ` (${formatMoney(cad)} ${HOME_CURRENCY})`}`;
/**
 * What documents come to, one figure for each currency, Canadian first ("$500.00 + $200.00 USD
 * ($276.00 CAD)"): dollars of two currencies never add up.
 */
export const formatTotals = (rows: ReadonlyArray<PriceCurrency & { readonly value: number }>) => {
  const totals = new Map<string, { value: number; cad: number | null }>();
  for (const r of rows) {
    const t = totals.get(r.currencyCode) ?? { value: 0, cad: 0 };
    totals.set(r.currencyCode, {
      value: t.value + r.value,
      cad: t.cad === null || r.exchangeRate === null ? null : t.cad + r.value * r.exchangeRate,
    });
  }
  const order = (code: string) => (code === HOME_CURRENCY ? "" : code);
  return [...totals]
    .sort(([a], [b]) => order(a).localeCompare(order(b)))
    .map(([code, t]) => formatTotalIn(t.value, code, t.cad))
    .join(" + ");
};
/** What a price box is in: "$", or "$ USD" for a supplier or customer not on Canadian dollars. */
export const moneyUnit = (currencyCode: string | undefined) =>
  currencyCode === undefined || currencyCode === "CAD" ? "$" : `$ ${currencyCode}`;
/**
 * The rate a foreign-currency order was priced at, as staff set it on Setup (the US$ selling
 * divisor): "C$1.32 = US$1". Null for Canadian dollars or an unknown rate.
 */
export const formatExchangeRate = (currencyCode: string, rate: number | null | undefined) =>
  currencyCode === "CAD" || rate == null
    ? null
    : `C$${decimal4.format(rate)} = ${currencyCode === "USD" ? "US$" : `${currencyCode} `}1`;
/** An order's or invoice's figure in Canadian dollars, at the rate the order was entered at. */
export const inCad = (
  value: number | null | undefined,
  { exchangeRate }: { readonly exchangeRate: number | null },
) => (value ?? 0) * (exchangeRate ?? 1);
/**
 * Said under figures that add orders or invoices up: they are in Canadian dollars, a US
 * dollar one counted at the rate its order was entered at (docs/sales.md).
 */
export const IN_CAD_NOTE = "C$; US$ orders and invoices at their order's rate";
/** $1,235 */
export const formatMoneyWhole = (value: number) => currencyWhole.format(value);
/** $12.9K — tile values and axes that reach 10,000. */
export const formatMoneyCompact = (value: number) =>
  Math.abs(value) < 10_000 ? currencyWhole.format(value) : compactCurrency.format(value);
/** 12.9K — counts on axes that reach 10,000. */
export const formatCompact = (value: number) =>
  Math.abs(value) < 10_000 ? integer.format(value) : compact.format(value);
export const formatInteger = (value: number) => integer.format(value);
export const formatNumber = (value: number) => decimal.format(value);
/** "1,500 rows so far": what a button fetching a long list page by page says while it waits. */
export const rowsSoFar = (rows: number) => `${integer.format(rows)} rows so far`;
/** A tax rate as it is set, up to three decimals: Quebec's QST is 9.975 (add the % sign). */
export const formatRate = (pct: number) => decimal3.format(pct);
/** 0.125 → 12.5% */
export const formatPercent = (value: number) => percent.format(value);

const parseIso = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
};

const longDate = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const fullMonthName = new Intl.DateTimeFormat("en-CA", { month: "long", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-CA", { month: "short", timeZone: "UTC" });
const monthYear = new Intl.DateTimeFormat("en-CA", {
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * "12/11/26" from an ISO date, or from an instant by the business calendar (Vancouver): what is
 * done at 5 p.m. is done today, though it is tomorrow in UTC.
 */
export const formatDate = (value: string | Date | null | undefined) =>
  value == null ? "—" : dateText(typeof value === "string" ? value : businessDate(value));
/** "Dec 11, 2026", spelled out for headings and letters; everywhere else use `formatDate`. */
export const formatLongDate = (value: string | Date) =>
  longDate.format(parseIso(typeof value === "string" ? value : businessDate(value)));
/** "Dec" from "2026-12" or an ISO date. */
export const formatMonth = (yearMonth: string) =>
  monthName.format(parseIso(`${yearMonth.slice(0, 7)}-01`));
/** "December", for a sentence. */
export const formatMonthName = (yearMonth: string) =>
  fullMonthName.format(parseIso(`${yearMonth.slice(0, 7)}-01`));
/** "Dec 2026" */
export const formatMonthYear = (yearMonth: string) =>
  monthYear.format(parseIso(`${yearMonth.slice(0, 7)}-01`));

/** Today's date as an ISO string on the business calendar (Vancouver). */
export const todayIso = (): string => businessDate();

/** Whole days from `from` to `to` (ISO dates); negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) =>
  Math.round((parseIso(to).getTime() - parseIso(from).getTime()) / 86_400_000);

/** ISO date `days` after (or before, when negative) `iso`. */
export const addDays = (iso: string, days: number) => {
  const date = parseIso(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * The last day "due this week" covers from `iso`: a week ahead, so on a Friday it still shows
 * next week's. Late ones count too.
 */
export const weekAhead = (iso: string) => addDays(iso, 7);

/** "2026-12" for the month `offset` months from the month of `iso`. */
export const monthKey = (iso: string, offset = 0) => {
  const date = parseIso(iso);
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
};

/** "Relative" phrasing for due dates: "Today", "in 3 days", "2 days late". */
export const formatDue = (dueIso: string, today = todayIso()) => {
  const diff = daysBetween(today, dueIso);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "1 day late";
  return diff > 0 ? `in ${diff} days` : `${-diff} days late`;
};

/**
 * How long ago `at` was, briefly: "just now", "5 min ago", "3 h ago", "yesterday", then the
 * date and time.
 */
export const timeAgo = (at: Date, now: Date = new Date()) => {
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return "yesterday";
  return plantDateTime(at);
};

/** Initials for an avatar from a name or email. */
export const initials = (value: string) => {
  const name = value.split("@")[0] ?? value;
  const parts = name.split(/[\s._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "") + (parts[1]?.[0] ?? "")).toUpperCase() || "?";
};

/* ------------------------------------------------------------------------------------------ */
/* Plain-value helpers used by the record and setup screens. Wire values follow               */
/* packages/domain/src/Common.ts: dates are ISO strings, instants are Date, dimensions are     */
/* integer sixteenths of an inch. Each shows a dash for a missing value.                       */
/* ------------------------------------------------------------------------------------------ */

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
const timeFormat = businessFormat("en-CA", { hour: "numeric", minute: "2-digit" });

/** The plant's time of day of an instant, "2:05 p.m.", whatever zone the device is set to. */
export const timeOfDay = (value: Date) => timeFormat.format(value);
/** The same as a time box takes it, "14:05". */
export const plantClock = (value: Date) => plantMinute(value).slice(11);
/** An instant in plant time, "12/11/26 2:05 p.m.". */
const plantDateTime = (value: Date) => `${formatDate(value)} ${timeOfDay(value)}`;

/**
 * A money amount on screen, the same as `formatMoney` ("$1,234.50"): every screen shows money
 * one way. A total in another currency adds its code after it ("$1,234.50 USD").
 */
export const money = (value: number | null | undefined) => formatMoney(value);

/**
 * A bare amount for printed documents ("1,234.50"): columns of figures under a heading that
 * names the currency, with the code on the total.
 */
export const amount = (value: number | null | undefined) =>
  value == null ? dash : moneyFormat.format(value);

/** A unit price, up to four decimals ("0.4125"). */
export const price = (value: number | null | undefined) =>
  unknown(value) ? dash : priceFormat.format(value);

/** A unit price with its sign, up to four decimals ("$0.4125"). */
export const priceInMoney = (value: number | null | undefined) =>
  unknown(value) ? dash : `$${priceFormat.format(value)}`;

const decimals = (min: number, max: number) =>
  new Intl.NumberFormat("en-CA", { minimumFractionDigits: min, maximumFractionDigits: max });
const eachFormat = decimals(3, 3);
const eachBilledFormat = decimals(3, 4);
const piecePriceFormat = decimals(2, 5);
const unitValueFormat = decimals(3, 7);

/** A price or cost each, always to 3 decimals ("0.413", "13.120"). */
export const each = (value: number | null | undefined) =>
  value == null ? dash : eachFormat.format(value);

/**
 * The price on an order or invoice line. `per` is its price unit's `perValue`: a price each (1)
 * shows 3 decimals, a price per 100 or 1,000, a lot price or a charge (0) dollars and cents. A
 * line ordered from a quote whose price needed a fourth decimal shows it: it is billed at it.
 */
export const linePrice = (value: number | null | undefined, per: number) =>
  value == null ? dash : (per === 1 ? eachBilledFormat : priceFormat).format(value);

/**
 * One piece's value on the commercial invoice for customs, with every decimal it has, so that
 * quantity times it is the line's value: "1.050", or "0.085255" for a price of 85.255 per 1,000.
 */
export const unitValue = (value: number | null | undefined) =>
  value == null ? dash : unitValueFormat.format(value);

/** A price list's price per piece, as `shownPriceEach` rounds it ("1.500", or "0.08765" per 1,000). */
export const priceEach = (value: number | null | undefined, per: number) =>
  unknown(value) ? dash : (per === 1 ? eachFormat : piecePriceFormat).format(value);

/** A quantity with thousands separators. */
export const qty = (value: number | null | undefined) =>
  unknown(value) ? dash : qtyFormat.format(value);

/** A pallet's or stock movement's reference; the server keeps a job as "WO 10079". */
export const stockReference = (reference: string) => reference.replace(/^WO (?=\d)/, "Job ");

/** A calendar date ("2026-12-11" → "12/11/26"). */
export const date = (value: string | null | undefined) => (value ? dateText(value) : dash);

/** An instant in plant time, "12/11/26 2:05 p.m.", whatever zone the device is set to. */
export const dateTime = (value: Date | null | undefined) => (value ? plantDateTime(value) : dash);

const csvTime = businessFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** An instant for a CSV file, in the business time zone: "2026-12-11 14:05", which Excel reads. */
export const dateTimeForCsv = (value: Date) => `${businessDate(value)} ${csvTime.format(value)}`;

/** Sixteenths of an inch as decimal inches: 293 → `18.3125"`. */
export const inches = (sixteenths: number | null | undefined) =>
  sixteenths == null ? dash : `${inchesText(sixteenths / 16)}"`;

/** A range of sixteenths as inches: `18–34"`, `to 34"`, `from 18"`, or "any". */
export const inchRange = (min: number | null, max: number | null) => {
  const bare = (v: number) => inches(v).replace('"', "");
  if (min !== null && max !== null) return `${bare(min)}–${bare(max)}"`;
  if (max !== null) return `to ${inches(max)}`;
  if (min !== null) return `from ${inches(min)}`;
  return "any";
};

/** A machine's sheet limits, width × length: `18–34" × 35–94"`; "—" when it has none. */
export const sheetLimitsText = (m: {
  readonly minSheetWidth16ths: number | null;
  readonly maxSheetWidth16ths: number | null;
  readonly minSheetLength16ths: number | null;
  readonly maxSheetLength16ths: number | null;
}) =>
  m.minSheetWidth16ths === null &&
  m.maxSheetWidth16ths === null &&
  m.minSheetLength16ths === null &&
  m.maxSheetLength16ths === null
    ? "—"
    : `${inchRange(m.minSheetWidth16ths, m.maxSheetWidth16ths)} × ${inchRange(m.minSheetLength16ths, m.maxSheetLength16ths)}`;

/** L x W x D in inches. */
export const size = (l: number, w: number, d: number) =>
  [l, w, d].map((v) => inches(v).replace('"', "")).join(" × ");

/** A snake_case value as words: "sales_and_works" → "Sales and works". */
export const label = (value: string | null | undefined) => {
  if (!value) return dash;
  const words = value.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * A text value, or a dash when empty. Names brought over from the old system can have spaces that
 * never wrap, which would hold a phone's column as wide as the whole name.
 */
export const text = (value: string | null | undefined) =>
  value == null || value.trim() === "" ? dash : value.replaceAll("\u00a0", " ");

/** A whole address on one line: "1 ZZ Road, Testville, ON P7B 1A1", plus the country unless Canada. */
export const formatAddressLine = (a: {
  readonly addressLines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}): string => {
  const place = [...a.addressLines, a.city, [a.region, a.postcode].filter(Boolean).join(" ")]
    .map((part) => part.trim())
    .filter(Boolean);
  // A bare country says nothing about where the customer is.
  return (place.length > 0 && a.country !== "CA" ? [...place, a.country] : place).join(", ");
};

/** The place line of an address, "Thunder Ridge ON P7B 1A1", plus the country unless Canada. */
export const formatPlace = (a: {
  readonly city: string;
  readonly region: string;
  readonly postcode: string;
  readonly country: string;
}): ReadonlyArray<string> =>
  [[a.city, a.region, a.postcode].filter(Boolean).join(" "), a.country === "CA" ? "" : a.country]
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * A number as staff type or paste it: "$1,234.50", "12 %", "-3". Null when it isn't one. A comma
 * counts only between thousands: "1,35" is not read as 135, nor "1 1/2" as 11.
 */
export const readNumber = (text: string): number | null =>
  readTyped(text, "percent")?.value ?? null;
