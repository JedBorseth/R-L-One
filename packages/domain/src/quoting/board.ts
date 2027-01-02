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
import { isRecord, listIf, round3 } from "./common.ts";
import {
  assignLiners,
  type BoardMake,
  isPerLiner,
  type LinerUse,
  linersText,
  linerUpgradeName,
  linerUpgradesPart,
  linerUpgradeText,
  makeBoard,
  wallLiners,
} from "./liner-upgrades.ts";

/**
 * Board pricing from the supplier price books (docs/quoting.md, "Board").
 *
 *   per MSF = (base + liner adder + upgrade/extra adders) × (1 + surcharge %) + size adders
 *   CAD     = per MSF × settings.fxUSDCAD for USD books
 *
 * `supplier: "auto"` prices every active book and takes the cheapest in CAD (set-up spread
 * over the order's MSF), preferring books whose lowest tier the order reaches. A preferred
 * supplier for the board (Setup > Board grades, `PreferSupplier`) goes before the cheapest while
 * its book can make it, as purchasing proposes it. Pure: no I/O, no clock.
 *
 * A board typed on the quote (`BoardSpec.custom`) has its typed price: `resolve` reads no book,
 * while `compare` and `priceTiers` still say what the books would charge for that grade. Hex is
 * in no price book, so it carries the cost of the stock sheet it is cut from the same way
 * (`CustomBoard.stockPartNo`; docs/quoting.md, "Hex board").
 */

export interface BoardTier {
  readonly key: string;
  readonly label: string;
  /** Inclusive MSF where the tier starts. */
  readonly minMsf: number;
  /** Position in the book's tiers. */
  readonly index?: number;
}

/** A supplier's insert charge: `pct` % of the order's board, at least a minimum an order. */
interface BoardInsertCharge {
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
interface BoardGradeInfo {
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
  readonly perMSFCAD: number;
  /** Per-order set-up charges, CAD. */
  readonly setupCharge: number;
  /** When the board asks for it (`BoardSpec.insertCharge`) and the book has one. */
  readonly insertCharge?: BoardInsertCharge;
  /** "ZZBOARD 20–50 MSF: $100.00 + 10.00 white = $110.00/MSF" (when ok; else the spec label). */
  readonly label: string;
  readonly warnings: ReadonlyArray<string>;
  /** Why it could not be priced (when !ok). */
  readonly reason?: string;
  /**
   * The book's next tier above the order's MSF, priced for the same board. It is the next tier
   * whatever its price: compare `perMSFCAD` to see whether it is cheaper.
   */
  readonly nextTier: (BoardTier & { readonly perMSFCAD: number }) | null;

  // Optional so hand-built resolutions in tests stay valid.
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
  /** Picked by Auto, or the chosen book was missing. */
  readonly auto?: boolean;
  /** Books that could make it, when Auto picked. */
  readonly candidates?: number;
  /** Auto took the preferred supplier (Setup > Board grades), not the cheapest. */
  readonly preferred?: boolean;
  /** The book that would charge less than the preferred supplier's. */
  readonly cheaper?: { readonly supplier: string; readonly perMSFCAD: number };
  /** The order is below the book's lowest tier (priced at that tier). */
  readonly belowMin?: boolean;
  /** Priced from the quote's own typed board (`BoardSpec.custom`), not from a book. */
  readonly custom?: boolean;
  /** Hex priced at what this stock sheet cost (`CustomBoard.stockPartNo`). */
  readonly stockPartNo?: string;
}

interface BoardGradeOption {
  readonly key: string;
  readonly label: string;
  readonly wall: Wall;
}

interface BoardUpgradeOption {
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
   * One book's every tier, each resolved for `spec` at the MSF where the tier starts. Empty for
   * an unknown book. Optional so hand-built pricers in tests stay valid.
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

type UpgradeKey =
  | "medium33"
  | "wra"
  | "waxMedium"
  | "waxLiner"
  | "waxOutside"
  | "nonskid"
  | "oilResist";

/** The upgrades a spec can tick (`BoardSpec.upgrades`), in menu order. */
const BOARD_UPGRADES: ReadonlyArray<{
  readonly key: UpgradeKey;
  readonly label: string;
  readonly short: string;
}> = [
  { key: "medium33", label: "33# medium", short: "33# medium" },
  { key: "wra", label: "Water-resistant adhesive (WRA)", short: "WRA" },
  { key: "waxMedium", label: "Wax medium", short: "wax medium" },
  { key: "waxLiner", label: "Wax inside liner", short: "wax inside liner" },
  { key: "waxOutside", label: "Wax outside liner", short: "wax outside liner" },
  { key: "nonskid", label: "Non-skid", short: "non-skid" },
  {
    key: "oilResist",
    label: "Oil/water-resistant coating",
    short: "oil/water-resistant coating",
  },
];
const UPGRADE_BY_KEY = new Map(BOARD_UPGRADES.map((u) => [u.key as string, u]));

/**
 * The upgrades the office picks most: the picker lists them first, in bold. A white top of a
 * weight (lb/MSF) sets the liner to white and `BoardSpec.whiteTo` to that weight ("35W").
 */
export const COMMON_BOARD_UPGRADES: ReadonlyArray<
  { readonly upgrade: UpgradeKey } | { readonly whiteTop: number }
> = [{ upgrade: "wra" }, { upgrade: "medium33" }, { whiteTop: 35 }, { whiteTop: 56 }];

const whiteTopLabel = (weight: number) => `${weight}# white top`;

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
const nonskidText = (v: NonskidVariant | null) =>
  NONSKID_VARIANTS.find((n) => n.value === v)?.text ?? `${v} only`;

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

const FLUTE_ORDER: ReadonlyArray<string> = ["A", "B", "C", "E", "F", "BC", "EB", "BE", "CC"];
export const DEFAULT_BOARD_GRADE: Readonly<Record<Wall, string>> = { SW: "ECT32", DW: "ECT48" };
/** The flute a new board, or a board changed to this wall, starts in. */
export const DEFAULT_BOARD_FLUTE: Readonly<Record<Wall, string>> = { SW: "C", DW: "BC" };

interface NamesFlutes {
  readonly flutes?: ReadonlyArray<string> | null | undefined;
}
type BookFlutes = Readonly<Record<"grades" | "adders" | "surcharges", ReadonlyArray<NamesFlutes>>>;
const flutesOf = (book: BookFlutes) =>
  [...book.grades, ...book.adders, ...book.surcharges].flatMap((row) => row.flutes ?? []);

/**
 * The flutes in `book` nobody knows: not a standard one, not in Setup > Flutes, and not in the
 * book as it was saved. Each flute a book names is a button on everyone's quotes, so a slip of
 * the keyboard must not become one.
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

/** The default spec for new quotes. */
export const defaultBoardSpec = (wall: Wall = "SW"): BoardSpec => ({
  wall,
  flute: DEFAULT_BOARD_FLUTE[wall],
  grade: DEFAULT_BOARD_GRADE[wall],
  liner: "kraft",
  upgrades: {},
  supplier: "auto",
});

/** The flute code hex (honeycomb) grades carry on the board list. */
export const HEX_FLUTE = "HC";

/** A hex board's thickness in inches from its grade key ("HEX0.625" → 0.625); null for other board. */
export const hexThickness = (grade: string | null | undefined): number | null =>
  Number(/^HEX(\d+(?:\.\d+)?)$/.exec(grade ?? "")?.[1] ?? 0) || null;

/** The grade key of hex this many inches thick: 1 → "HEX1". */
export const hexGradeKey = (thickness: number): string => `HEX${thickness}`;

export const isHexBoard = (board: Pick<BoardSpec, "grade">): boolean =>
  hexThickness(board.grade) !== null;

/** Hex board as a quote picks it, before it has a price. */
export const hexBoardSpec = (grade: string, liner: BoardLiner = "kraft"): BoardSpec => ({
  ...defaultBoardSpec(),
  flute: HEX_FLUTE,
  grade,
  liner,
});

const HEX_UNPRICED = "hex has no price list: choose the stock sheet it is cut from";

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
/** A grade's listed $/MSF: $0 is no price (a blank cell imported as 0), never free board. */
const isPrice = (v: unknown): v is number => isNum(v) && v > 0;
const isText = (v: unknown): v is string => typeof v === "string" && v !== "";

/** The first item with the least `of`. */
const least = <T>(list: ReadonlyArray<T>, of: (x: T) => number): T =>
  list.reduce((x, y) => (of(y) < of(x) ? y : x));

const money2Format = new Intl.NumberFormat("en-CA", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const n2 = (n: number) => money2Format.format(Number(n) || 0);

/** "$1,234.56" or "US$1,234.56". */
export const boardMoney = (n: number, currency: string = "CAD") => {
  const v = Number(n) || 0;
  return `${v < 0 ? "-" : ""}${currency === "USD" ? "US$" : "$"}${n2(Math.abs(v))}`;
};
/** `boardMoney`, with what US dollars come to at `fx` beside them: "US$61.50 ($84.87 CAD)". */
export const boardMoneyIn = (n: number, currency: string | undefined, fx: number | null) =>
  currency === "USD" && fx
    ? `${boardMoney(n, "USD")} (${boardMoney(n * fx, "CAD")} CAD)`
    : boardMoney(n, currency);

/** "ECT32" → "32 ECT", "200#" → "200# test", "HEX1" → '1" hex', "NT" → "Non-test". */
export const gradeLabel = (key: string | null | undefined): string => {
  const s = String(key ?? "");
  const hex = hexThickness(s);
  if (hex !== null) return `${inchesText(hex)}" hex`;
  if (s === "275#A") return "275# A (68/23/68)";
  if (s === "NT") return "Non-test";
  if (/^\d+#$/.test(s)) return `${s} test`;
  return s.replace(/^ECT(\d+)$/, "$1 ECT");
};

const gradeSort = (k: string): readonly [number, number] => {
  const ect = k.match(/^ECT(\d+)/);
  const mullen = k.match(/^(\d+)#/);
  return ect ? [0, Number(ect[1])] : mullen ? [1, Number(mullen[1])] : [2, 0];
};
/** ECT grades by strength, then Mullen (#) grades, then the rest. */
const compareGradeKeys = (a: string, b: string) => {
  const x = gradeSort(a);
  const y = gradeSort(b);
  return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b);
};
const fluteRank = (f: string) => {
  const i = FLUTE_ORDER.indexOf(f);
  return i < 0 ? 99 : i;
};

/** Days from `iso` to `today` (both "YYYY-MM-DD"); null when either is missing. */
export const boardAgeDays = (iso: string | null | undefined, today: string | null | undefined) => {
  const at = (day: string | null | undefined) =>
    Date.parse(`${String(day).slice(0, 10)}T00:00:00Z`);
  const days = Math.round((at(today) - at(iso)) / 864e5);
  return Number.isFinite(days) ? days : null;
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
    ...(r.currency === "USD" ? { currency: "USD" } : {}),
    ...(isText(r.supplierCode) ? { supplierCode: r.supplierCode } : {}),
    supplierName: typeof r.supplierName === "string" ? r.supplierName : "",
    ...(isText(r.goodUntil) && ISO_DAY.test(r.goodUntil) ? { goodUntil: r.goodUntil } : {}),
    ...(isText(r.stockPartNo) ? { stockPartNo: r.stockPartNo } : {}),
  } as CustomBoard;
};

const isBoardCombination = Schema.is(BoardCombination);

/**
 * What each quote type's `normalize` keeps of a stored board beside its grade: the typed board,
 * its linerboard combination, the insert charge tick and the liners its upgrades go on. Nothing
 * to spread for a board without them.
 */
export const customBoardPart = (
  raw: unknown,
): Pick<BoardSpec, "custom" | "combination" | "insertCharge" | "linerUpgrades"> => {
  const r = raw as Partial<Record<keyof BoardSpec, unknown>> | null;
  const custom = normalizeCustomBoard(r?.custom);
  const combination = r?.combination;
  return {
    ...(custom ? { custom } : {}),
    ...(isBoardCombination(combination) ? { combination } : {}),
    ...(r?.insertCharge === true ? { insertCharge: true } : {}),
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

type FullSpec = BoardSpec & { readonly extras: string[] };

/** A tolerant read of a stored spec. */
export const normalizeBoardSpec = (raw: unknown): FullSpec => {
  const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    wall: r.wall === "DW" ? "DW" : "SW",
    flute: isText(r.flute) ? r.flute : null,
    grade: typeof r.grade === "string" ? r.grade : "",
    liner: r.liner === "white" || r.liner === "coated" ? r.liner : "kraft",
    upgrades: isRecord(r.upgrades) ? { ...(r.upgrades as BoardSpec["upgrades"]) } : {},
    extras: Array.isArray(r.extras) ? r.extras.filter((x) => typeof x === "string") : [],
    supplier: isText(r.supplier) ? r.supplier : "auto",
    ...(isText(r.whiteTo) ? { whiteTo: r.whiteTo } : {}),
    ...(isNum(r.sheetW) ? { sheetW: r.sheetW } : {}),
    ...(isNum(r.sheetL) ? { sheetL: r.sheetL } : {}),
    ...(Array.isArray(r.millScores) ? { millScores: r.millScores.filter(isNum) } : {}),
    ...customBoardPart(r),
  };
};

/** A book flattened for pricing. */
interface Book
  extends Pick<
    PriceBook["body"],
    "tiers" | "grades" | "adders" | "surcharges" | "sizeAdders" | "setup"
  > {
  readonly code: string;
  readonly name: string;
  readonly currency: "CAD" | "USD";
  readonly effective: string;
  readonly active: boolean;
  readonly linerInGrades: boolean;
  readonly freeScores: number | null;
  readonly insertCharge: { readonly pct: number; readonly min: number } | null;
}

const arr = <T>(v: ReadonlyArray<T> | undefined | null): ReadonlyArray<T> =>
  Array.isArray(v) ? v : [];

/** The insert charge a book lists, in its currency; null when it has none. */
export const bookInsertCharge = (b: Pick<PriceBook, "body">): Book["insertCharge"] => {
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
const gradeLiner = (g: PriceGrade) => g.liner || "kraft";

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
    if (t == null || t < (a.topMin ?? t) || t > (a.topMax ?? t)) return false;
  }
  if (!a.from) return true;
  const liners = (g.combo ?? "").replace(/^\*/, "").split("-");
  return a.pos === "any" ? liners.includes(a.from) : liners[0] === a.from;
};

/** Does `a` apply to row `g` in `flute`? An adder with flutes applies only to those. */
const adderFits = (a: PriceAdder, g: PriceGrade, flute: string | null) =>
  adderMatches(a, g) && (!a.flutes?.length || (!!flute && a.flutes.includes(flute)));

/** An order's MSF, 0 when it is no number. */
const orderMsf = (msf: number) => (Number.isFinite(Number(msf)) ? Number(msf) : 0);

const pickTier = (tiers: ReadonlyArray<PriceTier>, order: number) => {
  const msf = orderMsf(order);
  const from = (t: PriceTier) => (t.minMsf || 0) - 1e-9;
  return {
    idx: Math.max(
      tiers.findLastIndex((t) => msf >= from(t)),
      Math.min(0, tiers.length - 1),
    ),
    below: msf > 0 && tiers.length > 0 && msf < from(tiers[0]!),
  };
};

/** Does `book` offer liner/upgrade `k` at all? */
const offers = (book: Book, k: string) => {
  if (k === "white" || k === "coated") {
    if (book.grades.some((g) => g.quoted && g.liner === k)) return true;
    if (book.linerInGrades) return k === "white" && book.grades.some((g) => g.liner === k);
  }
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
 * The rows that price `flute`. A book prices a grade by wall, so a flute no row lists is never
 * refused. Only a book that lists the flute on a row of its own prices it from that row;
 * otherwise rows that name no flutes come before rows named for other flutes.
 */
const rowsForFlute = (rows: ReadonlyArray<PriceGrade>, flute: string | null) => {
  if (!flute) return rows;
  const listed = rows.filter((g) => g.flutes?.includes(flute));
  const unnamed = rows.filter((g) => !g.flutes?.length);
  return listed.length ? listed : unnamed.length ? unnamed : rows;
};

const rowsOfGrade = (book: Book, s: BoardSpec) =>
  book.grades.filter((g) => g.wall === s.wall && gradeKeys(g).includes(s.grade));

/** Grade rows a book would price this spec from, before tiers and adders. */
const rowsFor = (book: Book, s: BoardSpec) => {
  const rows = rowsForFlute(rowsOfGrade(book, s), s.flute);
  // A quoted row is sold in its own liner only, whatever way the book lists liners.
  const quoted = rows.filter((g) => g.quoted && gradeLiner(g) === s.liner);
  if (book.linerInGrades && s.liner === "coated") return quoted;
  const want = book.linerInGrades ? s.liner : "kraft";
  return [...rows.filter((g) => !g.quoted && gradeLiner(g) === want), ...quoted];
};

const upAdders = (book: Book, k: string, v?: NonskidVariant | null) =>
  book.adders.filter((a) => a.on === k && (k !== "nonskid" || !v || !a.variant || a.variant === v));

interface ResolvedAdder {
  readonly id?: string;
  readonly label: string;
  readonly short: string;
  readonly perMSF: number;
  readonly size?: boolean;
}

interface GradePrice {
  readonly ok: true;
  readonly g: PriceGrade;
  /** The tier priced at. */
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
}
type GradeEval =
  | GradePrice
  | { readonly ok: false; readonly reason: string; readonly g: PriceGrade };

/** A $/MSF adder with a price: $0 (or none) is a price the book does not give. */
const pricedPerMSF = (a: PriceAdder) => a.unit !== "1000lf" && isPrice(a.perMSF);

/**
 * The option an upgrade takes: the cheapest priced $/MSF option, which the board's cost
 * includes. Only when the book has none, the cheapest per-1000-lineal-ft one (quoted
 * separately). A $0 $/MSF option is never chosen: it would leave the upgrade out of cost.
 */
const upgradeChoice = (opts: ReadonlyArray<PriceAdder>): PriceAdder | null => {
  const perMSF = opts.filter(pricedPerMSF);
  if (perMSF.length) return least(perMSF, (a) => a.perMSF);
  const lf = opts.filter((a) => a.unit === "1000lf");
  return lf.length ? least(lf, (a) => Number(a.per1000lf)) : null;
};

const topText = (liner: BoardLiner) => (liner === "white" ? "white top" : "coated white top");
/** A row or charge that names none of `names` is for all of them. */
const names = (listed: ReadonlyArray<string> | undefined, name: string) =>
  !listed?.length || listed.includes(name);

const evalGrade = (book: Book, g: PriceGrade, s: FullSpec, tier: number): GradeEval => {
  const { tiers } = book;
  const fail = (reason: string) => ({ ok: false, g, reason }) as const;
  const fits = (a: PriceAdder) => adderFits(a, g, s.flute);
  const warnings: Array<string> = [];
  // Without a price at its tier: the nearest smaller tier's, else the nearest larger's.
  const lower = g.prices.findLastIndex((p, i) => i <= tier && isPrice(p));
  const used = lower >= 0 ? lower : tiers.findIndex((_, i) => i > tier && isPrice(g.prices[i]));
  if (used < 0) return fail(`Price on request — ${book.name} lists ${g.label} without a price.`);
  const base = g.prices[used]!;
  if (used < tier)
    warnings.push(
      `No ${tiers[tier]!.label} price listed for ${g.label} — using the ${tiers[used]!.label} price.`,
    );
  if (used > tier)
    warnings.push(
      `Lowest priced tier for ${g.label} is ${tiers[used]!.label} — using that price; confirm with the supplier.`,
    );
  const adders: Array<ResolvedAdder> = [];
  let setup = 0;
  const add = (a: PriceAdder, short: string, perMSF: number, label = a.label) =>
    adders.push({ id: a.id, label, short, perMSF });
  const chargeSetup = (a: PriceAdder) => {
    setup += a.setup || 0;
    if (a.unit !== "1000lf" && a.star && a.note) warnings.push(`${a.label}: ${a.note}`);
  };
  /** A white grade row's own combination says its liner; an adder's has to be put on. */
  const outside = s.liner !== "kraft" && !book.linerInGrades && !g.quoted ? s.liner : null;
  let outsideWeight: number | null = null;
  if (outside) {
    const all = book.adders.filter((a) => a.on === outside && pricedPerMSF(a) && fits(a));
    const w = whiteToWeight(s);
    const asked = s.whiteTo
      ? all.filter((a) => a.to === s.whiteTo || (w != null && whiteWeight(a) === w))
      : [];
    if (!all.length)
      return fail(
        `${book.name} lists no ${topText(outside)} for ${g.label}${g.top ? ` (${g.top} outside liner)` : ""}.`,
      );
    const a = least(asked.length ? asked : all, (x) => x.perMSF);
    outsideWeight = whiteWeight(a);
    const white = outsideWeight != null && s.whiteTo ? `${outsideWeight}# white` : "white";
    add(a, outside === "white" ? white : "coated white", a.perMSF);
    chargeSetup(a);
  }
  const chosen: Array<PriceAdder> = [];
  for (const u of BOARD_UPGRADES) {
    const v = s.upgrades[u.key];
    if (!v) continue;
    const nonskid = u.key === "nonskid" ? nonskidVariant(v) : undefined;
    const opts = book.adders.filter(
      (a) =>
        a.on === u.key && fits(a) && (nonskid === undefined || !a.variant || a.variant === nonskid),
    );
    const what =
      nonskid === undefined
        ? u.label.toLowerCase().replace("(wra)", "(WRA)")
        : `non-skid (${nonskid})`;
    if (!opts.length)
      return fail(
        `${book.name} doesn’t list ${what}${book.adders.some((a) => a.on === u.key) ? ` for ${g.label}` : ""}.`,
      );
    const pick = upgradeChoice(opts);
    if (pick === null)
      return fail(`Price on request — ${book.name} lists ${what} for ${g.label} without a price.`);
    chosen.push(pick);
  }
  // Wax needs Vinamyl adhesive.
  for (const a of chosen.slice()) {
    if (!a.requires || chosen.some((c) => c.on === a.requires)) continue;
    const listed = book.adders.filter((x) => x.on === a.requires);
    if (!listed.length) continue;
    const req = upgradeChoice(listed.filter(fits));
    if (req === null)
      return fail(
        `Price on request — ${a.label} requires ${listed[0]!.label}, which ${book.name} doesn’t price for ${g.label}.`,
      );
    chosen.push(req);
    warnings.push(`${a.label} requires ${req.label} — added.`);
  }
  for (const a of chosen.slice()) {
    const i = a.replaces ? chosen.findIndex((c) => c.on === a.replaces) : -1;
    if (i < 0) continue;
    warnings.push(`${a.label} replaces ${chosen[i]!.label}.`);
    chosen.splice(i, 1);
  }
  // Flute upcharges go on the book's own price for the flutes they name; nobody picks them.
  if (!g.quoted)
    chosen.push(...book.adders.filter((a) => a.on === "flute" && a.flutes?.length && fits(a)));
  let unmet = 0;
  const perLiner: Array<PriceAdder> = [];
  for (const id of s.extras) {
    const a = book.adders.find((x) => x.id === id);
    if (!a || chosen.includes(a)) continue;
    if (!fits(a)) {
      warnings.push(`${a.label} doesn’t apply to ${g.label} — skipped.`);
      unmet += s.linerUpgrades?.[id]?.length ?? 0;
      continue;
    }
    chosen.push(a);
    if (isPerLiner(a)) perLiner.push(a);
  }
  const uses = assignLiners(s, g, perLiner);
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
    const use = uses.get(a);
    if (a.unit === "1000lf") {
      // It runs the length of the sheet, so a sheet W inches wide takes 12,000 ÷ W ft an MSF.
      const lf = a.per1000lf || 0;
      const each = `${boardMoney(lf, book.currency)} per 1000 lineal ft`;
      if (lf > 0 && isPrice(s.sheetW))
        add(
          a,
          a.label,
          (lf * 12) / s.sheetW,
          `${a.label} (${each} on a ${round3(s.sheetW)}″ sheet)`,
        );
      else
        warnings.push(
          `${a.label}: ${each} — add to the quote separately, or enter the sheet's size.`,
        );
    } else {
      if (use?.count === 0) continue;
      const mult = use ? use.count : a.per === "medium" ? g.mediums || 1 : 1;
      // Its liners are named once somebody has said them: "…, both liners (2 × 2.50)".
      if (use?.asked && use.sides) {
        const each = mult > 1 ? ` (${mult} × ${n2(a.perMSF)})` : "";
        const onLiners = linerUpgradeText(a, use.sides, g.wall) + each;
        add(a, onLiners, (a.perMSF || 0) * mult, onLiners);
      } else
        add(
          a,
          UPGRADE_BY_KEY.get(a.on)?.short ?? a.label,
          (a.perMSF || 0) * mult,
          a.label + (!use && mult > 1 ? ` ×${mult}` : ""),
        );
    }
    chargeSetup(a);
  }
  // A quoted price is the whole price of that board: nothing book-wide goes on top.
  const bookWide = <T>(list: ReadonlyArray<T>) => (g.quoted ? [] : list);
  const surcharges = bookWide(book.surcharges)
    .filter((sc) => names(sc.flutes, s.flute ?? "") && names(sc.liners, s.liner))
    .map(({ label, pct }) => ({ label, pct }));
  const pct = surcharges.reduce((t, sc) => t + (sc.pct || 0), 0);
  const size = bookWide(book.sizeAdders).flatMap((z): ReadonlyArray<ResolvedAdder> => {
    const dim = z.dim === "width" ? s.sheetW : s.sheetL;
    return isPrice(dim) && dim < z.under && z[g.wall]
      ? [{ label: z.label, short: z.label, perMSF: z[g.wall], size: true }]
      : [];
  });
  const total = (list: ReadonlyArray<ResolvedAdder>) => list.reduce((t, a) => t + a.perMSF, 0);
  const perMSF = (base + total(adders)) * (1 + pct / 100) + total(size);
  adders.push(...size);
  for (const st of bookWide(book.setup))
    if ((!st.wall || st.wall === g.wall) && names(st.tiers, tiers[tier]?.key ?? ""))
      setup += st.amount || 0;
  if (g.note && (g.star || g.note.includes("confirm"))) warnings.push(`${g.label}: ${g.note}`);
  warnings.push(...gradeLimitWarnings(book.name, g, s));
  const scores = scoreLines(arr(s.millScores));
  if (book.freeScores !== null && scores > book.freeScores)
    warnings.push(
      `${book.name}: the sheet has ${scores} scores and its price includes ${book.freeScores}. Check the charge for the rest: it is not in the price.`,
    );
  const medium = chosen.find((a) => a.on === "medium33");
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
    ...(uses.size > 0 || outside || medium
      ? {
          make: makeBoard(g, uses, {
            ...(outside ? { outside: { paper: outside, weight: outsideWeight } } : {}),
            ...(medium ? { medium: medium.to ?? "33M" } : {}),
          }),
        }
      : {}),
  };
};

/** Score lines on a sheet: one between each two parts. */
const scoreLines = (parts: ReadonlyArray<number>) =>
  Math.max(0, parts.filter((p) => p > 0).length - 1);

/**
 * Warnings for a sheet outside the grade's smallest or largest deckle (sheet width) or chop
 * (sheet length), or with more or closer scores than it takes, in this book
 * (`PriceGrade.limits`). Only for what is known of the sheet; never a refusal.
 */
const gradeLimitWarnings = (
  bookName: string,
  { limits, label }: PriceGrade,
  { sheetW, sheetL, millScores }: Pick<BoardSpec, "sheetW" | "sheetL" | "millScores">,
): ReadonlyArray<string> => {
  if (!limits) return [];
  const out: Array<string> = [];
  for (const [limit, size, is, dim] of [
    ["minDeckle", sheetW, "wide", "width"],
    ["minChop", sheetL, "long", "length"],
    ["maxDeckle", sheetW, "wide", "width"],
    ["maxChop", sheetL, "long", "length"],
  ] as const) {
    const at = limits[limit];
    const least = limit.startsWith("min");
    if (isPrice(at) && isPrice(size) && (least ? size < at : size > at))
      out.push(
        `${bookName}: the ${label} sheet is ${round3(size)}″ ${is}, ${least ? "under its minimum" : "over its maximum"} ${dim} of ${round3(at)}″.`,
      );
  }
  const parts = arr(millScores).filter((p) => p > 0);
  const lines = scoreLines(parts);
  if (isNum(limits.maxScores) && lines > limits.maxScores)
    out.push(
      `${bookName}: the ${label} sheet has ${lines} scores, over its maximum of ${limits.maxScores}.`,
    );
  // The gap between two score lines: the parts at either edge are not between two.
  const gap = Math.min(...parts.slice(1, -1));
  if (isNum(limits.minScoreGap) && gap < limits.minScoreGap)
    out.push(
      `${bookName}: two scores on the ${label} sheet are ${round3(gap)}″ apart, under its minimum gap of ${round3(limits.minScoreGap)}″.`,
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

/** The short wording, keeping a "×2" for per-medium adders. */
const shortAdder = ({ label, short }: ResolvedAdder) => {
  const times = /×\d+/.exec(label)?.[0];
  return times && !short.includes("×") ? `${short || label} ${times}` : short || label;
};

/** "$110.00/MSF" (+ "≈ $x CAD" for US dollars). */
const perMSFText = (perMSF: number, currency: "CAD" | "USD", perMSFCAD: number) =>
  `${boardMoney(perMSF, currency)}/MSF${currency === "USD" ? ` ≈ ${boardMoney(perMSFCAD)} CAD` : ""}`;

/** "ZZBOARD 20–50 MSF: $100.00 + 10.00 white = $110.00/MSF". */
const priceLineText = (
  { name, currency }: Book,
  tierLabel: string,
  p: GradePrice,
  perMSFCAD: number,
) =>
  `${[
    `${name} ${tierLabel}: ${boardMoney(p.base, currency)}`,
    ...p.adders.map((a) => `${n2(a.perMSF)} ${shortAdder(a)}`),
    ...listIf(p.pct, `${p.pct}%`),
  ].join(" + ")} = ${perMSFText(p.perMSF, currency, perMSFCAD)}`;

/** `f`, worked out once for each key: the screens ask on every keystroke. */
const memoized = <K, V>(f: (key: K) => V) => {
  const seen = new Map<K, V>();
  return (key: K): V => {
    if (!seen.has(key)) seen.set(key, f(key));
    return seen.get(key)!;
  };
};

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
  const fxRate = Number(settings?.fxUSDCAD) > 0 ? Number(settings.fxUSDCAD) : 1.38;
  const rateOf = (currency: "CAD" | "USD") => (currency === "USD" ? fxRate : 1);

  const label = (spec: BoardSpec) => {
    const s = normalizeBoardSpec(spec);
    const extras = all
      .flatMap((b) => b.adders)
      .filter((a) => s.extras.includes(a.id))
      .map((a) => {
        const sides = isPerLiner(a) ? s.linerUpgrades?.[a.id] : undefined;
        return sides ? linerUpgradeText(a, sides, s.wall) : a.label;
      });
    return [
      (s.flute && !isHexBoard(s) ? `${s.flute} flute ` : "") +
        (s.grade ? gradeLabel(s.grade) : "board") +
        (s.wall === "DW" ? " DW" : ""),
      ...listIf(s.liner !== "kraft", topText(s.liner)),
      ...BOARD_UPGRADES.filter((u) => s.upgrades[u.key]).map((u) =>
        u.key === "nonskid"
          ? `non-skid (${nonskidText(nonskidVariant(s.upgrades[u.key]))})`
          : u.short,
      ),
      ...new Set(extras),
    ].join(" · ");
  };

  const failed = (s: BoardSpec, extra: Partial<BoardResolution>): BoardResolution => ({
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

  const resolveBook = (book: Book, s: FullSpec, msf: number): BoardResolution => {
    const rate = rateOf(book.currency);
    const r = failed(s, {
      bookCode: book.code,
      supplier: book.name,
      currency: book.currency,
      effectiveDate: book.effective,
      fx: rate,
    });
    if (!s.grade) return { ...r, reason: "Pick a board grade." };
    const gl = gradeLabel(s.grade);
    if (!rowsOfGrade(book, s).length)
      return {
        ...r,
        reason: `${book.name} doesn’t list ${gl}${s.wall === "DW" ? " double wall" : " single wall"}.`,
      };
    const rows = rowsFor(book, s);
    if (!rows.length)
      return {
        ...r,
        reason: !book.linerInGrades
          ? `${book.name} doesn’t list ${gl}.`
          : s.liner === "coated"
            ? `${book.name} lists no coated white.`
            : s.liner === "white"
              ? `${book.name} has no white-top ${gl} listed.`
              : `${book.name} lists ${gl} in white only.`,
      };
    if (!book.tiers.length) return { ...r, reason: `${book.name} has no price tiers.` };
    const tier = pickTier(book.tiers, msf);
    const evals = rows.map((g) => evalGrade(book, g, s, tier.idx));
    // A row that has every liner asked to be upgraded comes before a cheaper one without it.
    const beats = (a: GradePrice, b: GradePrice) =>
      a.unmet === b.unmet
        ? a.perMSF < b.perMSF - 1e-9 ||
          (Math.abs(a.perMSF - b.perMSF) <= 1e-9 && b.g.star && !a.g.star)
        : a.unmet < b.unmet;
    const best = evals.reduce<GradePrice | null>(
      (b, e) => (e.ok && (!b || beats(e, b)) ? e : b),
      null,
    );
    const first = evals[0]!;
    if (!best) return first.ok ? r : { ...r, reason: first.reason, grade: gradeInfo(first.g) };
    const t = book.tiers[best.used]!;
    const perMSFCAD = best.perMSF * rate;
    const below = tier.below && !best.g.quoted;
    const age = boardAgeDays(book.effective, today) ?? 0;
    return {
      ...r,
      ok: true,
      tier: { key: t.key, label: t.label, minMsf: t.minMsf, index: best.used },
      basePerMSF: best.base,
      adders: best.adders,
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
      warnings: [
        ...listIf(
          below,
          `Order is ${n2(msf)} MSF — below ${book.name}’s lowest tier (${book.tiers[0]!.label}); priced at that tier${best.setup ? ` plus ${boardMoney(best.setup, book.currency)} setup` : ""}.`,
        ),
        ...listIf(t.note && tier.idx === best.used, `${t.label}: ${t.note}`),
        ...best.warnings,
        ...listIf(
          age > BOARD_STALE_DAYS,
          `${book.name} prices are ${age} days old (effective ${book.effective}) — check for a newer list.`,
        ),
        ...listIf(!book.effective, `${book.name} price list has no effective date.`),
        ...listIf(
          expired(best.g.goodUntil, today),
          `${book.name}’s price for ${best.g.label} was good until ${best.g.goodUntil} and has run out: check it with the supplier.`,
        ),
      ],
      label: priceLineText(book, t.label, best, perMSFCAD),
    };
  };

  const rankCAD = (r: BoardResolution, order: number) => {
    const msf = orderMsf(order);
    return msf > 0
      ? r.perMSFCAD + ((r.setupCharge || 0) + insertChargeOf(r, r.perMSFCAD * msf)) / msf
      : r.perMSFCAD;
  };

  const safeResolve = (b: Book, s: FullSpec, msf: number): BoardResolution => {
    try {
      return resolveBook(b, s, msf);
    } catch (e) {
      return failed(s, {
        bookCode: b.code,
        supplier: b.name,
        currency: b.currency,
        reason: `Error: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  };

  const compare = (spec: BoardSpec, msf: number): ReadonlyArray<BoardResolution> => {
    const s = normalizeBoardSpec(spec);
    return active
      .map((b) => safeResolve(b, s, msf))
      .sort(
        (a, b) =>
          Number(b.ok) - Number(a.ok) ||
          (a.ok ? Number(a.belowMin) - Number(b.belowMin) || rankCAD(a, msf) - rankCAD(b, msf) : 0),
      );
  };

  const withNextTier = (r: BoardResolution, s: FullSpec, msf: number): BoardResolution => {
    const book = r.ok && r.bookCode ? byCode.get(r.bookCode) : undefined;
    const index = book?.tiers.findIndex((t) => t.minMsf > orderMsf(msf) + 1e-9) ?? -1;
    const next = book?.tiers[index];
    if (!book || !next) return r;
    const { key, label, minMsf } = next;
    const at = safeResolve(book, s, minMsf);
    return at.ok ? { ...r, nextTier: { key, label, minMsf, index, perMSFCAD: at.perMSFCAD } } : r;
  };

  /** The price typed on the quote for a board the books don't list: everything included. */
  const resolveCustom = (s: BoardSpec, c: CustomBoard): BoardResolution => {
    const currency = c.currency ?? "CAD";
    const fx = rateOf(currency);
    const { perMSF } = c;
    const perMSFCAD = perMSF * fx;
    const supplier = c.supplierName.trim();
    const source = c.stockPartNo ? `${STOCK_COST_TEXT} (${c.stockPartNo})` : CUSTOM_BOARD_TEXT;
    return {
      ...failed(s, {}),
      ok: true,
      supplier,
      currency,
      fx,
      basePerMSF: perMSF,
      perMSF,
      perMSFCAD,
      custom: true,
      ...(c.stockPartNo ? { stockPartNo: c.stockPartNo } : {}),
      label: `${supplier ? `${supplier}, ` : ""}${source}: ${perMSFText(perMSF, currency, perMSFCAD)}`,
      warnings: listIf(
        expired(c.goodUntil, today),
        `The price typed for ${label(s)} was good until ${c.goodUntil} and has run out: check it with ${supplier || "the supplier"}.`,
      ),
    };
  };

  const resolve = (spec: BoardSpec, msf: number): BoardResolution => {
    const s = normalizeBoardSpec(spec);
    if (s.custom) return resolveCustom(s, s.custom);
    const r = resolveListed(s, msf);
    return !r.ok && isHexBoard(s) ? { ...r, reason: HEX_UNPRICED } : r;
  };

  /**
   * Why each book can't price it, in a sentence a reason. Books that lack the same thing are
   * counted, not named, so the message doesn't grow with every supplier on file.
   */
  const missingReasons = (list: ReadonlyArray<BoardResolution>): string => {
    const given = list.flatMap(({ supplier, reason }) =>
      reason ? [{ reason, what: reason.replace(`${supplier} doesn’t list `, "") }] : [],
    );
    return [...new Set(given.map((x) => x.what))]
      .map((what) => {
        const [first, ...others] = given.filter((x) => x.what === what);
        return others.length > 0 && what !== first!.reason
          ? `${others.length + 1} price books don’t list ${what}`
          : first!.reason;
      })
      .join(" ");
  };

  const resolveListed = (s: FullSpec, msf: number): BoardResolution => {
    const chosen = s.supplier === "auto" ? undefined : byCode.get(s.supplier);
    if (chosen) {
      const r = safeResolve(chosen, s, msf);
      const warnings = [
        ...listIf(!chosen.active, `${chosen.name} price list is inactive.`),
        ...r.warnings,
      ];
      return withNextTier({ ...r, warnings }, s, msf);
    }
    const list = compare(s, msf);
    const ok = list.filter((x) => x.ok);
    const cheapest = ok[0];
    if (s.supplier !== "auto") {
      if (!cheapest) return failed(s, { reason: "Supplier price list not found." });
      const warnings = [
        `The chosen supplier price list is missing — using the cheapest (${cheapest.supplier}).`,
        ...cheapest.warnings,
      ];
      return withNextTier({ ...cheapest, warnings, auto: true }, s, msf);
    }
    if (!active.length) return failed(s, { reason: "No board price books." });
    if (!cheapest)
      return {
        ...list[0]!,
        auto: true,
        bookCode: null,
        supplier: "",
        reason: s.grade
          ? `No supplier lists this board. ${missingReasons(list)}`
          : "Pick a board grade.",
      };
    const from = (code: string) =>
      ok.find((x) => x.bookCode !== null && supplierOf.get(x.bookCode) === code);
    const first = prefer?.(s, msf, (code) => from(code) !== undefined) ?? null;
    const r = (first === null ? undefined : from(first)) ?? cheapest;
    const { supplier, perMSFCAD } = cheapest;
    return withNextTier(
      {
        ...r,
        auto: true,
        candidates: ok.length,
        ...(first === null ? {} : { preferred: true }),
        ...(first !== null && rankCAD(cheapest, msf) < rankCAD(r, msf) - 1e-9
          ? { cheaper: { supplier, perMSFCAD } }
          : {}),
      },
      s,
      msf,
    );
  };

  const gradesOn = (wall: Wall | undefined) =>
    active.flatMap((b) => b.grades).filter((g) => !wall || g.wall === wall);

  const grades = memoized((wall: Wall): ReadonlyArray<BoardGradeOption> => {
    const options = gradesOn(wall).flatMap((g) =>
      gradeKeys(g).map((key) => ({ key, label: gradeLabel(key), wall: g.wall })),
    );
    return [...new Map(options.map((o) => [`${o.key}|${o.wall}`, o])).values()].sort(
      (a, b) =>
        (a.wall === b.wall ? 0 : a.wall === "SW" ? -1 : 1) || compareGradeKeys(a.key, b.key),
    );
  });

  const flutes = memoized((wall: Wall): ReadonlyArray<string> => {
    const named = new Set(gradesOn(wall).flatMap((g) => g.flutes ?? []));
    // A board always has a flute: with no book naming one, the wall's default.
    if (wall && !named.size) return [DEFAULT_BOARD_FLUTE[wall]];
    return [...named].sort((a, b) => fluteRank(a) - fluteRank(b) || a.localeCompare(b));
  });

  const upgrades = memoized(
    (_: undefined): ReadonlyArray<BoardUpgradeOption> => [
      ...BOARD_UPGRADES.flatMap(({ key, label }) => {
        const by = active.filter((b) => offers(b, key));
        const variants = key === "nonskid" ? { variants: nonskidVariants(by) } : {};
        return listIf(by.length, {
          key,
          label,
          kind: "upgrade" as const,
          books: by.map((b) => b.code),
          ...variants,
        });
      }),
      ...active.flatMap((b) =>
        extrasOf(b).map((a) => ({
          key: a.id,
          label: a.label,
          kind: "extra" as const,
          books: [b.code],
        })),
      ),
    ],
  );

  const priceTiers = (spec: BoardSpec, bookCode: string) => {
    const book = byCode.get(bookCode);
    const s = normalizeBoardSpec(spec);
    return (book?.tiers ?? []).map(({ key, label, minMsf }, index) => ({
      tier: { key, label, minMsf, index },
      res: safeResolve(book!, s, minMsf),
    }));
  };

  return {
    books,
    resolve,
    compare,
    priceTiers,
    label,
    grades,
    flutes,
    upgrades: () => upgrades(undefined),
  };
};

// The picker's upgrade dropdown and chips, shared so the screen stays thin.

const nonskidVariants = (books: ReadonlyArray<Book>): ReadonlyArray<NonskidVariant> => {
  const sold = books.flatMap((b) => upAdders(b, "nonskid").map((a) => nonskidVariant(a.variant)));
  return NONSKID_VARIANTS.map((n) => n.value).filter(
    (v) => sold.includes(v) || sold.includes(null),
  );
};

/** Cheapest adder of `list` for the grade rows; "na" = not for this grade; null = none listed. */
const priceOf = (
  book: Book,
  list: ReadonlyArray<PriceAdder>,
  rows: ReadonlyArray<PriceGrade>,
): { readonly a: PriceAdder; readonly text: string } | "na" | null => {
  if (!list.length) return null;
  const ok = rows.length ? list.filter((a) => rows.some((g) => adderMatches(a, g))) : list;
  if (!ok.length) return "na";
  const lf = ok.filter((a) => a.unit === "1000lf" && isNum(a.per1000lf));
  if (lf.length) {
    const a = least(lf, (x) => x.per1000lf!);
    return { a, text: `+${boardMoney(a.per1000lf!, book.currency)}/1000 ft` };
  }
  const prices = ok
    .filter((a) => isNum(a.perMSF))
    .flatMap((a) =>
      a.per === "medium" && rows.length
        ? rows
            .filter((g) => adderMatches(a, g))
            .map((g) => ({ a, perMSF: a.perMSF * (g.mediums || 1), each: "/MSF" }))
        : [{ a, perMSF: a.perMSF, each: a.per === "medium" ? "/medium" : "/MSF" }],
    );
  if (!prices.length) return { a: ok[0]!, text: "price on request" };
  const { a, perMSF, each } = least(prices, (p) => p.perMSF);
  // The label says "per liner" itself unless only the book's `per` does.
  const perLiner = isPerLiner(a) && linerUpgradeName(a.label) === a.label ? " per liner" : "";
  return { a, text: `+${boardMoney(perMSF, book.currency)}${each}${perLiner}` };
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
interface UpgradeChip {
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
interface LinerChoice {
  readonly value: string;
  readonly label: string;
}

const pickerBooks = (pricer: BoardPricer, supplier: string) => {
  const all = pricer.books.map(toBook);
  return {
    all,
    active: all.filter((b) => b.active),
    /** The supplier chosen; none on Auto, or when its book is gone. */
    sel: supplier === "auto" ? undefined : all.find((b) => b.code === supplier),
  };
};

/** Every upgrade the books offer that the spec doesn't have yet, grouped for the dropdown. */
export const boardUpgradeMenu = (
  pricer: BoardPricer,
  spec: BoardSpec,
): ReadonlyArray<UpgradeMenuGroup> => {
  const s = normalizeBoardSpec(spec);
  const { active, sel } = pickerBooks(pricer, s.supplier);
  const books = (sel ? [sel] : active).map((b) => ({ b, rows: rowsFor(b, s) }));
  /** What each book charges for the adders `of` it, where it sells them for this grade. */
  const pricesAt = (of: (b: Book) => ReadonlyArray<PriceAdder>) =>
    books.flatMap(({ b, rows }) => {
      const p = priceOf(b, of(b), rows);
      return p && p !== "na" ? [{ ...p, name: b.name }] : [];
    });
  /** One book's price, or every book's with its name. */
  const pricesText = (prices: ReturnType<typeof pricesAt>) =>
    prices.map((p) => (sel ? p.text : `${p.name} ${p.text}`)).join(" · ");

  const upgrades = BOARD_UPGRADES.flatMap(({ key: k, label }) => {
    const by = s.upgrades[k] ? [] : books.map((x) => x.b).filter((b) => offers(b, k));
    const coverages = k === "nonskid" ? nonskidVariants(by) : listIf(by.length, undefined);
    return coverages.flatMap((v): ReadonlyArray<UpgradeMenuOption> => {
      const prices = pricesAt((b) => upAdders(b, k, v));
      const own = prices.map((p) => p.a).find((a) => sel && (!v || a.variant === v))?.label;
      const named = own || (v ? `${label}, ${nonskidText(v)}` : label);
      if (sel && !prices.length) return [];
      const text = `${named} — ${pricesText(prices) || "not listed for this grade"}`;
      return [{ kind: "up", k, ...(v ? { v } : {}), text }];
    });
  });
  const common = COMMON_BOARD_UPGRADES.flatMap((c): ReadonlyArray<UpgradeMenuOption> => {
    if ("upgrade" in c) return upgrades.filter((o) => o.k === c.upgrade);
    if (s.liner === "white" && whiteToWeight(s) === c.whiteTop) return [];
    const price = pricesText(pricesAt((b) => whiteAdders(b, c.whiteTop)));
    const text = `${whiteTopLabel(c.whiteTop)} — ${price}`;
    return listIf(price, { kind: "white", to: `${c.whiteTop}W`, text });
  });
  const groups: ReadonlyArray<UpgradeMenuGroup> = [
    { label: "Common upgrades", options: common, common: true },
    {
      label: sel ? `${sel.name} upgrades` : "Any supplier",
      options: upgrades.filter((o) => !common.includes(o)),
    },
    ...books.map(({ b, rows }) => ({
      label: sel ? `More ${b.name} options` : `${b.name} only`,
      options: extrasOf(b).flatMap((a): ReadonlyArray<UpgradeMenuOption> => {
        const p = s.extras.includes(a.id) ? null : priceOf(b, [a], rows);
        return p && p !== "na"
          ? [{ kind: "ex", book: b.code, id: a.id, text: `${a.label} — ${p.text}` }]
          : [];
      }),
      ...(sel ? {} : { supplierOnly: true }),
    })),
  ];
  return groups.filter((g) => g.options.length > 0);
};

/** Where every per-liner upgrade of `s` goes on grade row `g`. */
const linerUsesOn = (book: Book, g: PriceGrade, s: FullSpec) =>
  assignLiners(
    s,
    g,
    s.extras.flatMap((id) =>
      book.adders.filter((a) => a.id === id && isPerLiner(a) && adderFits(a, g, s.flute)),
    ),
  );

/** Where upgrade `a` goes on the row that gives it the most of what it asks; null = on no row. */
const linerUseOf = (book: Book, a: PriceAdder, s: FullSpec): LinerUse | null =>
  rowsFor(book, s)
    .flatMap((g) => linerUsesOn(book, g, s).get(a) ?? [])
    .reduce<LinerUse | null>(
      (best, use) => (!best || (best.short && (!use.short || use.count > best.count)) ? use : best),
      null,
    );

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

/** Every set of a wall's liners (by place, outside first), in menu order. */
const LINER_SETS = [[0], [1], [2], [0, 1], [0, 2], [1, 2], [0, 1, 2]];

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
  const all = wallLiners(s.wall);
  const able = LINER_SETS.filter((set) => set.every((i) => i < all.length))
    .map((set) => set.map((i) => all[i]!))
    .filter(fits);
  const asked = s.linerUpgrades?.[a.id] ?? [];
  const value = asked.join("+");
  const choice = (sides: ReadonlyArray<LinerSide>): LinerChoice => ({
    value: sides.join("+"),
    label: linersText(sides, s.wall).replace(/^./, (c) => c.toUpperCase()),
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
  const changes: Array<string> = [];
  let spec = next;
  const { active, sel } = pickerBooks(pricer, normalizeBoardSpec(next).supplier);
  const auto = normalizeBoardSpec(next).supplier === "auto";
  for (const id of next.extras) {
    if (!was.extras.includes(id)) continue;
    const s = normalizeBoardSpec(spec);
    const listed = (b: Book | undefined) => b?.adders.find((a) => a.id === id && isPerLiner(a));
    const book = auto ? active.find(listed) : sel;
    const a = listed(book);
    if (!book || !a) continue;
    const old = linerUseOf(book, a, was);
    const use = linerUseOf(book, a, s);
    if (!old || old.short || (use && !use.short)) continue;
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

/** "ZZBOARD lists no more upgrades" etc., for an empty dropdown. */
export const boardUpgradeMenuEmpty = (pricer: BoardPricer, spec: BoardSpec) => {
  const { sel } = pickerBooks(pricer, normalizeBoardSpec(spec).supplier);
  if (!sel) return "No upgrades listed";
  const any = BOARD_UPGRADES.some((u) => offers(sel, u.key)) || extrasOf(sel).length > 0;
  return `${sel.name} lists no ${any ? "more " : ""}upgrades`;
};

/** One chip per chosen upgrade / extra, priced at the shown supplier. */
export const boardUpgradeChips = (
  pricer: BoardPricer,
  spec: BoardSpec,
  r: BoardResolution | null,
): ReadonlyArray<UpgradeChip> => {
  const s = normalizeBoardSpec(spec);
  const { all, active, sel } = pickerBooks(pricer, s.supplier);
  const eff = sel ?? (r?.ok ? all.find((b) => b.code === r.bookCode) : undefined);
  const rows = eff ? rowsFor(eff, s) : [];
  /** What the board's own price has for these adders, when it has them. */
  const exact = (list: ReadonlyArray<PriceAdder>) => {
    const hit =
      r?.ok && r.bookCode === eff?.code
        ? r.adders.filter((x) => list.some((a) => a.id === x.id))
        : [];
    const total = hit.reduce((t, x) => t + (x.perMSF || 0), 0);
    return hit.length ? `+${boardMoney(total, r!.currency)}/MSF` : "";
  };
  const out: Array<UpgradeChip> = [];
  const w = s.liner === "white" ? whiteToWeight(s) : null;
  if (w != null) {
    // The Liner choice says white; this chip says which weight.
    let price = "";
    let warn = "";
    // A book with white in its grades prices the white grade row and lists no weights here.
    if (eff && !eff.linerInGrades) {
      const list = whiteAdders(eff, w);
      const p = priceOf(eff, list, rows);
      if (!p) warn = `not at ${eff.name}`;
      else if (p === "na") warn = `not for this grade at ${eff.name}`;
      else price = exact(list) || p.text;
    }
    out.push({ key: "white", label: whiteTopLabel(w), price, warn, nonskid: null });
  }
  for (const u of BOARD_UPGRADES) {
    const v = s.upgrades[u.key];
    if (!v) continue;
    const nonskid = u.key === "nonskid" ? nonskidVariant(v) : null;
    const list = eff ? upAdders(eff, u.key, nonskid) : [];
    const p = eff ? priceOf(eff, list, rows) : null;
    const sold = p && p !== "na" ? p : null;
    out.push({
      key: `up:${u.key}`,
      label: (sel && u.key !== "nonskid" && sold?.a.label) || u.label,
      price: sold ? exact(list) || sold.text : "",
      warn:
        !sel || sold ? "" : p === "na" ? `not for this grade at ${sel.name}` : `not at ${sel.name}`,
      nonskid: u.key === "nonskid" ? (nonskid ?? "full") : null,
    });
  }
  for (const id of s.extras) {
    const owner = [...(eff ? [eff] : []), ...active, ...all].find((b) =>
      b.adders.some((a) => a.id === id),
    );
    const a = owner?.adders.find((x) => x.id === id);
    let price = "";
    let warn = "";
    let liners: UpgradeChip["liners"];
    if (!a) warn = "not in any price list";
    else if (eff && owner !== eff) warn = `not at ${eff.name}`;
    else if (eff) {
      const p = priceOf(eff, [a], rows);
      if (p === "na") warn = "not for this grade";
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
