import * as Schema from "effect/Schema";
import { BoardCombination } from "../BoardCombination.ts";
import { inchesText } from "../Inches.ts";
import type {
  BoardSpec,
  CustomBoard,
  LinerSide,
  PriceAdder,
  PriceBook,
  PriceGrade,
  PriceTier,
  QuotingSettingsValue,
  Wall,
} from "../Quote.ts";
import {
  assignLiners,
  type BoardMake,
  isPerLiner,
  type LinerUse,
  linersText,
  linerUpgradeName,
  linerUpgradesPart,
  makeBoard,
  wallLiners,
} from "./liner-upgrades.ts";

/**
 * Board pricing from the supplier price books (docs/quoting.md, "Board"), ported from
 * rl-erp's legacy/js/board.js (round 9, the "every upgrade" dropdown, included).
 *
 * A book is the supplier's list as printed (`PriceBookBody`): tiers, a base grid of grades ×
 * tiers, adders (liners, upgrades, extras), % surcharges, small-sheet adders and set-up
 * charges, in the supplier's currency. The pricer composes base grade + liner + upgrades:
 *
 *   per MSF = (base + liner adder + upgrade/extra adders) × (1 + surcharge %) + size adders
 *   CAD     = per MSF × settings.fxUSDCAD for USD books
 *
 * `supplier: "auto"` prices every active book and takes the cheapest in CAD (set-up spread
 * over the order's MSF), preferring books whose lowest tier the order reaches; a preferred
 * supplier for the board (Setup > Board grades, `PreferSupplier`) goes before the cheapest while
 * its book can make it, as purchasing proposes it. Pure: no I/O,
 * no clock (stale-list warnings use the `today` passed in).
 *
 * A board the books don't list can be typed on the quote (`BoardSpec.custom`): `resolve` then
 * gives the typed price and reads no book. `compare` and `priceTiers` still say what the books
 * would charge for that grade, for the supplier comparison.
 *
 * Hex (honeycomb) board is in no price book: it carries the cost of the stock sheet it is cut
 * from the same way (`CustomBoard.stockPartNo`; docs/quoting.md, "Hex board").
 */

// ---------------------------------------------------------------------------------------
// Public types (the contract the quote types code against)

export interface BoardTier {
  readonly key: string;
  readonly label: string;
  /** Inclusive MSF where the tier starts. */
  readonly minMsf: number;
  /** Position in the book's tiers. */
  readonly index?: number;
}

/** A supplier's insert charge: `pct` % of the order's board, at least a minimum an order. */
export interface BoardInsertCharge {
  readonly pct: number;
  /** The minimum, CAD. */
  readonly min: number;
  /** The minimum in the book's currency. */
  readonly minSupplier: number;
}

/** What an order buying `boardCost` (CAD) of the board pays for inserts, CAD; 0 when not asked for. */
export const insertChargeOf = (
  res: Pick<BoardResolution, "insertCharge"> | null | undefined,
  boardCost: number,
): number => {
  const c = res?.insertCharge;
  return c && boardCost > 0 ? Math.max(c.min, (boardCost * c.pct) / 100) : 0;
};

/** The costing row the insert charge is shown in, on every quote type. */
export const INSERT_CHARGE_TEXT = "Supplier's insert charge";

/** The grade row a resolution priced from. */
export interface BoardGradeInfo {
  readonly id: string;
  readonly label: string;
  readonly code: string;
  readonly combo: string;
  readonly note: string;
}

export interface BoardResolution {
  readonly ok: boolean;
  readonly bookCode: string | null;
  readonly supplier: string;
  readonly currency: "CAD" | "USD";
  readonly tier: BoardTier | null;
  /** Supplier currency per MSF. */
  readonly basePerMSF: number;
  readonly adders: ReadonlyArray<{
    readonly label: string;
    readonly perMSF: number;
    /** The book's adder id (none for size adders). */
    readonly id?: string;
    /** Short wording for the price line ("white", "33# medium"). */
    readonly short?: string;
    /** A small-sheet adder (added after the surcharge). */
    readonly size?: boolean;
  }>;
  readonly surchargePct: number;
  /** Everything included, supplier currency per MSF. */
  readonly perMSF: number;
  /** Everything included, CAD per MSF (USD books × settings.fxUSDCAD). */
  readonly perMSFCAD: number;
  /** Per-order set-up charges, CAD. */
  readonly setupCharge: number;
  /**
   * The book's insert charge, when the board asks for it (`BoardSpec.insertCharge`) and the book
   * has one: `insertChargeOf` works out what an order pays.
   */
  readonly insertCharge?: BoardInsertCharge;
  /** "ZZBOARD 20–50 MSF: $100.00 + 10.00 white + 5.00 33# medium = $115.00/MSF" (when ok; else the spec label). */
  readonly label: string;
  readonly warnings: ReadonlyArray<string>;
  /** Why it could not be priced (when !ok). */
  readonly reason?: string;
  /**
   * The book's next tier above the order's MSF, priced for the same board, for "add n to
   * reach the next price break". As in rl-erp it is the next tier whatever its price; compare
   * `perMSFCAD` to see whether it is cheaper.
   */
  readonly nextTier: (BoardTier & { readonly perMSFCAD: number }) | null;

  // Extras (optional so hand-built resolutions in tests stay valid)
  /** The spec in words: "C flute 32 ECT · white top". */
  readonly specLabel?: string;
  readonly effectiveDate?: string;
  /** The rate used to convert to CAD (1 for CAD books). */
  readonly fx?: number;
  /** Set-up charges in the book's currency. */
  readonly setupChargeSupplier?: number;
  readonly surcharges?: ReadonlyArray<{ readonly label: string; readonly pct: number }>;
  readonly grade?: BoardGradeInfo | null;
  /** What the board is made of with its per-liner upgrades on it; none without one. */
  readonly make?: BoardMake;
  /** Picked by Auto (cheapest), or the chosen book was missing. */
  readonly auto?: boolean;
  /** Books that could make it, when Auto picked. */
  readonly candidates?: number;
  /** Auto took the preferred supplier (Setup > Board grades), not the cheapest. */
  readonly preferred?: boolean;
  /** The book that would charge less than the preferred supplier's, in CAD per MSF. */
  readonly cheaper?: { readonly supplier: string; readonly perMSFCAD: number };
  /** The order is below the book's lowest tier (priced at that tier). */
  readonly belowMin?: boolean;
  /** Priced from the quote's own typed board (`BoardSpec.custom`), not from a book. */
  readonly custom?: boolean;
  /** Hex priced at what this stock sheet cost (`CustomBoard.stockPartNo`). */
  readonly stockPartNo?: string;
}

export interface BoardGradeOption {
  readonly key: string;
  readonly label: string;
  readonly wall: Wall;
}

export interface BoardUpgradeOption {
  /** Upgrade key in BoardSpec.upgrades ('medium33', 'wra', ...) or an extra adder id. */
  readonly key: string;
  readonly label: string;
  readonly kind: "upgrade" | "extra";
  /** Book codes that offer it. */
  readonly books: ReadonlyArray<string>;
  /** Non-skid: the coverages offered. */
  readonly variants?: ReadonlyArray<NonskidVariant>;
}

export interface BoardPricer {
  readonly books: ReadonlyArray<PriceBook>;
  /** Price `spec` for an order of `msf` (total board MSF of the order decides the tier). */
  resolve(spec: BoardSpec, msf: number): BoardResolution;
  /** resolve() in every active book, cheapest CAD first; books that cannot make it last. */
  compare(spec: BoardSpec, msf: number): ReadonlyArray<BoardResolution>;
  /**
   * One book's every tier, in the book's order, each resolved for `spec` at the MSF where the
   * tier starts (the "Board prices by supplier" ladder, board-breaks.ts). Empty for an unknown
   * book. Optional so hand-built pricers in tests stay valid.
   */
  priceTiers?(
    spec: BoardSpec,
    bookCode: string,
  ): ReadonlyArray<{ readonly tier: BoardTier; readonly res: BoardResolution }>;
  /** "C flute 32 ECT · white top · 33# medium". */
  label(spec: BoardSpec): string;
  /** Grades any active book sells for a wall. */
  grades(wall: Wall): ReadonlyArray<BoardGradeOption>;
  /** Flutes any active book names for a wall (the wall's default flute when none does). */
  flutes(wall: Wall): ReadonlyArray<string>;
  /** Every upgrade and extra the active books offer. */
  upgrades(): ReadonlyArray<BoardUpgradeOption>;
}

// ---------------------------------------------------------------------------------------
// Constants

export type UpgradeKey =
  | "medium33"
  | "wra"
  | "waxMedium"
  | "waxLiner"
  | "waxOutside"
  | "nonskid"
  | "oilResist";

/** The upgrades a spec can tick (`BoardSpec.upgrades`), in rl-erp's order. */
export const BOARD_UPGRADES: ReadonlyArray<{
  readonly key: UpgradeKey;
  readonly label: string;
  readonly short: string;
  readonly chip: string;
}> = [
  { key: "medium33", label: "33# medium", short: "33# medium", chip: "33# medium" },
  { key: "wra", label: "Water-resistant adhesive (WRA)", short: "WRA", chip: "WRA glue" },
  { key: "waxMedium", label: "Wax medium", short: "wax medium", chip: "Wax medium" },
  { key: "waxLiner", label: "Wax inside liner", short: "wax inside liner", chip: "Wax inside" },
  {
    key: "waxOutside",
    label: "Wax outside liner",
    short: "wax outside liner",
    chip: "Wax outside",
  },
  { key: "nonskid", label: "Non-skid", short: "non-skid", chip: "Non-skid" },
  {
    key: "oilResist",
    label: "Oil/water-resistant coating",
    short: "oil/water-resistant coating",
    chip: "Oil/water coat",
  },
];
const UPGRADE_BY_KEY = new Map(BOARD_UPGRADES.map((u) => [u.key as string, u]));

/** One of the common upgrades: an upgrade key, or a white top of one weight (lb/MSF). */
export type CommonBoardUpgrade = { readonly upgrade: UpgradeKey } | { readonly whiteTop: number };

/**
 * The upgrades the office picks most (Trello card 43: "WRA, 33# medium, 35# white and 56#
 * white"). The picker's "Add an upgrade" list shows them first, in this order and in bold,
 * under "Common upgrades", when the books offer them for the board. A white top of a weight
 * sets the liner to white and `BoardSpec.whiteTo` to that weight ("35W"), which picks the
 * book's white adder for it: one whose `to` reads that weight, or whose label says it ("#35").
 */
export const COMMON_BOARD_UPGRADES: ReadonlyArray<CommonBoardUpgrade> = [
  { upgrade: "wra" },
  { upgrade: "medium33" },
  { whiteTop: 35 },
  { whiteTop: 56 },
];

/** The heading of the common upgrades in the picker's "Add an upgrade" list. */
export const COMMON_UPGRADES_LABEL = "Common upgrades";

/** "35# white top". */
export const whiteTopLabel = (weight: number) => `${weight}# white top`;

export type NonskidVariant = "flaps" | "body" | "full";
export const NONSKID_VARIANTS: ReadonlyArray<{
  readonly value: NonskidVariant;
  readonly label: string;
  readonly text: string;
}> = [
  { value: "flaps", label: "Flaps", text: "flaps only" },
  { value: "body", label: "Body", text: "body only" },
  { value: "full", label: "Full", text: "full coverage" },
];

export type BoardLiner = BoardSpec["liner"];
export const BOARD_LINERS: ReadonlyArray<{ readonly value: BoardLiner; readonly label: string }> = [
  { value: "kraft", label: "Kraft" },
  { value: "white", label: "White" },
  { value: "coated", label: "Coated white" },
];

/** What an adder's `on` can be (the Board prices screen's "Applies when"). */
export const ADDER_ON_OPTIONS: ReadonlyArray<{ readonly value: string; readonly label: string }> = [
  { value: "white", label: "White top" },
  { value: "coated", label: "Coated white top" },
  { value: "medium33", label: "33# medium" },
  { value: "wra", label: "WRA adhesive" },
  { value: "vinamyl", label: "Vinamyl adhesive" },
  { value: "waxMedium", label: "Wax medium" },
  { value: "waxLiner", label: "Wax inside liner" },
  { value: "waxOutside", label: "Wax outside liner" },
  { value: "nonskid", label: "Non-skid" },
  { value: "oilResist", label: "Oil/water coating" },
  { value: "extra", label: "Optional (More options)" },
  { value: "flute", label: "Flute upcharge" },
];

export const FLUTE_ORDER: ReadonlyArray<string> = ["A", "B", "C", "E", "F", "BC", "EB", "BE", "CC"];
export const DEFAULT_BOARD_GRADE: Readonly<Record<Wall, string>> = { SW: "ECT32", DW: "ECT48" };
/** The flute a new board, or a board changed to this wall, starts in. */
export const DEFAULT_BOARD_FLUTE: Readonly<Record<Wall, string>> = { SW: "C", DW: "BC" };

/** Every flute a price book names: on its grades, adders and surcharges. */
const flutesOf = (book: BookFlutes) =>
  [...book.grades, ...book.adders, ...book.surcharges].flatMap((row) => row.flutes ?? []);
interface BookFlutes {
  readonly grades: ReadonlyArray<NamesFlutes>;
  readonly adders: ReadonlyArray<NamesFlutes>;
  readonly surcharges: ReadonlyArray<NamesFlutes>;
}
interface NamesFlutes {
  readonly flutes?: ReadonlyArray<string> | null | undefined;
}

/**
 * The flutes in `book` nobody knows: not a standard one (`FLUTE_ORDER`), not in Setup > Flutes,
 * and not in the book as it was saved. Each flute a book names is a button on everyone's quotes,
 * so a slip of the keyboard must not become one.
 */
export const unknownFlutes = (
  book: BookFlutes,
  inSetup: ReadonlyArray<{ readonly code: string; readonly boardFlutes: ReadonlyArray<string> }>,
  saved?: BookFlutes,
): ReadonlyArray<string> => {
  const known = new Set([
    ...FLUTE_ORDER,
    ...inSetup.flatMap((f) => [f.code, ...f.boardFlutes, f.boardFlutes.join("")]),
    ...(saved === undefined ? [] : flutesOf(saved)),
  ]);
  return [...new Set(flutesOf(book))].filter((f) => !known.has(f));
};

/** What to say about `unknownFlutes`; null when there are none. */
export const unknownFlutesText = (flutes: ReadonlyArray<string>): string | null =>
  flutes.length === 0
    ? null
    : `${flutes.join(", ")} ${flutes.length === 1 ? "is not a flute" : "are not flutes"} in Setup > Flutes. Correct the price book, or add ${flutes.length === 1 ? "it" : "them"} there first.`;

/** The flute to pick for `wall` from the flutes offered: the default when offered, else the first. */
export const defaultBoardFlute = (wall: Wall, offered: ReadonlyArray<string>): string =>
  !offered.length || offered.includes(DEFAULT_BOARD_FLUTE[wall])
    ? DEFAULT_BOARD_FLUTE[wall]
    : offered[0]!;
/** A list older than this many days gets a warning. */
export const BOARD_STALE_DAYS = 90;

/** Labels that can't be derived from the key (rl-erp's grade catalogue). */
const GRADE_LABELS: Readonly<Record<string, string>> = { "275#A": "275# A (68/23/68)" };

// ---------------------------------------------------------------------------------------
// Hex (honeycomb) board

/** The flute code hex grades carry on the board list. */
export const HEX_FLUTE = "HC";

/** A hex board's thickness in inches from its grade key ("HEX0.625" → 0.625); null for other board. */
export const hexThickness = (grade: string | null | undefined): number | null => {
  const m = /^HEX(\d+(?:\.\d+)?)$/.exec(String(grade ?? ""));
  const v = m ? Number(m[1]) : 0;
  return v > 0 ? v : null;
};

/** The grade key of hex this many inches thick: 1 → "HEX1". */
export const hexGradeKey = (thickness: number): string => `HEX${thickness}`;

export const isHexBoard = (board: Pick<BoardSpec, "grade">): boolean =>
  hexThickness(board.grade) !== null;

/** Hex board as a quote picks it, before it has a price. */
export const hexBoardSpec = (grade: string, liner: BoardLiner = "kraft"): BoardSpec => ({
  wall: "SW",
  flute: HEX_FLUTE,
  grade,
  liner,
  upgrades: {},
  supplier: "auto",
});

/** Why hex has no price yet: no supplier's price book lists it. */
export const HEX_UNPRICED = "hex has no price list: choose the stock sheet it is cut from";

// ---------------------------------------------------------------------------------------
// Helpers

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** A grade's listed $/MSF: $0 is no price (a blank cell imported as 0), never free board. */
const isPrice = (v: unknown): v is number => isNum(v) && v > 0;

const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$1,234.56" or "US$1,234.56", as rl-erp's ERP.ui.money. */
export const boardMoney = (n: number, currency: string = "CAD") => {
  const v = Number(n) || 0;
  const s = money2Format.format(Math.abs(v));
  return `${v < 0 ? "-" : ""}${currency === "USD" ? "US$" : "$"}${s}`;
};
/** `boardMoney`, with what US dollars come to at `fx` beside them: "US$61.50 ($84.87 CAD)". */
export const boardMoneyIn = (n: number, currency: string | undefined, fx: number | null) =>
  currency === "USD" && fx
    ? `${boardMoney(n, "USD")} (${boardMoney(n * fx, "CAD")} CAD)`
    : boardMoney(n, currency);
const n2 = (n: number) => money2Format.format(Number(n) || 0);

/** "ECT32" → "32 ECT", "200#" → "200# test", "HEX1" → '1" hex', "NT" → "Non-test". */
export const gradeLabel = (key: string | null | undefined): string => {
  const s = String(key ?? "");
  const hex = hexThickness(s);
  if (hex !== null) return `${inchesText(hex)}" hex`;
  const known = GRADE_LABELS[s];
  if (known) return known;
  const m = s.match(/^ECT(\d+)$/);
  if (m) return `${m[1]} ECT`;
  if (s === "NT") return "Non-test";
  if (/^\d+#$/.test(s)) return `${s} test`;
  return s;
};

const gradeSort = (k: string): [number, number, string] => {
  let m = k.match(/^ECT(\d+)/);
  if (m) return [0, Number(m[1]), k];
  m = k.match(/^(\d+)#/);
  if (m) return [1, Number(m[1]), k];
  return [2, 0, k];
};
/** ECT grades by strength, then Mullen (#) grades, then the rest. */
export const compareGradeKeys = (a: string, b: string) => {
  const x = gradeSort(a);
  const y = gradeSort(b);
  return x[0] - y[0] || x[1] - y[1] || x[2].localeCompare(y[2]);
};
const fluteRank = (f: string) => {
  const i = FLUTE_ORDER.indexOf(f);
  return i < 0 ? 99 : i;
};

/** Days from `iso` to `today` (both "YYYY-MM-DD"); null when either is missing. */
export const boardAgeDays = (iso: string | null | undefined, today: string | null | undefined) => {
  if (!iso || !today) return null;
  const a = Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`);
  const b = Date.parse(`${String(today).slice(0, 10)}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.round((b - a) / 864e5);
};

/** True/'full'/'flaps'/'body' → the coverage; anything else → null. */
export const nonskidVariant = (v: unknown): NonskidVariant | null =>
  v === true ? "full" : v === "flaps" || v === "body" || v === "full" ? v : null;

/** How every screen names the price of a board typed on the quote. */
export const CUSTOM_BOARD_TEXT = "custom board, price typed";
/** What a quote says of a board the customer supplies. */
export const CUSTOMER_BOARD_TEXT = "supplied by the customer";
/** How every screen names the price of hex cut from a stock sheet. */
export const STOCK_COST_TEXT = "stock sheet cost";

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/** A stored custom board, or null when there is none (or it has no price to use). */
export const normalizeCustomBoard = (raw: unknown): CustomBoard | null => {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (!isPrice(r.perMSF)) return null;
  return {
    perMSF: r.perMSF,
    ...(r.currency === "USD" ? { currency: "USD" as const } : {}),
    ...(typeof r.supplierCode === "string" && r.supplierCode !== ""
      ? { supplierCode: r.supplierCode }
      : {}),
    supplierName: typeof r.supplierName === "string" ? r.supplierName : "",
    ...(typeof r.goodUntil === "string" && ISO_DAY.test(r.goodUntil)
      ? { goodUntil: r.goodUntil as NonNullable<CustomBoard["goodUntil"]> }
      : {}),
    ...(typeof r.stockPartNo === "string" && r.stockPartNo !== ""
      ? { stockPartNo: r.stockPartNo }
      : {}),
  } as CustomBoard;
};

const isBoardCombination = Schema.is(BoardCombination);

/**
 * `{ custom, combination, insertCharge, linerUpgrades }` for a stored board, or nothing to
 * spread: each quote type's `normalize` keeps the typed board, its linerboard combination, the
 * insert charge tick and the liners its upgrades go on with it, and a board without them reads
 * exactly as it did before.
 */
export const customBoardPart = (
  raw: unknown,
): {
  readonly custom?: CustomBoard;
  readonly combination?: BoardCombination;
  readonly insertCharge?: true;
  readonly linerUpgrades?: Readonly<Record<string, ReadonlyArray<LinerSide>>>;
} => {
  const r = raw as {
    readonly custom?: unknown;
    readonly combination?: unknown;
    readonly insertCharge?: unknown;
    readonly linerUpgrades?: unknown;
    readonly extras?: unknown;
  } | null;
  const custom = normalizeCustomBoard(r?.custom);
  const stored = r?.combination;
  const combination = isBoardCombination(stored) ? stored : undefined;
  return {
    ...(custom ? { custom } : {}),
    ...(combination ? { combination } : {}),
    ...(r?.insertCharge === true ? { insertCharge: true as const } : {}),
    ...linerUpgradesPart(r?.linerUpgrades, r?.extras),
  };
};

/** The board without its typed price: as the price books read it. */
export const withoutCustomBoard = (spec: BoardSpec): BoardSpec => {
  const { custom: _custom, ...rest } = spec;
  return rest;
};

/** Is `goodUntil` (the last good day) before `today`? */
const expired = (goodUntil: string | undefined, today: string | undefined) =>
  goodUntil !== undefined && (boardAgeDays(goodUntil, today) ?? 0) > 0;

/** A tolerant read of a stored spec (rl-erp normSpec). */
export const normalizeBoardSpec = (raw: unknown): BoardSpec & { readonly extras: string[] } => {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  const upgrades =
    typeof r.upgrades === "object" && r.upgrades !== null && !Array.isArray(r.upgrades)
      ? { ...(r.upgrades as Record<string, boolean | string>) }
      : {};
  const liner = r.liner === "white" || r.liner === "coated" ? r.liner : "kraft";
  const out: BoardSpec & { extras: string[] } = {
    wall: r.wall === "DW" ? "DW" : "SW",
    flute: typeof r.flute === "string" && r.flute !== "" ? r.flute : null,
    grade: typeof r.grade === "string" ? r.grade : "",
    liner,
    upgrades,
    extras: Array.isArray(r.extras)
      ? r.extras.filter((x): x is string => typeof x === "string")
      : [],
    supplier: typeof r.supplier === "string" && r.supplier !== "" ? r.supplier : "auto",
  };
  if (typeof r.whiteTo === "string" && r.whiteTo !== "")
    (out as { whiteTo?: string }).whiteTo = r.whiteTo;
  if (isNum(r.sheetW)) (out as { sheetW?: number }).sheetW = r.sheetW;
  if (isNum(r.sheetL)) (out as { sheetL?: number }).sheetL = r.sheetL;
  if (Array.isArray(r.millScores))
    (out as { millScores?: ReadonlyArray<number> }).millScores = r.millScores.filter(isNum);
  return Object.assign(out, customBoardPart(r));
};

// ---------------------------------------------------------------------------------------
// Books

/** A book flattened for pricing (rl-erp's book shape). */
interface Book {
  readonly code: string;
  readonly name: string;
  readonly currency: "CAD" | "USD";
  readonly effective: string;
  readonly active: boolean;
  readonly tiers: ReadonlyArray<PriceTier>;
  readonly grades: ReadonlyArray<PriceGrade>;
  readonly adders: ReadonlyArray<PriceAdder>;
  readonly surcharges: PriceBook["body"]["surcharges"];
  readonly sizeAdders: PriceBook["body"]["sizeAdders"];
  readonly setup: PriceBook["body"]["setup"];
  readonly linerInGrades: boolean;
  readonly freeScores: number | null;
  readonly insertCharge: { readonly pct: number; readonly min: number } | null;
}

const arr = <T>(v: ReadonlyArray<T> | undefined | null): ReadonlyArray<T> =>
  Array.isArray(v) ? v : [];

/** The insert charge a book lists, in its currency; null when it has none. */
export const bookInsertCharge = (
  b: Pick<PriceBook, "body">,
): { readonly pct: number; readonly min: number } | null => {
  const c = b.body?.insertCharge;
  const pct = Math.max(0, Number(c?.pct) || 0);
  const min = Math.max(0, Number(c?.min) || 0);
  return pct > 0 || min > 0 ? { pct, min } : null;
};

const toBook = (b: PriceBook): Book => {
  const body = b.body ?? ({} as PriceBook["body"]);
  const grades = arr(body.grades);
  return {
    code: b.code,
    name: b.name,
    currency: b.currency === "USD" ? "USD" : "CAD",
    effective: b.effectiveDate ? String(b.effectiveDate) : "",
    active: b.active !== false,
    tiers: arr(body.tiers),
    grades,
    adders: arr(body.adders),
    surcharges: arr(body.surcharges),
    sizeAdders: arr(body.sizeAdders),
    setup: arr(body.setup),
    freeScores: isNum(body.extraScore) ? body.extraScore : null,
    insertCharge: bookInsertCharge(b),
    linerInGrades: body.linerInGrades ?? grades.some((g) => !g.quoted && g.liner === "white"),
  };
};

const gradeKeys = (g: PriceGrade): ReadonlyArray<string> => [g.key, ...arr(g.also)].filter(Boolean);

/** The number in an outside-liner listing: '35' → 35, '26K' → 26, 'K171' → 171. */
const tnum = (t: unknown) => {
  const m = String(t ?? "").match(/[A-Za-z]*(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) : null;
};

/** Does adder `a` apply to grade row `g` (wall, outside-liner weight, replaced liner)? */
const adderMatches = (a: PriceAdder, g: PriceGrade) => {
  if (a.wall && a.wall !== g.wall) return false;
  if (a.topMin != null || a.topMax != null) {
    const t = tnum(g.top);
    if (t == null) return false;
    if (a.topMin != null && t < Number(a.topMin)) return false;
    if (a.topMax != null && t > Number(a.topMax)) return false;
  }
  if (a.from) {
    const liners = String(g.combo ?? "")
      .replace(/^\*/, "")
      .split("-");
    if ((a.pos ?? "first") === "first") {
      if (liners[0] !== a.from) return false;
    } else if (!liners.includes(a.from)) return false;
  }
  return true;
};

const pickTier = (tiers: ReadonlyArray<PriceTier>, msf: number) => {
  if (!tiers.length) return { idx: -1, below: false, msf };
  let idx = 0;
  const m = Number(msf);
  if (isNum(m))
    tiers.forEach((t, i) => {
      if (m >= Number(t.minMsf || 0) - 1e-9) idx = i;
    });
  return {
    idx,
    below: isNum(m) && m > 0 && m < Number(tiers[0]!.minMsf || 0) - 1e-9,
    msf: m,
  };
};

/** Does `book` offer liner/upgrade `k` at all? */
const offers = (book: Book, k: string) => {
  if ((k === "white" || k === "coated") && book.grades.some((g) => g.quoted && g.liner === k))
    return true;
  if (k === "white")
    return book.linerInGrades
      ? book.grades.some((g) => g.liner === "white")
      : book.adders.some((a) => a.on === "white");
  if (k === "coated") return !book.linerInGrades && book.adders.some((a) => a.on === "coated");
  return book.adders.some((a) => a.on === k);
};

/**
 * The weight of the white liner a white adder makes: its `to` ('35W' → 35), else a weight in
 * its label ('White top #35', '56# white'); null when it says none.
 */
const whiteWeight = (a: PriceAdder): number | null => {
  if (a.to) return tnum(a.to);
  const m = a.label.match(/#\s*(\d+)|(\d+)\s*#/);
  return m ? Number(m[1] ?? m[2]) : null;
};

/** The white top weight a spec asks for (`whiteTo` '35W' → 35), or null. */
const whiteToWeight = (s: BoardSpec): number | null => (s.whiteTo ? tnum(s.whiteTo) : null);

/** A book's white adders for one white top weight (none where white is in the grades). */
const whiteAdders = (book: Book, weight: number) =>
  book.linerInGrades
    ? []
    : book.adders.filter((a) => a.on === "white" && whiteWeight(a) === weight);

/** Optional extras a book lists (the "More options" in the dropdown). */
const extrasOf = (book: Book) => book.adders.filter((a) => a.on === "extra" || a.on === "vinamyl");

/**
 * The rows that price `flute`. A book prices a grade by wall, so a row's price holds for every
 * flute of its wall: a flute no row lists is never refused. Only a book that lists the flute
 * on a row of its own (priced apart from the others) prices it from that row; otherwise rows
 * that name no flutes come before rows named for other flutes.
 */
const rowsForFlute = (rows: ReadonlyArray<PriceGrade>, flute: string | null | undefined) => {
  if (!flute) return rows;
  const named = rows.filter((g) => Array.isArray(g.flutes) && g.flutes.length);
  const listed = named.filter((g) => g.flutes!.includes(flute));
  if (listed.length) return listed;
  const unnamed = rows.filter((g) => !named.includes(g));
  return unnamed.length ? unnamed : rows;
};

/** Does adder `a` apply to `flute`? An adder with flutes applies only to those. */
const adderForFlute = (a: PriceAdder, flute: string | null | undefined) =>
  !Array.isArray(a.flutes) || !a.flutes.length || (!!flute && a.flutes.includes(flute));

/** Grade rows a book would price this spec from (resolve's filters, before tiers and adders). */
const rowsFor = (book: Book, s: BoardSpec) => {
  if (!s.grade) return [];
  const c = rowsForFlute(
    book.grades.filter((g) => g.wall === s.wall && gradeKeys(g).includes(s.grade)),
    s.flute,
  );
  // A quoted row is sold in its own liner only, whatever way the book lists liners.
  const quoted = c.filter((g) => g.quoted && (g.liner || "kraft") === s.liner);
  const listed = c.filter((g) => !g.quoted);
  if (book.linerInGrades) {
    if (s.liner === "coated") return quoted;
    const want = s.liner === "white" ? "white" : "kraft";
    return [...listed.filter((g) => (g.liner || "kraft") === want), ...quoted];
  }
  return [...listed.filter((g) => (g.liner || "kraft") === "kraft"), ...quoted];
};

const upAdders = (book: Book, k: string, v?: NonskidVariant | null) =>
  book.adders.filter((a) => a.on === k && (k !== "nonskid" || !v || !a.variant || a.variant === v));

// ---------------------------------------------------------------------------------------
// Pricing one grade row

interface ResolvedAdder {
  readonly id?: string;
  readonly label: string;
  readonly short: string;
  readonly perMSF: number;
  readonly size?: boolean;
}

type GradeEval =
  | { readonly ok: false; readonly reason: string; readonly g: PriceGrade }
  | {
      readonly ok: true;
      readonly g: PriceGrade;
      readonly used: number;
      readonly base: number;
      readonly adders: ReadonlyArray<ResolvedAdder>;
      readonly pct: number;
      readonly surcharges: ReadonlyArray<{ readonly label: string; readonly pct: number }>;
      readonly perMSF: number;
      readonly setup: number;
      readonly warnings: ReadonlyArray<string>;
      /** Liners asked to be upgraded that this row's price leaves out. */
      readonly unmet: number;
      readonly make?: BoardMake;
    };

const cheapest = (list: ReadonlyArray<PriceAdder>) =>
  list.reduce((x, y) => (Number(y.perMSF) < Number(x.perMSF) ? y : x));

/** A $/MSF adder with a price: $0 (or none) is a price the book does not give. */
const pricedPerMSF = (a: PriceAdder) =>
  a.unit !== "1000lf" && a.perMSF !== null && isNum(Number(a.perMSF)) && Number(a.perMSF) > 0;

/**
 * The option an upgrade takes: the cheapest priced $/MSF option, which the board's cost
 * includes. Only when the book has none, the cheapest per-1000-lineal-ft one (quoted
 * separately). A $0 $/MSF option is never chosen: it would leave the upgrade out of cost.
 */
const upgradeChoice = (opts: ReadonlyArray<PriceAdder>): PriceAdder | null => {
  const perMSF = opts.filter(pricedPerMSF);
  if (perMSF.length) return cheapest(perMSF);
  const lf = opts.filter((a) => a.unit === "1000lf");
  if (lf.length) {
    return lf.reduce((x, y) => (Number(y.per1000lf) < Number(x.per1000lf) ? y : x));
  }
  return null;
};

const evalGrade = (
  book: Book,
  g: PriceGrade,
  s: BoardSpec & { readonly extras: ReadonlyArray<string> },
  tp: { readonly idx: number },
): GradeEval => {
  const tiers = book.tiers;
  const warnings: Array<string> = [];
  let used = tp.idx;
  let base = g.prices ? g.prices[used] : null;
  if (!isPrice(base)) {
    let j = used - 1;
    while (j >= 0 && !isPrice(g.prices[j])) j--;
    if (j >= 0) {
      warnings.push(
        `No ${tiers[used]!.label} price listed for ${g.label} — using the ${tiers[j]!.label} price.`,
      );
      used = j;
      base = g.prices[j]!;
    } else {
      j = used + 1;
      while (j < tiers.length && !isPrice(g.prices[j])) j++;
      if (j < tiers.length) {
        warnings.push(
          `Lowest priced tier for ${g.label} is ${tiers[j]!.label} — using that price; confirm with the supplier.`,
        );
        used = j;
        base = g.prices[j]!;
      } else
        return {
          ok: false,
          g,
          reason: `Price on request — ${book.name} lists ${g.label} without a price.`,
        };
    }
  }
  const adders: Array<ResolvedAdder> = [];
  let setup = 0;
  /** The white (or coated) outside liner's weight, when an adder makes it and says so. */
  let outsideWeight: number | null = null;
  // outside liner as an adder
  if (s.liner !== "kraft" && !book.linerInGrades && !g.quoted) {
    let opts = book.adders.filter(
      (a) => a.on === s.liner && pricedPerMSF(a) && adderMatches(a, g) && adderForFlute(a, s.flute),
    );
    if (s.whiteTo) {
      const w = whiteToWeight(s);
      const o2 = opts.filter((a) => a.to === s.whiteTo || (w != null && whiteWeight(a) === w));
      if (o2.length) opts = o2;
    }
    if (!opts.length)
      return {
        ok: false,
        g,
        reason: `${book.name} lists no ${s.liner === "white" ? "white top" : "coated white top"} for ${g.label}${g.top ? ` (${g.top} outside liner)` : ""}.`,
      };
    const a = cheapest(opts);
    outsideWeight = whiteWeight(a);
    adders.push({
      id: a.id,
      label: a.label,
      short:
        s.liner === "white"
          ? whiteWeight(a) != null && s.whiteTo
            ? `${whiteWeight(a)}# white`
            : "white"
          : "coated white",
      perMSF: Number(a.perMSF),
    });
    if (a.setup) setup += Number(a.setup) || 0;
    if (a.star && a.note) warnings.push(`${a.label}: ${a.note}`);
  }
  // upgrades
  const chosen: Array<PriceAdder> = [];
  for (const u of BOARD_UPGRADES) {
    const v = s.upgrades[u.key];
    if (!v) continue;
    let opts = book.adders.filter(
      (a) => a.on === u.key && adderMatches(a, g) && adderForFlute(a, s.flute),
    );
    if (u.key === "nonskid") {
      const want = nonskidVariant(v);
      opts = opts.filter((a) => !a.variant || a.variant === want);
    }
    const what =
      u.key === "nonskid"
        ? `non-skid (${nonskidVariant(v)})`
        : u.label.toLowerCase().replace("(wra)", "(WRA)");
    if (!opts.length)
      return {
        ok: false,
        g,
        reason: `${book.name} doesn’t list ${what}${book.adders.some((a) => a.on === u.key) ? ` for ${g.label}` : ""}.`,
      };
    const pick = upgradeChoice(opts);
    if (pick === null)
      return {
        ok: false,
        g,
        reason: `Price on request — ${book.name} lists ${what} for ${g.label} without a price.`,
      };
    chosen.push(pick);
  }
  // requirements (wax needs Vinamyl adhesive)
  for (const a of chosen.slice()) {
    if (!a.requires || chosen.some((c) => c.on === a.requires)) continue;
    const listed = book.adders.filter((x) => x.on === a.requires);
    if (!listed.length) continue;
    // Picked as an upgrade is: a book may list it once per wall or grade.
    const req = upgradeChoice(
      listed.filter((x) => adderMatches(x, g) && adderForFlute(x, s.flute)),
    );
    if (req === null)
      return {
        ok: false,
        g,
        reason: `Price on request — ${a.label} requires ${listed[0]!.label}, which ${book.name} doesn’t price for ${g.label}.`,
      };
    chosen.push(req);
    warnings.push(`${a.label} requires ${req.label} — added.`);
  }
  for (const a of chosen.slice()) {
    if (!a.replaces) continue;
    const i = chosen.findIndex((c) => c.on === a.replaces);
    if (i >= 0) {
      warnings.push(`${a.label} replaces ${chosen[i]!.label}.`);
      chosen.splice(i, 1);
    }
  }
  // flute upcharges: on the book's own price for the flutes they name, never picked
  if (!g.quoted)
    for (const a of book.adders)
      if (a.on === "flute" && a.flutes?.length && adderForFlute(a, s.flute) && adderMatches(a, g))
        chosen.push(a);
  // extras picked by adder id
  let unmet = 0;
  const perLiner: Array<PriceAdder> = [];
  for (const id of s.extras) {
    const a = book.adders.find((x) => x.id === id);
    if (!a || chosen.includes(a)) continue;
    if (!adderMatches(a, g) || !adderForFlute(a, s.flute)) {
      warnings.push(`${a.label} doesn’t apply to ${g.label} — skipped.`);
      unmet += s.linerUpgrades?.[id]?.length ?? 0;
      continue;
    }
    chosen.push(a);
    if (isPerLiner(a)) perLiner.push(a);
  }
  // the liners each upgrade priced per liner goes on
  const uses: ReadonlyMap<PriceAdder, LinerUse> =
    perLiner.length > 0 ? assignLiners(s, g, perLiner) : new Map();
  for (const [a, use] of uses) {
    if (!use.short) continue;
    unmet += (use.asked?.length ?? use.count) - use.count;
    warnings.push(
      use.count === 0
        ? `${a.label}: this board has no liner left to upgrade — skipped.`
        : use.sides
          ? `${a.label}: only the ${linersText(use.sides, g.wall)} can be upgraded on this board, so it is priced on ${use.count === 1 ? "one liner" : `${use.count} liners`}.`
          : `${a.label}: this board has no liner left for it, and it is priced on one. Check it.`,
    );
  }
  for (const a of chosen) {
    if (a.unit === "1000lf") {
      // It runs the length of the sheet, so a sheet W inches wide takes 12,000 ÷ W ft an MSF.
      const lf = Number(a.per1000lf) || 0;
      const width = Number(s.sheetW);
      if (lf > 0 && isNum(width) && width > 0) {
        adders.push({
          id: a.id,
          label: `${a.label} (${boardMoney(lf, book.currency)} per 1000 lineal ft on a ${round3(width)}″ sheet)`,
          short: a.label,
          perMSF: (lf * 12) / width,
        });
      } else
        warnings.push(
          `${a.label}: ${boardMoney(lf, book.currency)} per 1000 lineal ft — add to the quote separately, or enter the sheet's size.`,
        );
      if (a.setup) setup += Number(a.setup) || 0;
      continue;
    }
    const use = uses.get(a);
    if (use?.count === 0) continue;
    const mult = use ? use.count : a.per === "medium" ? Number(g.mediums) || 1 : 1;
    // Its liners are named once somebody has said them: "…, both liners (2 × 2.50)".
    const onLiners =
      use?.asked && use.sides
        ? `${linerUpgradeName(a.label)}, ${linersText(use.sides, g.wall)}${mult > 1 ? ` (${mult} × ${n2(Number(a.perMSF) || 0)})` : ""}`
        : null;
    adders.push({
      id: a.id,
      label: onLiners ?? a.label + (!use && mult > 1 ? ` ×${mult}` : ""),
      short: onLiners ?? UPGRADE_BY_KEY.get(a.on)?.short ?? a.label,
      perMSF: (Number(a.perMSF) || 0) * mult,
    });
    if (a.setup) setup += Number(a.setup) || 0;
    if (a.star && a.note) warnings.push(`${a.label}: ${a.note}`);
  }
  // surcharges
  let pct = 0;
  const surcharges: Array<{ label: string; pct: number }> = [];
  // A quoted price is the whole price of that board: nothing book-wide goes on top.
  for (const sc of g.quoted ? [] : book.surcharges) {
    if (Array.isArray(sc.flutes) && sc.flutes.length && !sc.flutes.includes(s.flute ?? ""))
      continue;
    if (Array.isArray(sc.liners) && sc.liners.length && !sc.liners.includes(s.liner)) continue;
    pct += Number(sc.pct) || 0;
    surcharges.push({ label: sc.label, pct: sc.pct });
  }
  // small-sheet adders (only when the sheet size is known)
  const size: Array<{ label: string; perMSF: number }> = [];
  for (const z of g.quoted ? [] : book.sizeAdders) {
    const dimV = Number(z.dim === "width" ? s.sheetW : s.sheetL);
    if (isNum(dimV) && dimV > 0 && dimV < Number(z.under)) {
      const v = Number(z[g.wall]) || 0;
      if (v) size.push({ label: z.label, perMSF: v });
    }
  }
  const sub = base + adders.reduce((t, a) => t + a.perMSF, 0);
  const perMSF = sub * (1 + pct / 100) + size.reduce((t, a) => t + a.perMSF, 0);
  for (const z of size)
    adders.push({ label: z.label, short: z.label, perMSF: z.perMSF, size: true });
  // set-up charges by wall / tier
  for (const st of g.quoted ? [] : book.setup) {
    if (st.wall && st.wall !== g.wall) continue;
    if (Array.isArray(st.tiers) && st.tiers.length && !st.tiers.includes(tiers[tp.idx]?.key ?? ""))
      continue;
    setup += Number(st.amount) || 0;
  }
  if (g.note && (g.star || g.note.indexOf("confirm") >= 0)) warnings.push(`${g.label}: ${g.note}`);
  warnings.push(...gradeLimitWarnings(book.name, g, s.sheetW, s.sheetL, s.millScores));
  const scores = scoreLines(s.millScores);
  if (book.freeScores !== null && scores > book.freeScores)
    warnings.push(
      `${book.name}: the sheet has ${scores} scores and its price includes ${book.freeScores}. Check the charge for the rest: it is not in the price.`,
    );
  const medium = chosen.find((a) => a.on === "medium33");
  // A white grade row's own combination says its liner; an adder's has to be put on.
  const outside = s.liner !== "kraft" && !book.linerInGrades && !g.quoted ? s.liner : null;
  const make =
    uses.size > 0 || outside !== null || medium
      ? makeBoard(g, uses, {
          ...(outside ? { outside: { paper: outside, weight: outsideWeight } } : {}),
          ...(medium ? { medium: medium.to ?? "33M" } : {}),
        })
      : null;
  return {
    ok: true,
    g,
    used,
    base,
    adders,
    pct,
    surcharges,
    perMSF,
    setup,
    warnings,
    unmet,
    ...(make ? { make } : {}),
  };
};

const round3 = (n: number) => Math.round(n * 1000) / 1000;

/** Score lines on a sheet: one between each two parts. */
const scoreLines = (parts: ReadonlyArray<number> | undefined) =>
  Math.max(0, arr(parts).filter((p) => p > 0).length - 1);

/**
 * Warnings for a sheet outside the grade's smallest or largest deckle (sheet width) or chop
 * (sheet length), or with more or closer scores than it takes, in this book
 * (`PriceGrade.limits`). Only for what is known of the sheet; never a refusal.
 */

export const gradeLimitWarnings = (
  bookName: string,
  g: PriceGrade,
  sheetW: number | undefined,
  sheetL: number | undefined,
  millScores?: ReadonlyArray<number>,
): ReadonlyArray<string> => {
  const limits = g.limits;
  if (!limits) return [];
  const out: Array<string> = [];
  const w = Number(sheetW);
  const l = Number(sheetL);
  if (isNum(limits.minDeckle) && limits.minDeckle > 0 && isNum(w) && w > 0 && w < limits.minDeckle)
    out.push(
      `${bookName}: the ${g.label} sheet is ${round3(w)}″ wide, under its minimum width of ${round3(limits.minDeckle)}″.`,
    );
  if (isNum(limits.minChop) && limits.minChop > 0 && isNum(l) && l > 0 && l < limits.minChop)
    out.push(
      `${bookName}: the ${g.label} sheet is ${round3(l)}″ long, under its minimum length of ${round3(limits.minChop)}″.`,
    );
  if (isNum(limits.maxDeckle) && limits.maxDeckle > 0 && isNum(w) && w > limits.maxDeckle)
    out.push(
      `${bookName}: the ${g.label} sheet is ${round3(w)}″ wide, over its maximum width of ${round3(limits.maxDeckle)}″.`,
    );
  if (isNum(limits.maxChop) && limits.maxChop > 0 && isNum(l) && l > limits.maxChop)
    out.push(
      `${bookName}: the ${g.label} sheet is ${round3(l)}″ long, over its maximum length of ${round3(limits.maxChop)}″.`,
    );
  const parts = arr(millScores).filter((p) => p > 0);
  const lines = scoreLines(parts);
  if (isNum(limits.maxScores) && lines > limits.maxScores)
    out.push(
      `${bookName}: the ${g.label} sheet has ${lines} scores, over its maximum of ${limits.maxScores}.`,
    );
  // The gap between two score lines: the parts at either edge are not between two.
  const gaps = parts.slice(1, -1);
  const gap = gaps.length > 0 ? Math.min(...gaps) : null;
  if (isNum(limits.minScoreGap) && gap !== null && gap < limits.minScoreGap)
    out.push(
      `${bookName}: two scores on the ${g.label} sheet are ${round3(gap)}″ apart, under its minimum gap of ${round3(limits.minScoreGap)}″.`,
    );
  return out;
};

const gradeInfo = (g: PriceGrade): BoardGradeInfo => ({
  id: g.id,
  label: g.label,
  code: g.code ?? "",
  combo: g.combo ?? "",
  note: g.note ?? "",
});

/** "+ 10.00 white" uses the short wording, keeping a "×2" for per-medium adders. */
const shortAdder = (a: { readonly label: string; readonly short?: string }) => {
  let t = a.short || a.label || "";
  const m = String(a.label || "").match(/×(\d+)/);
  if (m && t.indexOf("×") < 0) t += ` ×${m[1]}`;
  return t;
};

/** "ZZBOARD 20–50 MSF: $100.00 + 10.00 white = $110.00/MSF" (+ "≈ $x CAD" for USD books). */
const priceLineText = (r: {
  readonly supplier: string;
  readonly tierLabel: string;
  readonly currency: "CAD" | "USD";
  readonly base: number;
  readonly adders: ReadonlyArray<ResolvedAdder>;
  readonly pct: number;
  readonly perMSF: number;
  readonly perMSFCAD: number;
}) => {
  let h = `${r.supplier} ${r.tierLabel}: ${boardMoney(r.base, r.currency)}`;
  for (const a of r.adders) h += ` + ${n2(a.perMSF)} ${shortAdder(a)}`;
  if (r.pct) h += ` + ${r.pct}%`;
  h += ` = ${boardMoney(r.perMSF, r.currency)}/MSF`;
  if (r.currency === "USD") h += ` ≈ ${boardMoney(r.perMSFCAD, "CAD")} CAD`;
  return h;
};

// ---------------------------------------------------------------------------------------
// The pricer

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/**
 * The supplier board of `spec` is bought from first for an order of `msf`, of those `sells` says
 * can make it; null when there is no rule for it.
 */
export type PreferSupplier = (
  spec: BoardSpec,
  msf: number,
  sells: (supplierCode: string) => boolean,
) => string | null;

export const makeBoardPricer = (
  books: ReadonlyArray<PriceBook>,
  settings: QuotingSettingsValue,
  /** "YYYY-MM-DD", for stale-list warnings. */
  today?: string,
  prefer?: PreferSupplier,
): BoardPricer => {
  const all = books.map(toBook);
  const active = all.filter((b) => b.active);
  const byCode = new Map(all.map((b) => [b.code, b]));
  const supplierOf = new Map(books.map((b) => [b.code, b.supplierCode]));
  const ageByCode = new Map(all.map((b) => [b.code, boardAgeDays(b.effective, today)]));
  const fxRate = Number(settings?.fxUSDCAD) > 0 ? Number(settings.fxUSDCAD) : 1.38;

  const label = (spec: BoardSpec) => {
    const s = normalizeBoardSpec(spec);
    const parts: Array<string> = [];
    let head =
      (s.flute && !isHexBoard(s) ? `${s.flute} flute ` : "") +
      (s.grade ? gradeLabel(s.grade) : "board");
    if (s.wall === "DW") head += " DW";
    parts.push(head);
    if (s.liner === "white") parts.push("white top");
    else if (s.liner === "coated") parts.push("coated white top");
    for (const u of BOARD_UPGRADES) {
      const v = s.upgrades[u.key];
      if (!v) continue;
      const nv = nonskidVariant(v);
      parts.push(
        u.key === "nonskid"
          ? `non-skid (${nv === "full" ? "full coverage" : `${nv} only`})`
          : u.short,
      );
    }
    if (s.extras.length) {
      const labels: Array<string> = [];
      for (const b of all)
        for (const a of b.adders) {
          if (!s.extras.includes(a.id)) continue;
          const sides = isPerLiner(a) ? s.linerUpgrades?.[a.id] : undefined;
          const text = sides
            ? `${linerUpgradeName(a.label)}, ${linersText(sides, s.wall)}`
            : a.label;
          if (!labels.includes(text)) labels.push(text);
        }
      parts.push(...labels);
    }
    return parts.join(" · ");
  };

  const failed = (
    s: BoardSpec,
    extra: Partial<Mutable<BoardResolution>>,
  ): Mutable<BoardResolution> => ({
    ok: false,
    bookCode: null,
    supplier: "",
    currency: "CAD",
    tier: null,
    basePerMSF: 0,
    adders: [],
    surchargePct: 0,
    perMSF: 0,
    perMSFCAD: 0,
    setupCharge: 0,
    setupChargeSupplier: 0,
    label: label(s),
    specLabel: label(s),
    warnings: [],
    reason: "",
    nextTier: null,
    grade: null,
    ...extra,
  });

  const resolveBook = (book: Book, spec: BoardSpec, msf: number): Mutable<BoardResolution> => {
    const s = normalizeBoardSpec(spec);
    const rate = book.currency === "USD" ? fxRate : 1;
    const r = failed(s, {
      bookCode: book.code,
      supplier: book.name,
      currency: book.currency,
      effectiveDate: book.effective,
      fx: rate,
    });
    if (!s.grade) return { ...r, reason: "Pick a board grade." };
    const gl = gradeLabel(s.grade);
    let cands = book.grades.filter((g) => g.wall === s.wall && gradeKeys(g).includes(s.grade));
    if (!cands.length)
      return {
        ...r,
        reason: `${book.name} doesn’t list ${gl}${s.wall === "DW" ? " double wall" : " single wall"}.`,
      };
    cands = rowsForFlute(cands, s.flute).slice();
    const quoted = cands.filter((g) => g.quoted && (g.liner || "kraft") === s.liner);
    cands = cands.filter((g) => !g.quoted);
    if (quoted.length) {
      cands = rowsFor(book, s).slice();
    } else if (book.linerInGrades) {
      if (s.liner === "coated") return { ...r, reason: `${book.name} lists no coated white.` };
      const want = s.liner === "white" ? "white" : "kraft";
      const f = cands.filter((g) => (g.liner || "kraft") === want);
      if (!f.length)
        return {
          ...r,
          reason:
            want === "white"
              ? `${book.name} has no white-top ${gl} listed.`
              : `${book.name} lists ${gl} in white only.`,
        };
      cands = f;
    } else cands = cands.filter((g) => (g.liner || "kraft") === "kraft");
    if (!cands.length) return { ...r, reason: `${book.name} doesn’t list ${gl}.` };
    const tp = pickTier(book.tiers, msf);
    if (tp.idx < 0) return { ...r, reason: `${book.name} has no price tiers.` };
    let best: Extract<GradeEval, { ok: true }> | null = null;
    let firstFail: Extract<GradeEval, { ok: false }> | null = null;
    for (const g of cands) {
      const ev = evalGrade(book, g, s, tp);
      if (!ev.ok) {
        if (!firstFail) firstFail = ev;
        continue;
      }
      // A row that has every liner asked to be upgraded comes before a cheaper one without it.
      if (best && ev.unmet !== best.unmet) {
        if (ev.unmet < best.unmet) best = ev;
        continue;
      }
      if (
        !best ||
        ev.perMSF < best.perMSF - 1e-9 ||
        (Math.abs(ev.perMSF - best.perMSF) <= 1e-9 && best.g.star && !ev.g.star)
      )
        best = ev;
    }
    if (!best)
      return {
        ...r,
        reason: firstFail ? firstFail.reason : "Not listed.",
        grade: firstFail ? gradeInfo(firstFail.g) : null,
      };
    const t = book.tiers[best.used]!;
    const tq = book.tiers[tp.idx];
    const perMSFCAD = best.perMSF * rate;
    const warnings: Array<string> = [];
    const below = tp.below && !best.g.quoted;
    if (below)
      warnings.push(
        `Order is ${n2(tp.msf)} MSF — below ${book.name}’s lowest tier (${book.tiers[0]!.label}); priced at that tier${best.setup ? ` plus ${boardMoney(best.setup, book.currency)} setup` : ""}.`,
      );
    if (tq?.note && tp.idx === best.used) warnings.push(`${tq.label}: ${tq.note}`);
    warnings.push(...best.warnings);
    const age = ageByCode.get(book.code) ?? null;
    if (age != null && age > BOARD_STALE_DAYS)
      warnings.push(
        `${book.name} prices are ${age} days old (effective ${book.effective}) — check for a newer list.`,
      );
    if (!book.effective) warnings.push(`${book.name} price list has no effective date.`);
    if (expired(best.g.goodUntil, today))
      warnings.push(
        `${book.name}’s price for ${best.g.label} was good until ${best.g.goodUntil} and has run out: check it with the supplier.`,
      );
    return {
      ...r,
      ok: true,
      reason: "",
      tier: { key: t.key, label: t.label, minMsf: t.minMsf, index: best.used },
      basePerMSF: best.base,
      adders: best.adders.map((a) => ({
        label: a.label,
        perMSF: a.perMSF,
        short: a.short,
        ...(a.id === undefined ? {} : { id: a.id }),
        ...(a.size ? { size: true } : {}),
      })),
      surchargePct: best.pct,
      surcharges: best.surcharges,
      perMSF: best.perMSF,
      perMSFCAD,
      setupChargeSupplier: best.setup,
      setupCharge: best.setup * rate,
      ...(s.insertCharge && book.insertCharge
        ? {
            insertCharge: {
              pct: book.insertCharge.pct,
              min: book.insertCharge.min * rate,
              minSupplier: book.insertCharge.min,
            },
          }
        : {}),
      grade: gradeInfo(best.g),
      ...(best.make ? { make: best.make } : {}),
      belowMin: below,
      warnings,
      label: priceLineText({
        supplier: book.name,
        tierLabel: t.label,
        currency: book.currency,
        base: best.base,
        adders: best.adders,
        pct: best.pct,
        perMSF: best.perMSF,
        perMSFCAD,
      }),
    };
  };

  const rankCAD = (r: BoardResolution, msf: number) => {
    const m = Number(msf);
    return isNum(m) && m > 0
      ? r.perMSFCAD + ((r.setupCharge || 0) + insertChargeOf(r, r.perMSFCAD * m)) / m
      : r.perMSFCAD;
  };

  const safeResolve = (b: Book, spec: BoardSpec, msf: number): Mutable<BoardResolution> => {
    try {
      return resolveBook(b, spec, msf);
    } catch (e) {
      return failed(normalizeBoardSpec(spec), {
        bookCode: b.code,
        supplier: b.name,
        currency: b.currency,
        reason: `Error: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };

  const compareAll = (spec: BoardSpec, msf: number): Array<Mutable<BoardResolution>> =>
    active
      .map((b) => safeResolve(b, spec, msf))
      .sort((a, b) =>
        a.ok === b.ok
          ? a.ok
            ? (a.belowMin ? 1 : 0) - (b.belowMin ? 1 : 0) || rankCAD(a, msf) - rankCAD(b, msf)
            : 0
          : a.ok
            ? -1
            : 1,
      );

  /** The book's next tier above `msf`, priced for the same board. */
  const withNextTier = (r: Mutable<BoardResolution>, spec: BoardSpec, msf: number) => {
    if (!r.ok || !r.bookCode) return r;
    const book = byCode.get(r.bookCode);
    const m = Number(msf);
    const next = book?.tiers.find((t) => Number(t.minMsf) > (isNum(m) ? m : 0) + 1e-9);
    if (!book || !next) return r;
    const at = safeResolve(book, spec, Number(next.minMsf));
    if (at.ok)
      r.nextTier = {
        key: next.key,
        label: next.label,
        minMsf: next.minMsf,
        index: book.tiers.indexOf(next),
        perMSFCAD: at.perMSFCAD,
      };
    return r;
  };

  /** The price typed on the quote for a board the books don't list: everything included. */
  const resolveCustom = (s: BoardSpec, c: CustomBoard): BoardResolution => {
    const currency = c.currency ?? "CAD";
    const rate = currency === "USD" ? fxRate : 1;
    const perMSFCAD = c.perMSF * rate;
    const supplier = c.supplierName.trim();
    const source = c.stockPartNo ? `${STOCK_COST_TEXT} (${c.stockPartNo})` : CUSTOM_BOARD_TEXT;
    return {
      ...failed(s, {}),
      ok: true,
      supplier,
      currency,
      fx: rate,
      basePerMSF: c.perMSF,
      perMSF: c.perMSF,
      perMSFCAD,
      custom: true,
      ...(c.stockPartNo ? { stockPartNo: c.stockPartNo } : {}),
      label: `${supplier ? `${supplier}, ` : ""}${source}: ${boardMoney(c.perMSF, currency)}/MSF${
        currency === "USD" ? ` ≈ ${boardMoney(perMSFCAD, "CAD")} CAD` : ""
      }`,
      warnings: expired(c.goodUntil, today)
        ? [
            `The price typed for ${label(s)} was good until ${c.goodUntil} and has run out: check it with ${supplier || "the supplier"}.`,
          ]
        : [],
    };
  };

  const resolve = (spec: BoardSpec, msf: number): BoardResolution => {
    const s = normalizeBoardSpec(spec);
    if (s.custom) return resolveCustom(s, s.custom);
    const r = resolveListed(s, msf);
    return !r.ok && isHexBoard(s) ? { ...r, reason: HEX_UNPRICED } : r;
  };

  /**
   * Why each book can't price it, in a sentence a reason: books that lack the same thing are
   * counted, not named, so the message doesn't grow with every supplier on file (Board prices
   * names each).
   */
  const missingReasons = (list: ReadonlyArray<BoardResolution>): string => {
    const lacking = new Map<string, Array<string>>();
    for (const { supplier, reason } of list) {
      if (!reason) continue;
      const named = `${supplier} doesn’t list `;
      const what = reason.startsWith(named) ? reason.slice(named.length) : reason;
      lacking.set(what, [...(lacking.get(what) ?? []), reason]);
    }
    return [...lacking]
      .map(([what, reasons]) =>
        reasons.length > 1 && what !== reasons[0]
          ? `${reasons.length} price books don’t list ${what}`
          : reasons[0],
      )
      .join(" ");
  };

  const resolveListed = (
    s: ReturnType<typeof normalizeBoardSpec>,
    msf: number,
  ): BoardResolution => {
    if (s.supplier !== "auto") {
      const b = byCode.get(s.supplier);
      if (b) {
        const r = safeResolve(b, s, msf);
        if (!b.active) r.warnings = [`${b.name} price list is inactive.`, ...r.warnings];
        return withNextTier(r, s, msf);
      }
      const ok = compareAll(s, msf).filter((x) => x.ok);
      if (ok.length) {
        const r = ok[0]!;
        r.warnings = [
          `The chosen supplier price list is missing — using the cheapest (${r.supplier}).`,
          ...r.warnings,
        ];
        r.auto = true;
        return withNextTier(r, { ...s, supplier: r.bookCode ?? "auto" }, msf);
      }
      return failed(s, { reason: "Supplier price list not found." });
    }
    if (!active.length) return failed(s, { reason: "No board price books." });
    const list = compareAll(s, msf);
    const ok = list.filter((x) => x.ok);
    if (ok.length) {
      const cheapest = ok[0]!;
      const from = (code: string) =>
        ok.find((x) => x.bookCode !== null && supplierOf.get(x.bookCode) === code);
      const first = prefer?.(s, msf, (code) => from(code) !== undefined) ?? null;
      const r = (first === null ? undefined : from(first)) ?? cheapest;
      r.auto = true;
      r.candidates = ok.length;
      if (first !== null) {
        r.preferred = true;
        if (rankCAD(cheapest, msf) < rankCAD(r, msf) - 1e-9) {
          r.cheaper = { supplier: cheapest.supplier, perMSFCAD: cheapest.perMSFCAD };
        }
      }
      return withNextTier(r, { ...s, supplier: r.bookCode ?? "auto" }, msf);
    }
    const first = list[0];
    return {
      ...(first ?? failed(s, {})),
      ok: false,
      auto: true,
      bookCode: null,
      supplier: "",
      nextTier: null,
      reason: !s.grade
        ? "Pick a board grade."
        : `No supplier lists this board. ${missingReasons(list)}`,
    };
  };

  const gradesCache = new Map<string, ReadonlyArray<BoardGradeOption>>();
  const grades = (wall: Wall): ReadonlyArray<BoardGradeOption> => {
    const hit = gradesCache.get(wall ?? "");
    if (hit) return hit;
    const map = new Map<string, BoardGradeOption>();
    for (const b of active)
      for (const g of b.grades) {
        if (wall && g.wall !== wall) continue;
        for (const k of gradeKeys(g)) {
          const id = `${k}|${g.wall}`;
          if (!map.has(id)) map.set(id, { key: k, label: gradeLabel(k), wall: g.wall });
        }
      }
    const out = [...map.values()].sort(
      (a, b) =>
        (a.wall === b.wall ? 0 : a.wall === "SW" ? -1 : 1) || compareGradeKeys(a.key, b.key),
    );
    gradesCache.set(wall ?? "", out);
    return out;
  };

  const flutesCache = new Map<string, ReadonlyArray<string>>();
  const flutes = (wall: Wall): ReadonlyArray<string> => {
    const hit = flutesCache.get(wall ?? "");
    if (hit) return hit;
    const set = new Set<string>();
    for (const b of active)
      for (const g of b.grades)
        if ((!wall || g.wall === wall) && Array.isArray(g.flutes))
          for (const f of g.flutes) set.add(f);
    // A board always has a flute: with no book naming one, the wall's default.
    if (wall && !set.size) set.add(DEFAULT_BOARD_FLUTE[wall]);
    const out = [...set].sort((a, b) => fluteRank(a) - fluteRank(b) || a.localeCompare(b));
    flutesCache.set(wall ?? "", out);
    return out;
  };

  let upgradesCache: ReadonlyArray<BoardUpgradeOption> | null = null;
  const upgrades = (): ReadonlyArray<BoardUpgradeOption> => {
    if (upgradesCache) return upgradesCache;
    const out: Array<BoardUpgradeOption> = [];
    for (const u of BOARD_UPGRADES) {
      const by = active.filter((b) => offers(b, u.key));
      if (!by.length) continue;
      out.push({
        key: u.key,
        label: u.label,
        kind: "upgrade",
        books: by.map((b) => b.code),
        ...(u.key === "nonskid" ? { variants: nonskidVariants(by) } : {}),
      });
    }
    for (const b of active)
      for (const a of extrasOf(b))
        out.push({ key: a.id, label: a.label, kind: "extra", books: [b.code] });
    upgradesCache = out;
    return out;
  };

  const priceTiers = (spec: BoardSpec, bookCode: string) => {
    const book = byCode.get(bookCode);
    if (!book) return [];
    const s = normalizeBoardSpec(spec);
    return book.tiers.map((t, index) => ({
      tier: { key: t.key, label: t.label, minMsf: Number(t.minMsf) || 0, index },
      res: safeResolve(book, s, Number(t.minMsf) || 0) as BoardResolution,
    }));
  };

  return { books, resolve, compare: compareAll, priceTiers, label, grades, flutes, upgrades };
};

// ---------------------------------------------------------------------------------------
// The picker's upgrade dropdown and chips (rl-erp round 9), shared so the screen stays thin

const nonskidVariants = (books: ReadonlyArray<Book>): ReadonlyArray<NonskidVariant> => {
  const set = new Set<NonskidVariant>();
  for (const b of books)
    for (const a of b.adders) {
      if (a.on !== "nonskid") continue;
      const v = nonskidVariant(a.variant);
      if (a.variant && v) set.add(v);
      else for (const n of NONSKID_VARIANTS) set.add(n.value);
    }
  return NONSKID_VARIANTS.map((n) => n.value).filter((v) => set.has(v));
};

type PriceOf =
  | { readonly na: true }
  | { readonly na?: false; readonly a: PriceAdder; readonly text: string };

/** Cheapest adder of `list` for the grade rows; `na` = not for this grade; null = none listed. */
const priceOf = (
  book: Book,
  list: ReadonlyArray<PriceAdder>,
  rows: ReadonlyArray<PriceGrade>,
): PriceOf | null => {
  if (!list.length) return null;
  const ok = rows.length ? list.filter((a) => rows.some((g) => adderMatches(a, g))) : list;
  if (!ok.length) return { na: true };
  const lf = ok.filter(
    (a) => a.unit === "1000lf" && isNum(Number(a.per1000lf)) && a.per1000lf != null,
  );
  if (lf.length) {
    const a = lf.reduce((x, y) => (Number(y.per1000lf) < Number(x.per1000lf) ? y : x));
    return { a, text: `+${boardMoney(Number(a.per1000lf), book.currency)}/1000 ft` };
  }
  let best: number | null = null;
  let ba: PriceAdder | null = null;
  let med = false;
  for (const a of ok) {
    if (a.perMSF == null || !isNum(Number(a.perMSF))) continue;
    const base = Number(a.perMSF);
    const rs = rows.filter((g) => adderMatches(a, g));
    if (a.per === "medium" && rs.length)
      for (const g of rs) {
        const v = base * (Number(g.mediums) || 1);
        if (best == null || v < best) {
          best = v;
          ba = a;
          med = false;
        }
      }
    else if (best == null || base < best) {
      best = base;
      ba = a;
      med = a.per === "medium";
    }
  }
  if (best == null || !ba) return { a: ok[0]!, text: "price on request" };
  // The label says "per liner" itself unless only the book's `per` does.
  const each =
    isPerLiner(ba) && linerUpgradeName(ba.label) === ba.label ? "/MSF per liner" : "/MSF";
  return { a: ba, text: `+${boardMoney(best, book.currency)}${med ? "/medium" : each}` };
};

/** An entry of the "Add an upgrade" dropdown. */
export interface UpgradeMenuOption {
  /** An upgrade, a book's extra, or a white top of one weight (`whiteTo`). */
  readonly kind: "up" | "ex" | "white";
  /** Upgrade key (kind 'up'). */
  readonly k?: UpgradeKey;
  /** Non-skid coverage. */
  readonly v?: NonskidVariant;
  /** Book code that lists it (supplier-only extras). */
  readonly book?: string;
  /** Adder id (kind 'ex'). */
  readonly id?: string;
  /** The `whiteTo` it sets, e.g. '35W' (kind 'white'). */
  readonly to?: string;
  readonly text: string;
}
export interface UpgradeMenuGroup {
  readonly label: string;
  readonly options: ReadonlyArray<UpgradeMenuOption>;
  /** Picking one sets the supplier to that book. */
  readonly supplierOnly?: boolean;
  /** The common upgrades (`COMMON_BOARD_UPGRADES`), shown first and in bold. */
  readonly common?: boolean;
}

/** A chosen upgrade or extra, as a chip. */
export interface UpgradeChip {
  /** 'up:<key>', 'ex:<adder id>', or 'white' (a white top of one weight, `whiteTo`). */
  readonly key: string;
  readonly label: string;
  /** "+$5.00/MSF", or "" when unknown. */
  readonly price: string;
  /** "not at ZZBOARD", ... */
  readonly warn: string;
  /** Non-skid coverage, for its select. */
  readonly nonskid: NonskidVariant | null;
  /** Which liners an upgrade priced per liner goes on; only those chips have it. */
  readonly liners?: {
    /** The choice the board has (`LinerChoice.value`). */
    readonly value: string;
    /** What it can be put on; one entry when there is nothing to choose. */
    readonly choices: ReadonlyArray<LinerChoice>;
  };
}

/** Liners an upgrade can go on: `value` is the sides joined by "+", "" for one, side not said. */
export interface LinerChoice {
  readonly value: string;
  readonly label: string;
}

const pickerBooks = (pricer: BoardPricer) => {
  const all = pricer.books.map(toBook);
  return { all, active: all.filter((b) => b.active) };
};

/** Every upgrade the books offer that the spec doesn't have yet, grouped for the dropdown. */
export const boardUpgradeMenu = (
  pricer: BoardPricer,
  spec: BoardSpec,
): ReadonlyArray<UpgradeMenuGroup> => {
  const s = normalizeBoardSpec(spec);
  const { all, active } = pickerBooks(pricer);
  const sel = s.supplier !== "auto" ? (all.find((b) => b.code === s.supplier) ?? null) : null;
  const rowsMap = new Map(all.map((b) => [b.code, rowsFor(b, s)]));
  const rowsOf = (b: Book) => rowsMap.get(b.code) ?? [];
  const ex = s.extras;
  const groups: Array<UpgradeMenuGroup> = [];
  const nsOpt = (b: Book, v: NonskidVariant) => priceOf(b, upAdders(b, "nonskid", v), rowsOf(b));
  const nsText = (v: NonskidVariant) => NONSKID_VARIANTS.find((n) => n.value === v)?.text ?? v;
  /** A white top of `w` priced at `b` for the board, or null when `b` has none for it. */
  const whiteAt = (b: Book, w: number) => {
    const p = priceOf(b, whiteAdders(b, w), rowsOf(b));
    return p && !p.na ? p : null;
  };
  const hasWhite = (w: number) => s.liner === "white" && whiteToWeight(s) === w;
  /**
   * The common upgrades first (`COMMON_BOARD_UPGRADES`, in its order): the common upgrade keys
   * taken out of `upgrades`, and each white top weight `white` prices; the rest of `upgrades`
   * stays for its usual group.
   */
  const splitCommon = (
    upgrades: ReadonlyArray<UpgradeMenuOption>,
    white: (w: number) => string | null,
  ) => {
    const common: Array<UpgradeMenuOption> = [];
    for (const c of COMMON_BOARD_UPGRADES) {
      if ("upgrade" in c) {
        common.push(...upgrades.filter((o) => o.kind === "up" && o.k === c.upgrade));
        continue;
      }
      if (hasWhite(c.whiteTop)) continue;
      const price = white(c.whiteTop);
      if (price)
        common.push({
          kind: "white",
          to: `${c.whiteTop}W`,
          text: `${whiteTopLabel(c.whiteTop)} — ${price}`,
        });
    }
    if (common.length) groups.push({ label: COMMON_UPGRADES_LABEL, options: common, common: true });
    return upgrades.filter((o) => !common.includes(o));
  };
  if (sel) {
    const rows = rowsOf(sel);
    const std: Array<UpgradeMenuOption> = [];
    const more: Array<UpgradeMenuOption> = [];
    for (const u of BOARD_UPGRADES) {
      if (s.upgrades[u.key] || !offers(sel, u.key)) continue;
      if (u.key === "nonskid")
        for (const v of nonskidVariants([sel])) {
          const p = nsOpt(sel, v);
          if (!p || p.na) continue;
          std.push({
            kind: "up",
            k: u.key,
            v,
            text: `${(p.a.variant === v && p.a.label) || `${u.label}, ${nsText(v)}`} — ${p.text}`,
          });
        }
      else {
        const p = priceOf(sel, upAdders(sel, u.key), rows);
        if (!p || p.na) continue;
        std.push({ kind: "up", k: u.key, text: `${p.a.label || u.label} — ${p.text}` });
      }
    }
    for (const a of extrasOf(sel)) {
      if (ex.includes(a.id)) continue;
      const p = priceOf(sel, [a], rows);
      if (!p || p.na) continue;
      more.push({ kind: "ex", book: sel.code, id: a.id, text: `${a.label} — ${p.text}` });
    }
    const rest = splitCommon(std, (w) => whiteAt(sel, w)?.text ?? null);
    if (rest.length) groups.push({ label: `${sel.name} upgrades`, options: rest });
    if (more.length) groups.push({ label: `More ${sel.name} options`, options: more });
    return groups;
  }
  const any: Array<UpgradeMenuOption> = [];
  const priced = (k: string, v?: NonskidVariant) =>
    active
      .filter((b) => offers(b, k))
      .map((b) => {
        const p = k === "nonskid" && v ? nsOpt(b, v) : priceOf(b, upAdders(b, k), rowsOf(b));
        return p && !p.na ? `${b.name} ${p.text}` : null;
      })
      .filter(Boolean)
      .join(" · ") || "not listed for this grade";
  for (const u of BOARD_UPGRADES) {
    if (s.upgrades[u.key] || !active.some((b) => offers(b, u.key))) continue;
    if (u.key === "nonskid")
      for (const v of nonskidVariants(active.filter((b) => offers(b, u.key))))
        any.push({
          kind: "up",
          k: u.key,
          v,
          text: `${u.label}, ${nsText(v)} — ${priced(u.key, v)}`,
        });
    else any.push({ kind: "up", k: u.key, text: `${u.label} — ${priced(u.key)}` });
  }
  const rest = splitCommon(
    any,
    (w) =>
      active
        .map((b) => {
          const p = whiteAt(b, w);
          return p ? `${b.name} ${p.text}` : null;
        })
        .filter(Boolean)
        .join(" · ") || null,
  );
  if (rest.length) groups.push({ label: "Any supplier", options: rest });
  for (const b of active) {
    const rows = rowsOf(b);
    const opts: Array<UpgradeMenuOption> = [];
    for (const a of extrasOf(b)) {
      if (ex.includes(a.id)) continue;
      const p = priceOf(b, [a], rows);
      if (!p || p.na) continue;
      opts.push({ kind: "ex", book: b.code, id: a.id, text: `${a.label} — ${p.text}` });
    }
    if (opts.length) groups.push({ label: `${b.name} only`, options: opts, supplierOnly: true });
  }
  return groups;
};

// Upgrades priced per liner: which liners (liner-upgrades.ts)

type FullSpec = ReturnType<typeof normalizeBoardSpec>;

/** Where every per-liner upgrade of `s` goes on grade row `g`. */
const linerUsesOn = (book: Book, g: PriceGrade, s: FullSpec) =>
  assignLiners(
    s,
    g,
    s.extras.flatMap((id) =>
      book.adders.filter(
        (a) => a.id === id && isPerLiner(a) && adderMatches(a, g) && adderForFlute(a, s.flute),
      ),
    ),
  );

/** Where upgrade `a` goes on the row that gives it the most of what it asks; null = on no row. */
const linerUseOf = (book: Book, a: PriceAdder, s: FullSpec): LinerUse | null => {
  let best: LinerUse | null = null;
  for (const g of rowsFor(book, s)) {
    const use = linerUsesOn(book, g, s).get(a);
    if (!use) continue;
    if (!best || (best.short && !use.short) || (best.short && use.count > best.count)) best = use;
  }
  return best;
};

/** `s` with extra `id` on these liners; none = one liner, the side not said. */
const onLiners = <S extends BoardSpec>(s: S, id: string, sides: ReadonlyArray<LinerSide>): S => {
  const { linerUpgrades, ...rest } = s;
  const { [id]: _was, ...others } = linerUpgrades ?? {};
  const next = sides.length > 0 ? { ...others, [id]: sides } : others;
  return {
    ...rest,
    ...(Object.keys(next).length > 0 ? { linerUpgrades: next } : {}),
  } as unknown as S;
};

/** The board with one of the chip's choices (`LinerChoice.value`) taken for extra `id`. */
export const withLinerChoice = <S extends BoardSpec>(spec: S, id: string, value: string): S =>
  onLiners(
    spec,
    id,
    wallLiners("DW").filter((x) => value.split("+").includes(x)),
  );

/** What `a` can be put on, given the grade, the outside liner and the other upgrades. */
const linerChoices = (book: Book, a: PriceAdder, s: FullSpec): UpgradeChip["liners"] => {
  const rows = rowsFor(book, s);
  const short = (uses: ReadonlyMap<PriceAdder, LinerUse>) =>
    [...uses].filter(([x, use]) => x !== a && use.short).length;
  const others: FullSpec = { ...s, extras: s.extras.filter((x) => x !== a.id) };
  const fits = (sides: ReadonlyArray<LinerSide>) => {
    const trial = onLiners(s, a.id, sides);
    return rows.some((g) => {
      const uses = linerUsesOn(book, g, trial);
      const use = uses.get(a);
      // It gets every liner, and takes none from an upgrade that has it.
      return use !== undefined && !use.short && short(uses) <= short(linerUsesOn(book, g, others));
    });
  };
  const [x, y, z] = wallLiners(s.wall);
  const sets: ReadonlyArray<ReadonlyArray<LinerSide>> = z
    ? [[x!], [y!], [z], [x!, y!], [x!, z], [y!, z], [x!, y!, z]]
    : [[x!], [y!], [x!, y!]];
  const able = sets.filter(fits);
  const asked = s.linerUpgrades?.[a.id] ?? [];
  const value = asked.join("+");
  const capital = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  const choice = (sides: ReadonlyArray<LinerSide>): LinerChoice => ({
    value: sides.join("+"),
    label: capital(linersText(sides, s.wall)),
  });
  // One liner it can go on: nothing to choose, and no need to say so on the board.
  if (able.length === 1 && (value === "" || value === able[0]![0]))
    return { value, choices: [{ ...choice(able[0]!), value }] };
  const choices = [{ value: "", label: "One liner" }, ...able.map(choice)];
  return {
    value,
    choices: choices.some((c) => c.value === value) ? choices : [...choices, choice(asked)],
  };
};

/**
 * A board just changed from `before` to `next`, with its per-liner upgrades brought down to the
 * liners it still has (a white outside liner leaves one kraft liner of two), and what that
 * changed, for the screen to say. An upgrade that didn't fit `before` either is left as it is:
 * its price line warns about it.
 */
export const fitLinerUpgrades = <S extends BoardSpec>(
  pricer: BoardPricer,
  before: BoardSpec,
  next: S,
): { readonly spec: S; readonly changes: ReadonlyArray<string> } => {
  if (!next.extras?.length || next.custom) return { spec: next, changes: [] };
  const was = normalizeBoardSpec(before);
  const { all, active } = pickerBooks(pricer);
  const changes: Array<string> = [];
  let spec = next;
  for (const id of next.extras) {
    if (!was.extras.includes(id)) continue;
    const s = normalizeBoardSpec(spec);
    const lists = (b: Book) => b.adders.some((a) => a.id === id && isPerLiner(a));
    const book =
      s.supplier === "auto" ? active.find(lists) : all.find((b) => b.code === s.supplier);
    const a = book?.adders.find((x) => x.id === id && isPerLiner(x));
    if (!book || !a) continue;
    const old = linerUseOf(book, a, was);
    if (!old || old.short) continue;
    const use = linerUseOf(book, a, s);
    if (use && !use.short) continue;
    if (use?.sides && use.count > 0) {
      spec = onLiners(spec, id, use.sides);
      changes.push(`${a.label} is now on the ${linersText(use.sides, s.wall)} only.`);
    } else {
      spec = { ...onLiners(spec, id, []), extras: spec.extras!.filter((x) => x !== id) };
      changes.push(`${a.label} was taken off: this board has no liner for it.`);
    }
  }
  return { spec, changes };
};

/** "Acme lists no more upgrades" etc., for an empty dropdown. */
export const boardUpgradeMenuEmpty = (pricer: BoardPricer, spec: BoardSpec) => {
  const s = normalizeBoardSpec(spec);
  const sel = s.supplier !== "auto" ? pricer.books.find((b) => b.code === s.supplier) : undefined;
  if (!sel) return "No upgrades listed";
  const b = toBook(sel);
  return `${b.name}${BOARD_UPGRADES.some((u) => offers(b, u.key)) || extrasOf(b).length ? " lists no more upgrades" : " lists no upgrades"}`;
};

/** One chip per chosen upgrade / extra, priced at the shown supplier. */
export const boardUpgradeChips = (
  pricer: BoardPricer,
  spec: BoardSpec,
  r: BoardResolution | null,
): ReadonlyArray<UpgradeChip> => {
  const s = normalizeBoardSpec(spec);
  const { all, active } = pickerBooks(pricer);
  const sel = s.supplier !== "auto" ? (all.find((b) => b.code === s.supplier) ?? null) : null;
  const eff =
    sel ?? (r?.ok && r.bookCode ? (all.find((b) => b.code === r.bookCode) ?? null) : null);
  const exact = (list: ReadonlyArray<PriceAdder>) => {
    if (!eff || !r?.ok || r.bookCode !== eff.code) return "";
    const ids = new Set(list.map((a) => a.id));
    const hit = r.adders.filter((x) => x.id !== undefined && ids.has(x.id));
    return hit.length
      ? `+${boardMoney(
          hit.reduce((t, x) => t + (Number(x.perMSF) || 0), 0),
          r.currency,
        )}/MSF`
      : "";
  };
  const out: Array<UpgradeChip> = [];
  const w = s.liner === "white" ? whiteToWeight(s) : null;
  if (w != null) {
    // A white top of one weight: the Liner choice says white, the chip says which.
    let price = "";
    let warn = "";
    // A book with white in its grades prices the white grade row and lists no weights here.
    if (eff && !eff.linerInGrades) {
      const list = whiteAdders(eff, w);
      const p = priceOf(eff, list, rowsFor(eff, s));
      if (!p) warn = `not at ${eff.name}`;
      else if (p.na) warn = `not for this grade at ${eff.name}`;
      else price = exact(list) || p.text;
    }
    out.push({ key: "white", label: whiteTopLabel(w), price, warn, nonskid: null });
  }
  for (const u of BOARD_UPGRADES) {
    const v = s.upgrades[u.key];
    if (!v) continue;
    const nv = u.key === "nonskid" ? nonskidVariant(v) : null;
    let label = u.label;
    let price = "";
    let warn = "";
    if (sel && !offers(sel, u.key)) warn = `not at ${sel.name}`;
    else if (eff) {
      const list = upAdders(eff, u.key, nv);
      const p = priceOf(eff, list, rowsFor(eff, s));
      if (p?.na) {
        if (sel) warn = `not for this grade at ${sel.name}`;
      } else if (p) {
        price = exact(list) || p.text;
        if (sel && u.key !== "nonskid" && p.a.label) label = p.a.label;
      } else if (sel) warn = `not at ${sel.name}`;
    }
    out.push({
      key: `up:${u.key}`,
      label,
      price,
      warn,
      nonskid: u.key === "nonskid" ? (nv ?? "full") : null,
    });
  }
  for (const id of s.extras) {
    const owner = eff?.adders.some((a) => a.id === id)
      ? eff
      : (active.find((b) => b.adders.some((a) => a.id === id)) ??
        all.find((b) => b.adders.some((a) => a.id === id)));
    const a = owner?.adders.find((x) => x.id === id);
    let price = "";
    let warn = "";
    let liners: UpgradeChip["liners"];
    if (!owner || !a) warn = "not in any price list";
    else if (eff && owner !== eff) warn = `not at ${eff.name}`;
    else if (eff) {
      const p = priceOf(eff, [a], rowsFor(eff, s));
      if (p?.na) warn = "not for this grade";
      else if (p) {
        price = exact([a]) || p.text;
        if (isPerLiner(a)) {
          liners = linerChoices(eff, a, s);
          if (linerUseOf(eff, a, s)?.count === 0) warn = "no liner left to upgrade";
        }
      }
    }
    out.push({
      key: `ex:${id}`,
      label: a ? a.label : id,
      price,
      warn,
      nonskid: null,
      ...(liners ? { liners } : {}),
    });
  }
  return out;
};

/** Liners and upgrades a book offers, for the picker's disabled states. */
export const boardBookOffers = (book: PriceBook, k: string) => offers(toBook(book), k);

/** Extra adder ids a book lists. */
export const boardBookExtras = (book: PriceBook): ReadonlyArray<string> =>
  extrasOf(toBook(book)).map((a) => a.id);

/** Grade keys (with `also`) a book lists for a wall. */
export const boardBookGradeKeys = (book: PriceBook, wall: Wall): ReadonlySet<string> =>
  new Set(
    arr(book.body?.grades)
      .filter((g) => g.wall === wall)
      .flatMap(gradeKeys),
  );

/** The default spec for new quotes. */
export const defaultBoardSpec = (wall: Wall = "SW"): BoardSpec => ({
  wall,
  flute: DEFAULT_BOARD_FLUTE[wall],
  grade: wall === "SW" ? "ECT32" : "ECT48",
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
});
