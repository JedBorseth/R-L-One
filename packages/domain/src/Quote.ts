import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { AiConversion, AiConversionInput } from "./AiConversion.ts";
import { Authentication, Forbidden } from "./Auth.ts";
import { BoardCombination } from "./BoardCombination.ts";
import { BoardSupplierPreference } from "./BoardSupplierRules.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  FlagIds,
  InvalidState,
  IsoDate,
  ListPage,
  ListSort,
  limited,
  NonNegative,
  NonNegativeInt,
  NotFound,
  PageRequest,
  Paging,
  Positive,
  PositiveInt,
  PrintedAddress,
  RowId,
  Sixteenths,
  StaffEmail,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { EctValue, FluteCode, MachineCode, StyleNo } from "./Estimating.ts";
import { ItemNo } from "./ItemNumber.ts";
import { ItemOrdering } from "./ItemOrdering.ts";
import { SpecComponentInput } from "./Kit.ts";
import {
  AppliedItemPalletCharge,
  ItemPalletChargeCounts,
  ItemPalletChargeScope,
  PalletPrice,
  PalletPriceOption,
  PalletSize,
} from "./PalletCharge.ts";
import type { Permission } from "./Permissions.ts";
import { QuoteSet, SaveQuoteSetInput } from "./QuoteSet.ts";
import { LastPriced, SpecPriceHistoryRow } from "./SpecPriceHistory.ts";
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Quoting (docs/quoting.md). A quote is a costing worksheet for one quote type: the
 * estimator's inputs, priced by the engine in `./quoting/` against the board price books and
 * the quoting rate tables, with a selling price per quantity break. An approved, accepted
 * quote becomes a spec (and optionally a sales order).
 */

/** The largest cushion on the Bank of Canada's rate Setup takes, %. */
export const MAX_FX_BUFFER_PCT = 20;

/** Any JSON value. Inputs, results and rate tables are owned by the engine's code. */
export const Json = Schema.Unknown;

// ---------------------------------------------------------------------------------------
// Board price books

/** Price book code, e.g. "ZZBOARD". Upper-case letters and digits, 1-10 chars. */
export const PriceBookCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)));

export const Currency = Schema.Literals(["CAD", "USD"]);
export type Currency = typeof Currency.Type;

export const Wall = Schema.Literals(["SW", "DW"]);
export type Wall = typeof Wall.Type;

/** A volume tier as the supplier labels it. `minMsf` is inclusive; it runs to the next tier. */
export const PriceTier = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  minMsf: NonNegative,
  note: Schema.optionalKey(Schema.String),
  /** Where the tier came from in the supplier's file (e.g. the column heading). */
  src: Schema.optionalKey(Schema.String),
  /** The supplier's per-KSM (1000 sq m) tier label, when the list is in KSM too. */
  ksm: Schema.optionalKey(Schema.String),
});
export type PriceTier = typeof PriceTier.Type;

/**
 * What the supplier can run in a grade (OrderlineBOX `PCKm011`): the smallest and largest sheet
 * across the corrugator (deckle) and along it (chop), in inches, the most scores it puts on a sheet,
 * and the least gap between two scores, in inches. Each is optional; absent means no limit.
 */
export const PriceGradeLimits = Schema.Struct({
  minDeckle: Schema.optionalKey(NonNegative),
  minChop: Schema.optionalKey(NonNegative),
  maxDeckle: Schema.optionalKey(NonNegative),
  maxChop: Schema.optionalKey(NonNegative),
  maxScores: Schema.optionalKey(NonNegativeInt),
  minScoreGap: Schema.optionalKey(NonNegative),
});
export type PriceGradeLimits = typeof PriceGradeLimits.Type;

/** One row of the supplier's base grid. `prices` has one entry per tier; null = not listed. */
export const PriceGrade = Schema.Struct({
  id: Schema.String,
  /** Canonical grade key ('ECT32', '200#', '40PT', ...), shared across books. */
  key: Schema.String,
  /** More canonical keys this row satisfies. */
  also: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The supplier's own wording. */
  label: Schema.String,
  wall: Wall,
  /** Flutes this row is sold in; null when the list does not say. */
  flutes: Schema.NullOr(Schema.Array(Schema.String)),
  liner: Schema.Literals(["kraft", "white", "coated"]),
  code: Schema.optionalKey(Schema.String),
  combo: Schema.optionalKey(Schema.String),
  top: Schema.optionalKey(Schema.String),
  mediums: Schema.optionalKey(PositiveInt),
  prices: Schema.Array(Schema.NullOr(NonNegative)),
  note: Schema.optionalKey(Schema.String),
  /** Marked by the supplier (restrictions apply); its note becomes a warning. */
  star: Schema.optionalKey(Schema.Boolean),
  /** The supplier's ECT and Mullen ratings as listed. */
  ect: Schema.optionalKey(Schema.String),
  mullen: Schema.optionalKey(Schema.String),
  /** Prices per KSM as listed, one per tier (reference only). */
  ksm: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.Number))),
  /** Listed as price on request. */
  onRequest: Schema.optionalKey(Schema.Boolean),
  /** Sheet and score limits for this grade; warned about when a quote's sheet breaks them. */
  limits: Schema.optionalKey(PriceGradeLimits),
  /**
   * A price the supplier quoted for this one board (`addBoard`), not a row of its printed list:
   * it is the whole price with its own `liner`, so the book's liner adders, surcharges,
   * small-sheet adders and set-up charges don't go on top. Picked upgrades still do.
   */
  quoted: Schema.optionalKey(Schema.Boolean),
  /** The last day a quoted price holds; a quote priced from it later gets a warning. */
  goodUntil: Schema.optionalKey(IsoDate),
});
export type PriceGrade = typeof PriceGrade.Type;

/** An upgrade or extra priced per MSF (or per medium, or per liner) on top of the base grid. */
export const PriceAdder = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /** What it does: 'white', 'coated', 'medium33', 'wra', 'waxMedium', 'waxLiner', 'waxOutside', 'nonskid', 'oilResist', 'extra', ... */
  on: Schema.String,
  perMSF: Schema.Number,
  /**
   * 'medium' multiplies by the grade's mediums (double wall has two). 'liner' is an extra priced
   * for each liner it is put on (`BoardSpec.linerUpgrades`); a label that says "per liner" reads
   * the same.
   */
  per: Schema.optionalKey(Schema.Literals(["msf", "medium", "liner"])),
  wall: Schema.optionalKey(Wall),
  topMin: Schema.optionalKey(Schema.Number),
  topMax: Schema.optionalKey(Schema.Number),
  variant: Schema.optionalKey(Schema.String),
  /** One-off charge per order, book currency. */
  setup: Schema.optionalKey(Schema.Number),
  note: Schema.optionalKey(Schema.String),
  /** Outside liner the upgrade replaces, e.g. '35K' (matched against the grade's combo). */
  from: Schema.optionalKey(Schema.String),
  /** Where `from` must be in the combo: 'first' (outside liner, the default) or 'any'. */
  pos: Schema.optionalKey(Schema.Literals(["first", "any"])),
  /** What the liner becomes, e.g. '42W' (BoardSpec.whiteTo picks among white adders). */
  to: Schema.optionalKey(Schema.String),
  /** Another adder's `on` this one needs (wax needs Vinamyl); added automatically. */
  requires: Schema.optionalKey(Schema.String),
  /** Another adder's `on` this one replaces when both are picked. */
  replaces: Schema.optionalKey(Schema.String),
  /** '1000lf': priced per 1000 lineal feet (`per1000lf`), quoted separately. */
  unit: Schema.optionalKey(Schema.String),
  per1000lf: Schema.optionalKey(Schema.Number),
  /** The supplier's item code. */
  code: Schema.optionalKey(Schema.String),
  /** Marked by the supplier (restrictions apply); its note becomes a warning. */
  star: Schema.optionalKey(Schema.Boolean),
  /**
   * Flutes it applies to; none = every flute. With `on: 'flute'` it is a flute upcharge, added
   * to every board in those flutes without being picked.
   */
  flutes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PriceAdder = typeof PriceAdder.Type;

/** A percentage on (base + adders), e.g. F flute +20%. */
export const PriceSurcharge = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  pct: Schema.Number,
  flutes: Schema.optionalKey(Schema.Array(Schema.String)),
  liners: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PriceSurcharge = typeof PriceSurcharge.Type;

/** A small-sheet adder per MSF, applied when the sheet is under a size. */
export const PriceSizeAdder = Schema.Struct({
  label: Schema.String,
  dim: Schema.Literals(["width", "length"]),
  /** Inches. */
  under: Schema.Number,
  SW: Schema.Number,
  DW: Schema.Number,
});
export type PriceSizeAdder = typeof PriceSizeAdder.Type;

/** A set-up charge per order, book currency. */
export const PriceSetup = Schema.Struct({
  label: Schema.String,
  amount: Schema.Number,
  wall: Schema.optionalKey(Wall),
  tiers: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PriceSetup = typeof PriceSetup.Type;

/** The supplier's list, kept as printed: base grid + adders, never pre-multiplied combos. */
export const PriceBookBody = Schema.Struct({
  effectiveNote: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  /** Supplier notes, one per line. */
  notes: Schema.optionalKey(Schema.String),
  tiers: Schema.Array(PriceTier),
  grades: Schema.Array(PriceGrade),
  adders: Schema.Array(PriceAdder),
  surcharges: Schema.Array(PriceSurcharge),
  sizeAdders: Schema.Array(PriceSizeAdder),
  setup: Schema.Array(PriceSetup),
  /** White liners are their own grade rows instead of an adder. */
  linerInGrades: Schema.optionalKey(Schema.Boolean),
  /** Whether the supplier's list states the flutes each grade comes in. */
  flutesStated: Schema.optionalKey(Schema.Boolean),
  /** Extra scores included free per sheet, as the supplier lists it; more are warned about. */
  extraScore: Schema.optionalKey(Schema.Number),
  /** Supplier's insert charge: `pct` % with a `min` per order (book currency). */
  insertCharge: Schema.optionalKey(Schema.Struct({ min: Schema.Number, pct: Schema.Number })),
});
export type PriceBookBody = typeof PriceBookBody.Type;

export class PriceBook extends Schema.Class<PriceBook>("PriceBook")({
  code: PriceBookCode,
  name: Schema.String,
  supplierCode: Schema.NullOr(AccountCode),
  currency: Currency,
  effectiveDate: IsoDate,
  body: PriceBookBody,
  active: Schema.Boolean,
  /** A new book whose first list is still to come: inactive until this day. */
  startsOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
  updatedAt: Schema.Date,
  updatedBy: Schema.NullOr(Schema.String),
}) {}

export class PriceBookVersion extends Schema.Class<PriceBookVersion>("PriceBookVersion")({
  id: RowId,
  bookCode: PriceBookCode,
  effectiveDate: IsoDate,
  body: PriceBookBody,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
}) {}

/** A book's new prices, saved ahead: they become the book on `effectiveDate`. */
export class ScheduledPriceBook extends Schema.Class<ScheduledPriceBook>("ScheduledPriceBook")({
  id: RowId,
  bookCode: PriceBookCode,
  effectiveDate: IsoDate,
  currency: Currency,
  body: PriceBookBody,
  reason: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
}) {}

/** An item or quote whose margin a board price change takes down, at its worst quantity. */
export class PriceImpactRow extends Schema.Class<PriceImpactRow>("PriceImpactRow")({
  kind: Schema.Literals(["item", "quote"]),
  /** The item number, or the quote number. */
  key: Schema.String,
  /** The item with its version, or the quote's reference. */
  label: Schema.String,
  status: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  /** What it sells at, per piece, CAD. */
  priceEach: Schema.Number,
  oldCostEach: Schema.Number,
  newCostEach: Schema.Number,
  oldMarginPct: Schema.Number,
  newMarginPct: Schema.Number,
}) {}

/** What a change to one price book does to the margins of items and open quotes. */
export class PriceBookImpact extends Schema.Class<PriceBookImpact>("PriceBookImpact")({
  bookCode: PriceBookCode,
  /** When the prices compared start; null when the book has only ever had one list. */
  effectiveDate: Schema.NullOr(IsoDate),
  /** Only margins under this are listed; null lists every margin that falls. */
  targetMarginPct: Schema.NullOr(Schema.Number),
  /** Lowest new margin first. */
  rows: Schema.Array(PriceImpactRow),
  /** How many items and open quotes were costed at both prices. */
  itemsChecked: NonNegativeInt,
  quotesChecked: NonNegativeInt,
  /** Current items never costed on the quote engine: nothing says what board they price from. */
  itemsNotCosted: NonNegativeInt,
}) {}

/** Changes to a rate table, saved ahead: they go in on `effectiveDate`. */
export class ScheduledQuotingRates extends Schema.Class<ScheduledQuotingRates>(
  "ScheduledQuotingRates",
)({
  id: RowId,
  ratesKey: Schema.String,
  effectiveDate: IsoDate,
  /** The figures that change, by their name in the table; the rest stay as they are that day. */
  changes: Schema.Record(Schema.String, Json),
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
}) {}

/** What a change to one rate table does to the margins of items and open quotes. */
export class QuotingRatesImpact extends Schema.Class<QuotingRatesImpact>("QuotingRatesImpact")({
  ratesKey: Schema.String,
  /** When the rates compared start; null when the table has had no change to compare with. */
  effectiveDate: Schema.NullOr(IsoDate),
  /** Only margins under this are listed; null lists every margin that falls. */
  targetMarginPct: Schema.NullOr(Schema.Number),
  /** Lowest new margin first. */
  rows: Schema.Array(PriceImpactRow),
  /** How many items and open quotes of the table's quote types were costed at both rates. */
  itemsChecked: NonNegativeInt,
  quotesChecked: NonNegativeInt,
  /** Current items never costed on the quote engine: nothing says which rates they use. */
  itemsNotCosted: NonNegativeInt,
}) {}

export const QuotingRatesImpactInput = Schema.Struct({
  ratesKey: Schema.String,
  /** A table not saved yet, to compare with today's. */
  value: Schema.optionalKey(Json),
  /** Waiting changes to compare with today's. With neither, the table's last change. */
  scheduledId: Schema.optionalKey(RowId),
  /** Defaults to the margin quotes must reach (Quoting rates, Approval); null for no limit. */
  targetMarginPct: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type QuotingRatesImpactInput = typeof QuotingRatesImpactInput.Type;

export const PriceBookImpactInput = Schema.Struct({
  code: PriceBookCode,
  /** The waiting prices to compare with today's. */
  scheduledId: Schema.optionalKey(RowId),
  /** A supplier increase of the book: before it and after it. */
  increaseId: Schema.optionalKey(RowId),
  /** Defaults to the margin quotes must reach (Quoting rates, Approval); null for no limit. */
  targetMarginPct: Schema.optionalKey(Schema.NullOr(Schema.Number)),
});
export type PriceBookImpactInput = typeof PriceBookImpactInput.Type;

export const UpsertPriceBookInput = Schema.Struct({
  code: PriceBookCode,
  name: Schema.NonEmptyString,
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  currency: Schema.optionalKey(Currency),
  effectiveDate: Schema.optionalKey(IsoDate),
  body: PriceBookBody,
  active: Schema.optionalKey(Schema.Boolean),
  /**
   * `updatedAt` of the book this was edited from. Given, the save is refused (`InvalidState`)
   * when someone has saved the book since: a save writes the whole book.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
  /**
   * The waiting prices this was edited from (`ScheduledPriceBook`): the save replaces them, on
   * the same date or another. `seenUpdatedAt` is then theirs.
   */
  scheduledId: Schema.optionalKey(RowId),
  /** Kept with the previous version in the history. */
  reason: Schema.optionalKey(Schema.String),
});
export type UpsertPriceBookInput = typeof UpsertPriceBookInput.Type;

/**
 * A board no price book lists, typed on the quote ("Add a board that isn't listed",
 * docs/quoting.md): what the supplier asked for it, everything included. It lives in the
 * quote's own inputs, so it stays with the quote, its requotes and its copies.
 */
export const CustomBoard = Schema.Struct({
  /** Per MSF, more than 0, in `currency`. */
  perMSF: Schema.Number.pipe(Schema.check(Schema.isGreaterThan(0))),
  /** Absent: CAD. */
  currency: Schema.optionalKey(Currency),
  /** Absent: the supplier is not on file, only named. */
  supplierCode: Schema.optionalKey(AccountCode),
  supplierName: Schema.String,
  /** The last day the price holds. Past it the quote carries a warning; nothing is refused. */
  goodUntil: Schema.optionalKey(IsoDate),
  /** Hex: the stock sheet whose cost this price is (docs/quoting.md, "Hex board"), not typed. */
  stockPartNo: Schema.optionalKey(Schema.String),
});
export type CustomBoard = typeof CustomBoard.Type;

/** One of a board's liners; `centre` on double wall only. */
export const LinerSide = Schema.Literals(["outside", "centre", "inside"]);
export type LinerSide = typeof LinerSide.Type;

/** What the estimator picked: base grade + liner + upgrades, priced from the books. */
export const BoardSpec = Schema.Struct({
  wall: Wall,
  flute: Schema.NullOr(Schema.String),
  grade: Schema.String,
  liner: Schema.Literals(["kraft", "white", "coated"]),
  upgrades: Schema.Record(Schema.String, Schema.Union([Schema.Boolean, Schema.String])),
  /** Ids of extra adders picked from the "every upgrade" list. */
  extras: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The liners each extra the supplier prices per liner goes on, by adder id. One not named here
   * is on one liner, the side not said: every quote before this was asked.
   */
  linerUpgrades: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(LinerSide))),
  whiteTo: Schema.optionalKey(Schema.String),
  /** Ordered sheet size in inches, for size adders. */
  sheetW: Schema.optionalKey(Schema.Number),
  sheetL: Schema.optionalKey(Schema.Number),
  /**
   * The corrugator scores the ordered sheet takes, inches: each part across it, in order. Sent
   * by the engine with the sheet size, for the supplier's score limits.
   */
  millScores: Schema.optionalKey(Schema.Array(Schema.Number)),
  /** 'auto' = cheapest book that can make it, in CAD; otherwise a book code. */
  supplier: Schema.String,
  /** A board the books don't list, with its typed price: the books and `supplier` are not read. */
  custom: Schema.optionalKey(CustomBoard),
  /**
   * The linerboard combination typed for this board ("Add a board that isn't listed"). Pricing
   * never reads it; converting the quote gives it to the item when its grade has another.
   */
  combination: Schema.optionalKey(BoardCombination),
  /**
   * Adds the price book's insert charge (`PriceBookBody.insertCharge`) to the order. Off unless
   * ticked: the suppliers' lists don't say when they charge it (docs/departures.md).
   */
  insertCharge: Schema.optionalKey(Schema.Literal(true)),
});
export type BoardSpec = typeof BoardSpec.Type;

/** A board and its price, to put on the board list for everyone (`addBoard`). */
export const AddBoardInput = Schema.Struct({
  /** Edge crush test, lb/in. */
  ect: EctValue,
  wall: Wall,
  flute: Schema.NonEmptyString.pipe(Schema.check(Schema.isMaxLength(4))),
  liner: Schema.Literals(["kraft", "white", "coated"]),
  supplierCode: AccountCode,
  perMSF: Schema.Number.check(within("price")).pipe(Schema.check(Schema.isGreaterThan(0))),
  /** Defaults to CAD. Must be the currency of the supplier's price book, when it has one. */
  currency: Schema.optionalKey(Currency),
  goodUntil: Schema.optionalKey(IsoDate),
  /** The board's linerboard combination: a new grade takes it, as does a grade without one. */
  combination: Schema.optionalKey(BoardCombination),
  /**
   * Make only what is missing and leave a price already listed as it is, instead of refusing a
   * board the supplier's book lists (converting a quote needs the grade, not a new price).
   */
  onlyMissing: Schema.optionalKey(Schema.Boolean),
});
export type AddBoardInput = typeof AddBoardInput.Type;

/** The records the board has now: its price book, its grade, and the supplier's price for it. */
export class AddedBoard extends Schema.Class<AddedBoard>("AddedBoard")({
  bookCode: PriceBookCode,
  bookName: Schema.String,
  /** The grade key a quote picks it by: "ECT93". */
  grade: Schema.String,
  materialId: RowId,
  /** The grade's name on the board list: "ECT 93 BC". */
  materialGrade: Schema.String,
  supplierMaterialId: RowId,
}) {}

// ---------------------------------------------------------------------------------------
// Settings

export const Benefits = Schema.Struct({
  cpp: NonNegative,
  ei: NonNegative,
  wcb: NonNegative,
  holidays: NonNegative,
  stat: NonNegative,
  misc: NonNegative,
});
export type Benefits = typeof Benefits.Type;

/** The cushion on the Bank of Canada's rate, 0 to 20%. */
export const FxBufferPct = Schema.Number.pipe(
  Schema.check(Schema.isBetween({ minimum: 0, maximum: MAX_FX_BUFFER_PCT })),
);

export const ApprovalSettings = Schema.Struct({
  /** 'all': every quote needs approval before it is sent or converted; 'off': none do. */
  required: Schema.Literals(["all", "off"]),
  /** Staff who may approve. Their own quotes need no approval; empty = nothing needs approval. */
  approvers: Schema.Array(StaffEmail),
  /**
   * Quotes whose largest break total is under this (CAD) approve themselves, unless a margin is
   * under `minMarginPct`; 0 = never.
   */
  autoApproveUnder: NonNegative,
  /** A quote with any price's margin below this % needs approval at any size; 0 = no minimum. */
  minMarginPct: NonNegative,
});
export type ApprovalSettings = typeof ApprovalSettings.Type;

/**
 * The margin a new quote starts at for one type of customer (their classification, Setup >
 * Codes), on one quote type or on every one.
 */
export const StartingMargin = Schema.Struct({
  classificationCode: Code,
  /** Null for every quote type. */
  quoteType: Schema.NullOr(
    Schema.Literals([
      "slotted",
      "pad",
      "tray",
      "wrap",
      "specialty",
      "diecut",
      "partition",
      "sheeter",
      "lamination",
      "custom_lamination",
      "kitting",
      "custom",
    ]),
  ),
  marginPct: Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 95 }))),
});
export type StartingMargin = typeof StartingMargin.Type;

/**
 * The margin a new `quoteType` quote starts at for a customer of `classificationCode`: the one
 * set for that quote type, else the one for every type; null when neither is set, and the quote
 * type's own rate table says.
 */
export const startingMarginFor = (
  margins: ReadonlyArray<StartingMargin>,
  classificationCode: string | null,
  quoteType: string,
): number | null => {
  const theirs = margins.filter((m) => m.classificationCode === classificationCode);
  const found =
    theirs.find((m) => m.quoteType === quoteType) ?? theirs.find((m) => m.quoteType === null);
  return found?.marginPct ?? null;
};

/** The longest terms or closing on a quote. */
export const QUOTE_TERMS_MAX = 8000;

/** Shared quoting settings. Every key has a default (`quoting/common.ts`). */
export const QuotingSettingsValue = Schema.Struct({
  benefits: Benefits,
  /**
   * CAD per USD when buying (USD price books), the rate a new quote starts with. While
   * `fxAuto` it is the Bank of Canada's latest rate plus `fxBufferPct`.
   */
  fxUSDCAD: Positive,
  /**
   * Whether `fxUSDCAD` follows the Bank of Canada's daily USD/CAD rate: a daily job, and
   * turning this on, set it to the latest rate plus the buffer. Off, staff type it in.
   */
  fxAuto: Schema.Boolean,
  /**
   * A cushion on the bank's rate while `fxAuto`, in % (2 turns 1.4449 into 1.4738): RL never
   * buys US dollars at the bank's own rate. 0 follows the bank's rate exactly.
   */
  fxBufferPct: FxBufferPct,
  /** CAD ÷ this = the US$ selling price shown on quotes; a new quote starts with it. */
  usdSell: Positive,
  /** Overhead % on labour (custom quotes). */
  overheadPct: NonNegative,
  /** Default extra sheets for set-up and spoilage, %. */
  oversPct: NonNegative,
  /** Offer the next quantity when it is within this % of a cheaper board tier. */
  nearBreakPct: NonNegative,
  /**
   * MSF of board: the breaks a quote starts at when it is priced by MSF, beside its small-run
   * column.
   */
  msfBands: Schema.Array(Positive).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(10),
    Schema.makeFilter((list) =>
      new Set(list).size < list.length ? "two bands are the same" : undefined,
    ),
  ),
  defaultValidDays: PositiveInt,
  /**
   * Terms printed on the customer's quote, as typed: each line prints as its own line and a
   * blank line starts a new paragraph.
   */
  terms: Schema.String,
  /**
   * A closing printed above the terms on the customer's quote (a line inviting questions and
   * a sign-off), kept line for line; blank prints none.
   */
  closing: Schema.String,
  /** Quantities may run this % over or under the order (printed on acknowledgements). */
  overUnderPct: NonNegative,
  /** Each quantity break is billed at least this, CAD (0 = no minimum). */
  minBreakValue: NonNegative,
  approval: ApprovalSettings,
  /**
   * Working days (Monday to Friday) after a quote is sent that its follow-up CRM task falls
   * due; 0 raises none (go-live questionnaire S4).
   */
  followUpDays: NonNegativeInt,
  /**
   * Working days after a quote is sent that a second follow-up task falls due, if the quote is
   * still open; 0 raises none. Later than `followUpDays` when both are set.
   */
  secondFollowUpDays: NonNegativeInt,
  /** The CRM task type of the follow-ups (OrderlineBOX's default is T1). */
  followUpTaskType: Code,
  /**
   * The pallet prices a quote picks from, with the one a new quote starts at marked. The prices
   * are null for staff without `prices.view`.
   */
  palletPrices: Schema.Array(PalletPriceOption).check(
    Schema.isMaxLength(12),
    Schema.makeFilter((list) =>
      list.filter((o) => o.isDefault).length > 1
        ? "only one pallet price can be the default"
        : new Set(list.map((o) => o.name.toLowerCase())).size < list.length
          ? "two pallet prices have the same name"
          : undefined,
    ),
  ),
  /**
   * US$ a pallet on orders in US dollars, whatever the item's Canadian price comes to; an item
   * with no pallet charge, or free pallets, keeps that. Null (the default) converts the item's
   * price at the order's rate. Null too for staff without `prices.view`.
   */
  usdPalletPrice: PalletPrice,
  /** Print an "Approved by" line on the customer's copy (off: customers send a PO instead). */
  printApprovalLine: Schema.Boolean,
  /** Print "Prices are valid until ..." after the terms. */
  printValidUntil: Schema.Boolean,
  /** What margin a new quote starts at, by type of customer; empty follows the rate tables. */
  startingMargins: Schema.Array(StartingMargin).check(
    Schema.isMaxLength(200),
    Schema.makeFilter((list) =>
      new Set(list.map((m) => `${m.classificationCode}|${m.quoteType ?? ""}`)).size < list.length
        ? "a customer type has two starting margins for the same quotes"
        : undefined,
    ),
  ),
});
export type QuotingSettingsValue = typeof QuotingSettingsValue.Type;

/**
 * A daily average US dollar rate the Bank of Canada published (Valet series FXUSDCAD):
 * Canadian dollars per US dollar, for one business day.
 */
export class FxRate extends Schema.Class<FxRate>("FxRate")({
  /** The business day the bank published the rate for. */
  rateDate: IsoDate,
  /** CA$ per US$. */
  rate: Positive,
  /** When RL One fetched and saved it. */
  fetchedAt: Schema.Date,
}) {}

/** A machine as the quote types read it from Setup › Machines (docs/quoting.md, "Machine rates"). */
export class QuotingMachine extends Schema.Class<QuotingMachine>("QuotingMachine")({
  code: Schema.String,
  description: Schema.String,
  operators: Schema.Number,
  /** Blanks (or sheets, on a machine that runs sheets) an hour. */
  runSpeed: Schema.Number,
  setupMinutes: Schema.Number,
  /** $ an hour for each operator, everything included. */
  labourRate: Schema.Number,
  /** $ an hour for the machine. */
  variableRate: Schema.Number,
  fixedRate: Schema.Number,
  /** The sheets it takes, sixteenths of an inch; null or left out where Setup has no limit. */
  minSheetWidth16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxSheetWidth16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  minSheetLength16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxSheetLength16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
}) {}

/**
 * Canadian dollars per US dollar today, to show and type a US dollar price as Canadian where no
 * order, invoice, quote or PO holds a rate of its own. Null when there is none, or for staff who
 * can't see the figures it converts.
 */
export class ExchangeRates extends Schema.Class<ExchangeRates>("ExchangeRates")({
  /** What RL buys at: the Bank of Canada's rate if under a week old, else Setup's buying rate. */
  buying: Schema.NullOr(Positive),
  /** What RL sells at: Setup's US$ selling divisor. */
  selling: Schema.NullOr(Positive),
  /** The standard US$ price per pallet, which a US$ order charges; null converts the item's. */
  usdPalletPrice: PalletPrice,
}) {}

/**
 * Settings and every saved rate table (raw, merged over engine defaults by the engine). Staff
 * with neither `costs.view` nor the workings (`seesQuoteWorkings`) get no rate tables or
 * books, and the engine's defaults for the costing settings (benefits, overhead, buying
 * exchange rate).
 */
export class QuotingSetup extends Schema.Class<QuotingSetup>("QuotingSetup")({
  settings: QuotingSettingsValue,
  /** Saved rate tables by rates key ('boxes', 'partition', ...). Missing = engine defaults. */
  rates: Schema.Record(Schema.String, Json),
  books: Schema.Array(PriceBook),
  /** The latest Bank of Canada USD/CAD rate RL One has saved; null before the first fetch. */
  fx: Schema.NullOr(FxRate),
  /**
   * Who board is bought from first (Setup > Board grades > Preferred suppliers): a quote whose
   * board has no supplier picked is priced from them. Goes with the price books.
   */
  supplierRules: Schema.Array(BoardSupplierPreference),
  /** Setup's active machines, which rate rows naming one read. Goes with the rate tables. */
  machines: Schema.Array(QuotingMachine),
}) {}

/**
 * Whether a member of staff gets the quoting engine's workings: a quote's `inputs` and
 * `results`, and the rate tables and price books in `getQuotingSetup` (which staff with
 * `costs.view` get too). The engine prices quotes in the browser from them, so they go to
 * whoever can edit quotes (sales included, though the editor hides cost panels from them)
 * and to whoever may see both costs and prices. Everyone else sees a saved quote's summary.
 */
export const seesQuoteWorkings = (can: (permission: Permission) => boolean): boolean =>
  can("estimating.edit") || (can("costs.view") && can("prices.view"));

// ---------------------------------------------------------------------------------------
// Quotes

/** Quote type ids. Engines in `./quoting/types/` implement each one. */
export const QuoteTypeId = Schema.Literals([
  "slotted",
  "pad",
  "tray",
  "wrap",
  "specialty",
  "diecut",
  "partition",
  "sheeter",
  "lamination",
  "custom_lamination",
  "kitting",
  "custom",
]);
export type QuoteTypeId = typeof QuoteTypeId.Type;

export const QuoteStatus = Schema.Literals(["draft", "sent", "won", "lost"]);
export type QuoteStatus = typeof QuoteStatus.Type;

export const ApprovalStatus = Schema.Literals([
  "none",
  "submitted",
  "approved",
  "changes",
  "rejected",
]);
export type ApprovalStatus = typeof ApprovalStatus.Type;

export const QuoteEventAction = Schema.Literals([
  "created",
  "submitted",
  "withdrawn",
  "approved",
  "changes",
  "rejected",
  /** An approver put an approved quote back to waiting for approval. */
  "approval_taken_back",
  "edited_after_approval",
  "sent",
  "won",
  "lost",
  "reopened",
  "converted",
  "duplicated",
  "requoted",
  "ai_reviewed",
  /** A box quote's blank size set by hand, changed or reset (the score editor). */
  "sheet_size",
  /** Moved to another quote type (`changeQuoteType`), with what it had no place for. */
  "type_changed",
  /** An order paid for its die, plates or tooling after it was made: no longer billed. */
  "tooling_paid",
  /** That order was cancelled, or no longer carries the charge: billed here again. */
  "tooling_billed_again",
]);
export type QuoteEventAction = typeof QuoteEventAction.Type;

/** Why a quote was requoted (rl-erp round 26). */
export const RequoteReason = Schema.Literals([
  "pricing",
  "price_increase",
  "spec_changed",
  "expired",
  "other",
]);
export type RequoteReason = typeof RequoteReason.Type;

/**
 * How the new version is priced (rl-erp round 26): the prices sent (as manual prices), those
 * prices raised by the customer's price increases that took effect since the quote date (as
 * manual prices), or today's costs.
 */
export const RequotePrices = Schema.Literals(["as_sent", "with_increase", "today"]);
export type RequotePrices = typeof RequotePrices.Type;

/** A price as it went to the customer. */
export const SentPrice = Schema.Struct({
  quantity: NonNegative,
  unitPrice: Schema.Number,
  total: Schema.Number,
});
export type SentPrice = typeof SentPrice.Type;

/**
 * Chance of winning a quote, in OrderlineBOX's CRM rating steps (go-live questionnaire S4).
 */
export const WIN_RATINGS = [0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100] as const;
export const WinRatingPct = Schema.Literals(WIN_RATINGS);
export type WinRatingPct = typeof WinRatingPct.Type;

/** The open follow-up CRM task chasing a sent quote. */
export class QuoteFollowUp extends Schema.Class<QuoteFollowUp>("QuoteFollowUp")({
  taskId: RowId,
  /** Staff email; null = nobody. */
  assignedTo: Schema.NullOr(StaffEmail),
  dueOn: IsoDate,
}) {}

/**
 * One version of a quote family: the first quote and every requote of it, in number order.
 * The quote itself is one of them.
 */
export class QuoteVersion extends Schema.Class<QuoteVersion>("QuoteVersion")({
  quoteNo: PositiveInt,
  reference: Schema.String,
  quoteDate: IsoDate,
  sentAt: Schema.NullOr(Schema.Date),
  status: Schema.Literals(["draft", "sent", "won", "lost"]),
  /** Why it was requoted ("" for the first quote). */
  reason: Schema.String,
  /** The prices it offers the customer; empty for staff without `prices.view`. */
  prices: Schema.Array(SentPrice),
  specNo: Schema.NullOr(ItemNo),
  /** When the customer approved it (marked won or converted); null unless won. */
  wonAt: Schema.NullOr(Schema.Date),
  /** The quantity ordered when it was won with a sales order; null otherwise. */
  wonQuantity: Schema.NullOr(NonNegative),
}) {}

/** A customer price increase that took effect after a quote's date. */
export class QuoteIncreaseApplied extends Schema.Class<QuoteIncreaseApplied>(
  "QuoteIncreaseApplied",
)({
  id: RowId,
  name: Schema.String,
  effectiveDate: IsoDate,
  /** This customer's % on that increase. */
  pct: Schema.Number,
}) {}

/**
 * The customer's price increases since a quote was dated (rl-erp's `incForQuote`): every
 * approved customer increase for its customer whose effective date is after the quote date
 * and on or before today, compounded. An undone increase is a draft again and does not count.
 */
export class QuotePriceIncrease extends Schema.Class<QuotePriceIncrease>("QuotePriceIncrease")({
  /** The compound multiplier, e.g. 1.0815 for +5% then +3%. */
  factor: Schema.Number,
  /** (factor − 1) × 100. */
  pct: Schema.Number,
  increases: Schema.Array(QuoteIncreaseApplied),
}) {}

/** How a quote reached the customer: emailed, handed over, read out on the phone, or another way. */
export const QuoteSendMethod = Schema.Literals(["email", "in_person", "phone", "other"]);
export type QuoteSendMethod = typeof QuoteSendMethod.Type;

/** A send recorded on the quote: how it went, who to, and the prices as sent. */
export class QuoteSend extends Schema.Class<QuoteSend>("QuoteSend")({
  id: PositiveInt,
  method: QuoteSendMethod,
  /** Email addresses or names, as typed; may be empty when it did not go by email. */
  recipients: Schema.Array(Schema.String),
  note: Schema.String,
  prices: Schema.Array(SentPrice),
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
}) {}

/**
 * What happened to an email RL One sent itself: `sent` (Microsoft accepted it), `logged`
 * (nothing went out: email isn't set up on this site, or staging held back every recipient)
 * or `failed` (Microsoft refused it or couldn't be reached).
 */
export const EmailOutcome = Schema.Literals(["sent", "logged", "failed"]);
export type EmailOutcome = typeof EmailOutcome.Type;

/**
 * An email of the quote sent from orders@rlpackaging.ca, or an attempt that did not go out
 * (docs/email.md). One that went out also recorded a send (`sendId`).
 */
export class QuoteEmail extends Schema.Class<QuoteEmail>("QuoteEmail")({
  id: PositiveInt,
  /** The `sends` entry it recorded; null when it did not go out. */
  sendId: Schema.NullOr(PositiveInt),
  /** Who it was addressed to (empty without `contacts.view`). */
  recipients: Schema.Array(Schema.String),
  /** Who was copied, and gets the replies: whoever pressed send (empty without `contacts.view`). */
  cc: Schema.Array(Schema.String),
  /** Addressed but not sent to: staging emails only @rlpackaging.ca addresses. */
  withheld: Schema.Array(Schema.String),
  subject: Schema.String,
  outcome: EmailOutcome,
  /** Why it was logged only or failed; empty when it went to everyone. */
  detail: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
}) {}

/**
 * The quote's key in URLs and RPCs. Staff and customers see `reference`, its item number
 * (ItemNumber.ts).
 */
export const QuoteNo = PositiveInt;

/** One block of the requirements page (Notion-style). Plain text only. */
export const QuoteNoteBlock = Schema.Struct({
  id: Schema.String,
  type: Schema.Literals(["p", "h1", "h2", "h3", "bullet", "todo", "callout", "quote", "divider"]),
  text: Schema.String,
  checked: Schema.optionalKey(Schema.Boolean),
});
export type QuoteNoteBlock = typeof QuoteNoteBlock.Type;

/**
 * A price column of the last calculation, with the selling price used. The prices and total
 * are null for staff without `prices.view`, the cost without `costs.view`, and the margin
 * without `prices.view` and `margins.view`.
 */
export class QuoteBreak extends Schema.Class<QuoteBreak>("QuoteBreak")({
  seq: PositiveInt,
  quantity: NonNegative,
  unitCost: Schema.NullOr(Schema.Number),
  /** The engine's price. */
  calcUnitPrice: Schema.NullOr(Schema.Number),
  /** The price quoted: the override when there is one. */
  unitPrice: Schema.NullOr(Schema.Number),
  priceOverride: Schema.Boolean,
  total: Schema.NullOr(Schema.Number),
  marginPct: Schema.NullOr(Schema.Number),
  labourHours: Schema.Number,
  /**
   * The delivered price per piece: the quoted price plus freight per piece, rounded as a unit
   * price (rl-erp's `unitPriceFreight`). Null when the quote prices no freight, and for staff
   * without `prices.view`.
   */
  deliveredUnitPrice: Schema.NullOr(Schema.Number),
  /** Billed at a minimum, so its total is the exact amount (on one quote, not in lists). */
  atMinimum: Schema.optionalKey(Schema.Boolean),
}) {}

/**
 * An approver's answer to one price of a quote, kept by its quantity: approved at the price it
 * had, with or without a lowest price it may be sold at, or not approved.
 */
export class QuotePriceApproval extends Schema.Class<QuotePriceApproval>("QuotePriceApproval")({
  quantity: NonNegative,
  approved: Schema.Boolean,
  /** The unit price it was given on; null for staff without `prices.view`, as is the minimum. */
  unitPrice: Schema.NullOr(Schema.Number),
  /**
   * The least it may be sold at: a price changed later that stays at or above it needs no new
   * approval. Null when none was set: any change goes back for approval.
   */
  minUnitPrice: Schema.NullOr(Schema.Number),
  decidedBy: Schema.NullOr(Schema.String),
  decidedAt: Schema.Date,
}) {}

/** An approver's decision on one price, as `decideQuote` takes it. */
export const QuotePriceDecision = Schema.Struct({
  quantity: NonNegative.check(atMost("quantity")),
  approved: Schema.Boolean,
  minUnitPrice: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("price")))),
});
export type QuotePriceDecision = typeof QuotePriceDecision.Type;

/** Whether two quantities are the same price break: they are kept to two decimals. */
export const sameQuantity = (a: number, b: number): boolean =>
  Math.round(a * 100) === Math.round(b * 100);

/**
 * Whether the prices of an approved quote still stand as approved after a change of price: each
 * one is an approved quantity at its approved price, or at or above its minimum. A price that was
 * refused stands only while it is not sent (`sent`).
 */
export const pricesStayApproved = (
  approvals: ReadonlyArray<
    Pick<QuotePriceApproval, "quantity" | "approved" | "minUnitPrice"> & {
      readonly unitPrice: number;
    }
  >,
  breaks: ReadonlyArray<{ readonly quantity: number; readonly unitPrice: number }>,
  sent: (quantity: number) => boolean,
): boolean =>
  approvals.length > 0 &&
  breaks.every((b) => {
    const given = approvals.find((a) => sameQuantity(a.quantity, b.quantity));
    if (!given) return false;
    if (!given.approved) return !sent(b.quantity);
    return (
      b.unitPrice === given.unitPrice ||
      (given.minUnitPrice !== null && b.unitPrice >= given.minUnitPrice)
    );
  });

/** How the customer's copy prints a price: each, per thousand (per M), or per set (a set is one piece quoted). */
export const QuotePriceUnit = Schema.Literals(["each", "per_m", "per_set"]);
export type QuotePriceUnit = typeof QuotePriceUnit.Type;

/**
 * Which of a quote's two prices the customer's copy gives, on a quote with a second one (a
 * partition assembled or not): both, the quote's own, or only the other. Converting starts from
 * the same one.
 */
export const QuoteCopyPrices = Schema.Literals(["both", "own", "other"]);
export type QuoteCopyPrices = typeof QuoteCopyPrices.Type;

/** The joins a quote offers; the field takes any text, and a quote keeps the one it has. */
export const QUOTE_JOINS = ["Glued", "Stitched", "Taped", "Unglued"] as const;

/**
 * What the customer's copy carries besides the prices (rl-erp's quote PDF, a copy of the
 * plant's paper quote form; docs/quoting.md, "The customer's copy"). Stored on the quote and
 * kept as sent with it.
 */
export class QuoteCopy extends Schema.Class<QuoteCopy>("QuoteCopy")({
  /** Our ref: our item number. */
  ourRef: Schema.String,
  /**
   * Your ref: what the customer calls the item (their part number or name, e.g. BOX32).
   * Staff screens call it "Customer's name for it"; it prints as "Your ref".
   */
  yourRef: Schema.String,
  /** How the box is joined (Glue, Stitch, ...); free text. */
  join: Schema.String,
  /** The print; blank prints PLAIN. */
  printed: Schema.String,
  priceUnit: QuotePriceUnit,
  /**
   * Ship to: one of the customer's delivery addresses; null = its default delivery address,
   * else the account address. Null for staff without `contacts.view`.
   */
  shipToAddressId: Schema.NullOr(RowId),
  /**
   * Break quantities not sent to the customer (the Send ticks beside the prices): left off the
   * customer's copy, the send record and the quote text. Approving and converting still see
   * them. They follow the quantity, like manual prices; none = every break is sent.
   */
  hiddenQuantities: Schema.Array(NonNegative),
  /** Print the delivered price beside the price (when the quote prices freight). */
  showDelivered: Schema.Boolean,
  /** Which prices it gives, on a quote with a second one. */
  prices: QuoteCopyPrices,
  /** A note to the customer, at the top of the copy. */
  note: Schema.String,
  /** Attention; blank = the quote's contact. Empty for staff without `contacts.view`. */
  attention: Schema.String,
  specialInstructions: Schema.String,
  /**
   * The name on the "Approved by" line; blank leaves the line to sign. The line prints only
   * when the quoting settings' `printApprovalLine` is on.
   */
  approvedBy: Schema.String,
  /**
   * What each pallet costs the customer, CAD, billed on its own and never in the unit price: 0
   * for free, null for no pallet charge. Null for staff without `prices.view`.
   */
  palletPrice: PalletPrice,
  /**
   * The pallet the price is for ("40 × 48"), printed beside it; blank says nothing. A new quote
   * takes the default pallet price's size; a custom pallet types its own.
   */
  palletSize: PalletSize,
}) {}

/** A change to the customer's copy fields: only the fields given change. */
export const QuoteCopyPatch = Schema.Struct({
  ourRef: Schema.optionalKey(Schema.String),
  yourRef: Schema.optionalKey(Schema.String),
  join: Schema.optionalKey(Schema.String),
  printed: Schema.optionalKey(Schema.String),
  priceUnit: Schema.optionalKey(QuotePriceUnit),
  shipToAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  hiddenQuantities: Schema.optionalKey(Schema.Array(NonNegative.check(atMost("quantity")))),
  showDelivered: Schema.optionalKey(Schema.Boolean),
  prices: Schema.optionalKey(QuoteCopyPrices),
  note: Schema.optionalKey(Schema.String),
  attention: Schema.optionalKey(Schema.String),
  specialInstructions: Schema.optionalKey(Schema.String),
  approvedBy: Schema.optionalKey(Schema.String),
  palletPrice: Schema.optionalKey(limited(PalletPrice, "price")),
  palletSize: Schema.optionalKey(PalletSize),
});
export type QuoteCopyPatch = typeof QuoteCopyPatch.Type;

/**
 * The terms a quote went to its customer with, kept when it was sent so a reprint shows the same
 * ones whatever Setup says later.
 */
export class QuoteSentTerms extends Schema.Class<QuoteSentTerms>("QuoteSentTerms")({
  /** The number of Setup's wording it followed (or started from, when `changed`). */
  version: PositiveInt,
  /** The day that wording was put in Setup. */
  versionDate: IsoDate,
  /** The terms were changed for this quote. */
  changed: Schema.Boolean,
  terms: Schema.String,
  closing: Schema.String,
  printValidUntil: Schema.Boolean,
}) {}

export class QuoteEvent extends Schema.Class<QuoteEvent>("QuoteEvent")({
  id: RowId,
  action: QuoteEventAction,
  note: Schema.String,
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
}) {}

const QuoteSummaryFields = {
  quoteNo: QuoteNo,
  /**
   * The quote number as shown: the number its item has or will have (CPP1001, CPP1001.1 for
   * a requote). XXX0001 while the quote has no customer; quotes numbered before item numbers
   * keep theirs (CPP0001, 10001).
   */
  reference: Schema.String,
  quoteType: QuoteTypeId,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The customer's rep; null without one. */
  repCode: Schema.NullOr(Code),
  title: Schema.String,
  /**
   * What the customer calls the item (their part number or name, e.g. BOX32): the copy's
   * "Your ref". It becomes the item's customer ref when the quote is converted.
   */
  yourRef: Schema.String,
  /** One line from the engine's describe(), e.g. "RSC 12 × 10 × 8 ID · C 32 ECT kraft". */
  description: Schema.String,
  quoteDate: IsoDate,
  validUntil: IsoDate,
  status: QuoteStatus,
  approvalStatus: ApprovalStatus,
  /**
   * Approval is required by the settings, or was asked for on a quote they let through
   * (`submitQuote`), and not yet given.
   */
  needsApproval: Schema.Boolean,
  /**
   * It rebuilds an item (`Quote.rebuild`), which needs its approval only to take its prices or
   * to send it to the customer.
   */
  rebuildsItem: Schema.Boolean,
  breaks: Schema.Array(QuoteBreak),
  /** Largest break total. Null for staff without `prices.view`. */
  topTotal: Schema.NullOr(Schema.Number),
  /** Lowest break margin %. Null with no breaks, and for staff who don't see margins. */
  minMarginPct: Schema.NullOr(Schema.Number),
  specNo: Schema.NullOr(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
  /** Its place in its family of requotes (1 for a quote never requoted) and the family size. */
  versionNo: PositiveInt,
  versionCount: PositiveInt,
  /**
   * The requote that replaced it, if any: the first that went to the customer. While the newer
   * version is still a draft this one is what the customer holds, so it can be won, lost or
   * converted as before.
   */
  replacedBy: Schema.NullOr(Schema.String),
  /**
   * A quantity's board has no price, so the cost leaves it out: its margins are null, for
   * nobody can say what they are (`Quote.costMissingWhy`).
   */
  costMissing: Schema.Boolean,
  /** Chance of winning, set by staff while the quote is a draft or sent. */
  winRatingPct: Schema.NullOr(WinRatingPct),
  /** Why it was lost (a `lost_reason` code) and that code's description. */
  lostReasonCode: Schema.NullOr(Code),
  lostReason: Schema.NullOr(Schema.String),
  /**
   * Converted by AI and not checked yet: it cannot be submitted, approved, sent, marked won,
   * printed for the customer or converted until someone marks it checked.
   */
  aiUnreviewed: Schema.Boolean,
  /** Item flags (Setup > Item flags): its quote sheet type's, and its item's own. */
  flagIds: Schema.optionalKey(FlagIds),
};

/**
 * "Won, waiting for conversion": the customer said yes and nobody has made the item yet. It is
 * a won quote with no item, and converting it is what finishes it. One replaced by a requote that
 * went to the customer waits for nothing: its newer version is the one to convert.
 */
export const awaitsConversion = (quote: {
  readonly status: QuoteStatus;
  readonly specNo: string | null;
  readonly replacedBy?: string | null;
}): boolean =>
  quote.status === "won" && quote.specNo === null && (quote.replacedBy ?? null) === null;

export class QuoteSummary extends Schema.Class<QuoteSummary>("QuoteSummary")(QuoteSummaryFields) {}

/**
 * A quote close to a size (`searchQuotesBySize`): one not yet made into an item, with the
 * size its engine describes. It carries no price or cost.
 */
export class QuoteSizeMatch extends Schema.Class<QuoteSizeMatch>("QuoteSizeMatch")({
  quoteNo: QuoteNo,
  reference: Schema.String,
  quoteType: QuoteTypeId,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  title: Schema.String,
  yourRef: Schema.String,
  description: Schema.String,
  quoteDate: IsoDate,
  status: QuoteStatus,
  /** The size the quote's engine describes (inside dimensions), sixteenths; depth 0 for a pad, a flat die-cut or a sheet. */
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  /** The three differences from the size searched for, added up. */
  difference16ths: Sixteenths,
}) {}

/**
 * A quote's prices from its smallest quantity up, as the quotes list shows them: the first is
 * the one a closed row shows.
 */
export const breaksByQuantity = <B extends Pick<QuoteBreak, "quantity" | "seq">>(
  breaks: ReadonlyArray<B>,
): ReadonlyArray<B> => [...breaks].sort((a, b) => a.quantity - b.quantity || a.seq - b.seq);

/**
 * New tooling a quote needs made (Trello card 69): a new steel die, a new set of print plates
 * and the plates' colours. When the quote is converted each proposes a tooling PO on Tooling to
 * order; nothing is bought until someone raises it.
 */
export const QuoteTooling = Schema.Struct({
  newDie: Schema.Boolean,
  newPlates: Schema.Boolean,
  /** The plates' ink colours, at most six. */
  plateColours: Schema.Array(Schema.NonEmptyString).pipe(Schema.check(Schema.isMaxLength(6))),
});
export type QuoteTooling = typeof QuoteTooling.Type;

/**
 * What an item (`itemNo`), a bought-in part (`partId`) or a part still on its own quote
 * (`quoteNo`) costs each, for a kitted quote.
 */
export class KitPartCost extends Schema.Class<KitPartCost>("KitPartCost")({
  itemNo: Schema.NullOr(ItemNo),
  partId: Schema.NullOr(RowId),
  /** With `itemNo` too once the quote has become an item. */
  quoteNo: Schema.NullOr(QuoteNo),
  name: Schema.String,
  /**
   * An item's or a quote's cost at each quantity it is priced at; one for a bought-in part, at 1: what the
   * stock on hand cost, else what a kit last said it costs. Empty when nothing says, and for
   * staff who see neither costs nor a quote's workings.
   */
  costs: Schema.Array(Schema.Struct({ qty: Positive, cost: NonNegative })),
}) {}

/** Who prepared a quote, as its customer's copy names them. */
export class QuoteAuthor extends Schema.Class<QuoteAuthor>("QuoteAuthor")({
  name: Schema.String,
  email: Schema.String,
  /** The rep they are (Setup › Users and roles), and that rep's phone (Setup › Codes). */
  repCode: Schema.NullOr(Code),
  phone: Schema.String,
}) {}

export class Quote extends Schema.Class<Quote>("Quote")({
  ...QuoteSummaryFields,
  /** What the customer pays in, so its price boxes are right before the customer has loaded. */
  customerCurrency: Schema.NullOr(Schema.String),
  /** Who prepared it; null while an imported quote belongs to nobody. */
  author: Schema.NullOr(QuoteAuthor),
  /**
   * Why the margin of the prices it sends can't be worked out ("the board has no price at 500
   * (…)"); null when it can. It can't go to the customer, be won or be converted until its board
   * has a price or an approver approves it knowing that.
   */
  costMissingWhy: Schema.NullOr(Schema.String),
  /** It is approved, and by somebody who said yes to the missing cost. */
  approvedWithoutCost: Schema.Boolean,
  /** The board and print the quote request asked for, in its words ("" when it said none). */
  asked: Schema.NullOr(Schema.Struct({ board: Schema.String, print: Schema.String })),
  contactId: Schema.NullOr(RowId),
  validDays: PositiveInt,
  lostNote: Schema.String,
  sentAt: Schema.NullOr(Schema.Date),
  /** The engine's inputs. Null for staff who don't see the workings (`seesQuoteWorkings`). */
  inputs: Json,
  /**
   * The engine's CalcResult (`quoting/types.ts`). Without `costs.view` only its one-time
   * charges and pallet (`{ oneTime, pallet? }`) remain, and those need `prices.view`; otherwise
   * it is null.
   */
  results: Json,
  /**
   * Manual unit prices keyed by quantity ("1000"); on a requote at the prices sent, also the
   * totals of breaks sent at a minimum ("total:1000", `sentPriceOverrides`). Beside each, what it
   * was typed against ("worked:1000", `quoting/typed-prices.ts`). Empty for staff without
   * `prices.view`.
   */
  priceOverrides: Schema.Record(Schema.String, NonNegative),
  /**
   * The US$ buying rate (CA$ per US$) the quote is costed at, saved with it so it prices the
   * same later whatever Setup's rate does (docs/quoting.md, "A quote's own exchange rates").
   * Null for a quote saved before quotes kept their rates (it follows Setup's), and for staff
   * who don't see the workings.
   */
  fxUSDCAD: Schema.NullOr(Positive),
  /**
   * The US$ selling divisor the quote uses (its customer's copy prints CAD ÷ this), saved with
   * it. Null for a quote saved before quotes kept their rates (it follows Setup's), and for
   * staff without `prices.view`.
   */
  usdSell: Schema.NullOr(Positive),
  customerNotes: Schema.String,
  internalNotes: Schema.String,
  notesDoc: Schema.Array(QuoteNoteBlock),
  /** New die or plates to make for it. */
  tooling: QuoteTooling,
  /** What the customer's copy carries besides the prices. */
  copy: QuoteCopy,
  /** The terms typed for this quote alone; null follows Setup's. */
  ownTerms: Schema.NullOr(Schema.String),
  /** The terms it went out with; null until it is sent, and on quotes sent before they were kept. */
  sentTerms: Schema.NullOr(QuoteSentTerms),
  /** The item's minimum, how often it is ordered and its lead time; the item takes them. */
  ordering: ItemOrdering,
  /** The multi-part quote it is a part of; null on its own. */
  set: Schema.NullOr(QuoteSet),
  events: Schema.Array(QuoteEvent),
  /**
   * The item version it rebuilds ("Rebuild from quote", `startItemRebuild`): the quote is
   * applied to that item (`applyItemRebuild`), not converted to a new one. `notes` say what the
   * item could not tell the quote. Null for any other quote.
   */
  rebuild: Schema.NullOr(
    Schema.Struct({
      specNo: ItemNo,
      versionNo: PositiveInt,
      notes: Schema.Array(Schema.String),
    }),
  ),
  /** The quote this one requotes, and every version of the family (this one included). */
  requoteOf: Schema.NullOr(Schema.String),
  versions: Schema.Array(QuoteVersion),
  /** Each time it was sent, newest last. Their prices are empty without `prices.view`. */
  sends: Schema.Array(QuoteSend),
  /** Each email of it sent from orders@, or tried, newest last. */
  emails: Schema.Array(QuoteEmail),
  /**
   * The customer's price increases since the quote date, for a sent, won or lost quote with a
   * customer, and for an old quote read in from its letter whatever its status; null for any
   * other draft (saving prices it at today's costs) and when none has taken effect.
   */
  priceIncreaseSince: Schema.NullOr(QuotePriceIncrease),
  /** The open follow-up task raised when it was sent, if any. */
  followUp: Schema.NullOr(QuoteFollowUp),
  /** The quote request it answers, if it was started from one. */
  quoteRequestNo: Schema.NullOr(RowId),
  /**
   * The approver's answer to each price, on an approved quote; empty on one not approved, and on
   * one approved as a whole before prices were answered one by one.
   */
  priceApprovals: Schema.Array(QuotePriceApproval),
  /** The signed-in user may put its approval back to waiting (`takeBackQuoteApproval`). */
  canTakeBackApproval: Schema.Boolean,
  /** Who may decide its approval now (empty when nobody needs to). */
  canApprove: Schema.Boolean,
  /**
   * Whose prices it carries: who last changed its customer, inputs or prices, other than an
   * approver; its author until then. Approval goes by them, and they may withdraw it.
   */
  pricedBy: Schema.NullOr(Schema.String),
  updatedBy: Schema.NullOr(Schema.String),
  /** The quote was read from an old file by AI; null when a person made it. */
  aiConversion: Schema.NullOr(AiConversion),
  /**
   * What an old quote's letter says it was priced at, by date and quantity, oldest first. It
   * goes on the item when the quote is converted. Empty for a quote made in RL One.
   */
  priceHistory: Schema.Array(SpecPriceHistoryRow),
  /** The latest of `priceHistory`, with the customer's increases since; null without any. */
  lastPriced: Schema.NullOr(LastPriced),
}) {}

/** The most quotes `listQuotes` sends, newest first. */
export const QUOTE_LIST_LIMIT = 1000;

export const QuoteFilter = Schema.Struct({
  status: Schema.optionalKey(QuoteStatus),
  approvalStatus: Schema.optionalKey(ApprovalStatus),
  customerCode: Schema.optionalKey(AccountCode),
  quoteType: Schema.optionalKey(QuoteTypeId),
  /** Only quotes the signed-in user created, and those that answer a request they logged. */
  mine: Schema.optionalKey(Schema.Boolean),
  /** Only quotes waiting for the signed-in user's approval. */
  awaitingMyApproval: Schema.optionalKey(Schema.Boolean),
  /**
   * Quote number (CPP0001, CPP, 0001 or 1: an exact number comes first), or title,
   * description, the customer's name for the item (your ref) or customer contains.
   */
  search: Schema.optionalKey(Schema.String),
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /**
   * Only quotes won from this day, and up to this one, by the day the customer accepted: what
   * the dashboard's "Quotes won" counts, so an item quoted again to fill it in is left out.
   */
  wonFrom: Schema.optionalKey(IsoDate),
  wonTo: Schema.optionalKey(IsoDate),
  /** Only drafts and sent quotes past their valid-until date. */
  expired: Schema.optionalKey(Schema.Boolean),
  /** Only lost quotes with this lost reason. */
  lostReasonCode: Schema.optionalKey(Code),
  /** Only the quote converted to this spec. */
  specNo: Schema.optionalKey(ItemNo),
  /** True: only quotes converted by AI that nobody has checked yet. False: all but those. */
  aiUnreviewed: Schema.optionalKey(Schema.Boolean),
  /**
   * Only drafts that can go to the customer now: priced, checked if converted by AI, and
   * approved or not needing approval under today's rules.
   */
  readyToSend: Schema.optionalKey(Schema.Boolean),
  /** Only quotes won and waiting to be made into items (`awaitsConversion`). */
  awaitingConversion: Schema.optionalKey(Schema.Boolean),
});
export type QuoteFilter = typeof QuoteFilter.Type;

/**
 * The columns the quotes list can be sorted by on the server. The prices and the margin are
 * the ones at the quote's smallest quantity.
 */
export const quoteSorts = [
  "reference",
  "customer",
  "title",
  "quoteType",
  "minQty",
  "unitPrice",
  "margin",
  "total",
  "winRating",
  "status",
  "approval",
  "quoteDate",
  "author",
] as const;
export type QuoteSort = (typeof quoteSorts)[number];

/** Where a quote stands on approval in the list: `needs` is one not submitted that needs it. */
export const QuoteApprovalState = Schema.Literals([
  "none",
  "needs",
  "submitted",
  "approved",
  "changes",
  "rejected",
]);
export type QuoteApprovalState = typeof QuoteApprovalState.Type;

/**
 * One page of the quotes list (`pageQuotes`), searched, filtered and sorted on the server.
 * Newest first unless `sort` says otherwise; then a quote number typed exactly comes first. A
 * sort by a price needs `prices.view` and one by the margin `margins.view` too: without, the list
 * stays newest first.
 */
export const PageQuotesInput = Schema.Struct({
  ...QuoteFilter.fields,
  /** Any of these statuses. */
  statuses: Schema.optionalKey(Schema.Array(QuoteStatus)),
  approvals: Schema.optionalKey(Schema.Array(QuoteApprovalState)),
  quoteTypes: Schema.optionalKey(Schema.Array(QuoteTypeId)),
  /** Any of these customers; "" is a quote with none. */
  customerCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** For customers of any of these reps; "" is a quote whose customer has none, or no customer. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Started by any of these staff (user ids); "" is a quote with no author on file. */
  authors: Schema.optionalKey(Schema.Array(Schema.String)),
  sort: Schema.optionalKey(ListSort(quoteSorts)),
  ...PageRequest,
});
export type PageQuotesInput = typeof PageQuotesInput.Type;

/** Who the quotes on file are for, their reps and who started them, by name: the list's filters. */
export class QuoteFilterOptions extends Schema.Class<QuoteFilterOptions>("QuoteFilterOptions")({
  customers: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
  reps: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
  authors: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
}) {}

/** Which follow-up of a sent quote: the first (`followUpDays`) or the second. */
export const QuoteFollowUpRound = Schema.Literals([1, 2]);
export type QuoteFollowUpRound = typeof QuoteFollowUpRound.Type;

/** An open follow-up CRM task of a sent quote that has fallen due. */
export class QuoteFollowUpDue extends Schema.Class<QuoteFollowUpDue>("QuoteFollowUpDue")({
  taskId: RowId,
  round: QuoteFollowUpRound,
  dueOn: IsoDate,
  quoteNo: QuoteNo,
  reference: Schema.String,
  title: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** When the quote was last sent. */
  sentAt: Schema.NullOr(Schema.Date),
  /** Chance of winning, if rated. */
  winRatingPct: Schema.NullOr(WinRatingPct),
}) {}

/**
 * The signed-in user's quote follow-ups due today or earlier, most recently sent first, with
 * the working days each round falls after the send (quoting settings).
 */
export class QuoteFollowUps extends Schema.Class<QuoteFollowUps>("QuoteFollowUps")({
  firstDays: NonNegativeInt,
  secondDays: NonNegativeInt,
  due: Schema.Array(QuoteFollowUpDue),
}) {}

/** Lost quotes for one reason (`lostReasonCode` null: recorded without one). */
export class LostReasonCount extends Schema.Class<LostReasonCount>("LostReasonCount")({
  lostReasonCode: Schema.NullOr(Code),
  description: Schema.String,
  count: NonNegativeInt,
  /** Sum of each quote's largest break total. */
  value: Schema.Number,
}) {}

/**
 * Totals for the quotes a filter matches (no list limit). The pipeline is the sent quotes not
 * replaced by a requote: their value is each one's largest break total, weighted by its win
 * rating (an unrated quote adds its value but nothing weighted).
 *
 * The status counts take every matching quote, requoted ones included: `sentValue` sums each
 * sent quote's largest break total and `expiredCount` counts the sent quotes whose
 * `validUntil` is before today on the business calendar.
 */
export class QuoteListSummary extends Schema.Class<QuoteListSummary>("QuoteListSummary")({
  draftCount: NonNegativeInt,
  sentCount: NonNegativeInt,
  sentValue: Schema.Number,
  expiredCount: NonNegativeInt,
  /** Every won quote, those still to be converted included. */
  wonCount: NonNegativeInt,
  /** Won and waiting to be made into items (`awaitsConversion`). */
  toConvertCount: NonNegativeInt,
  openCount: NonNegativeInt,
  openValue: Schema.Number,
  weightedValue: Schema.Number,
  unratedCount: NonNegativeInt,
  lostCount: NonNegativeInt,
  lostByReason: Schema.Array(LostReasonCount),
  /** Submitted quotes the signed-in user may approve: the "Needs my approval" tab. */
  awaitingMyApprovalCount: NonNegativeInt,
  /** Converted by AI and not checked yet. */
  aiUnreviewedCount: NonNegativeInt,
}) {}

/** The quote types a Custom quote can be moved to (docs/quoting.md, "Changing a quote's type"). */
export const QuoteMoveType = Schema.Literals(["tray", "diecut", "slotted", "pad"]);
export type QuoteMoveType = typeof QuoteMoveType.Type;

/** The most quotes one preview takes: a page of the list. */
export const MAX_QUOTE_TYPE_CHANGES = 100;

/** A break of a quote before and after its type changes. */
export class QuoteTypeChangeBreak extends Schema.Class<QuoteTypeChangeBreak>(
  "QuoteTypeChangeBreak",
)({
  quantity: NonNegative,
  /** Null for staff without `prices.view`, as is the new one. */
  unitPrice: Schema.NullOr(Schema.Number),
  newUnitPrice: Schema.NullOr(Schema.Number),
  /** Typed by a person: it stays as it is. */
  typed: Schema.Boolean,
}) {}

/** What moving a quote to another type does, before anyone agrees to it. */
export class QuoteTypeChange extends Schema.Class<QuoteTypeChange>("QuoteTypeChange")({
  quoteNo: QuoteNo,
  reference: Schema.String,
  title: Schema.String,
  quoteType: QuoteTypeId,
  /** Its own words for what it is, on a Custom quote: "Tray". */
  style: Schema.String,
  /** The type asked for, else the one its style says; null when a person has to pick. */
  to: Schema.NullOr(QuoteMoveType),
  /** Why it cannot be moved; null when it can. */
  blocked: Schema.NullOr(Schema.String),
  /** What the new type has no place for, each named. */
  lost: Schema.Array(Schema.String),
  /** What to look at after: figures the quote never had, and what stands in for them. */
  check: Schema.Array(Schema.String),
  breaks: Schema.Array(QuoteTypeChangeBreak),
  /** The approval it has goes, as after any change to what is priced. */
  clearsApproval: Schema.Boolean,
}) {}

export const CreateQuoteInput = Schema.Struct({
  quoteType: QuoteTypeId,
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  title: Schema.optionalKey(Schema.String),
  /** What the customer calls the item (e.g. BOX32): the copy's "Your ref". */
  yourRef: Schema.optionalKey(Schema.String),
  /** Omit for the engine's defaults. */
  inputs: Schema.optionalKey(Json),
  /** The quote was read from an old file by AI: it waits for a check before it goes anywhere. */
  aiConversion: Schema.optionalKey(AiConversionInput),
  /**
   * The quote request it answers: it takes the request's customer, contact, title, details and
   * files, except where given here.
   */
  requestNo: Schema.optionalKey(RowId),
});
export type CreateQuoteInput = typeof CreateQuoteInput.Type;

export const SaveQuoteInput = Schema.Struct({
  quoteNo: QuoteNo,
  /**
   * `updatedAt` of the quote as the editor loaded it. Given, the save is refused (`InvalidState`)
   * when someone has saved the quote since: its price goes by every input together.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  title: Schema.optionalKey(Schema.String),
  quoteDate: Schema.optionalKey(IsoDate),
  validDays: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(3650))),
  inputs: Schema.optionalKey(Json),
  /** The type `inputs` are for: refused when the quote has been moved to another since. */
  quoteType: Schema.optionalKey(QuoteTypeId),
  priceOverrides: Schema.optionalKey(
    Schema.Record(Schema.String, NonNegative.check(atMost("price"))),
  ),
  /** The quote's own US$ buying rate (CA$ per US$); its board is costed at it. */
  fxUSDCAD: Schema.optionalKey(Positive.check(atMost("exchangeRate"))),
  /** The quote's own US$ selling divisor. */
  usdSell: Schema.optionalKey(Positive.check(atMost("price"))),
  customerNotes: Schema.optionalKey(Schema.String),
  internalNotes: Schema.optionalKey(Schema.String),
  notesDoc: Schema.optionalKey(Schema.Array(QuoteNoteBlock)),
  /**
   * New die or plates to make. Like the internal notes it can change on a sent or won quote:
   * it says what to buy, not what the customer was quoted.
   */
  tooling: Schema.optionalKey(QuoteTooling),
  /** The customer's copy fields to change (kept as sent once the quote is sent). */
  copy: Schema.optionalKey(QuoteCopyPatch),
  /** Terms for this quote alone; null goes back to Setup's. */
  ownTerms: Schema.optionalKey(
    Schema.NullOr(Schema.String.pipe(Schema.check(Schema.isMaxLength(QUOTE_TERMS_MAX)))),
  ),
  /** Replaces all three. */
  ordering: Schema.optionalKey(limited(ItemOrdering, "quantity")),
});
export type SaveQuoteInput = typeof SaveQuoteInput.Type;

/** A board picked in the convert dialog: a supplier's grade or a stock board, at most one. */
export const ConversionBoardChoice = Schema.Struct({
  supplierMaterialId: Schema.optionalKey(RowId),
  stockBoardPartId: Schema.optionalKey(RowId),
});
export type ConversionBoardChoice = typeof ConversionBoardChoice.Type;

/**
 * The machine picked for a quoted step (`ConversionStep.step`). It comes before the one its rate
 * names, for this item only; a rate that names none keeps it.
 */
export const StepMachineChoice = Schema.Struct({
  step: Schema.String,
  machineCode: MachineCode,
});
export type StepMachineChoice = typeof StepMachineChoice.Type;

export const ConvertQuoteInput = Schema.Struct({
  quoteNo: QuoteNo,
  /** Breaks to carry to the spec as its quantity breaks; omit for all. */
  breakSeqs: Schema.optionalKey(Schema.Array(PositiveInt)),
  /**
   * The board the job is cut from: a supplier's grade (`supplierMaterialId`) or a stock board
   * part (`stockBoardPartId`), at most one. Omit both for the board `previewQuoteConversion`
   * suggests; a quote that priced a board and has no suggestion is refused until one is given.
   */
  supplierMaterialId: Schema.optionalKey(RowId),
  stockBoardPartId: Schema.optionalKey(RowId),
  /**
   * Sell the quote's second price (a partition shipped the other way): the item, its price breaks
   * and the order are that one. Omit for what the customer's copy gives (`QuoteCopy.prices`).
   */
  otherPrice: Schema.optionalKey(Schema.Boolean),
  /**
   * The RL One style; omit for the quote's own (`previewQuoteConversion`'s `suggestedStyle`,
   * added to Styles when RL One does not have it in the quote's flute), null for none.
   */
  styleId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Machines for the steps whose rate names none, so they go on the route, or to use in place of
   * the rate's. Each is put on its rate too, unless that names one, so the next quote does not ask.
   */
  machines: Schema.optionalKey(
    Schema.Array(StepMachineChoice).pipe(Schema.check(Schema.isMaxLength(50))),
  ),
  /** Pieces per pallet; omit for what the quote holds. */
  palletQty: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /**
   * The pallet type (Setup > Codes) the item ships on; omit for the one of the quote's pallet
   * size, null for none.
   */
  palletTypeCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The cutting die's number; omit for what the quote holds. */
  dieRef: Schema.optionalKey(Schema.String),
  /**
   * New die or plates to put on Tooling to order. Omit for the quote's ticks, and for what it
   * charges when the job is made here, whether or not the die has a number.
   */
  newTooling: Schema.optionalKey(
    Schema.Struct({ newDie: Schema.Boolean, newPlates: Schema.Boolean }),
  ),
  /**
   * The spec's (and the order's) delivery address; omit for the quote's Ship to, else the
   * customer's default, else their only one. null for none: it ships to the customer's own
   * address. An order for a customer with several and no default is refused until one is picked.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Buy the product in rather than make it (`receive_to_stock`: received into stock and
   * shipped from here; `supplier_despatch`: the supplier ships it). The spec is bought in, so
   * its order line raises no job and needs no board or route.
   */
  boughtIn: Schema.optionalKey(Schema.Literals(["receive_to_stock", "supplier_despatch"])),
  /**
   * A kitted quote's components (docs/quote-to-invoice-gaps.md 1.4): existing items or
   * bought-in parts, each with how many go in one kit. The item becomes a kit of them. Required
   * with `order` (a kit is ordered with its components); refused on other quote types.
   */
  components: Schema.optionalKey(
    Schema.Array(SpecComponentInput).pipe(Schema.check(Schema.isMaxLength(20))),
  ),
  /**
   * The board for each piece in `previewQuoteConversion`'s `pieces`, in the same order; omit a
   * piece's (or the whole list) for the board picked above, else the piece's suggestion.
   */
  pieceBoards: Schema.optionalKey(Schema.Array(Schema.NullOr(ConversionBoardChoice))),
  /** A laminated box's inner sleeve board; omit for the suggested one. */
  innerBoard: Schema.optionalKey(ConversionBoardChoice),
  /**
   * Amounts for the quote's one-time charges still to be confirmed, by the charge's key. One
   * left out is not charged: the item and the order get none until someone adds it.
   */
  confirmedCharges: Schema.optionalKey(
    Schema.Record(Schema.String, NonNegative.check(atMost("amount"))),
  ),
  /**
   * Raise the item's break prices and the order's price by the customer's price increases
   * since the quote date (`Quote.priceIncreaseSince`). Omit to keep the quote's prices;
   * refused when there is no increase.
   */
  withIncrease: Schema.optionalKey(Schema.Boolean),
  /**
   * Convert at the prices typed on the quote though the material behind them has no price
   * (`QuoteConversionPreview.unpriced`): the item's cost then leaves its board out. Without it
   * such a quote is refused, unless it is bought in (nothing is made from that board). A price
   * nobody typed is refused too, unless an approver approved it knowing that.
   */
  acceptNoCost: Schema.optionalKey(Schema.Boolean),
  /** Also order one break: on a new sales order, or as a line of an open one. */
  order: Schema.optionalKey(
    Schema.Struct({
      breakSeq: PositiveInt,
      /**
       * Add the line and the one-time charges to this open order of the customer instead of
       * raising a new one, so quotes won on one PO go on one order. It ships to that order's
       * address, in that order's currency.
       */
      addToOrderNo: Schema.optionalKey(PositiveInt),
      /** Defaults to the break's quantity. */
      quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
      /**
       * The break whose price to use when `quantity` is not one the quote priced: the largest
       * below it, chosen by whoever converts, as order entry offers it. Without it an order
       * between breaks is refused.
       */
      priceBreakSeq: Schema.optionalKey(PositiveInt),
      /** Omit for today plus the quote's lead time, else the sales lead time (System parameters). */
      requiredDate: Schema.optionalKey(IsoDate),
      /** The customer's PO; omit when adding to an order for that order's own. */
      customerOrderRef: Schema.optionalKey(Schema.String),
      /**
       * Send the order's jobs that need board to whoever decides where it comes from (Board
       * decisions), as order entry's tick does. Omit to leave them on Board to order.
       */
      sendForBoardDecision: Schema.optionalKey(Schema.Boolean),
      /**
       * Bill the truck freight the quote works out beside its price
       * (`QuoteConversionPreview.freight`) as a charge on the order. Billed when omitted: it is
       * part of what was quoted.
       */
      chargeFreight: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type ConvertQuoteInput = typeof ConvertQuoteInput.Type;

/**
 * The largest customer's copy PDF a quote email attaches: 1.5 MB, 2 MB once base64-encoded, well
 * under the 3 MB Microsoft Graph takes inline (docs/email.md). A quote's PDF is a few dozen KB.
 */
export const QUOTE_PDF_MAX_BYTES = 1.5 * 1024 * 1024;

/** The customer's copy PDF a quote email attaches, base64 on the wire. */
export const QuotePdfAttachment = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter((bytes: Uint8Array) =>
    bytes.length === 0
      ? "The PDF is empty"
      : bytes.length > QUOTE_PDF_MAX_BYTES
        ? "The PDF is over 1.5 MB"
        : // Every PDF starts "%PDF-".
          String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-"
          ? "Not a PDF"
          : undefined,
  ),
);

/** What emailing a quote did: the quote as it now stands, and the email's own record. */
export class QuoteEmailed extends Schema.Class<QuoteEmailed>("QuoteEmailed")({
  quote: Quote,
  email: QuoteEmail,
}) {}

export class ConvertQuoteResult extends Schema.Class<ConvertQuoteResult>("ConvertQuoteResult")({
  quote: Quote,
  specNo: ItemNo,
  /** The items made for the product's pieces, in `pieces` order; empty for one item. */
  pieceSpecNos: Schema.Array(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
}) {}

/** A board the convert dialog offers: a supplier's grade or a stock board part. */
export class ConversionBoard extends Schema.Class<ConversionBoard>("ConversionBoard")({
  kind: Schema.Literals(["supplier", "stock"]),
  /** The supplier material's id, or the stock board part's. */
  id: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Supplier: who sells it. */
  supplierCode: Schema.NullOr(AccountCode),
  supplierName: Schema.NullOr(Schema.String),
  /** Stock: the part number and the sheet size in inches. */
  partNo: Schema.NullOr(Schema.String),
  sheetW: Schema.NullOr(Schema.Number),
  sheetL: Schema.NullOr(Schema.Number),
  /** Same grade, flute and liner as the board the quote priced. */
  matches: Schema.Boolean,
}) {}

/** A step of the quoted job and whether it reaches the spec's route. */
export class ConversionStep extends Schema.Class<ConversionStep>("ConversionStep")({
  label: Schema.String,
  /** The machine the quoting rate row names, if any. */
  machineCode: Schema.NullOr(Schema.String),
  /**
   * Why it does not reach the route: the rate row names no machine, or names one RL One
   * does not have (or that is inactive). null when it does.
   */
  problem: Schema.NullOr(Schema.Literals(["no_machine", "unknown_machine"])),
  /** What a machine picked for it is sent under; steps on one rate share it. */
  step: Schema.String,
  /** A machine picked for it is kept on its rate, for the next quote. */
  remembered: Schema.Boolean,
}) {}

/** The RL One style a quote's style words mean, in the flute it is quoted in. */
export const ConversionStyle = Schema.Struct({
  /** Null when RL One does not have it in that flute yet: converting adds it to Styles. */
  id: Schema.NullOr(RowId),
  styleNo: StyleNo,
  fluteCode: FluteCode,
  description: Schema.String,
});
export type ConversionStyle = typeof ConversionStyle.Type;

/** A job of an item with steps left off its route, and whether they can go on it. */
export const MissingStepsJob = Schema.Struct({
  woNo: PositiveInt,
  /** Why the job is left as it is (it has started, or is closed); null when they go on it. */
  leftAlone: Schema.NullOr(Schema.String),
});
export type MissingStepsJob = typeof MissingStepsJob.Type;

/**
 * The quoted steps an item's notes say are not on its route, because their rates named no
 * machine when the quote was converted (docs/quoting.md, "Steps left off the route").
 */
export class MissingRouteSteps extends Schema.Class<MissingRouteSteps>("MissingRouteSteps")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  steps: Schema.Array(ConversionStep),
  /** Steps the notes name that the item's costing no longer has: to add by hand. */
  byHand: Schema.Array(Schema.String),
  /** The jobs of this version whose notes carry them. */
  jobs: Schema.Array(MissingStepsJob),
}) {}

export const AddMissingRouteStepsInput = Schema.Struct({
  specNo: ItemNo,
  versionNo: PositiveInt,
  /**
   * Machines for the steps whose rate still names none (one left out stays in the notes), or to
   * use in place of the one a rate names, on this item only.
   */
  machines: Schema.optionalKey(
    Schema.Array(StepMachineChoice).pipe(Schema.check(Schema.isMaxLength(50))),
  ),
  /** Add nothing: the steps are on the route already, or not needed. Only the note goes. */
  noteOnly: Schema.optionalKey(Schema.Boolean),
});
export type AddMissingRouteStepsInput = typeof AddMissingRouteStepsInput.Type;

/** A board choice by kind and id, as the preview suggests it. */
const BoardRef = Schema.Struct({ kind: Schema.Literals(["supplier", "stock"]), id: RowId });

/**
 * The supplier whose price a quantity of the quote was worked out on, and the board that goes
 * with it: a bigger quantity can be cheapest from somebody else.
 */
export const ConversionPricedBy = Schema.Struct({
  seq: PositiveInt,
  /** The price list's supplier, as the quote names it. */
  supplier: Schema.String,
  /** That supplier on file; null when the price list goes with none (Setup › Board prices). */
  supplierCode: Schema.NullOr(AccountCode),
  /** The board conversion uses when this quantity is ordered and none is picked. */
  suggestedBoard: Schema.NullOr(BoardRef),
});
export type ConversionPricedBy = typeof ConversionPricedBy.Type;

/**
 * A piece of a product made of several (a partition's long and short pieces, a custom quote's
 * board lines): converting makes it an item of its own, and the product a kit of the pieces.
 */
export class ConversionPiece extends Schema.Class<ConversionPiece>("ConversionPiece")({
  key: Schema.String,
  label: Schema.String,
  /** Pieces in one finished unit: the kit's quantity per kit. */
  perUnit: Schema.Number,
  /** The piece's blank, inches. */
  blankW: Schema.Number,
  blankL: Schema.Number,
  boardLabel: Schema.NullOr(Schema.String),
  boardRequired: Schema.Boolean,
  /** The board the quote priced, to fill in "Add it to the board list"; null for chipboard. */
  board: Schema.NullOr(BoardSpec),
  suggestedBoard: Schema.NullOr(BoardRef),
  /** Who each quantity was priced on; empty for chipboard. */
  pricedBy: Schema.Array(ConversionPricedBy),
  /** The boards in `boards` that match this piece's board. */
  matchingBoards: Schema.Array(BoardRef),
  /** Steps that cut the piece; the unit's own steps are the preview's `steps`. */
  steps: Schema.Array(ConversionStep),
}) {}

/** A laminated box's inner sleeve board: what the quote priced and what matches it. */
export class ConversionInnerBoard extends Schema.Class<ConversionInnerBoard>(
  "ConversionInnerBoard",
)({
  boardLabel: Schema.String,
  board: Schema.NullOr(BoardSpec),
  suggestedBoard: Schema.NullOr(BoardRef),
  /** Who each quantity was priced on. */
  pricedBy: Schema.Array(ConversionPricedBy),
  matchingBoards: Schema.Array(BoardRef),
}) {}

/**
 * The roll a chipboard partition or sheeter quote is cut from, and the roll grade (Setup >
 * Roll grades) that matches it. The item carries it as its board, which is how roll demand
 * finds its jobs.
 */
export const ConversionRollGrade = Schema.Struct({
  /** As the quote names it. */
  quoted: Schema.String,
  /** The active roll grade it matches; null when none does. */
  code: Schema.NullOr(Schema.String),
  /** The grade's supplier. */
  supplierCode: Schema.NullOr(AccountCode),
  /**
   * No supplier's board grade carries the roll grade yet: converting adds it to the board list
   * from the grade's supplier.
   */
  adds: Schema.Boolean,
});
export type ConversionRollGrade = typeof ConversionRollGrade.Type;

/** What converting a quote will write, and what the convert dialog must ask for. */
export class QuoteConversionPreview extends Schema.Class<QuoteConversionPreview>(
  "QuoteConversionPreview",
)({
  quoteNo: QuoteNo,
  /** The rate table (Setup > Quoting rates) the quote type's machines are set on. */
  ratesKey: Schema.String,
  /** The board the quote priced, in words; null when it priced none. */
  boardLabel: Schema.NullOr(Schema.String),
  /** The quote priced a board the job must be cut from, so the spec needs one. */
  boardRequired: Schema.Boolean,
  /** That board, to fill in "Add it to the board list" when no RL One grade matches it. */
  board: Schema.NullOr(BoardSpec),
  /** For a job cut from rolls; null for one cut from board. */
  rollGrade: Schema.NullOr(ConversionRollGrade),
  /** Boards that match first, then every other active board. */
  boards: Schema.Array(ConversionBoard),
  /** The board conversion uses when none is picked. */
  suggestedBoard: Schema.NullOr(
    Schema.Struct({ kind: Schema.Literals(["supplier", "stock"]), id: RowId }),
  ),
  /** Who each quantity was priced on; empty for a job cut from rolls, or with no board. */
  pricedBy: Schema.Array(ConversionPricedBy),
  /** The quote's style in words ("RSC", "Pad"), and the RL One style it means. */
  style: Schema.String,
  suggestedStyle: Schema.NullOr(ConversionStyle),
  palletQty: NonNegativeInt,
  /** The pallet the quote is for ("40 × 48"), blank when it names none, and its type if any. */
  palletSize: Schema.String,
  suggestedPalletType: Schema.NullOr(Schema.String),
  /** What the quote charges new tooling for: the dialog ticks it to go on Tooling to order. */
  chargedTooling: Schema.Struct({ die: Schema.Boolean, plates: Schema.Boolean }),
  /** One-time charges quoted "to be confirmed": the dialog asks for their amounts. */
  unconfirmedCharges: Schema.Array(Schema.Struct({ key: Schema.String, label: Schema.String })),
  dieRef: Schema.String,
  dieCut: Schema.Boolean,
  /** Print colours the quote priced; 0 when plain. */
  colours: NonNegativeInt,
  /** The name of each colour, "" for one the quote leaves unnamed; empty when it names none. */
  inkNames: Schema.Array(Schema.String),
  steps: Schema.Array(ConversionStep),
  /** A kitted quote: the dialog asks for the kit's components (`components`). */
  kit: Schema.Boolean,
  /** Pieces that each become an item, the product a kit of them; empty for one item. */
  pieces: Schema.Array(ConversionPiece),
  /** A laminated box's inner sleeve board; null otherwise. */
  innerBoard: Schema.NullOr(ConversionInnerBoard),
  /**
   * The breaks whose material has no price, and why: their cost leaves it out. One whose price
   * somebody typed, or an approver approved knowing that (both `typed`), can still be converted (`acceptNoCost`); the others need the quote put right.
   */
  unpriced: Schema.Array(
    Schema.Struct({ seq: PositiveInt, why: Schema.String, typed: Schema.Boolean }),
  ),
  /** What the quote's size is missing ("The box has no depth"): it can't be converted until then. */
  missingSize: Schema.NullOr(Schema.String),
  /** Truck freight the quote works out beside its price, per piece in C$, by break. */
  freight: Schema.Array(Schema.Struct({ seq: PositiveInt, each: NonNegative })),
}) {}

// ---------------------------------------------------------------------------------------
// Price increases

export const PriceIncreaseKind = Schema.Literals(["supplier", "customer"]);
export type PriceIncreaseKind = typeof PriceIncreaseKind.Type;

export const PriceIncreaseCustomer = Schema.Struct({
  customerCode: AccountCode,
  customerName: Schema.optionalKey(Schema.String),
  /** The account is a prospect (read only; set on what the server returns). */
  prospect: Schema.optionalKey(Schema.Boolean),
  pct: Schema.Number,
  /** Required whenever pct differs from the default. */
  reason: Schema.String,
});
export type PriceIncreaseCustomer = typeof PriceIncreaseCustomer.Type;

/**
 * How a supplier increase rounds the new grade prices (OrderlineBOX PCKs005's rounding): not
 * at all (4 dp), to the nearest whole unit of the book's currency, up to the next, or down.
 */
export const PriceIncreaseRounding = Schema.Literals(["none", "nearest", "up", "down"]);
export type PriceIncreaseRounding = typeof PriceIncreaseRounding.Type;

/** Which products a customer increase raises: by the style's non-corrugated flag. */
export const PriceIncreaseProductType = Schema.Literals(["all", "corrugated", "non_corrugated"]);
export type PriceIncreaseProductType = typeof PriceIncreaseProductType.Type;

/**
 * Which specs a customer increase raises by status: `current` live and approved (the
 * default), `live` live only, `pending` pending and unapproved only (their quoted breaks).
 */
export const PriceIncreaseSpecStatus = Schema.Literals(["current", "live", "pending"]);
export type PriceIncreaseSpecStatus = typeof PriceIncreaseSpecStatus.Type;

/**
 * The limits of an increase (OrderlineBOX PCKs005 and PCKm004). Supplier: `gradeIds` (the
 * book's grade rows it raises; empty raises the whole book) and `rounding`. Customer: the
 * specs it raises, and whether prospects may be covered. A customer price list follows its
 * part's spec; with any spec limit set, a price list for a part with no spec is left alone.
 */
const PriceIncreaseScopeFields = {
  gradeIds: Schema.Array(Schema.String),
  rounding: PriceIncreaseRounding,
  /** Only specs of this style number (any flute). */
  styleNo: Schema.NullOr(Schema.String),
  productType: PriceIncreaseProductType,
  specStatus: PriceIncreaseSpecStatus,
  /** Only specs with stock on hand. */
  stockedOnly: Schema.Boolean,
  /** Only specs raised before this date. */
  raisedBefore: Schema.NullOr(IsoDate),
  /** Prospects may be among its customers. */
  includeProspects: Schema.Boolean,
  /** Item numbers it leaves alone. */
  excludeItems: Schema.Array(Schema.String),
  /** Board grades it leaves alone: items made from one, and parts of that material. */
  excludeGrades: Schema.Array(Schema.String),
};

export class PriceIncrease extends Schema.Class<PriceIncrease>("PriceIncrease")({
  id: RowId,
  kind: PriceIncreaseKind,
  name: Schema.String,
  status: Schema.Literals(["draft", "applied"]),
  effectiveDate: IsoDate,
  defaultPct: Schema.Number,
  bookCode: Schema.NullOr(PriceBookCode),
  /**
   * Records an increase the prices already include (a supplier's list, or a customer increase
   * from before RL One) without changing any price. A record-only customer increase still
   * counts in the increases since a quote or a last order.
   */
  recordOnly: Schema.Boolean,
  includeSetup: Schema.Boolean,
  notes: Schema.String,
  customers: Schema.Array(PriceIncreaseCustomer),
  ...PriceIncreaseScopeFields,
  /**
   * When it was approved (status `applied`) and by whom. A customer increase approved before
   * its effective date changes no order price until that date (go-live questionnaire Q7).
   */
  appliedAt: Schema.NullOr(Schema.Date),
  appliedBy: Schema.NullOr(Schema.String),
  /** Approved and its effective date has come: orders dated from today take its prices. */
  inEffect: Schema.Boolean,
  /** A supplier increase approved ahead: its book is raised on the effective date. */
  bookPending: Schema.Boolean,
  createdAt: Schema.Date,
}) {}

const PriceIncreaseDraftFields = {
  kind: PriceIncreaseKind,
  name: Schema.NonEmptyString,
  effectiveDate: IsoDate,
  defaultPct: Schema.Number.check(within("percent")),
  bookCode: Schema.optionalKey(Schema.NullOr(PriceBookCode)),
  recordOnly: Schema.optionalKey(Schema.Boolean),
  includeSetup: Schema.optionalKey(Schema.Boolean),
  notes: Schema.optionalKey(Schema.String),
  /** Customer increases: the customers it covers and any that differ from the default. */
  customers: Schema.optionalKey(limited(Schema.Array(PriceIncreaseCustomer), "percent")),
  /** The limits (`PriceIncreaseScopeFields`); each defaults to no limit. */
  gradeIds: Schema.optionalKey(Schema.Array(Schema.String)),
  rounding: Schema.optionalKey(PriceIncreaseRounding),
  styleNo: Schema.optionalKey(Schema.NullOr(Schema.String)),
  productType: Schema.optionalKey(PriceIncreaseProductType),
  specStatus: Schema.optionalKey(PriceIncreaseSpecStatus),
  stockedOnly: Schema.optionalKey(Schema.Boolean),
  raisedBefore: Schema.optionalKey(Schema.NullOr(IsoDate)),
  includeProspects: Schema.optionalKey(Schema.Boolean),
  excludeItems: Schema.optionalKey(Schema.Array(Schema.String)),
  excludeGrades: Schema.optionalKey(Schema.Array(Schema.String)),
};

/** What a draft increase says; a saved `PriceIncrease` is one too. */
export const PriceIncreaseDraft = Schema.Struct(PriceIncreaseDraftFields);
export type PriceIncreaseDraft = typeof PriceIncreaseDraft.Type;

export const SavePriceIncreaseInput = Schema.Struct({
  /** Omit to create. */
  id: Schema.optionalKey(RowId),
  ...PriceIncreaseDraftFields,
  /** The draft as the form opened with it: refused when somebody else has changed it since. */
  seen: Schema.optionalKey(PriceIncreaseDraft),
});
export type SavePriceIncreaseInput = typeof SavePriceIncreaseInput.Type;

/** Per customer: what the increase does to their prices, and the board cost it answers. */
export class PriceIncreaseImpactRow extends Schema.Class<PriceIncreaseImpactRow>(
  "PriceIncreaseImpactRow",
)({
  customerCode: AccountCode,
  customerName: Schema.String,
  pct: Schema.Number,
  /**
   * Sales in the last 12 months, C$: all of them, or only of the items it raises when it is
   * limited to some.
   */
  annualSales: Schema.Number,
  revenueIncrease: Schema.Number,
  /** Live specs whose prices it raises. */
  specCount: NonNegativeInt,
}) {}

/** A supplier increase's change to one grade row of its book: each tier's price before and after. */
export class PriceIncreaseGradeChange extends Schema.Class<PriceIncreaseGradeChange>(
  "PriceIncreaseGradeChange",
)({
  gradeId: Schema.String,
  label: Schema.String,
  oldPrices: Schema.Array(Schema.NullOr(Schema.Number)),
  newPrices: Schema.Array(Schema.NullOr(Schema.Number)),
}) {}

export class PriceIncreaseImpact extends Schema.Class<PriceIncreaseImpact>("PriceIncreaseImpact")({
  increaseId: RowId,
  rows: Schema.Array(PriceIncreaseImpactRow),
  /**
   * Supplier increases: the book's tier labels and each grade it raises, old and new prices
   * (for a draft, what applying it now would set). Empty for customer increases, record-only
   * ones and callers without `costs.view`.
   */
  tierLabels: Schema.Array(Schema.String),
  grades: Schema.Array(PriceIncreaseGradeChange),
  totalRevenueIncrease: Schema.Number,
  /**
   * Estimated yearly board cost increase from the supplier increases since the last customer
   * increase. Null for callers without `costs.view`.
   */
  boardCostIncrease: Schema.NullOr(Schema.Number),
}) {}

/** One price on a customer's increase letter: a price band or a quoted quantity break. */
export class PriceIncreaseLetterItem extends Schema.Class<PriceIncreaseLetterItem>(
  "PriceIncreaseLetterItem",
)({
  /** The part (spec.version, e.g. 200257.001). */
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  /** The customer's own reference for the part. */
  customerRef: Schema.String,
  /** `band`: their price list for the part (repeat orders); `break`: a quoted quantity. */
  basis: Schema.Literals(["band", "break"]),
  /** The band's starting quantity, or the break's quantity. */
  quantity: Schema.Number,
  /** Per piece, whatever the price unit, in the letter's currency. */
  oldPrice: Schema.Number,
  newPrice: Schema.Number,
  /** EAC, THO or LOT: how the price reads. */
  priceUnitCode: Schema.String,
}) {}

/**
 * The letter that tells a customer about an increase: who, the % and the date it starts,
 * and each of their prices before and after. For a draft the prices are what approving it
 * now would set; once approved, what it set.
 */
export class PriceIncreaseLetter extends Schema.Class<PriceIncreaseLetter>("PriceIncreaseLetter")({
  increaseId: RowId,
  increaseName: Schema.String,
  status: Schema.Literals(["draft", "applied"]),
  effectiveDate: IsoDate,
  customerCode: AccountCode,
  customerName: Schema.String,
  address: PrintedAddress,
  currencyCode: Schema.String,
  pct: Schema.Number,
  items: Schema.Array(PriceIncreaseLetterItem),
}) {}

/**
 * How an open order line's price goes up with an increase:
 *
 * - `file`: its price is one the increase raised, so it takes the price raised from it;
 * - `percent`: it came from file but nothing there is at it any more, so it goes up by the
 *   customer's %;
 * - `typed`: somebody typed it, or rolled it back from an earlier increase. The % is proposed,
 *   and only a person puts it on: shipping leaves it alone.
 */
export const IncreaseLineBasis = Schema.Literals(["file", "percent", "typed"]);
export type IncreaseLineBasis = typeof IncreaseLineBasis.Type;

/**
 * An open order line entered before a customer increase, with something left to ship and
 * invoice, that is still at its price before it (docs/sales.md, "Increases on open orders").
 */
export class IncreaseOrderLine extends Schema.Class<IncreaseOrderLine>("IncreaseOrderLine")({
  lineId: RowId,
  orderNo: PositiveInt,
  lineNo: PositiveInt,
  orderDate: IsoDate,
  customerCode: AccountCode,
  customerPo: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(PositiveInt),
  description: Schema.String,
  /** The next date it is due: a call-off's, when it has a schedule. */
  nextDueOn: IsoDate,
  quantity: Schema.Number,
  /** What has not shipped: what the new price is for. */
  leftToShip: Schema.Number,
  currencyCode: Schema.String,
  /** The order's rate to Canadian dollars; null in Canadian dollars. */
  exchangeRate: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  /** Per the line's price unit, in the order's currency. */
  price: Schema.Number,
  newPrice: Schema.Number,
  basis: IncreaseLineBasis,
  /** The increase the new price goes up to: the latest, when it waits for several. */
  increaseId: RowId,
  increaseName: Schema.String,
  effectiveDate: IsoDate,
}) {}

/** Raise open order lines to an increase, at the prices on the list when it was read. */
export const RaiseOrderLinePricesInput = Schema.Struct({
  increaseId: RowId,
  lines: Schema.NonEmptyArray(
    Schema.Struct({ lineId: RowId, newPrice: Schema.Number.check(within("price")) }),
  ).check(Schema.isMaxLength(500)),
});
export type RaiseOrderLinePricesInput = typeof RaiseOrderLinePricesInput.Type;

/** Leave open order lines at the price before an increase, as an exception, with the reason. */
export const KeepOrderLinePricesInput = Schema.Struct({
  increaseId: RowId,
  lineIds: Schema.NonEmptyArray(RowId).check(Schema.isMaxLength(500)),
  reason: Schema.NonEmptyString,
});
export type KeepOrderLinePricesInput = typeof KeepOrderLinePricesInput.Type;

// ---------------------------------------------------------------------------------------
// Stock sheets (rl-erp round 21): full stock sheets on hand for a quote's board

/** What a quote's board is matched to stock on (quoting/stock-sheets.ts `stockBoardQuery`). */
export const StockSheetQuery = Schema.Struct({
  wall: Wall,
  flute: Schema.NullOr(Schema.String),
  grade: Schema.String,
  liner: Schema.Literals(["kraft", "white", "coated"]),
});
export type StockSheetQuery = typeof StockSheetQuery.Type;

/** An active stock board size with free stock, whose grade matches the board asked for. */
export class StockSheet extends Schema.Class<StockSheet>("StockSheet")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** The board grade as RL One names it, e.g. "ECT 32 C". */
  materialGrade: Schema.String,
  /** Deckle and chop, inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  /** Free stock: on open pallets not allocated to a job. */
  onHand: Schema.Number,
  /** All stock on open pallets, allocated included. */
  physical: Schema.Number,
  /** Locations of the free pallets, most stock first. */
  locations: Schema.Array(Schema.String),
  /**
   * What a free sheet cost, CAD: its pallets' average, else the part's sheet cost. Null when
   * neither is on file, or for staff who see neither costs nor a quote's workings.
   */
  unitCost: Schema.NullOr(Schema.Number),
}) {}

// ---------------------------------------------------------------------------------------
// RPCs

const QuoteRef = { quoteNo: QuoteNo };

/** What `searchQuotesBySize` and `pageQuotesBySize` filter by. */
const searchQuotesBySizeFilters = {
  length16ths: Sixteenths.check(atMost("sixteenths")),
  width16ths: Sixteenths.check(atMost("sixteenths")),
  depth16ths: Sixteenths.check(atMost("sixteenths")),
  /** Allowed difference per dimension; default `SPEC_SIZE_TOLERANCE_16THS` (1"). */
  tolerance16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  customerCode: Schema.optionalKey(AccountCode),
};

export class QuoteRpcs extends RpcGroup.make(
  // Settings, rate tables and price books (everything the engine needs, in one call).
  Rpc.make("getQuotingSetup", {
    success: QuotingSetup,
  }),
  Rpc.make("updateQuotingSettings", {
    /** Top-level keys replace; omitted keys keep their value. */
    payload: { settings: Schema.Record(Schema.String, Json) },
    success: QuotingSetup,
    error: ValidationFailed,
  }),
  /** The latest saved Bank of Canada USD/CAD rate (null before the first fetch). */
  Rpc.make("latestFxRate", {
    success: Schema.NullOr(FxRate),
  }),
  /** Today's buying and selling rates, for the Canadian figure beside a US dollar one. */
  Rpc.make("getExchangeRates", {
    success: ExchangeRates,
  }),
  /**
   * Fetches the Bank of Canada's latest USD/CAD rate now, saves it, and sets the buying FX
   * to it while `fxAuto` is on. Fails when the bank can't be reached or sends no rate.
   */
  Rpc.make("refreshFxRate", {
    success: QuotingSetup,
    error: ValidationFailed,
  }),
  /**
   * Existing items by their pallet charge against the default pallet price, for "Apply to
   * items" to say how many each choice changes (Trello card 123).
   */
  Rpc.make("countItemPalletCharges", {
    success: ItemPalletChargeCounts,
  }),
  /**
   * Gives existing items the default pallet price, in place on every version that is not dead
   * of each item that is not archived: those with no pallet charge, or all of each. `price` is
   * the default the caller was shown; it is refused (`InvalidState`) when the default has no
   * price or has changed since. Order lines and invoices keep what they took. Each item's
   * History records the change. Needs `prices.edit` as well as `setup.edit` (`Forbidden`).
   */
  Rpc.make("applyItemPalletCharge", {
    payload: { scope: ItemPalletChargeScope, price: NonNegative.check(atMost("price")) },
    success: AppliedItemPalletCharge,
    error: Schema.Union([InvalidState, Forbidden]),
  }),
  /**
   * Replaces a rate table. With `seen` (the table saved when the edit started, null for none)
   * it is refused (`InvalidState`) when someone has saved it since. With an `effectiveDate` to
   * come, what differs from today's table waits in `listScheduledQuotingRates` and goes in on
   * that day; `scheduledId` names the waiting changes this was edited from, which the save
   * replaces. One set of changes waits per table and day (`InvalidState`).
   */
  Rpc.make("setQuotingRates", {
    payload: {
      ratesKey: Schema.String,
      value: Json,
      seen: Schema.optionalKey(Schema.NullOr(Json)),
      effectiveDate: Schema.optionalKey(IsoDate),
      scheduledId: Schema.optionalKey(RowId),
    },
    success: QuotingSetup,
    error: Schema.Union([InvalidState, NotFound, ValidationFailed]),
  }),
  /** Rate changes waiting for their day, soonest first. */
  Rpc.make("listScheduledQuotingRates", {
    payload: {},
    success: Schema.Array(ScheduledQuotingRates),
  }),
  /** Drops waiting changes: the rate table stays as it is. */
  Rpc.make("cancelScheduledQuotingRates", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /**
   * The items and open quotes whose margin a rate change takes under a target: a table not
   * saved yet or waiting changes against today's table, or else the table's last change. Each is
   * costed at both rates with its saved costing; its selling price stays.
   */
  Rpc.make("quotingRatesImpact", {
    payload: QuotingRatesImpactInput,
    success: QuotingRatesImpact,
    error: Schema.Union([NotFound, Forbidden, ValidationFailed]),
  }),

  Rpc.make("listPriceBooks", {
    payload: { includeInactive: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(PriceBook),
  }),
  /**
   * Saves a book. With an `effectiveDate` to come, the prices (body, currency and date) wait in
   * `listScheduledPriceBooks` and become the book on that day; its name, supplier and whether it
   * is active change now. A new book saved ahead is inactive until then. Returns the book as it
   * is now. InvalidState: someone saved it since, or other prices already wait for that date.
   */
  Rpc.make("upsertPriceBook", {
    payload: limited(UpsertPriceBookInput, "quantity"),
    success: PriceBook,
    error: Schema.Union([InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * Puts a board on the board list for everyone, all or nothing: its grade (material), the
   * supplier's price for it, and a row in the supplier's price book (a new book when the
   * supplier has none). Uses the records that already exist; refuses (AlreadyExists) a board
   * the supplier's book lists, unless `onlyMissing`.
   */
  Rpc.make("addBoard", {
    payload: AddBoardInput,
    success: AddedBoard,
    error: Schema.Union([AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("listPriceBookHistory", {
    payload: { code: PriceBookCode },
    success: Schema.Array(PriceBookVersion),
    error: NotFound,
  }),
  /** Prices waiting for their day, soonest first: one book's, or every book's. */
  Rpc.make("listScheduledPriceBooks", {
    payload: { code: Schema.optionalKey(PriceBookCode) },
    success: Schema.Array(ScheduledPriceBook),
  }),
  /** Drops waiting prices: the book stays as it is. */
  Rpc.make("cancelScheduledPriceBook", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /**
   * The items and open quotes whose margin a price change takes under a target: waiting prices or
   * an increase against today's book, or else the book's last change against the version before.
   * Each is costed at both prices with its saved costing; its selling price stays.
   */
  Rpc.make("priceBookImpact", {
    payload: PriceBookImpactInput,
    success: PriceBookImpact,
    error: Schema.Union([NotFound, Forbidden]),
  }),
  Rpc.make("restorePriceBook", {
    payload: { code: PriceBookCode, versionId: RowId },
    success: PriceBook,
    error: NotFound,
  }),

  // Quotes
  Rpc.make("listQuotes", {
    payload: QuoteFilter,
    success: Schema.Array(QuoteSummary),
  }),
  Rpc.make("pageQuotes", {
    payload: PageQuotesInput,
    success: ListPage(QuoteSummary),
  }),
  Rpc.make("listQuoteFilterOptions", {
    success: QuoteFilterOptions,
  }),
  /**
   * Quotes not yet made into items whose length, width and depth are each within a tolerance
   * of a size, closest first (OrderlineBOX PCKe027, where a quote is a spec). A quote that
   * was requoted is left out for the requote; a converted one is found as its item
   * (`searchSpecsBySize`).
   */
  Rpc.make("searchQuotesBySize", {
    payload: { ...searchQuotesBySizeFilters, ...Paging },
    success: Schema.Array(QuoteSizeMatch),
  }),
  /** `searchQuotesBySize` a page at a time, with no cap. */
  Rpc.make("pageQuotesBySize", {
    payload: { ...searchQuotesBySizeFilters, ...PageRequest },
    success: ListPage(QuoteSizeMatch),
  }),
  Rpc.make("summarizeQuotes", {
    payload: QuoteFilter,
    success: QuoteListSummary,
  }),
  /** The signed-in user's open quote follow-ups that have fallen due. */
  Rpc.make("listMyQuoteFollowUps", {
    success: QuoteFollowUps,
  }),
  Rpc.make("getQuote", {
    payload: QuoteRef,
    success: Quote,
    error: NotFound,
  }),
  Rpc.make("createQuote", {
    payload: CreateQuoteInput,
    success: Quote,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("saveQuote", {
    payload: SaveQuoteInput,
    success: Quote,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      InvalidState,
      UnknownReference,
      ValidationFailed,
    ]),
  }),
  /**
   * What `changeQuoteType` would do to each quote, in the order asked: what does not carry
   * across, what to check, and each break's price before and after. Quotes not on file are left
   * out. Without `to`, each goes where its own style says.
   */
  Rpc.make("previewQuoteTypeChange", {
    payload: {
      quoteNos: Schema.Array(QuoteNo).pipe(
        Schema.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_QUOTE_TYPE_CHANGES)),
      ),
      to: Schema.optionalKey(QuoteMoveType),
    },
    success: Schema.Array(QuoteTypeChange),
  }),
  /**
   * Moves a draft Custom quote to the type it really is. The quote stays the same record; typed
   * prices and quantities do not move, and History names what did not carry across.
   */
  Rpc.make("changeQuoteType", {
    payload: { ...QuoteRef, to: QuoteMoveType },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("duplicateQuote", {
    payload: {
      ...QuoteRef,
      /** Quote the copy to another customer. */
      customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
      /** Keep the quote's exchange rates; by default the copy takes Setup's current ones. */
      keepRates: Schema.optionalKey(Schema.Boolean),
      /** The quote request the copy answers too (`ValidationFailed` when it is closed). */
      requestNo: Schema.optionalKey(RowId),
    },
    success: Quote,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("deleteQuote", {
    payload: QuoteRef,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Moves a quote on. `won` before it is converted is "won, waiting for conversion": whoever
   * converts finds it in To convert, and until then it can go back to `sent` (or `draft`, when it
   * was never sent) or be lost after all. A lost quote goes back the same way.
   */
  Rpc.make("setQuoteStatus", {
    payload: {
      ...QuoteRef,
      status: QuoteStatus,
      /** With `lost`. */
      lostReasonCode: Schema.optionalKey(Code),
      note: Schema.optionalKey(Schema.String),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, UnknownReference]),
  }),
  /** Sets or clears the chance of winning on a draft or sent quote. */
  Rpc.make("rateQuote", {
    payload: { ...QuoteRef, winRatingPct: Schema.NullOr(WinRatingPct) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Marks a quote converted by AI as checked: someone has compared it with its source file
   * and corrected it. It can then be submitted, sent and converted. Kept in its history.
   */
  Rpc.make("markQuoteAiReviewed", {
    payload: QuoteRef,
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Sends a quote to the approvers. One the settings let through (an approver's own, or under
   * the auto-approve limit) may be submitted too, and is then held until it is approved or
   * withdrawn, as any other. Refused when approval is off.
   */
  Rpc.make("submitQuote", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The author or an approver takes a submitted quote back out of approval (to `none`). */
  Rpc.make("withdrawQuote", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * An approver's answer. Approving can answer price by price (`prices`): a price left out is
   * approved with no minimum, and one not approved is taken off what the customer gets and cannot
   * be sent or converted until it is approved. Not every price can be refused: that is
   * `rejected`, or `changes`. A quote whose cost is missing (`Quote.costMissingWhy`) is approved
   * only with `acceptNoCost`: the approver has seen that its margin can't be worked out.
   */
  Rpc.make("decideQuote", {
    payload: {
      ...QuoteRef,
      decision: Schema.Literals(["approved", "changes", "rejected"]),
      prices: Schema.optionalKey(Schema.Array(QuotePriceDecision)),
      acceptNoCost: Schema.optionalKey(Schema.Boolean),
      note: Schema.optionalKey(Schema.String),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * An approver puts an approved quote, not won or converted, back to waiting for approval. Its
   * prices can be decided again, and until then it cannot go to the customer.
   */
  Rpc.make("takeBackQuoteApproval", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Records that the quote went to the customer: to whom, with a note and the prices as sent.
   * A draft becomes sent (as setQuoteStatus); a sent quote records another send. A part of a
   * multi-part quote goes with the others: each open part is recorded as sent, or none is.
   */
  Rpc.make("sendQuote", {
    payload: {
      ...QuoteRef,
      /** How it went; when not given, `email` with recipients and `other` with none. */
      method: Schema.optionalKey(QuoteSendMethod),
      /**
       * Who it went to: email addresses or names. Something typed with an @ in it must be an
       * email address. May be empty when it did not go by email.
       */
      recipients: Schema.Array(Schema.String),
      note: Schema.optionalKey(Schema.String),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Emails the quote from orders@rlpackaging.ca (never any other sender; docs/email.md), with
   * whoever presses send copied and given the replies, and its customer's copy PDF attached when the browser sends one, and, once it has gone out,
   * records the send exactly as sendQuote does. Every attempt is kept
   * (`Quote.emails`). Nothing is recorded on the quote when it did not go out: `email` says
   * why (email isn't set up on this site, staging held back every recipient, or Microsoft
   * refused it). Refusals that stop sendQuote stop it before anything is sent.
   */
  Rpc.make("emailQuote", {
    payload: {
      ...QuoteRef,
      recipients: Schema.Array(Schema.String),
      subject: Schema.String,
      /** Plain text: the quote text, as edited. */
      body: Schema.String,
      note: Schema.optionalKey(Schema.String),
      /**
       * The customer's copy PDF, made in the browser exactly as Print makes it; attached as
       * "Quote <number>.pdf".
       */
      pdf: Schema.optionalKey(QuotePdfAttachment),
    },
    success: QuoteEmailed,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A new version of a sent, won or lost quote under its own number (rl-erp round 26). The
   * original stays exactly as sent; the new draft opens priced as `prices` says.
   */
  Rpc.make("requoteQuote", {
    payload: {
      ...QuoteRef,
      reason: RequoteReason,
      detail: Schema.optionalKey(Schema.String),
      prices: RequotePrices,
      /**
       * Keep the quote's exchange rates; by default the new version takes Setup's current
       * ones.
       */
      keepRates: Schema.optionalKey(Schema.Boolean),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Makes a multi-part quote of one customer's quotes, or changes one: its name, whether it is
   * priced by part or by set, and its parts in order. Refused once a part has gone to the
   * customer (requote the parts to change it), or when a quote is in another set or another
   * customer's.
   */
  Rpc.make("saveQuoteSet", {
    payload: SaveQuoteSetInput,
    success: QuoteSet,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Takes a set apart: its quotes stay, each on its own. Refused once a part has been sent. */
  Rpc.make("deleteQuoteSet", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * What converting the quote will carry to the spec (board, style, packing, route) and what
   * the convert dialog has to ask for.
   */
  Rpc.make("previewQuoteConversion", {
    payload: {
      quoteNo: QuoteNo,
      /** At the quote's second price, as `convertQuote` takes it. */
      otherPrice: Schema.optionalKey(Schema.Boolean),
    },
    success: QuoteConversionPreview,
    error: NotFound,
  }),
  /**
   * What the items, bought-in parts and quoted parts of a kitted quote cost each, to price the kit with
   * (`KittingPart.costs`). One RL One has no cost for comes back with none.
   */
  Rpc.make("getKitPartCosts", {
    payload: {
      itemNos: Schema.Array(Schema.String).pipe(Schema.check(Schema.isMaxLength(100))),
      partIds: Schema.Array(RowId).pipe(Schema.check(Schema.isMaxLength(100))),
      quoteNos: Schema.optionalKey(
        Schema.Array(QuoteNo).pipe(Schema.check(Schema.isMaxLength(100))),
      ),
    },
    success: Schema.Array(KitPartCost),
  }),
  /** Raising the sales order too (`order`) also needs `orders.edit`. */
  Rpc.make("convertQuote", {
    payload: ConvertQuoteInput,
    success: ConvertQuoteResult,
    error: Schema.Union([
      NeedsConfirming,
      Forbidden,
      NotFound,
      InvalidState,
      UnknownReference,
      ValidationFailed,
    ]),
  }),
  /** The quoted steps an item's notes say are not on its route, with their machines. */
  Rpc.make("getMissingRouteSteps", {
    payload: { specNo: ItemNo, versionNo: PositiveInt },
    success: MissingRouteSteps,
    error: NotFound,
  }),
  /**
   * Puts them on the item's route and on its jobs that have not started, and takes them out of
   * the notes. A job that has started, or is closed, is left as it is. Answers what is left.
   */
  Rpc.make("addMissingRouteSteps", {
    payload: AddMissingRouteStepsInput,
    success: MissingRouteSteps,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Full stock sheets on hand for a quote's board, for the editor's Stock sheets card. */
  Rpc.make("listStockSheets", {
    payload: StockSheetQuery,
    success: Schema.Array(StockSheet),
  }),

  // Price increases
  Rpc.make("listPriceIncreases", {
    payload: { kind: Schema.optionalKey(PriceIncreaseKind) },
    success: Schema.Array(PriceIncrease),
  }),
  Rpc.make("savePriceIncrease", {
    payload: SavePriceIncreaseInput,
    success: PriceIncrease,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("deletePriceIncrease", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("priceIncreaseImpact", {
    payload: { id: RowId },
    success: PriceIncreaseImpact,
    error: NotFound,
  }),
  Rpc.make("applyPriceIncrease", {
    payload: { id: RowId },
    success: PriceIncrease,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** One letter per customer whose prices it changes; or just `customerCode`'s. */
  Rpc.make("priceIncreaseLetters", {
    payload: { id: RowId, customerCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(PriceIncreaseLetter),
    error: NotFound,
  }),
  /**
   * Open order lines still at their price before a customer increase: of one approved increase,
   * or without `increaseId` of every one in effect.
   */
  Rpc.make("listIncreaseOrderLines", {
    payload: { increaseId: Schema.optionalKey(RowId) },
    success: Schema.Array(IncreaseOrderLine),
    error: NotFound,
  }),
  /** From the increase's effective date; refused when a line's price has moved since it was read. */
  Rpc.make("raiseOrderLinePrices", {
    payload: RaiseOrderLinePricesInput,
    success: Schema.Struct({ lines: NonNegativeInt }),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("keepOrderLinePrices", {
    payload: KeepOrderLinePricesInput,
    success: Schema.Struct({ lines: NonNegativeInt }),
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("undoPriceIncrease", {
    payload: { id: RowId },
    success: PriceIncrease,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
