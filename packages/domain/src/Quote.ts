import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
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
 * Quoting (docs/quoting.md). A quote holds the estimator's inputs for one quote type, priced by the
 * engine in `./quoting/` against the board price books and the rate tables. An approved, accepted
 * quote becomes a spec (and optionally a sales order).
 */

/** % on the Bank of Canada's rate. */
export const MAX_FX_BUFFER_PCT = 20;

/** Inputs, results and rate tables are owned by the engine's code. */
export const Json = Schema.Unknown;

/** e.g. "ZZBOARD". */
export const PriceBookCode = Schema.String.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/));

export const Currency = Schema.Literals(["CAD", "USD"]);

export const Wall = Schema.Literals(["SW", "DW"]);
export type Wall = typeof Wall.Type;

/** As the supplier labels it. `minMsf` is inclusive; it runs to the next tier. */
export const PriceTier = Schema.Struct({
  key: Schema.String,
  label: Schema.String,
  minMsf: NonNegative,
  note: Schema.optionalKey(Schema.String),
  /** Where it came from in the supplier's file (e.g. the column heading). */
  src: Schema.optionalKey(Schema.String),
  /** The supplier's per-KSM (1000 sq m) label, when the list is in KSM too. */
  ksm: Schema.optionalKey(Schema.String),
});
export type PriceTier = typeof PriceTier.Type;

/**
 * What the supplier can run in a grade (OrderlineBOX `PCKm011`), in inches: the sheet across the
 * corrugator (deckle) and along it (chop), the most scores on a sheet, and the least gap between
 * two. Absent means no limit.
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
  /** 'ECT32', '200#', '40PT', ..., shared across books. */
  key: Schema.String,
  /** More keys this row satisfies. */
  also: Schema.optionalKey(Schema.Array(Schema.String)),
  /** The supplier's own wording. */
  label: Schema.String,
  wall: Wall,
  /** Null when the list does not say. */
  flutes: Schema.NullOr(Schema.Array(Schema.String)),
  liner: Schema.Literals(["kraft", "white", "coated"]),
  code: Schema.optionalKey(Schema.String),
  combo: Schema.optionalKey(Schema.String),
  top: Schema.optionalKey(Schema.String),
  mediums: Schema.optionalKey(PositiveInt),
  prices: Schema.Array(Schema.NullOr(NonNegative)),
  note: Schema.optionalKey(Schema.String),
  /** Restrictions apply; its note becomes a warning. */
  star: Schema.optionalKey(Schema.Boolean),
  /** As listed. */
  ect: Schema.optionalKey(Schema.String),
  mullen: Schema.optionalKey(Schema.String),
  /** Per KSM as listed, one per tier (reference only). */
  ksm: Schema.optionalKey(Schema.Array(Schema.NullOr(Schema.Number))),
  /** Price on request. */
  onRequest: Schema.optionalKey(Schema.Boolean),
  /** Warned about when a quote's sheet breaks them. */
  limits: Schema.optionalKey(PriceGradeLimits),
  /**
   * Quoted by the supplier for this one board (`addBoard`), not a row of its printed list: the
   * whole price with its own `liner`, so the book's liner adders, surcharges, small-sheet adders
   * and set-up charges don't go on top. Picked upgrades still do.
   */
  quoted: Schema.optionalKey(Schema.Boolean),
  /** The last day a quoted price holds; a quote priced from it later gets a warning. */
  goodUntil: Schema.optionalKey(IsoDate),
});
export type PriceGrade = typeof PriceGrade.Type;

/** On top of the base grid. */
export const PriceAdder = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  /**
   * 'white', 'coated', 'medium33', 'wra', 'waxMedium', 'waxLiner', 'waxOutside', 'nonskid',
   * 'oilResist', 'extra', ...
   */
  on: Schema.String,
  perMSF: Schema.Number,
  /**
   * 'medium' multiplies by the grade's mediums (double wall has two). 'liner' is priced for each
   * liner it is put on (`BoardSpec.linerUpgrades`); a label that says "per liner" reads the same.
   */
  per: Schema.optionalKey(Schema.Literals(["msf", "medium", "liner"])),
  wall: Schema.optionalKey(Wall),
  topMin: Schema.optionalKey(Schema.Number),
  topMax: Schema.optionalKey(Schema.Number),
  variant: Schema.optionalKey(Schema.String),
  /** Per order, book currency. */
  setup: Schema.optionalKey(Schema.Number),
  note: Schema.optionalKey(Schema.String),
  /** Outside liner it replaces, e.g. '35K' (matched against the grade's combo). */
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
  /** Restrictions apply; its note becomes a warning. */
  star: Schema.optionalKey(Schema.Boolean),
  /**
   * None = every flute. With `on: 'flute'` it is added to every board in those flutes without being
   * picked.
   */
  flutes: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type PriceAdder = typeof PriceAdder.Type;

/** On (base + adders), e.g. F flute +20%. */
export const PriceSurcharge = Schema.Struct({
  id: Schema.String,
  label: Schema.String,
  pct: Schema.Number,
  flutes: Schema.optionalKey(Schema.Array(Schema.String)),
  liners: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** Per MSF, when the sheet is under a size. */
export const PriceSizeAdder = Schema.Struct({
  label: Schema.String,
  dim: Schema.Literals(["width", "length"]),
  /** Inches. */
  under: Schema.Number,
  SW: Schema.Number,
  DW: Schema.Number,
});

/** Per order, book currency. */
export const PriceSetup = Schema.Struct({
  label: Schema.String,
  amount: Schema.Number,
  wall: Schema.optionalKey(Wall),
  tiers: Schema.optionalKey(Schema.Array(Schema.String)),
});

/** As printed: base grid + adders, never pre-multiplied combos. */
export const PriceBookBody = Schema.Struct({
  effectiveNote: Schema.optionalKey(Schema.String),
  source: Schema.optionalKey(Schema.String),
  /** One per line. */
  notes: Schema.optionalKey(Schema.String),
  tiers: Schema.Array(PriceTier),
  grades: Schema.Array(PriceGrade),
  adders: Schema.Array(PriceAdder),
  surcharges: Schema.Array(PriceSurcharge),
  sizeAdders: Schema.Array(PriceSizeAdder),
  setup: Schema.Array(PriceSetup),
  /** White liners are their own grade rows instead of an adder. */
  linerInGrades: Schema.optionalKey(Schema.Boolean),
  flutesStated: Schema.optionalKey(Schema.Boolean),
  /** Free per sheet; more are warned about. */
  extraScore: Schema.optionalKey(Schema.Number),
  /** `pct` % with a `min` per order (book currency). */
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

/** Saved ahead: they become the book on `effectiveDate`. */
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

/** Its margin falls with a board price change; the figures are at its worst quantity. */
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
  /** Per piece, CAD. */
  priceEach: Schema.Number,
  oldCostEach: Schema.Number,
  newCostEach: Schema.Number,
  oldMarginPct: Schema.Number,
  newMarginPct: Schema.Number,
}) {}

/** What a change to one price book does to the margins of items and open quotes. */
const impactFields = {
  /**
   * When the prices or rates compared start; null when there has been only one list, or no change.
   */
  effectiveDate: Schema.NullOr(IsoDate),
  /** Only margins under this are listed; null lists every margin that falls. */
  targetMarginPct: Schema.NullOr(Schema.Number),
  /** Lowest new margin first. */
  rows: Schema.Array(PriceImpactRow),
  /** Costed at both prices or rates. */
  itemsChecked: NonNegativeInt,
  quotesChecked: NonNegativeInt,
  /** Current items never costed on the quote engine: nothing says what they price from. */
  itemsNotCosted: NonNegativeInt,
};

export class PriceBookImpact extends Schema.Class<PriceBookImpact>("PriceBookImpact")({
  bookCode: PriceBookCode,
  ...impactFields,
}) {}

/** Saved ahead: they go in on `effectiveDate`. */
export class ScheduledQuotingRates extends Schema.Class<ScheduledQuotingRates>(
  "ScheduledQuotingRates",
)({
  id: RowId,
  ratesKey: Schema.String,
  effectiveDate: IsoDate,
  /** By their name in the table; the rest stay as they are that day. */
  changes: Schema.Record(Schema.String, Json),
  createdAt: Schema.Date,
  createdByName: Schema.NullOr(Schema.String),
}) {}

export class QuotingRatesImpact extends Schema.Class<QuotingRatesImpact>("QuotingRatesImpact")({
  ratesKey: Schema.String,
  ...impactFields,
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
  /** As in `QuotingRatesImpactInput`. */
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
   * `updatedAt` of the book this was edited from: refused (`InvalidState`) when someone has saved
   * it since, as a save writes the whole book.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
  /**
   * The waiting prices this was edited from (`ScheduledPriceBook`): the save replaces them, on the
   * same date or another. `seenUpdatedAt` is then theirs.
   */
  scheduledId: Schema.optionalKey(RowId),
  /** Kept with the previous version in the history. */
  reason: Schema.optionalKey(Schema.String),
});
export type UpsertPriceBookInput = typeof UpsertPriceBookInput.Type;

/**
 * A board no price book lists, typed on the quote ("Add a board that isn't listed",
 * docs/quoting.md): what the supplier asked for it, everything included. It lives in the quote's
 * own inputs, so it stays with its requotes and copies.
 */
export const CustomBoard = Schema.Struct({
  /** In `currency`. */
  perMSF: Schema.Number.check(Schema.isGreaterThan(0)),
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

/** `centre` on double wall only. */
export const LinerSide = Schema.Literals(["outside", "centre", "inside"]);
export type LinerSide = typeof LinerSide.Type;

/** What the estimator picked, priced from the books. */
export const BoardSpec = Schema.Struct({
  wall: Wall,
  flute: Schema.NullOr(Schema.String),
  grade: Schema.String,
  liner: Schema.Literals(["kraft", "white", "coated"]),
  upgrades: Schema.Record(Schema.String, Schema.Union([Schema.Boolean, Schema.String])),
  /** Ids of adders picked from the "every upgrade" list. */
  extras: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * The liners each extra priced per liner goes on, by adder id. One not named here is on one
   * liner, the side not said, as every quote before this was asked.
   */
  linerUpgrades: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(LinerSide))),
  whiteTo: Schema.optionalKey(Schema.String),
  /** Ordered sheet size in inches, for size adders. */
  sheetW: Schema.optionalKey(Schema.Number),
  sheetL: Schema.optionalKey(Schema.Number),
  /**
   * The ordered sheet's corrugator scores, inches: each part across it, in order. Sent by the
   * engine, for the supplier's score limits.
   */
  millScores: Schema.optionalKey(Schema.Array(Schema.Number)),
  /** 'auto' = cheapest book that can make it, in CAD; otherwise a book code. */
  supplier: Schema.String,
  /** The books and `supplier` are then not read. */
  custom: Schema.optionalKey(CustomBoard),
  /**
   * The linerboard combination typed with `custom`. Pricing never reads it; converting the quote
   * gives it to the item when its grade has another.
   */
  combination: Schema.optionalKey(BoardCombination),
  /**
   * Adds `PriceBookBody.insertCharge` to the order. Off unless ticked: the suppliers' lists don't
   * say when they charge it (docs/departures.md).
   */
  insertCharge: Schema.optionalKey(Schema.Literal(true)),
});
export type BoardSpec = typeof BoardSpec.Type;

/** To put on the board list for everyone (`addBoard`). */
export const AddBoardInput = Schema.Struct({
  /** Edge crush test, lb/in. */
  ect: EctValue,
  wall: Wall,
  flute: Schema.NonEmptyString.check(Schema.isMaxLength(4)),
  liner: Schema.Literals(["kraft", "white", "coated"]),
  supplierCode: AccountCode,
  perMSF: Schema.Number.check(within("price")).check(Schema.isGreaterThan(0)),
  /** Defaults to CAD. Must be the currency of the supplier's price book, when it has one. */
  currency: Schema.optionalKey(Currency),
  goodUntil: Schema.optionalKey(IsoDate),
  /** Linerboard: a new grade takes it, as does a grade without one. */
  combination: Schema.optionalKey(BoardCombination),
  /**
   * Leaves a price already listed as it is, instead of refusing a board the supplier's book lists
   * (converting a quote needs the grade, not a new price).
   */
  onlyMissing: Schema.optionalKey(Schema.Boolean),
});
export type AddBoardInput = typeof AddBoardInput.Type;

/** The records the board has now. */
export class AddedBoard extends Schema.Class<AddedBoard>("AddedBoard")({
  bookCode: PriceBookCode,
  bookName: Schema.String,
  /** What a quote picks it by: "ECT93". */
  grade: Schema.String,
  materialId: RowId,
  /** Its name on the board list: "ECT 93 BC". */
  materialGrade: Schema.String,
  supplierMaterialId: RowId,
}) {}

/** In picker order. Engines in `./quoting/types/` implement each one. */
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

/** What each quote type is called. */
export const QUOTE_TYPE_TITLES: Readonly<Record<QuoteTypeId, string>> = {
  slotted: "Slotted boxes",
  pad: "Pads",
  tray: "Trays",
  wrap: "5-panel wraps",
  specialty: "Specialty boxes",
  diecut: "Die cut",
  partition: "Partitions",
  sheeter: "Sheeter & laminating",
  lamination: "Laminated",
  custom_lamination: "Custom laminated",
  kitting: "Kitted",
  custom: "Custom (free-form)",
};

export const Benefits = Schema.Struct({
  cpp: NonNegative,
  ei: NonNegative,
  wcb: NonNegative,
  holidays: NonNegative,
  stat: NonNegative,
  misc: NonNegative,
});
export type Benefits = typeof Benefits.Type;

/** The cushion on the Bank of Canada's rate. */
export const FxBufferPct = Schema.Number.check(
  Schema.isBetween({ minimum: 0, maximum: MAX_FX_BUFFER_PCT }),
);

export const ApprovalSettings = Schema.Struct({
  /** 'off': no quote needs approval before it is sent or converted. */
  required: Schema.Literals(["all", "off"]),
  /** Their own quotes need no approval; empty = nothing needs approval. */
  approvers: Schema.Array(StaffEmail),
  /**
   * Quotes whose largest break total is under this (CAD) approve themselves, unless a margin is
   * under `minMarginPct`; 0 = never.
   */
  autoApproveUnder: NonNegative,
  /** %. A quote with any price's margin below this needs approval at any size; 0 = no minimum. */
  minMarginPct: NonNegative,
});

/**
 * For one type of customer (their classification, Setup > Codes), on one quote type or on every
 * one.
 */
export const StartingMargin = Schema.Struct({
  classificationCode: Code,
  /** Null for every quote type. */
  quoteType: Schema.NullOr(QuoteTypeId),
  marginPct: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 95 })),
});
export type StartingMargin = typeof StartingMargin.Type;

/**
 * The one set for that quote type, else the one for every type; null when neither is set, and the
 * quote type's own rate table says.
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

export const QUOTE_TERMS_MAX = 8000;

/** Every key has a default (`quoting/common.ts`). */
export const QuotingSettingsValue = Schema.Struct({
  benefits: Benefits,
  /** CAD per USD when buying (USD price books), the rate a new quote starts with. */
  fxUSDCAD: Positive,
  /**
   * `fxUSDCAD` follows the Bank of Canada's latest daily rate plus `fxBufferPct`. Off, staff type
   * it in.
   */
  fxAuto: Schema.Boolean,
  /**
   * % on the bank's rate while `fxAuto` (2 turns 1.4449 into 1.4738): RL never buys US dollars at
   * the bank's own rate.
   */
  fxBufferPct: FxBufferPct,
  /** CAD ÷ this = the US$ selling price shown on quotes; a new quote starts with it. */
  usdSell: Positive,
  /** On labour (custom quotes). */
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
   * Printed on the customer's quote: each line prints as its own line and a blank line starts a new
   * paragraph.
   */
  terms: Schema.String,
  /**
   * Printed above the terms (a line inviting questions and a sign-off), line for line; blank prints
   * none.
   */
  closing: Schema.String,
  /** Quantities may run this % over or under the order (printed on acknowledgements). */
  overUnderPct: NonNegative,
  /** Each quantity break is billed at least this, CAD (0 = no minimum). */
  minBreakValue: NonNegative,
  approval: ApprovalSettings,
  /**
   * Working days (Monday to Friday) after a quote is sent that its follow-up CRM task falls due; 0
   * raises none (go-live questionnaire S4).
   */
  followUpDays: NonNegativeInt,
  /**
   * A second follow-up, if the quote is still open; 0 raises none. Later than `followUpDays` when
   * both are set.
   */
  secondFollowUpDays: NonNegativeInt,
  /** The follow-ups' CRM task type (OrderlineBOX's default is T1). */
  followUpTaskType: Code,
  /**
   * What a quote picks from, with the one a new quote starts at marked. The prices are null for
   * staff without `prices.view`.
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
   * US$ a pallet on orders in US dollars, whatever the item's Canadian price comes to; an item with
   * no pallet charge, or free pallets, keeps that. Null (the default) converts the item's price at
   * the order's rate. Null too for staff without `prices.view`.
   */
  usdPalletPrice: PalletPrice,
  /** On the customer's copy (off: customers send a PO instead). */
  printApprovalLine: Schema.Boolean,
  /** "Prices are valid until ..." after the terms. */
  printValidUntil: Schema.Boolean,
  /** Empty follows the rate tables. */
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

/** The Bank of Canada's published daily average (Valet series FXUSDCAD). */
export class FxRate extends Schema.Class<FxRate>("FxRate")({
  /** The business day the bank published it for. */
  rateDate: IsoDate,
  /** CA$ per US$. */
  rate: Positive,
  /** By RL One. */
  fetchedAt: Schema.Date,
}) {}

/** As the quote types read it from Setup › Machines (docs/quoting.md, "Machine rates"). */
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
  /** Null or left out where Setup has no limit. */
  minSheetWidth16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxSheetWidth16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  minSheetLength16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  maxSheetLength16ths: Schema.optionalKey(Schema.NullOr(Schema.Int)),
}) {}

/**
 * Canadian dollars per US dollar today, where no order, invoice, quote or PO holds a rate of its
 * own. Null when there is none, or for staff who can't see the figures it converts.
 */
export class ExchangeRates extends Schema.Class<ExchangeRates>("ExchangeRates")({
  /** The Bank of Canada's rate if under a week old, else Setup's buying rate. */
  buying: Schema.NullOr(Positive),
  /** Setup's US$ selling divisor. */
  selling: Schema.NullOr(Positive),
  /** US$, charged by a US$ order; null converts the item's. */
  usdPalletPrice: PalletPrice,
}) {}

/**
 * Staff with neither `costs.view` nor the workings (`seesQuoteWorkings`) get no rate tables or
 * books, and the engine's defaults for the costing settings (benefits, overhead, buying exchange
 * rate).
 */
export class QuotingSetup extends Schema.Class<QuotingSetup>("QuotingSetup")({
  settings: QuotingSettingsValue,
  /** By rates key ('boxes', 'partition', ...), raw. Missing = engine defaults. */
  rates: Schema.Record(Schema.String, Json),
  books: Schema.Array(PriceBook),
  /** The latest saved; null before the first fetch. */
  fx: Schema.NullOr(FxRate),
  /**
   * Setup > Board grades > Preferred suppliers: a quote whose board has no supplier picked is
   * priced from them. Goes with the price books.
   */
  supplierRules: Schema.Array(BoardSupplierPreference),
  /** Active ones, which rate rows naming one read. Goes with the rate tables. */
  machines: Schema.Array(QuotingMachine),
}) {}

/**
 * Whether someone gets a quote's `inputs` and `results`, and the rate tables and price books in
 * `getQuotingSetup` (which staff with `costs.view` get too). The engine prices quotes in the
 * browser from them, so they go to whoever can edit quotes (sales included, though the editor hides
 * cost panels from them) and to whoever may see both costs and prices. Everyone else sees a saved
 * quote's summary.
 */
export const seesQuoteWorkings = (can: (permission: Permission) => boolean): boolean =>
  can("estimating.edit") || (can("costs.view") && can("prices.view"));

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
  /** Put back to waiting for approval by an approver. */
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
  /** `changeQuoteType`, with what the new type had no place for. */
  "type_changed",
  /** By an order, after the quote was made: no longer billed. */
  "tooling_paid",
  /** That order was cancelled, or no longer carries the charge. */
  "tooling_billed_again",
]);
export type QuoteEventAction = typeof QuoteEventAction.Type;

/** rl-erp round 26. */
export const RequoteReason = Schema.Literals([
  "pricing",
  "price_increase",
  "spec_changed",
  "expired",
  "other",
]);
export type RequoteReason = typeof RequoteReason.Type;

/**
 * The prices sent, or those raised by the customer's price increases since the quote date (both as
 * manual prices), or today's costs (rl-erp round 26).
 */
export const RequotePrices = Schema.Literals(["as_sent", "with_increase", "today"]);
export type RequotePrices = typeof RequotePrices.Type;

/** As it went to the customer. */
export const SentPrice = Schema.Struct({
  quantity: NonNegative,
  unitPrice: Schema.Number,
  total: Schema.Number,
});
export type SentPrice = typeof SentPrice.Type;

/** In OrderlineBOX's CRM rating steps (go-live questionnaire S4). */
export const WIN_RATINGS = [0, 10, 20, 25, 33, 50, 66, 75, 80, 90, 100] as const;
export const WinRatingPct = Schema.Literals(WIN_RATINGS);
export type WinRatingPct = typeof WinRatingPct.Type;

/** The open CRM task chasing a sent quote. */
export class QuoteFollowUp extends Schema.Class<QuoteFollowUp>("QuoteFollowUp")({
  taskId: RowId,
  /** Null = nobody. */
  assignedTo: Schema.NullOr(StaffEmail),
  dueOn: IsoDate,
}) {}

/** The first quote or a requote of it, in number order. The quote itself is one of them. */
export class QuoteVersion extends Schema.Class<QuoteVersion>("QuoteVersion")({
  quoteNo: PositiveInt,
  reference: Schema.String,
  quoteDate: IsoDate,
  sentAt: Schema.NullOr(Schema.Date),
  status: QuoteStatus,
  /** Why it was requoted ("" for the first quote). */
  reason: Schema.String,
  /** Offered to the customer; empty for staff without `prices.view`. */
  prices: Schema.Array(SentPrice),
  specNo: Schema.NullOr(ItemNo),
  /** Marked won or converted; null unless won. */
  wonAt: Schema.NullOr(Schema.Date),
  /** With a sales order; null otherwise. */
  wonQuantity: Schema.NullOr(NonNegative),
}) {}

/** It took effect after a quote's date. */
export class QuoteIncreaseApplied extends Schema.Class<QuoteIncreaseApplied>(
  "QuoteIncreaseApplied",
)({
  id: RowId,
  name: Schema.String,
  effectiveDate: IsoDate,
  /** This customer's. */
  pct: Schema.Number,
}) {}

/**
 * rl-erp's `incForQuote`: every approved customer increase whose effective date is after the quote
 * date and on or before today, compounded. An undone increase is a draft again and does not count.
 */
export class QuotePriceIncrease extends Schema.Class<QuotePriceIncrease>("QuotePriceIncrease")({
  /** The compound multiplier, e.g. 1.0815 for +5% then +3%. */
  factor: Schema.Number,
  /** (factor − 1) × 100. */
  pct: Schema.Number,
  increases: Schema.Array(QuoteIncreaseApplied),
}) {}

export const QuoteSendMethod = Schema.Literals(["email", "in_person", "phone", "other"]);
export type QuoteSendMethod = typeof QuoteSendMethod.Type;

/** With the prices as sent. */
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
 * `sent`: Microsoft accepted it; `logged`: nothing went out (email isn't set up on this site, or
 * staging held back every recipient); `failed`: Microsoft refused it or couldn't be reached.
 */
export const EmailOutcome = Schema.Literals(["sent", "logged", "failed"]);
export type EmailOutcome = typeof EmailOutcome.Type;

/** From orders@rlpackaging.ca, or an attempt that did not go out (docs/email.md). */
export class QuoteEmail extends Schema.Class<QuoteEmail>("QuoteEmail")({
  id: PositiveInt,
  /** The `sends` entry it recorded; null when it did not go out. */
  sendId: Schema.NullOr(PositiveInt),
  /** Empty without `contacts.view`. */
  recipients: Schema.Array(Schema.String),
  /** Whoever pressed send, who gets the replies (empty without `contacts.view`). */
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
 * The key in URLs and RPCs. Staff and customers see `reference`, its item number (ItemNumber.ts).
 */
export const QuoteNo = PositiveInt;

/** Of the requirements page. Plain text only. */
export const QuoteNoteBlock = Schema.Struct({
  id: Schema.String,
  type: Schema.Literals(["p", "h1", "h2", "h3", "bullet", "todo", "callout", "quote", "divider"]),
  text: Schema.String,
  checked: Schema.optionalKey(Schema.Boolean),
});
export type QuoteNoteBlock = typeof QuoteNoteBlock.Type;

/**
 * A price column of the last calculation. The prices and total are null for staff without
 * `prices.view`, the cost without `costs.view`, and the margin without `prices.view` and
 * `margins.view`.
 */
export class QuoteBreak extends Schema.Class<QuoteBreak>("QuoteBreak")({
  seq: PositiveInt,
  quantity: NonNegative,
  unitCost: Schema.NullOr(Schema.Number),
  calcUnitPrice: Schema.NullOr(Schema.Number),
  /** The price quoted: the override when there is one. */
  unitPrice: Schema.NullOr(Schema.Number),
  priceOverride: Schema.Boolean,
  total: Schema.NullOr(Schema.Number),
  marginPct: Schema.NullOr(Schema.Number),
  labourHours: Schema.Number,
  /**
   * Per piece: the quoted price plus freight, rounded as a unit price (rl-erp's
   * `unitPriceFreight`). Null when the quote prices no freight, and for staff without
   * `prices.view`.
   */
  deliveredUnitPrice: Schema.NullOr(Schema.Number),
  /** Its total is then the exact amount (on one quote, not in lists). */
  atMinimum: Schema.optionalKey(Schema.Boolean),
}) {}

/** An approver's answer to one price, kept by its quantity. */
export class QuotePriceApproval extends Schema.Class<QuotePriceApproval>("QuotePriceApproval")({
  quantity: NonNegative,
  approved: Schema.Boolean,
  /** That it was given on; null for staff without `prices.view`, as is the minimum. */
  unitPrice: Schema.NullOr(Schema.Number),
  /**
   * A price changed later that stays at or above it needs no new approval. Null when none was set:
   * any change goes back for approval.
   */
  minUnitPrice: Schema.NullOr(Schema.Number),
  decidedBy: Schema.NullOr(Schema.String),
  decidedAt: Schema.Date,
}) {}

/** As `decideQuote` takes it. */
export const QuotePriceDecision = Schema.Struct({
  quantity: NonNegative.check(atMost("quantity")),
  approved: Schema.Boolean,
  minUnitPrice: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("price")))),
});
export type QuotePriceDecision = typeof QuotePriceDecision.Type;

/** Price breaks are kept to two decimals. */
export const sameQuantity = (a: number, b: number): boolean =>
  Math.round(a * 100) === Math.round(b * 100);

/**
 * After a change of price: each is an approved quantity at its approved price, or at or above its
 * minimum. A price that was refused stands only while it is not sent (`sent`).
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

/** `per_m` = per thousand; a set is one piece quoted. */
export const QuotePriceUnit = Schema.Literals(["each", "per_m", "per_set"]);
export type QuotePriceUnit = typeof QuotePriceUnit.Type;

/**
 * Of a quote with a second price (a partition assembled or not). Converting starts from the same
 * one.
 */
export const QuoteCopyPrices = Schema.Literals(["both", "own", "other"]);
export type QuoteCopyPrices = typeof QuoteCopyPrices.Type;

/** The field takes any text, and a quote keeps the one it has. */
export const QUOTE_JOINS = ["Glued", "Stitched", "Taped", "Unglued"] as const;

/**
 * What the customer's copy carries besides the prices (docs/quoting.md, "The customer's copy").
 * Kept as sent with the quote.
 */
export class QuoteCopy extends Schema.Class<QuoteCopy>("QuoteCopy")({
  /** Our item number. */
  ourRef: Schema.String,
  /**
   * What the customer calls the item (their part number or name, e.g. BOX32). Staff screens call it
   * "Customer's name for it"; it prints as "Your ref".
   */
  yourRef: Schema.String,
  /** Glue, Stitch, ...; free text. */
  join: Schema.String,
  /** Blank prints PLAIN. */
  printed: Schema.String,
  priceUnit: QuotePriceUnit,
  /**
   * One of the customer's delivery addresses; null = its default one, else the account address.
   * Null for staff without `contacts.view`.
   */
  shipToAddressId: Schema.NullOr(RowId),
  /**
   * Break quantities left off the customer's copy, the send record and the quote text. Approving
   * and converting still see them. They follow the quantity, like manual prices.
   */
  hiddenQuantities: Schema.Array(NonNegative),
  /** Beside the price, when the quote prices freight. */
  showDelivered: Schema.Boolean,
  /** On a quote with a second one. */
  prices: QuoteCopyPrices,
  /** At the top of the copy. */
  note: Schema.String,
  /** Blank = the quote's contact. Empty for staff without `contacts.view`. */
  attention: Schema.String,
  specialInstructions: Schema.String,
  /**
   * On the "Approved by" line, which prints only with the setting `printApprovalLine`; blank leaves
   * it to sign.
   */
  approvedBy: Schema.String,
  /**
   * CAD each, billed on its own and never in the unit price: 0 for free, null for no pallet charge.
   * Null for staff without `prices.view`.
   */
  palletPrice: PalletPrice,
  /**
   * "40 × 48", printed beside the price; blank says nothing. A new quote takes the default pallet
   * price's size; a custom pallet types its own.
   */
  palletSize: PalletSize,
}) {}

/** Only the fields given change. */
export const QuoteCopyPatch = Schema.Struct({
  ...Struct.map(QuoteCopy.fields, Schema.optionalKey),
  hiddenQuantities: Schema.optionalKey(Schema.Array(NonNegative.check(atMost("quantity")))),
  palletPrice: Schema.optionalKey(limited(PalletPrice, "price")),
});
export type QuoteCopyPatch = typeof QuoteCopyPatch.Type;

/** Kept when the quote was sent, so a reprint shows the same terms whatever Setup says later. */
export class QuoteSentTerms extends Schema.Class<QuoteSentTerms>("QuoteSentTerms")({
  /** Of Setup's wording it followed (or started from, when `changed`). */
  version: PositiveInt,
  /** The day that wording was put in Setup. */
  versionDate: IsoDate,
  /** For this quote. */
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
   * The number its item has or will have (CPP1001, CPP1001.1 for a requote). XXX0001 while the
   * quote has no customer; quotes numbered before item numbers keep theirs (CPP0001, 10001).
   */
  reference: Schema.String,
  quoteType: QuoteTypeId,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The customer's; null without one. */
  repCode: Schema.NullOr(Code),
  title: Schema.String,
  /** `QuoteCopy.yourRef`. It becomes the item's customer ref when the quote is converted. */
  yourRef: Schema.String,
  /** From the engine's describe(), e.g. "RSC 12 × 10 × 8 ID · C 32 ECT kraft". */
  description: Schema.String,
  quoteDate: IsoDate,
  validUntil: IsoDate,
  status: QuoteStatus,
  approvalStatus: ApprovalStatus,
  /**
   * Required by the settings, or asked for on a quote they let through (`submitQuote`), and not yet
   * given.
   */
  needsApproval: Schema.Boolean,
  /** `Quote.rebuild`: it needs approval only to take its prices or to send it to the customer. */
  rebuildsItem: Schema.Boolean,
  breaks: Schema.Array(QuoteBreak),
  /** The largest break's. Null for staff without `prices.view`. */
  topTotal: Schema.NullOr(Schema.Number),
  /** The lowest break's. Null with no breaks, and for staff who don't see margins. */
  minMarginPct: Schema.NullOr(Schema.Number),
  specNo: Schema.NullOr(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
  createdAt: Schema.Date,
  createdBy: Schema.NullOr(Schema.String),
  createdByName: Schema.NullOr(Schema.String),
  updatedAt: Schema.Date,
  /** In its family of requotes (1 for a quote never requoted). */
  versionNo: PositiveInt,
  versionCount: PositiveInt,
  /**
   * The requote that replaced it: the first that went to the customer. While the newer version is
   * still a draft this one is what the customer holds, so it can be won, lost or converted as
   * before.
   */
  replacedBy: Schema.NullOr(Schema.String),
  /**
   * A quantity's board has no price, so the cost leaves it out and its margins are null
   * (`Quote.costMissingWhy`).
   */
  costMissing: Schema.Boolean,
  /** Set by staff while the quote is a draft or sent. */
  winRatingPct: Schema.NullOr(WinRatingPct),
  /** A `lost_reason` code, and its description. */
  lostReasonCode: Schema.NullOr(Code),
  lostReason: Schema.NullOr(Schema.String),
  /**
   * Converted by AI and not checked yet: until then it cannot be submitted, approved, sent, marked
   * won, printed for the customer or converted.
   */
  aiUnreviewed: Schema.Boolean,
  /** Setup > Item flags: its quote sheet type's, and its item's own. */
  flagIds: Schema.optionalKey(FlagIds),
};

/**
 * "Won, waiting for conversion": a won quote nobody has made into an item yet. One replaced by a
 * requote that went to the customer waits for nothing: its newer version is the one to convert.
 */
export const awaitsConversion = (quote: {
  readonly status: QuoteStatus;
  readonly specNo: string | null;
  readonly replacedBy?: string | null;
}): boolean =>
  quote.status === "won" && quote.specNo === null && (quote.replacedBy ?? null) === null;

export class QuoteSummary extends Schema.Class<QuoteSummary>("QuoteSummary")(QuoteSummaryFields) {}

/**
 * Close to a size and not yet made into an item (`searchQuotesBySize`). It carries no price or
 * cost.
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
  /**
   * Inside dimensions, as the quote's engine describes them; depth 0 for a pad, a flat die-cut or a
   * sheet.
   */
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  /** The three differences from the size searched for, added up. */
  difference16ths: Sixteenths,
}) {}

/** Smallest quantity first: the one a closed row of the quotes list shows. */
export const breaksByQuantity = <B extends Pick<QuoteBreak, "quantity" | "seq">>(
  breaks: ReadonlyArray<B>,
): ReadonlyArray<B> => [...breaks].sort((a, b) => a.quantity - b.quantity || a.seq - b.seq);

/**
 * New tooling a quote needs made (Trello card 69). When the quote is converted each proposes a
 * tooling PO on Tooling to order; nothing is bought until someone raises it.
 */
export const QuoteTooling = Schema.Struct({
  newDie: Schema.Boolean,
  newPlates: Schema.Boolean,
  plateColours: Schema.Array(Schema.NonEmptyString).check(Schema.isMaxLength(6)),
});
export type QuoteTooling = typeof QuoteTooling.Type;

/**
 * What an item (`itemNo`), a bought-in part (`partId`) or a part still on its own quote (`quoteNo`)
 * costs each, for a kitted quote.
 */
export class KitPartCost extends Schema.Class<KitPartCost>("KitPartCost")({
  itemNo: Schema.NullOr(ItemNo),
  partId: Schema.NullOr(RowId),
  /** With `itemNo` too once the quote has become an item. */
  quoteNo: Schema.NullOr(QuoteNo),
  name: Schema.String,
  /**
   * At each quantity an item or a quote is priced at; one for a bought-in part, at 1: what the
   * stock on hand cost, else what a kit last said it costs. Empty when nothing says, and for staff
   * who see neither costs nor a quote's workings.
   */
  costs: Schema.Array(Schema.Struct({ qty: Positive, cost: NonNegative })),
}) {}

/** As the quote's customer's copy names them. */
export class QuoteAuthor extends Schema.Class<QuoteAuthor>("QuoteAuthor")({
  name: Schema.String,
  email: Schema.String,
  /** The rep they are (Setup › Users and roles), and that rep's phone (Setup › Codes). */
  repCode: Schema.NullOr(Code),
  phone: Schema.String,
}) {}

export class Quote extends Schema.Class<Quote>("Quote")({
  ...QuoteSummaryFields,
  /** Here so the price boxes are right before the customer has loaded. */
  customerCurrency: Schema.NullOr(Schema.String),
  /** Null while an imported quote belongs to nobody. */
  author: Schema.NullOr(QuoteAuthor),
  /**
   * Why its margin can't be worked out ("the board has no price at 500 (…)"). It can't go to the
   * customer, be won or be converted until its board has a price or an approver approves it knowing
   * that.
   */
  costMissingWhy: Schema.NullOr(Schema.String),
  /** Approved by somebody who said yes to the missing cost. */
  approvedWithoutCost: Schema.Boolean,
  /** By the quote request, in its words ("" when it said none). */
  asked: Schema.NullOr(Schema.Struct({ board: Schema.String, print: Schema.String })),
  contactId: Schema.NullOr(RowId),
  validDays: PositiveInt,
  lostNote: Schema.String,
  sentAt: Schema.NullOr(Schema.Date),
  /** Null for staff who don't see the workings (`seesQuoteWorkings`). */
  inputs: Json,
  /**
   * The engine's CalcResult (`quoting/types.ts`). Without `costs.view` only its one-time charges
   * and pallet (`{ oneTime, pallet? }`) remain, and those need `prices.view`; otherwise it is null.
   */
  results: Json,
  /**
   * Manual unit prices by quantity ("1000"); on a requote at the prices sent, also the totals of
   * breaks sent at a minimum ("total:1000", `sentPriceOverrides`). Beside each, what it was typed
   * against ("worked:1000", `quoting/typed-prices.ts`). Empty for staff without `prices.view`.
   */
  priceOverrides: Schema.Record(Schema.String, NonNegative),
  /**
   * The buying rate (CA$ per US$) saved with the quote, so it prices the same later whatever
   * Setup's rate does (docs/quoting.md, "A quote's own exchange rates"). Null for a quote saved
   * before quotes kept their rates (it follows Setup's), and for staff who don't see the workings.
   */
  fxUSDCAD: Schema.NullOr(Positive),
  /**
   * The selling divisor (the customer's copy prints CAD ÷ this), saved with the quote. Null as
   * `fxUSDCAD`, and for staff without `prices.view`.
   */
  usdSell: Schema.NullOr(Positive),
  customerNotes: Schema.String,
  internalNotes: Schema.String,
  notesDoc: Schema.Array(QuoteNoteBlock),
  /** To make for it. */
  tooling: QuoteTooling,
  copy: QuoteCopy,
  /** For this quote alone; null follows Setup's. */
  ownTerms: Schema.NullOr(Schema.String),
  /** Null until it is sent, and on quotes sent before they were kept. */
  sentTerms: Schema.NullOr(QuoteSentTerms),
  /** The item takes them. */
  ordering: ItemOrdering,
  /** The multi-part quote it is a part of. */
  set: Schema.NullOr(QuoteSet),
  events: Schema.Array(QuoteEvent),
  /**
   * The item version it rebuilds ("Rebuild from quote", `startItemRebuild`): it is applied to that
   * item (`applyItemRebuild`), not converted to a new one. `notes` say what the item could not tell
   * the quote.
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
  /** Newest last. Their prices are empty without `prices.view`. */
  sends: Schema.Array(QuoteSend),
  /** From orders@, sent or tried, newest last. */
  emails: Schema.Array(QuoteEmail),
  /**
   * For a sent, won or lost quote with a customer, and for an old quote read in from its letter
   * whatever its status; null for any other draft (saving prices it at today's costs) and when none
   * has taken effect.
   */
  priceIncreaseSince: Schema.NullOr(QuotePriceIncrease),
  /** Raised when it was sent, if still open. */
  followUp: Schema.NullOr(QuoteFollowUp),
  /** That it answers, if it was started from one. */
  quoteRequestNo: Schema.NullOr(RowId),
  /**
   * On an approved quote; empty on one approved as a whole before prices were answered one by one.
   */
  priceApprovals: Schema.Array(QuotePriceApproval),
  /** The signed-in user may (`takeBackQuoteApproval`). */
  canTakeBackApproval: Schema.Boolean,
  /** Who may decide its approval now (empty when nobody needs to). */
  canApprove: Schema.Boolean,
  /**
   * Who last changed its customer, inputs or prices, other than an approver; its author until then.
   * Approval goes by them, and they may withdraw it.
   */
  pricedBy: Schema.NullOr(Schema.String),
  updatedBy: Schema.NullOr(Schema.String),
  /** Read from an old file by AI; null when a person made it. */
  aiConversion: Schema.NullOr(AiConversion),
  /**
   * From an old quote's letter, oldest first. It goes on the item when the quote is converted.
   * Empty for a quote made in RL One.
   */
  priceHistory: Schema.Array(SpecPriceHistoryRow),
  /** The latest of `priceHistory`, with the customer's increases since. */
  lastPriced: Schema.NullOr(LastPriced),
}) {}

/** By `listQuotes`, newest first. */
export const QUOTE_LIST_LIMIT = 1000;

export const QuoteFilter = Schema.Struct({
  status: Schema.optionalKey(QuoteStatus),
  approvalStatus: Schema.optionalKey(ApprovalStatus),
  customerCode: Schema.optionalKey(AccountCode),
  quoteType: Schema.optionalKey(QuoteTypeId),
  /** Created by the signed-in user, or answering a request they logged. */
  mine: Schema.optionalKey(Schema.Boolean),
  /** The signed-in user's. */
  awaitingMyApproval: Schema.optionalKey(Schema.Boolean),
  /**
   * Quote number (CPP0001, CPP, 0001 or 1: an exact number comes first), or title, description,
   * your ref or customer contains.
   */
  search: Schema.optionalKey(Schema.String),
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /**
   * By the day the customer accepted: what the dashboard's "Quotes won" counts, so an item quoted
   * again to fill it in is left out.
   */
  wonFrom: Schema.optionalKey(IsoDate),
  wonTo: Schema.optionalKey(IsoDate),
  /** Drafts and sent quotes past their valid-until date. */
  expired: Schema.optionalKey(Schema.Boolean),
  lostReasonCode: Schema.optionalKey(Code),
  /** Only the quote converted to this spec. */
  specNo: Schema.optionalKey(ItemNo),
  /** True: only those converted by AI that nobody has checked. False: all but those. */
  aiUnreviewed: Schema.optionalKey(Schema.Boolean),
  /**
   * Only drafts that can go to the customer now: priced, checked if converted by AI, and approved
   * or not needing approval under today's rules.
   */
  readyToSend: Schema.optionalKey(Schema.Boolean),
  /** `awaitsConversion`. */
  awaitingConversion: Schema.optionalKey(Schema.Boolean),
});
export type QuoteFilter = typeof QuoteFilter.Type;

/** The prices and the margin are the ones at the quote's smallest quantity. */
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

/** `needs` is one not submitted that needs approval. */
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
 * Newest first unless `sort` says otherwise; then a quote number typed exactly comes first. A sort
 * by a price needs `prices.view` and one by the margin `margins.view` too: without, the list stays
 * newest first.
 */
export const PageQuotesInput = Schema.Struct({
  ...QuoteFilter.fields,
  statuses: Schema.optionalKey(Schema.Array(QuoteStatus)),
  approvals: Schema.optionalKey(Schema.Array(QuoteApprovalState)),
  quoteTypes: Schema.optionalKey(Schema.Array(QuoteTypeId)),
  /** "" is a quote with none. */
  customerCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** "" is a quote whose customer has none, or no customer. */
  repCodes: Schema.optionalKey(Schema.Array(Schema.String)),
  /** User ids; "" is a quote with no author on file. */
  authors: Schema.optionalKey(Schema.Array(Schema.String)),
  sort: Schema.optionalKey(ListSort(quoteSorts)),
  ...PageRequest,
});
export type PageQuotesInput = typeof PageQuotesInput.Type;

/** By name: the list's filters. */
export class QuoteFilterOptions extends Schema.Class<QuoteFilterOptions>("QuoteFilterOptions")({
  customers: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
  reps: Schema.Array(Schema.Struct({ code: Schema.String, name: Schema.String })),
  authors: Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
}) {}

/** The first (`followUpDays`) or the second. */
export const QuoteFollowUpRound = Schema.Literals([1, 2]);

/** The CRM task is open and has fallen due. */
export class QuoteFollowUpDue extends Schema.Class<QuoteFollowUpDue>("QuoteFollowUpDue")({
  taskId: RowId,
  round: QuoteFollowUpRound,
  dueOn: IsoDate,
  quoteNo: QuoteNo,
  reference: Schema.String,
  title: Schema.String,
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The last time. */
  sentAt: Schema.NullOr(Schema.Date),
  winRatingPct: Schema.NullOr(WinRatingPct),
}) {}

/**
 * The signed-in user's, due today or earlier, most recently sent first, with the working days each
 * round falls after the send.
 */
export class QuoteFollowUps extends Schema.Class<QuoteFollowUps>("QuoteFollowUps")({
  firstDays: NonNegativeInt,
  secondDays: NonNegativeInt,
  due: Schema.Array(QuoteFollowUpDue),
}) {}

/** `lostReasonCode` null: recorded without one. */
export class LostReasonCount extends Schema.Class<LostReasonCount>("LostReasonCount")({
  lostReasonCode: Schema.NullOr(Code),
  description: Schema.String,
  count: NonNegativeInt,
  /** Sum of each quote's largest break total. */
  value: Schema.Number,
}) {}

/**
 * For every quote a filter matches. The pipeline (`open…`) is the sent quotes not replaced by a
 * requote, valued at their largest break total and weighted by win rating (an unrated quote weighs
 * nothing). The status counts take requoted ones too: `expiredCount` counts the sent quotes whose
 * `validUntil` is before today on the business calendar.
 */
export class QuoteListSummary extends Schema.Class<QuoteListSummary>("QuoteListSummary")({
  draftCount: NonNegativeInt,
  sentCount: NonNegativeInt,
  sentValue: Schema.Number,
  expiredCount: NonNegativeInt,
  /** Those still to be converted included. */
  wonCount: NonNegativeInt,
  /** `awaitsConversion`. */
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

/** From a Custom quote (docs/quoting.md, "Changing a quote's type"). */
export const QuoteMoveType = Schema.Literals(["tray", "diecut", "slotted", "pad"]);
export type QuoteMoveType = typeof QuoteMoveType.Type;

/** In one preview: a page of the list. */
export const MAX_QUOTE_TYPE_CHANGES = 100;

export class QuoteTypeChangeBreak extends Schema.Class<QuoteTypeChangeBreak>(
  "QuoteTypeChangeBreak",
)({
  quantity: NonNegative,
  /** Null for staff without `prices.view`, as is the new one. */
  unitPrice: Schema.NullOr(Schema.Number),
  newUnitPrice: Schema.NullOr(Schema.Number),
  /** By a person: it stays as it is. */
  typed: Schema.Boolean,
}) {}

/** Before anyone agrees to it. */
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
  /** Figures the quote never had, and what stands in for them. */
  check: Schema.Array(Schema.String),
  breaks: Schema.Array(QuoteTypeChangeBreak),
  /** As after any change to what is priced. */
  clearsApproval: Schema.Boolean,
}) {}

export const CreateQuoteInput = Schema.Struct({
  quoteType: QuoteTypeId,
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  title: Schema.optionalKey(Schema.String),
  /** `QuoteCopy.yourRef`. */
  yourRef: Schema.optionalKey(Schema.String),
  /** Omit for the engine's defaults. */
  inputs: Schema.optionalKey(Json),
  /** Read from an old file by AI: it waits for a check before it goes anywhere. */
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
   * `updatedAt` of the quote as the editor loaded it: refused (`InvalidState`) when someone has
   * saved it since, as its price goes by every input together.
   */
  seenUpdatedAt: Schema.optionalKey(Schema.Date),
  customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  contactId: Schema.optionalKey(Schema.NullOr(RowId)),
  title: Schema.optionalKey(Schema.String),
  quoteDate: Schema.optionalKey(IsoDate),
  validDays: Schema.optionalKey(PositiveInt.check(Schema.isLessThanOrEqualTo(3650))),
  inputs: Schema.optionalKey(Json),
  /** That `inputs` are for: refused when the quote has been moved to another since. */
  quoteType: Schema.optionalKey(QuoteTypeId),
  priceOverrides: Schema.optionalKey(
    Schema.Record(Schema.String, NonNegative.check(atMost("price"))),
  ),
  /** The quote's own buying rate (CA$ per US$). */
  fxUSDCAD: Schema.optionalKey(Positive.check(atMost("exchangeRate"))),
  /** The quote's own. */
  usdSell: Schema.optionalKey(Positive.check(atMost("price"))),
  customerNotes: Schema.optionalKey(Schema.String),
  internalNotes: Schema.optionalKey(Schema.String),
  notesDoc: Schema.optionalKey(Schema.Array(QuoteNoteBlock)),
  /**
   * Like the internal notes it can change on a sent or won quote: it says what to buy, not what the
   * customer was quoted.
   */
  tooling: Schema.optionalKey(QuoteTooling),
  /** Kept as sent once the quote is sent. */
  copy: Schema.optionalKey(QuoteCopyPatch),
  /** Null goes back to Setup's. */
  ownTerms: Schema.optionalKey(
    Schema.NullOr(Schema.String.check(Schema.isMaxLength(QUOTE_TERMS_MAX))),
  ),
  /** Replaces all three. */
  ordering: Schema.optionalKey(limited(ItemOrdering, "quantity")),
});
export type SaveQuoteInput = typeof SaveQuoteInput.Type;

/** A supplier's grade or a stock board, at most one. */
export const ConversionBoardChoice = Schema.Struct({
  supplierMaterialId: Schema.optionalKey(RowId),
  stockBoardPartId: Schema.optionalKey(RowId),
});
export type ConversionBoardChoice = typeof ConversionBoardChoice.Type;

/**
 * For a quoted step (`ConversionStep.step`). It comes before the one its rate names, for this item
 * only; a rate that names none keeps it.
 */
export const StepMachineChoice = Schema.Struct({
  step: Schema.String,
  machineCode: MachineCode,
});
export type StepMachineChoice = typeof StepMachineChoice.Type;

export const ConvertQuoteInput = Schema.Struct({
  quoteNo: QuoteNo,
  /** To carry to the spec as its quantity breaks; omit for all. */
  breakSeqs: Schema.optionalKey(Schema.Array(PositiveInt)),
  /**
   * What the job is cut from, at most one. Omit both for the board `previewQuoteConversion`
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
   * Omit for the quote's own (`suggestedStyle`, added to Styles when RL One does not have it in the
   * quote's flute), null for none.
   */
  styleId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * For the steps whose rate names none, so they go on the route, or to use in place of the rate's.
   * Each is put on its rate too, unless that names one, so the next quote does not ask.
   */
  machines: Schema.optionalKey(Schema.Array(StepMachineChoice).check(Schema.isMaxLength(50))),
  /** Omit for what the quote holds. */
  palletQty: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
  /** Setup > Codes. Omit for the one of the quote's pallet size, null for none. */
  palletTypeCode: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The cutting die's number; omit for what the quote holds. */
  dieRef: Schema.optionalKey(Schema.String),
  /**
   * To put on Tooling to order. Omit for the quote's ticks, and for what it charges when the job is
   * made here, whether or not the die has a number.
   */
  newTooling: Schema.optionalKey(
    Schema.Struct({ newDie: Schema.Boolean, newPlates: Schema.Boolean }),
  ),
  /**
   * The spec's (and the order's). Omit for the quote's Ship to, else the customer's default, else
   * their only one; null ships to the customer's own address. An order for a customer with several
   * and no default is refused until one is picked.
   */
  deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
  /**
   * Buy the product in rather than make it: received into stock and shipped from here, or shipped
   * by the supplier. Its order line raises no job and needs no board or route.
   */
  boughtIn: Schema.optionalKey(Schema.Literals(["receive_to_stock", "supplier_despatch"])),
  /**
   * A kitted quote's components (docs/quote-to-invoice-gaps.md 1.4): the item becomes a kit of
   * them. Required with `order`; refused on other quote types.
   */
  components: Schema.optionalKey(Schema.Array(SpecComponentInput).check(Schema.isMaxLength(20))),
  /**
   * For each piece in `previewQuoteConversion`'s `pieces`, in the same order; omit a piece's (or
   * the whole list) for the board picked above, else the piece's suggestion.
   */
  pieceBoards: Schema.optionalKey(Schema.Array(Schema.NullOr(ConversionBoardChoice))),
  /** A laminated box's inner sleeve board; omit for the suggested one. */
  innerBoard: Schema.optionalKey(ConversionBoardChoice),
  /**
   * Amounts for the quote's one-time charges still to be confirmed, by the charge's key. One left
   * out is not charged until someone adds it.
   */
  confirmedCharges: Schema.optionalKey(
    Schema.Record(Schema.String, NonNegative.check(atMost("amount"))),
  ),
  /**
   * Raise the item's break prices and the order's price by `Quote.priceIncreaseSince`. Refused when
   * there is no increase.
   */
  withIncrease: Schema.optionalKey(Schema.Boolean),
  /**
   * Convert at the prices typed on the quote though the material behind them has no price
   * (`QuoteConversionPreview.unpriced`): the item's cost then leaves its board out. Refused
   * otherwise, unless it is bought in. A price nobody typed is refused too, unless an approver
   * approved it knowing that.
   */
  acceptNoCost: Schema.optionalKey(Schema.Boolean),
  /** Of one break: on a new sales order, or as a line of an open one. */
  order: Schema.optionalKey(
    Schema.Struct({
      breakSeq: PositiveInt,
      /**
       * An open order of the customer to add the line and the one-time charges to, so quotes won on
       * one PO go on one order. It ships to that order's address, in that order's currency.
       */
      addToOrderNo: Schema.optionalKey(PositiveInt),
      /** Defaults to the break's. */
      quantity: Schema.optionalKey(PositiveInt.check(atMost("quantity"))),
      /**
       * The break whose price to use when `quantity` is not one the quote priced, as order entry
       * offers it. Without it an order between breaks is refused.
       */
      priceBreakSeq: Schema.optionalKey(PositiveInt),
      /**
       * Omit for today plus the quote's lead time, else the sales lead time (System parameters).
       */
      requiredDate: Schema.optionalKey(IsoDate),
      /** Omit when adding to an order for that order's own. */
      customerOrderRef: Schema.optionalKey(Schema.String),
      /**
       * Send the order's jobs that need board to Board decisions, as order entry's tick does. Omit
       * to leave them on Board to order.
       */
      sendForBoardDecision: Schema.optionalKey(Schema.Boolean),
      /**
       * Bill the truck freight (`QuoteConversionPreview.freight`) as a charge on the order. Billed
       * when omitted: it is part of what was quoted.
       */
      chargeFreight: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
export type ConvertQuoteInput = typeof ConvertQuoteInput.Type;

/**
 * 2 MB once base64-encoded, well under the 3 MB Microsoft Graph takes inline (docs/email.md). A
 * quote's PDF is a few dozen KB.
 */
export const QUOTE_PDF_MAX_BYTES = 1.5 * 1024 * 1024;

/** The customer's copy, base64 on the wire. */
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

/** The quote as it now stands, and the email's own record. */
export class QuoteEmailed extends Schema.Class<QuoteEmailed>("QuoteEmailed")({
  quote: Quote,
  email: QuoteEmail,
}) {}

export class ConvertQuoteResult extends Schema.Class<ConvertQuoteResult>("ConvertQuoteResult")({
  quote: Quote,
  specNo: ItemNo,
  /** For the product's pieces, in `pieces` order; empty for one item. */
  pieceSpecNos: Schema.Array(ItemNo),
  salesOrderNo: Schema.NullOr(PositiveInt),
}) {}

/** A supplier's grade or a stock board part. */
export class ConversionBoard extends Schema.Class<ConversionBoard>("ConversionBoard")({
  kind: Schema.Literals(["supplier", "stock"]),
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

/** Of the quoted job. */
export class ConversionStep extends Schema.Class<ConversionStep>("ConversionStep")({
  label: Schema.String,
  /** Named by the quoting rate row, if any. */
  machineCode: Schema.NullOr(Schema.String),
  /**
   * Why it does not reach the route: the rate row names no machine, or names one RL One does not
   * have (or that is inactive).
   */
  problem: Schema.NullOr(Schema.Literals(["no_machine", "unknown_machine"])),
  /** What a machine picked for it is sent under; steps on one rate share it. */
  step: Schema.String,
  /** A machine picked for it is kept on its rate, for the next quote. */
  remembered: Schema.Boolean,
}) {}

/** What a quote's style words mean, in the flute it is quoted in. */
export const ConversionStyle = Schema.Struct({
  /** Null when RL One does not have it in that flute yet: converting adds it to Styles. */
  id: Schema.NullOr(RowId),
  styleNo: StyleNo,
  fluteCode: FluteCode,
  description: Schema.String,
});

/** Its item has steps left off the route. */
export const MissingStepsJob = Schema.Struct({
  woNo: PositiveInt,
  /** Why the job is left as it is (it has started, or is closed); null when they go on it. */
  leftAlone: Schema.NullOr(Schema.String),
});
export type MissingStepsJob = typeof MissingStepsJob.Type;

/**
 * Named in an item's notes, because their rates named no machine when the quote was converted
 * (docs/quoting.md, "Steps left off the route").
 */
export class MissingRouteSteps extends Schema.Class<MissingRouteSteps>("MissingRouteSteps")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  steps: Schema.Array(ConversionStep),
  /** No longer in the item's costing: to add by hand. */
  byHand: Schema.Array(Schema.String),
  /** Of this version, whose notes carry them. */
  jobs: Schema.Array(MissingStepsJob),
}) {}

export const AddMissingRouteStepsInput = Schema.Struct({
  specNo: ItemNo,
  versionNo: PositiveInt,
  /**
   * For the steps whose rate still names none (one left out stays in the notes), or to use in place
   * of the one a rate names, on this item only.
   */
  machines: Schema.optionalKey(Schema.Array(StepMachineChoice).check(Schema.isMaxLength(50))),
  /** The steps are on the route already, or not needed. Only the note goes. */
  noteOnly: Schema.optionalKey(Schema.Boolean),
});
export type AddMissingRouteStepsInput = typeof AddMissingRouteStepsInput.Type;

const BoardRef = Schema.Struct({ kind: Schema.Literals(["supplier", "stock"]), id: RowId });

/**
 * Who a quantity of the quote was worked out on, and the board that goes with it: a bigger quantity
 * can be cheapest from somebody else.
 */
export const ConversionPricedBy = Schema.Struct({
  seq: PositiveInt,
  /** As the quote names it. */
  supplier: Schema.String,
  /** Null when the price list goes with no supplier on file (Setup › Board prices). */
  supplierCode: Schema.NullOr(AccountCode),
  /** Used when this quantity is ordered and none is picked. */
  suggestedBoard: Schema.NullOr(BoardRef),
});
export type ConversionPricedBy = typeof ConversionPricedBy.Type;

/**
 * Of a product made of several (a partition's long and short pieces, a custom quote's board lines):
 * converting makes it an item of its own, and the product a kit of them.
 */
export class ConversionPiece extends Schema.Class<ConversionPiece>("ConversionPiece")({
  key: Schema.String,
  label: Schema.String,
  /** The kit's quantity per kit. */
  perUnit: Schema.Number,
  /** Inches. */
  blankW: Schema.Number,
  blankL: Schema.Number,
  boardLabel: Schema.NullOr(Schema.String),
  boardRequired: Schema.Boolean,
  /** The one the quote priced; null for chipboard. */
  board: Schema.NullOr(BoardSpec),
  suggestedBoard: Schema.NullOr(BoardRef),
  /** Each quantity; empty for chipboard. */
  pricedBy: Schema.Array(ConversionPricedBy),
  /** Of `boards`, those that match this piece's board. */
  matchingBoards: Schema.Array(BoardRef),
  /** They cut the piece; the unit's own steps are the preview's `steps`. */
  steps: Schema.Array(ConversionStep),
}) {}

/** Of a laminated box. */
export class ConversionInnerBoard extends Schema.Class<ConversionInnerBoard>(
  "ConversionInnerBoard",
)({
  boardLabel: Schema.String,
  board: Schema.NullOr(BoardSpec),
  suggestedBoard: Schema.NullOr(BoardRef),
  pricedBy: Schema.Array(ConversionPricedBy),
  matchingBoards: Schema.Array(BoardRef),
}) {}

/**
 * For a chipboard partition or sheeter quote. The item carries the roll grade (Setup > Roll grades)
 * as its board, which is how roll demand finds its jobs.
 */
export const ConversionRollGrade = Schema.Struct({
  /** As the quote names it. */
  quoted: Schema.String,
  /** The active one it matches. */
  code: Schema.NullOr(Schema.String),
  /** Of the grade. */
  supplierCode: Schema.NullOr(AccountCode),
  /**
   * No supplier's board grade carries the roll grade yet: converting adds it to the board list from
   * the grade's supplier.
   */
  adds: Schema.Boolean,
});

/** What converting will write, and what the convert dialog must ask for. */
export class QuoteConversionPreview extends Schema.Class<QuoteConversionPreview>(
  "QuoteConversionPreview",
)({
  quoteNo: QuoteNo,
  /** Setup > Quoting rates, where the quote type's machines are set. */
  ratesKey: Schema.String,
  /** That the quote priced, in words; null when it priced none. */
  boardLabel: Schema.NullOr(Schema.String),
  /** The quote priced a board the job must be cut from. */
  boardRequired: Schema.Boolean,
  /** To fill in "Add it to the board list" when no RL One grade matches it. */
  board: Schema.NullOr(BoardSpec),
  /** For a job cut from rolls. */
  rollGrade: Schema.NullOr(ConversionRollGrade),
  /** Those that match first, then every other active board. */
  boards: Schema.Array(ConversionBoard),
  /** Used when none is picked. */
  suggestedBoard: Schema.NullOr(BoardRef),
  /** Each quantity; empty for a job cut from rolls, or with no board. */
  pricedBy: Schema.Array(ConversionPricedBy),
  /** In words ("RSC", "Pad"), and the RL One style it means. */
  style: Schema.String,
  suggestedStyle: Schema.NullOr(ConversionStyle),
  palletQty: NonNegativeInt,
  /** "40 × 48", blank when the quote names none, and its type if any. */
  palletSize: Schema.String,
  suggestedPalletType: Schema.NullOr(Schema.String),
  /** New tooling the quote charges for: the dialog ticks it to go on Tooling to order. */
  chargedTooling: Schema.Struct({ die: Schema.Boolean, plates: Schema.Boolean }),
  /** One-time charges quoted "to be confirmed". */
  unconfirmedCharges: Schema.Array(Schema.Struct({ key: Schema.String, label: Schema.String })),
  dieRef: Schema.String,
  dieCut: Schema.Boolean,
  /** 0 when plain. */
  colours: NonNegativeInt,
  /** "" for one the quote leaves unnamed; empty when it names none. */
  inkNames: Schema.Array(Schema.String),
  steps: Schema.Array(ConversionStep),
  /** A kitted quote: the dialog asks for its `components`. */
  kit: Schema.Boolean,
  /** They each become an item, the product a kit of them; empty for one item. */
  pieces: Schema.Array(ConversionPiece),
  /** Of a laminated box. */
  innerBoard: Schema.NullOr(ConversionInnerBoard),
  /**
   * Breaks whose material has no price, and why. One whose price somebody typed, or an approver
   * approved knowing that (both `typed`), can still be converted (`acceptNoCost`); the others need
   * the quote put right.
   */
  unpriced: Schema.Array(
    Schema.Struct({ seq: PositiveInt, why: Schema.String, typed: Schema.Boolean }),
  ),
  /** "The box has no depth": it can't be converted until then. */
  missingSize: Schema.NullOr(Schema.String),
  /** Truck freight beside the price, per piece in C$, by break. */
  freight: Schema.Array(Schema.Struct({ seq: PositiveInt, each: NonNegative })),
}) {}

export const PriceIncreaseKind = Schema.Literals(["supplier", "customer"]);
export type PriceIncreaseKind = typeof PriceIncreaseKind.Type;

export const PriceIncreaseCustomer = Schema.Struct({
  customerCode: AccountCode,
  customerName: Schema.optionalKey(Schema.String),
  /** Read only; set on what the server returns. */
  prospect: Schema.optionalKey(Schema.Boolean),
  pct: Schema.Number,
  /** Required whenever pct differs from the default. */
  reason: Schema.String,
});
export type PriceIncreaseCustomer = typeof PriceIncreaseCustomer.Type;

/**
 * Of the new grade prices (OrderlineBOX PCKs005): not at all (4 dp), or to a whole unit of the
 * book's currency.
 */
export const PriceIncreaseRounding = Schema.Literals(["none", "nearest", "up", "down"]);
export type PriceIncreaseRounding = typeof PriceIncreaseRounding.Type;

/** By the style's non-corrugated flag. */
export const PriceIncreaseProductType = Schema.Literals(["all", "corrugated", "non_corrugated"]);
export type PriceIncreaseProductType = typeof PriceIncreaseProductType.Type;

/**
 * `current` is live and approved (the default); `pending` is pending and unapproved only (their
 * quoted breaks).
 */
export const PriceIncreaseSpecStatus = Schema.Literals(["current", "live", "pending"]);
export type PriceIncreaseSpecStatus = typeof PriceIncreaseSpecStatus.Type;

/**
 * The limits of an increase (OrderlineBOX PCKs005 and PCKm004): `gradeIds` (empty raises the whole
 * book) and `rounding` for a supplier's, the rest for a customer's. A customer price list follows
 * its part's spec; with any spec limit set, a price list for a part with no spec is left alone.
 */
const PriceIncreaseScopeFields = {
  gradeIds: Schema.Array(Schema.String),
  rounding: PriceIncreaseRounding,
  /** Any flute. */
  styleNo: Schema.NullOr(Schema.String),
  productType: PriceIncreaseProductType,
  specStatus: PriceIncreaseSpecStatus,
  /** With stock on hand. */
  stockedOnly: Schema.Boolean,
  /** Only specs raised before it. */
  raisedBefore: Schema.NullOr(IsoDate),
  /** May be among its customers. */
  includeProspects: Schema.Boolean,
  /** Item numbers it leaves alone. */
  excludeItems: Schema.Array(Schema.String),
  /** It leaves alone items made from one, and parts of that material. */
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
   * Its prices already include it (a supplier's list, or a customer increase from before RL One),
   * so none changes. A record-only customer increase still counts in the increases since a quote or
   * a last order.
   */
  recordOnly: Schema.Boolean,
  includeSetup: Schema.Boolean,
  notes: Schema.String,
  customers: Schema.Array(PriceIncreaseCustomer),
  ...PriceIncreaseScopeFields,
  /**
   * A customer increase approved before its effective date changes no order price until that date
   * (go-live questionnaire Q7).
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
  /** The customers it covers and any that differ from the default. */
  customers: Schema.optionalKey(limited(Schema.Array(PriceIncreaseCustomer), "percent")),
  /** Each defaults to no limit. */
  ...Struct.map(PriceIncreaseScopeFields, Schema.optionalKey),
};

/** A saved `PriceIncrease` is one too. */
export const PriceIncreaseDraft = Schema.Struct(PriceIncreaseDraftFields);
export type PriceIncreaseDraft = typeof PriceIncreaseDraft.Type;

export const SavePriceIncreaseInput = Schema.Struct({
  /** Omit to create. */
  id: Schema.optionalKey(RowId),
  ...PriceIncreaseDraftFields,
  /** As the form opened with it: refused when somebody else has changed it since. */
  seen: Schema.optionalKey(PriceIncreaseDraft),
});
export type SavePriceIncreaseInput = typeof SavePriceIncreaseInput.Type;

/** With the board cost it answers. */
export class PriceIncreaseImpactRow extends Schema.Class<PriceIncreaseImpactRow>(
  "PriceIncreaseImpactRow",
)({
  customerCode: AccountCode,
  customerName: Schema.String,
  pct: Schema.Number,
  /**
   * In the last 12 months, C$: all of them, or only of the items it raises when it is limited to
   * some.
   */
  annualSales: Schema.Number,
  revenueIncrease: Schema.Number,
  specCount: NonNegativeInt,
}) {}

/** One row of the book: each tier's price before and after. */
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
   * Supplier increases: the book's tiers and each grade it raises (for a draft, what applying it
   * now would set). Empty for customer increases, record-only ones and callers without
   * `costs.view`.
   */
  tierLabels: Schema.Array(Schema.String),
  grades: Schema.Array(PriceIncreaseGradeChange),
  totalRevenueIncrease: Schema.Number,
  /**
   * Estimated yearly, from the supplier increases since the last customer increase. Null for
   * callers without `costs.view`.
   */
  boardCostIncrease: Schema.NullOr(Schema.Number),
}) {}

/** A price band or a quoted quantity break. */
export class PriceIncreaseLetterItem extends Schema.Class<PriceIncreaseLetterItem>(
  "PriceIncreaseLetterItem",
)({
  /** spec.version, e.g. 200257.001. */
  partNo: Schema.String,
  specNo: Schema.NullOr(ItemNo),
  description: Schema.String,
  /** The customer's own. */
  customerRef: Schema.String,
  /** `band`: their price list for the part (repeat orders); `break`: a quoted quantity. */
  basis: Schema.Literals(["band", "break"]),
  /** The band's starting quantity, or the break's. */
  quantity: Schema.Number,
  /** Per piece, whatever the price unit, in the letter's currency. */
  oldPrice: Schema.Number,
  newPrice: Schema.Number,
  /** How the price reads: EAC, THO or LOT. */
  priceUnitCode: Schema.String,
}) {}

/**
 * Tells a customer about an increase. For a draft the prices are what approving it now would set;
 * once approved, what it set.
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
 * `file`: its price is one the increase raised, so it takes the price raised from it. `percent`: it
 * came from file but nothing there is at it any more, so it goes up by the customer's %. `typed`:
 * somebody typed it, or rolled it back from an earlier increase; only a person puts the % on, and
 * shipping leaves it alone.
 */
export const IncreaseLineBasis = Schema.Literals(["file", "percent", "typed"]);
export type IncreaseLineBasis = typeof IncreaseLineBasis.Type;

/**
 * Entered before a customer increase, with something left to ship and invoice, and still at its
 * price before it (docs/sales.md, "Increases on open orders").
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
  /** A call-off's, when it has a schedule. */
  nextDueOn: IsoDate,
  quantity: Schema.Number,
  leftToShip: Schema.Number,
  currencyCode: Schema.String,
  /** To Canadian dollars; null in Canadian dollars. */
  exchangeRate: Schema.NullOr(Schema.Number),
  priceUnitCode: Schema.String,
  /** Per the line's price unit, in the order's currency. */
  price: Schema.Number,
  newPrice: Schema.Number,
  basis: IncreaseLineBasis,
  /** The latest, when it waits for several. */
  increaseId: RowId,
  increaseName: Schema.String,
  effectiveDate: IsoDate,
}) {}

/** At the prices on the list when it was read. */
export const RaiseOrderLinePricesInput = Schema.Struct({
  increaseId: RowId,
  lines: Schema.NonEmptyArray(
    Schema.Struct({ lineId: RowId, newPrice: Schema.Number.check(within("price")) }),
  ).check(Schema.isMaxLength(500)),
});
export type RaiseOrderLinePricesInput = typeof RaiseOrderLinePricesInput.Type;

/** As an exception to the increase. */
export const KeepOrderLinePricesInput = Schema.Struct({
  increaseId: RowId,
  lineIds: Schema.NonEmptyArray(RowId).check(Schema.isMaxLength(500)),
  reason: Schema.NonEmptyString,
});
export type KeepOrderLinePricesInput = typeof KeepOrderLinePricesInput.Type;

/** quoting/stock-sheets.ts `stockBoardQuery`. */
export const StockSheetQuery = Schema.Struct({
  wall: Wall,
  flute: Schema.NullOr(Schema.String),
  grade: Schema.String,
  liner: Schema.Literals(["kraft", "white", "coated"]),
});
export type StockSheetQuery = typeof StockSheetQuery.Type;

/** Active, with free stock, and its grade matches the board asked for. */
export class StockSheet extends Schema.Class<StockSheet>("StockSheet")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** As RL One names it, e.g. "ECT 32 C". */
  materialGrade: Schema.String,
  /** Inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  /** On open pallets not allocated to a job. */
  onHand: Schema.Number,
  /** Allocated included. */
  physical: Schema.Number,
  /** Of the free pallets, most stock first. */
  locations: Schema.Array(Schema.String),
  /**
   * Of a free sheet, CAD: its pallets' average, else the part's sheet cost. Null when neither is on
   * file, or for staff who see neither costs nor a quote's workings.
   */
  unitCost: Schema.NullOr(Schema.Number),
}) {}

const QuoteRef = { quoteNo: QuoteNo };

const searchQuotesBySizeFilters = {
  length16ths: Sixteenths.check(atMost("sixteenths")),
  width16ths: Sixteenths.check(atMost("sixteenths")),
  depth16ths: Sixteenths.check(atMost("sixteenths")),
  /** Per dimension; default `SPEC_SIZE_TOLERANCE_16THS` (1"). */
  tolerance16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  customerCode: Schema.optionalKey(AccountCode),
};

export class QuoteRpcs extends RpcGroup.make(
  // Everything the engine needs, in one call.
  Rpc.make("getQuotingSetup", {
    success: QuotingSetup,
  }),
  Rpc.make("updateQuotingSettings", {
    /** Top-level keys replace; omitted keys keep their value. */
    payload: { settings: Schema.Record(Schema.String, Json) },
    success: QuotingSetup,
    error: ValidationFailed,
  }),
  /** Null before the first fetch. */
  Rpc.make("latestFxRate", {
    success: Schema.NullOr(FxRate),
  }),
  /** For the Canadian figure beside a US dollar one. */
  Rpc.make("getExchangeRates", {
    success: ExchangeRates,
  }),
  /**
   * Also sets the buying FX to it while `fxAuto` is on. Fails when the bank can't be reached or
   * sends no rate.
   */
  Rpc.make("refreshFxRate", {
    success: QuotingSetup,
    error: ValidationFailed,
  }),
  /**
   * Against the default pallet price, for "Apply to items" to say how many each choice changes
   * (Trello card 123).
   */
  Rpc.make("countItemPalletCharges", {
    success: ItemPalletChargeCounts,
  }),
  /**
   * Gives existing items the default pallet price, on every version that is not dead of each item
   * not archived. `price` is the default the caller was shown; refused (`InvalidState`) when the
   * default has no price or has changed since. Order lines and invoices keep what they took. Needs
   * `prices.edit` as well as `setup.edit` (`Forbidden`).
   */
  Rpc.make("applyItemPalletCharge", {
    payload: { scope: ItemPalletChargeScope, price: NonNegative.check(atMost("price")) },
    success: AppliedItemPalletCharge,
    error: Schema.Union([InvalidState, Forbidden]),
  }),
  /**
   * With `seen` (the table saved when the edit started, null for none) it is refused
   * (`InvalidState`) when someone has saved it since. With an `effectiveDate` to come, what differs
   * from today's table waits in `listScheduledQuotingRates`; `scheduledId` names the waiting
   * changes this was edited from, which the save replaces. One set of changes waits per table and
   * day (`InvalidState`).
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
  /** Soonest first. */
  Rpc.make("listScheduledQuotingRates", {
    payload: {},
    success: Schema.Array(ScheduledQuotingRates),
  }),
  /** The rate table stays as it is. */
  Rpc.make("cancelScheduledQuotingRates", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /**
   * Items and open quotes whose margin falls under a target. Each is costed at both rates with its
   * saved costing; its selling price stays.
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
   * With an `effectiveDate` to come, the prices (body, currency and date) wait in
   * `listScheduledPriceBooks`; the name, supplier and whether it is active change now. A new book
   * saved ahead is inactive until then. InvalidState: someone saved it since, or other prices
   * already wait for that date.
   */
  Rpc.make("upsertPriceBook", {
    payload: limited(UpsertPriceBookInput, "quantity"),
    success: PriceBook,
    error: Schema.Union([InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * For everyone, all or nothing: its grade (material), the supplier's price for it, and a row in
   * the supplier's price book (a new book when the supplier has none). Uses the records that
   * already exist; refuses (AlreadyExists) a board the supplier's book lists, unless `onlyMissing`.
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
  /** Soonest first: one book's, or every book's. */
  Rpc.make("listScheduledPriceBooks", {
    payload: { code: Schema.optionalKey(PriceBookCode) },
    success: Schema.Array(ScheduledPriceBook),
  }),
  /** The book stays as it is. */
  Rpc.make("cancelScheduledPriceBook", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /**
   * As `quotingRatesImpact`, for waiting prices or an increase against today's book, or else the
   * book's last change.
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
   * Each dimension within a tolerance, closest first (OrderlineBOX PCKe027, where a quote is a
   * spec). A quote that was requoted is left out for the requote; a converted one is found as its
   * item (`searchSpecsBySize`).
   */
  Rpc.make("searchQuotesBySize", {
    payload: { ...searchQuotesBySizeFilters, ...Paging },
    success: Schema.Array(QuoteSizeMatch),
  }),
  Rpc.make("pageQuotesBySize", {
    payload: { ...searchQuotesBySizeFilters, ...PageRequest },
    success: ListPage(QuoteSizeMatch),
  }),
  Rpc.make("summarizeQuotes", {
    payload: QuoteFilter,
    success: QuoteListSummary,
  }),
  /** The signed-in user's, fallen due. */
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
   * What `changeQuoteType` would do, in the order asked. Quotes not on file are left out. Without
   * `to`, each goes where its own style says.
   */
  Rpc.make("previewQuoteTypeChange", {
    payload: {
      quoteNos: Schema.Array(QuoteNo).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(MAX_QUOTE_TYPE_CHANGES),
      ),
      to: Schema.optionalKey(QuoteMoveType),
    },
    success: Schema.Array(QuoteTypeChange),
  }),
  /**
   * Draft Custom quotes only. Typed prices and quantities do not move, and History names what did
   * not carry across.
   */
  Rpc.make("changeQuoteType", {
    payload: { ...QuoteRef, to: QuoteMoveType },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("duplicateQuote", {
    payload: {
      ...QuoteRef,
      /** Quotes the copy to another customer. */
      customerCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
      /** By default the copy takes Setup's current ones. */
      keepRates: Schema.optionalKey(Schema.Boolean),
      /** That the copy answers too (`ValidationFailed` when it is closed). */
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
   * `won` before it is converted is "won, waiting for conversion": until then it can go back to
   * `sent` (or `draft`, when it was never sent) or be lost after all. A lost quote goes back the
   * same way.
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
  /** Null clears it. Draft or sent quotes only. */
  Rpc.make("rateQuote", {
    payload: { ...QuoteRef, winRatingPct: Schema.NullOr(WinRatingPct) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Someone has compared it with its source file and corrected it: it can then be submitted, sent
   * and converted.
   */
  Rpc.make("markQuoteAiReviewed", {
    payload: QuoteRef,
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * One the settings let through may be submitted too, and is then held until it is approved or
   * withdrawn. Refused when approval is off.
   */
  Rpc.make("submitQuote", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Back to `none`, by the author or an approver. */
  Rpc.make("withdrawQuote", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Approving can answer price by price (`prices`): a price left out is approved with no minimum,
   * and one not approved cannot be sent or converted until it is. Not every price can be refused:
   * that is `rejected`, or `changes`. A quote whose cost is missing (`Quote.costMissingWhy`) is
   * approved only with `acceptNoCost`: the approver has seen that its margin can't be worked out.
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
  /** An approver puts an approved quote, not won or converted, back to waiting for approval. */
  Rpc.make("takeBackQuoteApproval", {
    payload: { ...QuoteRef, note: Schema.optionalKey(Schema.String) },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Records that it went to the customer. A draft becomes sent; a sent quote records another send.
   * A part of a multi-part quote goes with the others: each open part is recorded as sent, or none
   * is.
   */
  Rpc.make("sendQuote", {
    payload: {
      ...QuoteRef,
      /** When not given, `email` with recipients and `other` with none. */
      method: Schema.optionalKey(QuoteSendMethod),
      /**
       * Email addresses or names. Something typed with an @ in it must be an email address. May be
       * empty when it did not go by email.
       */
      recipients: Schema.Array(Schema.String),
      note: Schema.optionalKey(Schema.String),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * From orders@rlpackaging.ca, never any other sender (docs/email.md), with whoever presses send
   * copied and given the replies. Once it has gone out, the send is recorded as sendQuote does;
   * when it did not, `email` says why and nothing is recorded on the quote but the attempt
   * (`Quote.emails`). Refusals that stop sendQuote stop it before anything is sent.
   */
  Rpc.make("emailQuote", {
    payload: {
      ...QuoteRef,
      recipients: Schema.Array(Schema.String),
      subject: Schema.String,
      /** Plain text: the quote text, as edited. */
      body: Schema.String,
      note: Schema.optionalKey(Schema.String),
      /** Made in the browser exactly as Print makes it; attached as "Quote <number>.pdf". */
      pdf: Schema.optionalKey(QuotePdfAttachment),
    },
    success: QuoteEmailed,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A new version of a sent, won or lost quote under its own number (rl-erp round 26). The original
   * stays exactly as sent.
   */
  Rpc.make("requoteQuote", {
    payload: {
      ...QuoteRef,
      reason: RequoteReason,
      detail: Schema.optionalKey(Schema.String),
      prices: RequotePrices,
      /** By default the new version takes Setup's current ones. */
      keepRates: Schema.optionalKey(Schema.Boolean),
    },
    success: Quote,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * One customer's quotes only. Refused once a part has gone to the customer (requote the parts to
   * change it), or when a quote is in another set.
   */
  Rpc.make("saveQuoteSet", {
    payload: SaveQuoteSetInput,
    success: QuoteSet,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Its quotes stay, each on its own. Refused once a part has been sent. */
  Rpc.make("deleteQuoteSet", {
    payload: { id: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("previewQuoteConversion", {
    payload: {
      quoteNo: QuoteNo,
      /** As `convertQuote` takes it. */
      otherPrice: Schema.optionalKey(Schema.Boolean),
    },
    success: QuoteConversionPreview,
    error: NotFound,
  }),
  /**
   * To price the kit with (`KittingPart.costs`). One RL One has no cost for comes back with none.
   */
  Rpc.make("getKitPartCosts", {
    payload: {
      itemNos: Schema.Array(Schema.String).check(Schema.isMaxLength(100)),
      partIds: Schema.Array(RowId).check(Schema.isMaxLength(100)),
      quoteNos: Schema.optionalKey(Schema.Array(QuoteNo).check(Schema.isMaxLength(100))),
    },
    success: Schema.Array(KitPartCost),
  }),
  /** `order` also needs `orders.edit`. */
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
  Rpc.make("getMissingRouteSteps", {
    payload: { specNo: ItemNo, versionNo: PositiveInt },
    success: MissingRouteSteps,
    error: NotFound,
  }),
  /**
   * Also puts them on its jobs that have not started, and takes them out of the notes. Answers what
   * is left.
   */
  Rpc.make("addMissingRouteSteps", {
    payload: AddMissingRouteStepsInput,
    success: MissingRouteSteps,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** For the editor's Stock sheets card. */
  Rpc.make("listStockSheets", {
    payload: StockSheetQuery,
    success: Schema.Array(StockSheet),
  }),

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
  /** One letter per customer whose prices it changes, or just `customerCode`'s. */
  Rpc.make("priceIncreaseLetters", {
    payload: { id: RowId, customerCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(PriceIncreaseLetter),
    error: NotFound,
  }),
  /** Of one approved increase, or without `increaseId` of every one in effect. */
  Rpc.make("listIncreaseOrderLines", {
    payload: { increaseId: Schema.optionalKey(RowId) },
    success: Schema.Array(IncreaseOrderLine),
    error: NotFound,
  }),
  /**
   * From the increase's effective date; refused when a line's price has moved since it was read.
   */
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
