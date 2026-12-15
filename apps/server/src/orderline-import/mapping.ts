/**
 * Pure conversions from OrderlineBOX's values to RL One's: codes, sizes, dates, addresses
 * and status words. No database here, so they are tested on their own.
 */

/** Trimmed text; null and missing read as "". */
export const text = (value: string | number | null | undefined): string =>
  value === null || value === undefined ? "" : String(value).trim();

/** A finite number, else `fallback`. */
export const num = (value: number | string | null | undefined, fallback = 0): number => {
  if (value === null || value === undefined || value === "") return fallback;
  const n = typeof value === "number" ? value : Number(String(value).replace(/[,$\s]/g, ""));
  return Number.isFinite(n) ? n : fallback;
};

/** A whole number from OrderlineBOX's text keys ("300134", "00000012"), else null. */
export const int = (value: string | number | null | undefined): number | null => {
  const s = text(value);
  if (!/^\d{1,9}$/.test(s)) return null;
  return Number.parseInt(s, 10);
};

/** Inches to sixteenths of an inch, RL One's unit for sizes. */
export const sixteenths = (inches: number | null | undefined): number =>
  Math.max(0, Math.round(num(inches) * 16));

/** An ISO date (YYYY-MM-DD) or null. Snapshot dates are ISO already. */
export const isoDate = (value: string | null | undefined): string | null => {
  const s = text(value);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
};

/**
 * Account codes: upper-case letters and digits, 1-10 characters. A leading mark that
 * RL One's codes can't hold is dropped (OrderlineBOX's "#ZZ100" is RL One's "ZZ100");
 * anything else that doesn't fit is not an account code.
 */
export const accountCode = (value: string | null | undefined): string | null => {
  const s = text(value)
    .toUpperCase()
    .replace(/^[^A-Z0-9]+/, "");
  return /^[A-Z0-9]{1,10}$/.test(s) ? s : null;
};

/** Reference codes: letters, digits, space and `_./-`, 1-20 characters. */
export const referenceCode = (value: string | null | undefined): string | null => {
  const s = text(value);
  return /^[A-Za-z0-9 _./-]{1,20}$/.test(s) ? s : null;
};

/** Machine and flute codes: upper-case letters and digits, 1-6 characters. */
export const shortCode = (value: string | null | undefined): string | null => {
  const s = text(value).toUpperCase();
  return /^[A-Z0-9]{1,6}$/.test(s) ? s : null;
};

/** Style numbers: upper-case letters and digits, 1-10 characters. */
export const styleNo = (value: string | null | undefined): string | null => {
  const s = text(value).toUpperCase();
  return /^[A-Z0-9]{1,10}$/.test(s) ? s : null;
};

/** `200247.001` for spec 200247 version 1. */
export const finishedPartNo = (specNo: number, versionNo: number) =>
  `${specNo}.${String(versionNo).padStart(3, "0")}`;

/** Spec and version of a finished part number, or null. */
export const parseFinishedPartNo = (
  partNo: string | null | undefined,
): { specNo: number; versionNo: number } | null => {
  const m = /^(\d{1,9})\.(\d{1,3})$/.exec(text(partNo));
  return m ? { specNo: Number(m[1]), versionNo: Number(m[2]) } : null;
};

/**
 * A board sheet named by grade and size, as OrderlineBOX writes it: the stock code
 * "ECT 32 B W-48.0000 x80.0000" (inches) or the short form "ECT 32 B W-0768x1280"
 * (sixteenths). Null if it isn't one.
 */
export const parseBoardPartNo = (
  partNo: string | null | undefined,
): { grade: string; deckle16: number; chop16: number } | null => {
  const m = /^(.*\S)\s*-\s*(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i.exec(text(partNo));
  if (!m) return null;
  const size = (s: string) => (s.includes(".") ? sixteenths(Number(s)) : Number(s));
  const deckle16 = size(m[2]!);
  const chop16 = size(m[3]!);
  if (deckle16 <= 0 || chop16 <= 0) return null;
  return { grade: m[1]!.trim(), deckle16, chop16 };
};

/** RL One's board part number: grade and size in sixteenths, "ECT 32 B W-0768x1280". */
export const boardPartNo = (grade: string, deckle16: number, chop16: number) =>
  `${grade}-${String(deckle16).padStart(4, "0")}x${String(chop16).padStart(4, "0")}`;

/**
 * A unit's `perValue` in RL One from OrderlineBOX's `per_value`. OrderlineBOX marks a lot
 * price (one sum for the whole quantity) with 99999 and gives units that are not a multiple
 * (pallet, case) 0; RL One marks a lot with 0 and prices those per one unit.
 */
export const unitPerValue = (perValue: number | null | undefined): number => {
  const n = num(perValue, 1);
  if (n === 99999) return 0;
  return n > 0 ? n : 1;
};

/** The unit a price is per, from OrderlineBOX's "per" (1, 100, 1000; 0 = a lot). */
export const unitForPer = (per: number | null | undefined): string | null => {
  switch (num(per, 1)) {
    case 0:
      return "LOT";
    case 1:
      return "EAC";
    case 100:
      return "HUN";
    case 1000:
      return "THO";
    default:
      return null;
  }
};

export type SpecStatus = "pending" | "unapproved" | "approved" | "live" | "dead";
const SPEC_STATUSES = new Set<string>(["pending", "unapproved", "approved", "live", "dead"]);
/** OrderlineBOX's spec status words ("Live") in RL One's terms; unknown is null. */
export const specStatus = (value: string | null | undefined): SpecStatus | null => {
  const s = text(value).toLowerCase();
  return SPEC_STATUSES.has(s) ? (s as SpecStatus) : null;
};

export type Joint = "internal" | "external" | "both" | "none";
export const joint = (value: string | null | undefined): Joint | null => {
  const s = text(value).toLowerCase();
  return s === "internal" || s === "external" || s === "both" || s === "none" ? s : null;
};

export type Closure =
  | "none"
  | "stitch"
  | "glue"
  | "stitch_and_glue"
  | "either"
  | "tape"
  | "hot_glue";
const CLOSURES = new Set<string>([
  "none",
  "stitch",
  "glue",
  "stitch_and_glue",
  "either",
  "tape",
  "hot_glue",
]);
export const closure = (value: string | null | undefined): Closure | null => {
  const s = text(value)
    .toLowerCase()
    .replace(/[\s&]+/g, "_");
  return CLOSURES.has(s) ? (s as Closure) : null;
};

export type PrintMethod = "flexo" | "screen" | "litho" | "digital" | "stamped";
export const printMethod = (value: string | null | undefined): PrintMethod | null => {
  const s = text(value).toLowerCase();
  return s === "flexo" || s === "screen" || s === "litho" || s === "digital" || s === "stamped"
    ? s
    : null;
};

export type CreditStatus =
  | "clear"
  | "refer"
  | "limit_exceeded"
  | "pro_forma"
  | "new_or_closed"
  | "on_stop";
const CREDIT_STATUSES = new Set<string>([
  "clear",
  "refer",
  "limit_exceeded",
  "pro_forma",
  "new_or_closed",
  "on_stop",
]);
export const creditStatus = (value: string | null | undefined): CreditStatus | null => {
  const s = text(value).toLowerCase();
  if (s === "") return "clear";
  return CREDIT_STATUSES.has(s) ? (s as CreditStatus) : null;
};

/** Invoice status from the status screen's word and the invoice queues. */
export const invoiceStatus = (
  statusWord: string | null | undefined,
  queues: { awaitingPrint: boolean; notPosted: boolean },
): "pending" | "issued" | "posted" => {
  const s = text(statusWord).toUpperCase();
  if (queues.awaitingPrint) return "pending";
  if (s.includes("POST") || s.includes("UPDATED")) return "posted";
  if (queues.notPosted || s.includes("PRINT")) return "issued";
  return s === "" ? "pending" : "issued";
};

/** Machine codes in a spec routing such as "JMP ~ GL1" ("BOUGHT IN" has none). */
export const routingMachines = (routing: string | null | undefined): ReadonlyArray<string> => {
  const s = text(routing).toUpperCase();
  if (s === "" || s === "BOUGHT IN") return [];
  return s
    .split(/\s*[~,>/+]\s*|\s{2,}/)
    .map((part) => part.trim())
    .filter((part) => part !== "");
};

/** Machines and operations of OrderlineBOX that RL One models differently (job receipts
 * and material issues), so their routing steps are not imported. */
export const PSEUDO_MACHINES = new Set(["ISM", "BTS"]);

/**
 * What a hand-work centre does, read from its description ("Hand Assembly 8 cells",
 * "Stripping easy", "Labour only"), so its work is booked by crew from the first day.
 * OrderlineBOX's machine list does not export its Assembler tick.
 */
export const handWorkOf = (description: string): ReadonlyArray<string> =>
  /^hand assembl/i.test(description)
    ? ["assembler"]
    : /^stripping/i.test(description)
      ? ["stripper"]
      : /^labour only/i.test(description)
        ? ["hand_work"]
        : [];

// ---- addresses -------------------------------------------------------------------------
const PROVINCES: Record<string, string> = {
  ALBERTA: "AB",
  "BRITISH COLUMBIA": "BC",
  MANITOBA: "MB",
  "NEW BRUNSWICK": "NB",
  "NEWFOUNDLAND AND LABRADOR": "NL",
  NEWFOUNDLAND: "NL",
  "NORTHWEST TERRITORIES": "NT",
  "NOVA SCOTIA": "NS",
  NUNAVUT: "NU",
  ONTARIO: "ON",
  "PRINCE EDWARD ISLAND": "PE",
  QUEBEC: "QC",
  SASKATCHEWAN: "SK",
  YUKON: "YT",
};
const PROVINCE_CODES = new Set(Object.values(PROVINCES));
const US_STATES = new Set(
  (
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ " +
    "NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC"
  ).split(" "),
);
const COUNTRIES: Record<string, string> = {
  CANADA: "CA",
  CA: "CA",
  CAN: "CA",
  USA: "US",
  US: "US",
  "U.S.A.": "US",
  "UNITED STATES": "US",
  "UNITED STATES OF AMERICA": "US",
};

const regionOf = (word: string): { region: string; country: string } | null => {
  const w = word.trim().toUpperCase().replace(/\.$/, "");
  if (PROVINCE_CODES.has(w)) return { region: w, country: "CA" };
  if (PROVINCES[w]) return { region: PROVINCES[w]!, country: "CA" };
  if (US_STATES.has(w)) return { region: w, country: "US" };
  return null;
};

/** A country name or code as an ISO code, or null. */
export const countryCode = (value: string | null | undefined): string | null => {
  const s = text(value).toUpperCase();
  return COUNTRIES[s] ?? null;
};

/** "Calgary, AB", "Red Deer AB" or "Halifax Nova Scotia": the city and the region after it. */
const splitCityRegion = (
  line: string,
): { city: string; region: string; country: string } | null => {
  const comma = line.lastIndexOf(",");
  if (comma > 0) {
    const found = regionOf(line.slice(comma + 1));
    const city = line.slice(0, comma).trim();
    return found && city ? { city, ...found } : null;
  }
  const words = line.split(/\s+/);
  for (let n = Math.min(4, words.length - 1); n >= 1; n--) {
    const found = regionOf(words.slice(-n).join(" "));
    if (found) return { city: words.slice(0, -n).join(" "), ...found };
  }
  return null;
};

export interface Address {
  readonly lines: ReadonlyArray<string>;
  readonly city: string;
  readonly region: string;
  readonly country: string;
  /** False when no province or state was recognised: city and region stay blank. */
  readonly placed: boolean;
}

/**
 * Split OrderlineBOX's free address lines into street lines, city, region and country.
 * Recognises a trailing country, a province or state on its own line ("Alberta", "AB"),
 * or after the city ("Calgary, AB" / "Calgary AB"). Anything it can't place stays a street
 * line; lines past `maxLines` are joined onto the last one.
 */
export const parseAddress = (
  raw: ReadonlyArray<string> | null | undefined,
  maxLines: number,
  defaultCountry = "CA",
): Address => {
  const lines = (raw ?? []).map((l) => text(l)).filter((l) => l !== "");
  let country = "";
  let region = "";
  let city = "";
  const last = lines.at(-1);
  if (last !== undefined && countryCode(last)) {
    country = countryCode(last)!;
    lines.pop();
  }
  const tail = lines.at(-1);
  if (tail !== undefined) {
    const own = regionOf(tail);
    // A lone street line can end in a word that looks like a state ("Main St NE").
    const split = lines.length > 1 || tail.includes(",") ? splitCityRegion(tail) : null;
    if (own && lines.length > 1) {
      region = own.region;
      country ||= own.country;
      lines.pop();
      city = lines.pop() ?? "";
    } else if (split) {
      region = split.region;
      country ||= split.country;
      city = split.city;
      lines.pop();
    }
  }
  const street =
    lines.length > maxLines
      ? [...lines.slice(0, maxLines - 1), lines.slice(maxLines - 1).join(", ")]
      : lines;
  return {
    lines: street,
    city,
    region,
    country: country || defaultCountry,
    placed: region !== "",
  };
};

/** Price bands of the material price list: columns like "0_to_999" (ft² per order). */
export const priceBandColumns = (
  columns: ReadonlyArray<string>,
): ReadonlyArray<{ column: string; from: number; to: number }> =>
  columns.flatMap((column) => {
    const m = /^(\d+)_to_(\d+)$/.exec(column);
    return m ? [{ column, from: Number(m[1]), to: Number(m[2]) }] : [];
  });
