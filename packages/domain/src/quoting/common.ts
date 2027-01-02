import { type BoardSupplierPreference, boardSupplierRuleFor } from "../BoardSupplierRules.ts";
import { inchesText } from "../Inches.ts";
import { roundTo } from "../Money.ts";
import type { Benefits, PriceBook, QuotingMachine, QuotingSettingsValue } from "../Quote.ts";
import { makeBoardPricer, type PreferSupplier } from "./board.ts";
import { machineLookup, withMachineRates } from "./machine-rates.ts";
import { parseStockGrade, stockBoardMatches, stockBoardQuery } from "./stock-grades.ts";
import type {
  CalcColumn,
  CalcResult,
  ColumnsInput,
  OrderSheet,
  OtherPrice,
  QuotingContext,
} from "./types.ts";

export { inchesText };

/**
 * Helpers every quote type shares: settings defaults, rate-table merging, rounding, inches
 * as sixteenths, the "sheets to order" maths, price columns and the price breaks a quote
 * stores. Pure functions; safe in the browser and on the server.
 */

// ---------------------------------------------------------------------------------------
// Numbers

/** A finite number, or 0. */
export const num = (v: unknown): number => {
  const x =
    typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[$,\s]/g, "")) : NaN;
  return Number.isFinite(x) ? x : 0;
};
/** A finite number, or `fallback` when missing/blank/invalid. */
export const numOr = (v: unknown, fallback: number): number => {
  if (v === null || v === undefined || v === "") return fallback;
  const x = typeof v === "number" ? v : Number(String(v).replace(/[$,\s]/g, ""));
  return Number.isFinite(x) ? x : fallback;
};
/** Rounds as Postgres does: a quote's total and its order's line must match to the cent. */
export const round = roundTo;
export const r2 = (v: number) => round(v, 2);
export const r4 = (v: number) => round(v, 4);
/** A price each: always 3 decimals. */
export const roundUnitPrice = (v: number) => round(v, 3);
const unitPriceFormat = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 3,
  maximumFractionDigits: 3,
});
/**
 * A break's second price (`CalcResult.otherPrice`) from its own, which may have been typed; null
 * when the quote gives none for the quantity.
 */
export const otherUnitPrice = (
  other: OtherPrice,
  quantity: number,
  unitPrice: number,
): number | null => {
  const add = other.addByQty[String(quantity)];
  return add === undefined ? null : roundUnitPrice(unitPrice + add);
};
/** What `soldOtherPrice` reads of a column: its quantity, its price, and whether a minimum set it. */
interface PricedColumn {
  readonly qty: number;
  readonly pricePerPc: number;
  readonly values: CalcColumn["values"];
}
/**
 * A second price as the difference of the two prices as sold: each to 3 decimals, extras and
 * minimum in, so the quote's screen, the customer's copy and the order all give the one figure
 * (`otherUnitPrice` adds it to the first). One already worked out comes back the same.
 */
export const soldOtherPrice = (
  other: OtherPrice,
  columns: ReadonlyArray<PricedColumn>,
): OtherPrice => ({
  ...other,
  addByQty: {
    ...other.addByQty,
    ...Object.fromEntries(
      columns.map((c) => {
        const own = c.values.minApplied === 1 ? c.pricePerPc : roundUnitPrice(c.pricePerPc);
        const price = roundUnitPrice(c.pricePerPc + (other.addByQty[String(c.qty)] ?? 0));
        return [String(c.qty), price - own];
      }),
    ),
  },
});
const isPricedColumn = (c: unknown): c is PricedColumn =>
  isRecord(c) &&
  typeof c.qty === "number" &&
  typeof c.pricePerPc === "number" &&
  isRecord(c.values);
/**
 * The stored result's second price for each break, if it has one; reads any JSON. A quote saved
 * before the difference was kept as sold is worked out here from its columns, so nothing that
 * reads a stored quote is a tenth of a cent off the others. (`SECOND_PRICE` in
 * apps/server/src/quoting/secondPrice.ts is the same in SQL.)
 */
export const storedOtherPrice = (results: unknown): OtherPrice | null => {
  if (!isRecord(results)) return null;
  const other = results.otherPrice;
  if (
    !isRecord(other) ||
    typeof other.label !== "string" ||
    typeof other.ownLabel !== "string" ||
    !isRecord(other.addByQty)
  ) {
    return null;
  }
  const columns = Array.isArray(results.columns) ? results.columns.filter(isPricedColumn) : [];
  const given = other as unknown as OtherPrice;
  // Only the quantities it was given for: a column added since has no second price.
  return soldOtherPrice(
    given,
    columns.filter((c) => given.addByQty[String(c.qty)] !== undefined),
  );
};
/** `result` with its second price as `other` has it, in its columns too. */
export const withOtherPrice = (result: CalcResult, other: OtherPrice): CalcResult => ({
  ...result,
  columns: result.columns.map((col) => {
    const price =
      col.values.otherWay === undefined ? null : otherUnitPrice(other, col.qty, col.pricePerPc);
    return price === null ? col : { ...col, values: { ...col.values, otherWay: price } };
  }),
  otherPrice: other,
});
/** The second price seen from its own side: what was the quote's own is now the other one. */
export const swapOtherPrice = (other: OtherPrice): OtherPrice => ({
  label: other.ownLabel,
  ownLabel: other.label,
  addByQty: Object.fromEntries(Object.entries(other.addByQty).map(([qty, add]) => [qty, 0 - add])),
});
/** A break as it is at the quote's second price; null when the quote gives none for its quantity. */
export const otherWayBreak = <
  B extends {
    readonly quantity: number;
    readonly unitPrice: number | null;
    readonly total: number | null;
    readonly deliveredUnitPrice?: number | null;
    readonly atMinimum?: boolean | undefined;
  },
>(
  other: OtherPrice,
  b: B,
): B | null => {
  const at = (price: number | null | undefined) =>
    price == null ? null : otherUnitPrice(other, b.quantity, price);
  if (other.addByQty[String(b.quantity)] === undefined) return null;
  const unitPrice = at(b.unitPrice);
  return {
    ...b,
    unitPrice,
    total: unitPrice === null ? null : r2(unitPrice * b.quantity),
    // Always to 3 decimals, and its total from that, so never at a minimum's exact amount.
    ...(b.atMinimum === undefined ? {} : { atMinimum: false }),
    ...(b.deliveredUnitPrice === undefined ? {} : { deliveredUnitPrice: at(b.deliveredUnitPrice) }),
  };
};
/** A price or cost each as a quote shows it, always to 3 decimals: "$1.379", "$13.120". */
export const unitPriceText = (v: number) =>
  `${v < 0 ? "-" : ""}$${unitPriceFormat.format(Math.abs(v))}`;
/** Rounds up to the next 1/16". */
export const ceil16 = (inches: number) => Math.ceil(inches * 16 - 1e-9) / 16;
/** Nearest 0.001, for sizes; money takes `round`. */
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
/** Nearest 1/16". */
export const round16 = (inches: number) => Math.round(inches * 16) / 16;
export const ceilInt = (v: number) => Math.ceil(v - 1e-9);
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const VULGAR: Readonly<Record<string, string>> = {
  "¼": "1/4",
  "½": "1/2",
  "¾": "3/4",
  "⅛": "1/8",
  "⅜": "3/8",
  "⅝": "5/8",
  "⅞": "7/8",
};

/** "18 5/16", "18-5/16", "18.3125", "5/8", `9.5"`, "9½ in" → inches; NaN when unreadable. */
export const parseInches = (text: string): number => {
  const s = text
    .replace(/[¼½¾⅛⅜⅝⅞]/g, (c) => ` ${VULGAR[c]}`)
    .trim()
    // The unit only at the end: 9"5 is not 95.
    .replace(/\s*(?:["”″]|''|in\.?|inch|inches)$/i, "")
    .replace(/\s*-\s*(?=\d+\/)/, " ");
  if (s === "") return NaN;
  // A space parts the whole inches from the fraction: "15/16" is not 1 and 5/16.
  const m = s.match(/^(?:(\d+(?:\.\d+)?)(?:\s+|$))?(?:(\d+)\/(\d+))?$/);
  if (!m || (m[1] === undefined && m[2] === undefined)) return NaN;
  const whole = m[1] === undefined ? 0 : Number(m[1]);
  const part = m[2] === undefined ? 0 : Number(m[2]) / Number(m[3]);
  return Number.isFinite(whole + part) ? whole + part : NaN;
};

/** 12.25, 10, 8 → "12.25 × 10 × 8". */
export const dimsText = (...dims: ReadonlyArray<number>) => dims.map(inchesText).join(" × ");

const intFormat = new Intl.NumberFormat("en-CA", { maximumFractionDigits: 0 });
export const intText = (v: number) => intFormat.format(v);

// ---------------------------------------------------------------------------------------
// Settings

export const DEFAULT_BENEFITS: Benefits = {
  cpp: 0.03,
  ei: 0.0336,
  wcb: 0.0158,
  holidays: 0.04,
  stat: 0.04,
  misc: 0.0324,
};

export const BENEFIT_LABELS: Record<keyof Benefits, string> = {
  cpp: "CPP",
  ei: "EI",
  wcb: "WCB",
  holidays: "Holidays",
  stat: "Stat days",
  misc: "Misc.",
};

export const DEFAULT_SETTINGS: QuotingSettingsValue = {
  benefits: DEFAULT_BENEFITS,
  fxUSDCAD: 1.38,
  fxAuto: true,
  fxBufferPct: 0,
  usdSell: 1.32,
  overheadPct: 0,
  // RL orders board for quantity ÷ number up, no extra: 0 at RL's request (rl-erp's 3% was
  // its own code default, not RL's).
  oversPct: 0,
  nearBreakPct: 15,
  msfBands: [5, 10, 25, 50, 100],
  defaultValidDays: 30,
  terms:
    "Prices are in Canadian dollars, FOB our plant, plus applicable taxes. Quantities may vary ±10%. Valid for the period shown.",
  closing: "",
  overUnderPct: 10,
  minBreakValue: 0,
  approval: { required: "all", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
  followUpDays: 5,
  secondFollowUpDays: 10,
  followUpTaskType: "T1",
  // The standard pallet, which every new quote charges (Trello card 57); staff type the rest.
  palletPrices: [
    { name: "Standard", size: "40 × 48", price: 12, isDefault: true },
    { name: "Oversize", price: null, isDefault: false },
  ],
  usdPalletPrice: null,
  printApprovalLine: false,
  printValidUntil: true,
  startingMargins: [],
};

/** A deep copy of plain JSON data. */
export const clone = <T>(v: T): T =>
  v === null || typeof v !== "object" ? v : (JSON.parse(JSON.stringify(v)) as T);

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Deep-merges `saved` over `defaults`. Objects merge key by key; arrays of `{key}` rows merge
 * row by row (saved rows the defaults lack are appended); other arrays and values replace.
 * Blank strings and nulls keep the default. Tolerates anything in `saved`.
 */
export const mergeRates = <T>(defaults: T, saved: unknown): T => {
  if (saved === undefined || saved === null || saved === "") return clone(defaults);
  if (Array.isArray(defaults)) {
    if (!Array.isArray(saved)) return clone(defaults);
    const keyed = defaults.length > 0 && isRecord(defaults[0]) && "key" in defaults[0];
    if (!keyed) return clone(saved) as T;
    const out: Array<unknown> = defaults.map((d) => {
      const s = saved.find((x) => isRecord(x) && x.key === (d as { key: unknown }).key);
      return s === undefined ? clone(d) : mergeRates(d, s);
    });
    for (const s of saved) {
      if (isRecord(s) && s.key !== undefined && !defaults.some((d) => d.key === s.key)) {
        out.push(clone(s));
      }
    }
    return out as T;
  }
  if (isRecord(defaults)) {
    if (!isRecord(saved)) return clone(defaults);
    const out: Record<string, unknown> = clone(defaults);
    for (const [k, v] of Object.entries(saved)) {
      out[k] = k in defaults ? mergeRates(defaults[k], v) : clone(v);
    }
    return out as T;
  }
  if (typeof defaults === "number") return numOr(saved, defaults) as T;
  if (typeof defaults === "boolean") return (typeof saved === "boolean" ? saved : defaults) as T;
  return saved as T;
};

/**
 * Settings as saved (any JSON) merged over the defaults. Terms saved blank stay blank: somebody
 * cleared them so quotes print none. Terms never saved are the default ones.
 */
export const quotingSettings = (saved: unknown): QuotingSettingsValue => {
  const settings = mergeRates(DEFAULT_SETTINGS, saved);
  return isRecord(saved) && saved.terms === "" ? { ...settings, terms: "" } : settings;
};

/** Total benefits on wages as a fraction (0.1918). */
export const benefitsTotal = (s: QuotingSettingsValue): number =>
  Object.values(s.benefits).reduce((a, b) => a + num(b), 0);

/** Wages per hour → burdened labour cost per hour. */
export const burdened = (wagePerHour: number, s: QuotingSettingsValue) =>
  wagePerHour * (1 + benefitsTotal(s));

/** Selling price from cost and a gross-profit %: cost ÷ (1 − gp). */
export const priceFromMargin = (cost: number, gpPct: number) =>
  gpPct >= 100 ? cost : cost / (1 - gpPct / 100);

/** Real margin % of a price over its cost. */
export const marginOf = (price: number, cost: number) =>
  price > 0 ? ((price - cost) / price) * 100 : 0;

/** Gross-profit choices for a select: 0 … max in `step`s. */
export const gpOptions = (max = 80, step = 2.5): ReadonlyArray<number> => {
  const out: Array<number> = [];
  for (let v = 0; v <= max + 1e-9; v += step) out.push(round(v, 2));
  return out;
};

/**
 * Reads stored per-break gross profits (`BaseInputs.gpByCol`): column key → % from 0 to
 * `max`. Anything that is not a number is dropped.
 */
export const normalizeGpByCol = (raw: unknown, max = 95): Readonly<Record<string, number>> => {
  if (!isRecord(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    const x =
      typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
    if (Number.isFinite(x)) out[k] = clamp(x, 0, max);
  }
  return out;
};

/**
 * `gpByCol` for an engine's `normalize`, left out when no break has its own: a quote saved
 * before its type took one reads back with exactly the inputs it was saved with.
 */
export const gpByColIfAny = (
  raw: Readonly<Record<string, unknown>>,
): { readonly gpByCol?: Readonly<Record<string, number>> } => {
  const gpByCol = normalizeGpByCol(raw.gpByCol);
  return Object.keys(gpByCol).length > 0 ? { gpByCol } : {};
};

/** A break's gross profit: its own choice in `gpByCol`, else the quote's. */
export const breakGp = (
  gpByCol: Readonly<Record<string, number>> | undefined,
  colKey: string,
  quoteGp: number,
): number => {
  const v = gpByCol?.[colKey];
  return typeof v === "number" && Number.isFinite(v) ? v : quoteGp;
};

// ---------------------------------------------------------------------------------------
// Context

/** Everything the engine needs from the database, as `getQuotingSetup` returns it. */
export interface QuotingSetupData {
  readonly settings: unknown;
  readonly rates: Readonly<Record<string, unknown>>;
  readonly books: ReadonlyArray<PriceBook>;
  /** Who board is bought from first; none prices every "auto" board at the cheapest book. */
  readonly supplierRules?: ReadonlyArray<BoardSupplierPreference>;
  /** Setup › Machines, the active ones, which rate rows naming one read. Left out, rows keep their own. */
  readonly machines?: ReadonlyArray<QuotingMachine>;
}

/** The preferred suppliers as the pricer asks for them, for one customer's quotes. */
const preferSupplier = (
  rules: ReadonlyArray<BoardSupplierPreference>,
  customerCode: string | null,
): PreferSupplier => {
  const read = rules.flatMap((rule) => {
    const board = parseStockGrade(rule.grade, rule.fluteCode);
    return board === null ? [] : [{ ...rule, board }];
  });
  return (spec, msf, sells) => {
    const query = stockBoardQuery(spec);
    return (
      boardSupplierRuleFor(
        read.filter((r) => stockBoardMatches(query, r.board)),
        {
          width16ths: Math.round((spec.sheetW ?? 0) * 16),
          length16ths: Math.round((spec.sheetL ?? 0) * 16),
          msf,
          customerCode,
        },
        sells,
      )?.supplierCode ?? null
    );
  };
};

export const makeQuotingContext = (setup: QuotingSetupData, today: string): QuotingContext => {
  const rules = setup.supplierRules ?? [];
  const machineOf = machineLookup(setup.machines ?? []);
  // Every price reads its table several times: the machines go in once.
  const tables = new Map<string, unknown>();
  const savedRates = (key: string) => {
    if (!tables.has(key)) tables.set(key, withMachineRates(key, setup.rates[key], machineOf));
    return tables.get(key);
  };
  const make = (settings: QuotingSettingsValue, customerCode: string | null): QuotingContext => ({
    settings,
    savedRates,
    board: makeBoardPricer(
      setup.books,
      settings,
      today,
      rules.length === 0 ? undefined : preferSupplier(rules, customerCode),
    ),
    today,
    machines: setup.machines ?? [],
    withRates: (rates) =>
      make({ ...settings, fxUSDCAD: rates.fxUSDCAD, usdSell: rates.usdSell }, customerCode),
    ...(rules.some((r) => r.customerCode !== null)
      ? { forCustomer: (code: string | null) => make(settings, code) }
      : {}),
  });
  return make(quotingSettings(setup.settings), null);
};

/**
 * `ctx` for one customer's quote: board with no supplier picked comes from the supplier Setup
 * prefers for them.
 */
export const forCustomer = (ctx: QuotingContext, customerCode: string | null): QuotingContext =>
  ctx.forCustomer?.(customerCode) ?? ctx;

/**
 * A new quote's inputs starting at `marginPct` where its type has a margin: `gpPct` or
 * `marginPct`, or the markup that makes it (a sheeter quote).
 */
export const withStartingMargin = (raw: unknown, marginPct: number | null): unknown => {
  if (marginPct === null || !isRecord(raw)) return raw;
  const gp = clamp(marginPct, 0, 95);
  if ("gpPct" in raw) return { ...raw, gpPct: gp };
  if ("marginPct" in raw) return { ...raw, marginPct: gp };
  if ("markupPct" in raw) return { ...raw, markupPct: r2((gp / (100 - gp)) * 100) };
  return raw;
};

// ---------------------------------------------------------------------------------------
// Exchange rates

/**
 * The buying rate Setup takes from the Bank of Canada's: the bank's rate plus the buffer %,
 * to four decimals (1.4449 + 2% = 1.4738). No buffer keeps the bank's rate as published.
 */
export const bufferedFxRate = (bankRate: number, bufferPct: number): number =>
  bufferPct > 0 ? round(bankRate * (1 + bufferPct / 100), 4) : bankRate;

/** The exchange rates a quote is priced with (docs/quoting.md, "A quote's own exchange rates"). */
export interface QuoteRates {
  /** CA$ per US$ when buying from a US$ price book. */
  readonly fxUSDCAD: number;
  /** The customer's US$ price = CAD price ÷ this. */
  readonly usdSell: number;
}

/** Setup's rates: what a new quote starts with. */
export const setupRates = (settings: QuotingSettingsValue): QuoteRates => ({
  fxUSDCAD: settings.fxUSDCAD,
  usdSell: settings.usdSell,
});

/**
 * The rates a saved quote uses: its own, saved with it, and Setup's for any it lacks (a quote
 * from before quotes kept their rates).
 */
export const ratesOfQuote = (
  quote: { readonly fxUSDCAD: number | null; readonly usdSell: number | null },
  settings: QuotingSettingsValue,
): QuoteRates => ({
  fxUSDCAD: quote.fxUSDCAD ?? settings.fxUSDCAD,
  usdSell: quote.usdSell ?? settings.usdSell,
});

/**
 * `ctx` pricing at `rates` instead of Setup's: US$ price books costed at the quote's buying
 * rate, US$ prices at its selling divisor. The same context when they are Setup's.
 */
export const withQuoteRates = (ctx: QuotingContext, rates: QuoteRates | null): QuotingContext => {
  if (rates === null) return ctx;
  if (rates.fxUSDCAD === ctx.settings.fxUSDCAD && rates.usdSell === ctx.settings.usdSell) {
    return ctx;
  }
  const settings = { ...ctx.settings, fxUSDCAD: rates.fxUSDCAD, usdSell: rates.usdSell };
  return ctx.withRates?.(rates) ?? { ...ctx, settings };
};

// ---------------------------------------------------------------------------------------
// Columns

export const DEFAULT_QTY_COLUMNS: ReadonlyArray<number> = [500, 1000, 2500, 5000];

/** Reads stored `columns`, falling back to `fallback` for anything missing. */
export const normalizeColumns = (raw: unknown, fallback: ColumnsInput): ColumnsInput => {
  if (!isRecord(raw)) return clone(fallback);
  const mode = raw.mode === "sqft" || raw.mode === "qty" ? raw.mode : fallback.mode;
  const values = Array.isArray(raw.values)
    ? raw.values.map(num).filter((v) => v > 0)
    : [...fallback.values];
  const small = isRecord(raw.small)
    ? { show: raw.small.show !== false, qty: Math.max(1, numOr(raw.small.qty, 20)) }
    : fallback.small;
  return {
    mode,
    values: values.length ? values : [...fallback.values],
    ...(small === undefined ? {} : { small }),
  };
};

/** "1,000" for a quantity column, "20,000 sq ft" for a bracket. */
export const columnLabel = (mode: "qty" | "sqft", value: number) =>
  mode === "qty" ? intText(value) : `${intText(value)} sq ft`;

// ---------------------------------------------------------------------------------------
// Sheets to order

export interface SheetLine {
  readonly key: string;
  readonly label: string;
  /** Inches, the size ordered from the supplier. */
  readonly sheetW: number;
  readonly sheetL: number;
  /** Pieces per sheet (≥ 1). */
  readonly up: number;
  /** Pieces of this line in one finished unit. */
  readonly piecesPerUnit: number;
  readonly oversPct: number;
  readonly boardLabel: string;
  /** Sq ft of one finished piece, for the yield. */
  readonly pieceSqft?: number;
  readonly scores?: string;
}

/** Sheets for `qty` finished units: net = ⌈qty × pieces ÷ up⌉, then + overs %. */
export const sheetOrder = (line: SheetLine, qty: number): OrderSheet => {
  const up = line.up > 0 ? line.up : 1;
  const sqftPerSheet = (line.sheetW * line.sheetL) / 144;
  const sheetsNet =
    qty > 0 && line.piecesPerUnit > 0 ? ceilInt((qty * line.piecesPerUnit) / up) : 0;
  const sheets = sheetsNet > 0 ? ceilInt(sheetsNet * (1 + Math.max(0, line.oversPct) / 100)) : 0;
  const yieldPct =
    line.pieceSqft && line.pieceSqft > 0 && sqftPerSheet > 0
      ? Math.min(100, ((line.pieceSqft * up) / sqftPerSheet) * 100)
      : null;
  return {
    key: line.key,
    label: line.label,
    sheetW: line.sheetW,
    sheetL: line.sheetL,
    up,
    piecesPerUnit: line.piecesPerUnit,
    oversPct: line.oversPct,
    sheetsNet,
    sheets,
    msf: (sheets * sqftPerSheet) / 1000,
    boardLabel: line.boardLabel,
    yieldPct,
    ...(line.scores === undefined ? {} : { scores: line.scores }),
  };
};

/** "48 × 96 · 4 up → 258". */
export const sheetText = (s: OrderSheet) =>
  `${inchesText(s.sheetW)} × ${inchesText(s.sheetL)} · ${s.up} up → ${intText(s.sheets)}`;

// ---------------------------------------------------------------------------------------
// Price breaks

/** A column's price as the quote stores it (QuoteBreak without `seq`). */
export interface PricedBreak {
  readonly seq: number;
  readonly quantity: number;
  readonly unitCost: number;
  readonly calcUnitPrice: number;
  readonly unitPrice: number;
  readonly priceOverride: boolean;
  readonly total: number;
  readonly marginPct: number;
  readonly labourHours: number;
  /** Unit price + freight per piece, rounded as a unit price; null with no freight. */
  readonly deliveredUnitPrice: number | null;
  /** Billed at a minimum: its total is the amount, and its price each only what that divides to. */
  readonly atMinimum?: boolean;
}

/** What a break's price in another currency is worked out from. */
interface SoldBreak {
  readonly quantity: number;
  readonly unitPrice: number;
  readonly total: number | null;
  readonly atMinimum?: boolean | undefined;
}

/** Its total is the amount and its price each only follows: only such a price has 4 decimals. */
const totalRules = (b: SoldBreak): b is SoldBreak & { readonly total: number } =>
  b.total !== null &&
  b.quantity > 0 &&
  (b.atMinimum === true || roundUnitPrice(b.unitPrice) !== b.unitPrice);

/**
 * A break's price each in a currency worth `rate` Canadian dollars: to 3 decimals, as the
 * customer's copy prints it and the order bills it. One billed at a minimum is not rounded, for
 * an order to keep to 4, as its Canadian price is, so that it multiplies out to the minimum.
 */
export const foreignUnitPrice = (b: SoldBreak, rate: number): number =>
  totalRules(b) ? b.total / b.quantity / rate : roundUnitPrice(b.unitPrice / rate);

/**
 * What a break comes to in that currency: the price each above times the quantity, which is what
 * the order bills. Converting the Canadian total instead can be dollars off. A break billed at a
 * minimum is the other way round: the amount is what was agreed, so that is converted.
 */
export const foreignTotal = (b: SoldBreak, rate: number): number =>
  totalRules(b) ? r2(b.total / rate) : r2(foreignUnitPrice(b, rate) * b.quantity);

/**
 * Whether a saved break is billed at a minimum, from the quote's stored results and typed prices
 * (any JSON): a minimum set its price, or it was carried over from a break sent at one.
 */
export const savedAtMinimum = (
  results: unknown,
  overrides: unknown,
  b: { readonly quantity: number; readonly priceOverride: boolean; readonly total: number },
): boolean => {
  if (b.priceOverride) {
    return (
      isRecord(overrides) && overrides[sentTotalKey(overrideKey({ qty: b.quantity }))] === b.total
    );
  }
  const columns = isRecord(results) && Array.isArray(results.columns) ? results.columns : [];
  return columns
    .filter(isPricedColumn)
    .some((c) => round(c.qty, 2) === round(b.quantity, 2) && c.values.minApplied === 1);
};

/** Override key for a column: its quantity. */
export const overrideKey = (col: Pick<CalcColumn, "qty">) => String(round(col.qty, 2));

/** The price a column works out at, as a break keeps it: 4 decimals when a minimum sets it. */
export const calcUnitPriceOf = (col: Pick<CalcColumn, "pricePerPc" | "values">): number =>
  col.values.minApplied === 1 ? r4(col.pricePerPc) : roundUnitPrice(col.pricePerPc);

/** Beside a price carried over from a break sent at a minimum: that break's exact total. */
const sentTotalKey = (key: string) => `total:${key}`;

/**
 * The prices of a sent quote's breaks as manual prices. A break sent at a minimum has a 4 decimal
 * price that does not multiply out to its total, so its total goes with it.
 */
export const sentPriceOverrides = (
  breaks: ReadonlyArray<Pick<PricedBreak, "quantity" | "unitPrice" | "total" | "atMinimum">>,
): Record<string, number> => {
  const out: Record<string, number> = {};
  for (const b of breaks) {
    const key = overrideKey({ qty: b.quantity });
    out[key] = b.unitPrice;
    if (
      b.atMinimum === true ||
      roundUnitPrice(b.unitPrice) !== b.unitPrice ||
      r2(b.unitPrice * b.quantity) !== b.total
    ) {
      out[sentTotalKey(key)] = b.total;
    }
  }
  return out;
};

/**
 * The quote's breaks: each column's price, or the manual price typed for its quantity
 * (overrides follow the quantity, so they survive a recalculation).
 *
 * Unit prices are rounded to 3 dp (`roundUnitPrice`), which is also what the customer's copy
 * prints; rl-erp rounds to cents from $10. A manual price is rounded the same way (rl-erp keeps it as typed; RL One rounds it so
 * the customer's copy shows the price it bills), unless a requote carried it over from a break
 * sent at a minimum (`sentPriceOverrides`). Totals are `r2(unitPrice * qty)` so every
 * printed line multiplies out. When a minimum applies
 * (the custom engine's minimum order charge, or the minimum order value) and there is no
 * override, the exact minimum total is kept and the unit price is minimum ÷ quantity to 4 dp,
 * as rl-erp's calc.js does for its minimum order charge.
 *
 * A column that prices freight per piece (`values.freightPc`, the box engine's truck
 * freight) also gets a delivered price: unit price + freight per piece, rounded as a unit
 * price (rl-erp's `unitPriceFreight`), whatever price was typed.
 */
export const priceBreaks = (
  result: CalcResult,
  overrides: Readonly<Record<string, number>>,
): ReadonlyArray<PricedBreak> =>
  result.columns.map((col, i) => {
    const key = overrideKey(col);
    const o = overrides[key];
    // A typed $0 is never a price (the server refuses one): the calculated price stands.
    const hasOverride = o !== undefined && Number.isFinite(o) && o > 0;
    const minApplied = !hasOverride && col.values.minApplied === 1;
    const calcUnitPrice = calcUnitPriceOf(col);
    // The sent total counts only while its price stands: a price typed since is a price like any.
    const sent = hasOverride ? overrides[sentTotalKey(key)] : undefined;
    // Either way round: a minimum's price comes from its total, and an old letter's total from its
    // price, when a few pieces at whole cents need not divide back to the 4 decimals.
    const stands =
      hasOverride && sent !== undefined && (r4(sent / col.qty) === o || r2(o * col.qty) === sent);
    const sentTotal = stands ? sent : null;
    const unitPrice = hasOverride ? (sentTotal === null ? roundUnitPrice(o) : o) : calcUnitPrice;
    const total = minApplied ? r2(col.total) : (sentTotal ?? r2(unitPrice * col.qty));
    const freightPc = col.values.freightPc;
    return {
      seq: i + 1,
      quantity: col.qty,
      unitCost: r4(col.costPerPc),
      calcUnitPrice,
      unitPrice,
      priceOverride: hasOverride,
      total,
      marginPct: r2(
        minApplied || sentTotal !== null
          ? marginOf(total, col.costPerPc * col.qty)
          : marginOf(unitPrice, col.costPerPc),
      ),
      labourHours: r2(col.labourHrs),
      deliveredUnitPrice:
        typeof freightPc === "number" && Number.isFinite(freightPc) && freightPc > 0
          ? roundUnitPrice(unitPrice + freightPc)
          : null,
      atMinimum: minApplied || sentTotal !== null,
    };
  });

/** The result's columns whose board has no price, and why. Reads stored results tolerantly. */
export const unpricedColumns = (
  result: unknown,
): ReadonlyArray<{ readonly qty: number; readonly why: string }> => {
  if (typeof result !== "object" || result === null) return [];
  const columns = (result as { readonly columns?: unknown }).columns;
  if (!Array.isArray(columns)) return [];
  return (columns as ReadonlyArray<unknown>).flatMap((c) => {
    if (typeof c !== "object" || c === null) return [];
    const { qty, unpriced } = c as { readonly qty?: unknown; readonly unpriced?: unknown };
    return typeof unpriced === "string" && typeof qty === "number" ? [{ qty, why: unpriced }] : [];
  });
};

/**
 * Why some of the result's breaks cannot be quoted: their board has no price, so their cost
 * leaves the board out (`CalcColumn.unpriced`). Null when every break is priced. `quantities`
 * limits the check to those breaks. Reads stored results tolerantly (`unknown` JSON).
 */
export const unpricedBoardMessage = (
  result: unknown,
  quantities?: ReadonlyArray<number>,
): string | null => {
  const wanted = quantities?.map((q) => round(q, 2));
  const hit = unpricedColumns(result).filter(
    (c) => wanted === undefined || wanted.includes(round(c.qty, 2)),
  );
  if (hit.length === 0) return null;
  const why = [...new Set(hit.map((h) => h.why))].join("; ");
  return `The material has no price at ${hit.map((h) => intText(h.qty)).join(", ")} (${why}): the cost leaves it out. Type its price, or pick a board a price book sells.`;
};

/**
 * Why the margin at those quantities can't be worked out, to finish "The margin can't be worked
 * out: …"; null when it can. As `unpricedBoardMessage` otherwise.
 */
export const missingCostReason = (
  result: unknown,
  quantities?: ReadonlyArray<number>,
): string | null => {
  const wanted = quantities?.map((q) => round(q, 2));
  const hit = unpricedColumns(result).filter(
    (c) => wanted === undefined || wanted.includes(round(c.qty, 2)),
  );
  if (hit.length === 0) return null;
  const why = [...new Set(hit.map((h) => h.why))].join("; ");
  return `the material has no price at ${hit.map((h) => intText(h.qty)).join(", ")} (${why}), so the cost leaves it out`;
};

/**
 * The break an order of `quantity` falls in: the largest quoted quantity at or below it (an
 * order between two breaks never takes the larger's price). Undefined when the order is
 * smaller than every break: the quote has no price for it.
 */
export const breakForQuantity = <B extends { readonly quantity: number }>(
  breaks: ReadonlyArray<B>,
  quantity: number,
): B | undefined => {
  let best: B | undefined;
  for (const b of breaks) {
    if (!(b.quantity > 0) || b.quantity > quantity + 1e-9) continue;
    if (best === undefined || b.quantity > best.quantity) best = b;
  }
  return best;
};

/**
 * What a quote prices an order of `quantity` at, one rule for order entry
 * (`OrderPricing`, on the item's breaks) and for converting a quote: a quantity it quoted
 * takes that break's price (`exact`); any other quantity has no price of its own, and the
 * break below is only offered (`below`), for whoever enters the order to choose. Neither when
 * the order is smaller than every break.
 */
export const quotedPriceFor = <B extends { readonly quantity: number }>(
  breaks: ReadonlyArray<B>,
  quantity: number,
): { readonly exact: B | undefined; readonly below: B | undefined } => {
  const exact = breaks.find((b) => b.quantity > 0 && Math.round(b.quantity) === quantity);
  return { exact, below: exact ? undefined : breakForQuantity(breaks, quantity) };
};

/**
 * A break billed at `minimum` in place of its own total, with the price each, margin and $ an hour
 * that comes to. Null when its total, at the rounded price each it is billed at, is as much already.
 */
export const atMinimum = (col: CalcColumn, minimum: number): CalcColumn | null => {
  const billed =
    col.values.minApplied === 1 ? col.total : r2(roundUnitPrice(col.pricePerPc) * col.qty);
  if (!(col.qty > 0) || billed >= minimum) return null;
  const { perHour } = col.values;
  return {
    ...col,
    pricePerPc: minimum / col.qty,
    total: r2(minimum),
    marginPct: r2(marginOf(minimum, col.costPerPc * col.qty)),
    values: {
      ...col.values,
      minApplied: 1,
      ...(typeof perHour === "number" && col.labourHrs > 0
        ? { perHour: perHour + (minimum - billed) / col.labourHrs }
        : {}),
    },
  };
};

/**
 * The company's minimum order value per quantity break (`settings.minBreakValue`, 0 = none;
 * owner decision, go-live questionnaire Q6). A break whose total, at the rounded unit price it
 * is billed at, comes to less is billed at the minimum: its unit price becomes minimum / quantity
 * and `values.minApplied` marks it, so `priceBreaks` keeps the exact minimum total (as the custom
 * engine's minimum order charge does). A higher minimum the engine already applied is left alone.
 */
export const applyMinimumPerBreak = (result: CalcResult, minimum: number): CalcResult => {
  if (!(minimum > 0)) return result;
  const hit: Array<number> = [];
  const columns = result.columns.map((col) => {
    const raised = atMinimum(col, minimum);
    if (raised === null) return col;
    hit.push(col.qty);
    return { ...raised, values: { ...raised.values, minBreakValue: r2(minimum) } };
  });
  if (hit.length === 0) return result;
  const { otherPrice } = result;
  return {
    ...result,
    columns,
    // Either way it ships, a break is billed the minimum at least.
    ...(otherPrice
      ? {
          otherPrice: {
            ...otherPrice,
            addByQty: Object.fromEntries(
              result.columns.map((was, i) => {
                const other = was.pricePerPc + (otherPrice.addByQty[String(was.qty)] ?? 0);
                const least = was.qty > 0 ? minimum / was.qty : 0;
                const now = columns[i]?.pricePerPc ?? was.pricePerPc;
                return [String(was.qty), Math.max(other, least) - now];
              }),
            ),
          },
        }
      : {}),
    rows: [
      ...result.rows,
      {
        key: "minBreakValue",
        label: "Minimum order value",
        fmt: "money",
        hint: "Each break is billed at least this (quoting settings)",
      },
    ],
    warnings: [
      ...result.warnings,
      `Minimum order value ($${minimum.toFixed(2)}) applies at ${hit.map(intText).join(", ")}.`,
    ],
  };
};

/** An empty result (an engine that cannot price yet, or a failed calculation). */
export const emptyResult = (warning?: string): CalcResult => ({
  columns: [],
  rows: [],
  summary: [],
  warnings: warning ? [warning] : [],
  nearBreaks: [],
  oneTime: [],
  alternatives: [],
});
