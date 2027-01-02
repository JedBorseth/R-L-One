import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { AiConversion, AiConversionInput } from "./AiConversion.ts";
import { Authentication, Forbidden } from "./Auth.ts";
import { BoardCombination } from "./BoardCombination.ts";
import { ItemFlutes } from "./BoardGrades.ts";
import {
  AccountCode,
  atMost,
  Code,
  FlagIds,
  InvalidState,
  IsoDate,
  ListPage,
  ListSort,
  limited,
  limitFields,
  NonNegative,
  NotFound,
  PageRequest,
  Paging,
  PositiveInt,
  RowId,
  Sixteenths,
  StaffEmail,
  UnknownReference,
  ValidationFailed,
  within,
} from "./Common.ts";
import { SpecCustomsFields } from "./Customs.ts";
import { ApproveDeliverToPricesInput, DeliverToPricing } from "./DeliverToPricing.ts";
import { MachineCode } from "./Estimating.ts";
import { ItemGap } from "./ItemGaps.ts";
import { ItemNo, ItemPrefixTaken, itemNumber } from "./ItemNumber.ts";
import { ItemOrdering } from "./ItemOrdering.ts";
import { LastOrder } from "./LastOrder.ts";
import { specSampleMakings, specSampleStatuses } from "./literals.ts";
import { PalletPrice } from "./PalletCharge.ts";
import { SpecPartition } from "./PartitionPieces.ts";
import { DieCutType } from "./SheetSize.ts";
import { LastPriced, SpecPriceHistoryRow } from "./SpecPriceHistory.ts";
import { NeedsConfirming } from "./Surprising.ts";

export { SPEC_SIZE_TOLERANCE_16THS } from "./literals.ts";

/**
 * Specifications (the customer's product design, estimate, price list and production
 * template in one record, versioned), their samples, and per-customer price bands for parts.
 *
 * A spec is named on the wire by `specNo`, its item number (ItemNumber.ts), plus an optional `versionNo` (default: the latest
 * version). Staff with `prices.edit` change any version of an item that is not archived, in
 * place (docs/departures.md, "An item is edited in place"); without it, only the latest
 * version while it is pending or unapproved and has never been ordered. Work already started
 * and documents already sent keep the item as it was. An approved version with no orders can
 * go back to unapproved to be reworked.
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

export const SpecStatus = Schema.Literals(["pending", "unapproved", "approved", "live", "dead"]);
export type SpecStatus = typeof SpecStatus.Type;

/** Joint position: internal, external, both, none. */
export const SpecJoint = Schema.Literals(["internal", "external", "both", "none"]);
export type SpecJoint = typeof SpecJoint.Type;

export const SpecClosure = Schema.Literals([
  "none",
  "stitch",
  "glue",
  "stitch_and_glue",
  "either",
  "tape",
  "hot_glue",
]);
export type SpecClosure = typeof SpecClosure.Type;

export const SpecPrintMethod = Schema.Literals(["flexo", "screen", "litho", "digital", "stamped"]);
export type SpecPrintMethod = typeof SpecPrintMethod.Type;

export const SpecBoughtInType = Schema.Literals(["receive_to_stock", "supplier_despatch"]);

/** Which piece a route step makes: the outer box, or a laminated box's inner sleeve. */
export const SpecRoutePiece = Schema.Literals(["outer", "inner"]);
export type SpecRoutePiece = typeof SpecRoutePiece.Type;
export type SpecBoughtInType = typeof SpecBoughtInType.Type;

/** Press sheets across or along one order sheet (Trello card 101). */
const OrderLayoutCount = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(20),
);

/** Hand holes in the blank (OrderlineBOX `handholes`). */
export const SpecHandHoles = Schema.Literals(["none", "full_cut", "cut_and_creased", "slits"]);
export type SpecHandHoles = typeof SpecHandHoles.Type;

/** A cardboard shroud on the pallet: under the stack, over it, or both. */
export const SpecShroud = Schema.Literals(["none", "base", "top", "both"]);
export type SpecShroud = typeof SpecShroud.Type;

/** As many as a quote can print (`MAX_PRINT_COLOURS`) and a plate can hold. */
const Colours = Schema.Array(Schema.String).pipe(Schema.check(Schema.isMaxLength(6)));

/** Score parts in order, each in sixteenths of an inch; they add up to the blank. */
const Scores = Schema.Array(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))).pipe(
  Schema.check(Schema.isMaxLength(12)),
);

/** Score lines in ascending order, each counted from 1; a blank has at most 11 lines. */
const ReverseScoreLines = Schema.Array(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))).pipe(
  Schema.check(Schema.isMaxLength(11)),
);

/** The design fields of a spec version, as stored and returned. */
const SpecDesignFields = {
  customerRef: Schema.String,
  altRef: Schema.String,
  description: Schema.String,
  classificationCode: Schema.NullOr(Code),
  deliveryAddressId: Schema.NullOr(RowId),
  contactId: Schema.NullOr(RowId),
  styleId: Schema.NullOr(RowId),
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  joint: SpecJoint,
  closure: SpecClosure,
  glueFlap16ths: Sixteenths,
  numberOutDeckle: PositiveInt,
  numberOutChop: PositiveInt,
  dieCut: Schema.Boolean,
  /**
   * How a die-cut item is cut, which sets its starting trim (Trello card 101): `full` trims
   * both ways, `partial` none, one or both sides, `features` (hand holes, vents) none, the
   * press sheet then being the blank. Null when not die cut, or saved before RL One kept it
   * (counts as `full`).
   */
  dieCutType: Schema.NullOr(DieCutType),
  dieRef: Schema.String,
  /**
   * The die size, sixteenths: the die's overall cut size, all pieces included, across (width)
   * and along (length). Typed in or taken from the die record, never worked out from the blank
   * (a nested die is not a multiple of it). 0 when not recorded.
   */
  dieWidth16ths: Sixteenths,
  dieLength16ths: Sixteenths,
  /** Width and length trim, each 0 or more: the press sheet is the die size plus this. */
  trimDeckle16ths: Sixteenths,
  trimChop16ths: Sixteenths,
  /**
   * The press sheet, sixteenths: the sheet the machine runs, its width (across, the way the
   * blank's width runs) and length. 0 when none is recorded: the job sheet then takes the
   * stock board's size, else the blank times the number out plus trim. Carried from the quote
   * (rl-erp `toJob`). An item saved before Trello card 101 orders this sheet as it is.
   */
  sheetDeckle16ths: Sixteenths,
  sheetChop16ths: Sixteenths,
  /**
   * The order sheet, the sheet bought: this many press sheets across its width and along its
   * length (1 × 1 orders the press sheet), plus an extra trim for cutting it down.
   */
  orderAcross: OrderLayoutCount,
  orderAlong: OrderLayoutCount,
  orderTrimWidth16ths: Sixteenths,
  orderTrimLength16ths: Sixteenths,
  /** The ordered sheet is a custom size (cut to fit, no trim, or set by hand), not a stock size. */
  sheetCustom: Schema.Boolean,
  /** Board from a mill: a grade from one supplier. */
  supplierMaterialId: Schema.NullOr(RowId),
  /** Or board from stock: a `parts` row of kind board. */
  stockBoardPartId: Schema.NullOr(RowId),
  /**
   * The item's own linerboard combination, for a special board: wins over its board grade's
   * on board purchase orders and the job sheet. Null: the grade's (`gradeBoardCombination`).
   */
  boardCombination: Schema.NullOr(BoardCombination),
  /**
   * A laminated box: an inner sleeve glued to the back of the body. Unless it has a size of its
   * own (below), it is the outer's blank length and cross scores, as tall as the outer's depth
   * (`innerSleeveOf`), so the two line up.
   */
  innerSleeve: Schema.Boolean,
  /**
   * The sleeve's own blank, sixteenths: height (across the flutes) × length, and its cross
   * scores along it, glue tab first (empty when none). 0 when the sleeve is the outer's size.
   */
  innerBlankWidth16ths: Sixteenths,
  innerBlankLength16ths: Sixteenths,
  innerCrossScores16ths: Scores,
  /** Sleeves glued in one box: 2 when it is joined from two sheets, each half with its own. */
  innerPieces: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 12 })),
  /** The sleeve's board, bought for the job (a grade from one supplier)... */
  innerSupplierMaterialId: Schema.NullOr(RowId),
  /** ...or cut from a stock sheet. */
  innerStockBoardPartId: Schema.NullOr(RowId),
  blankWidth16ths: Sixteenths,
  blankLength16ths: Sixteenths,
  /**
   * Corrugator (mill, first-way) scores across the blank width: [34, 293, 34] is
   * 2 1/8" | 18 5/16" | 2 1/8". Printed on the job sheet; empty when none are recorded.
   */
  millScores16ths: Scores,
  /** Cross (second-way, slotter) scores along the blank length, as `millScores16ths`. */
  crossScores16ths: Scores,
  /**
   * The cross score lines scored from the other side of the board (reverse scores), each
   * counted from 1 at the glue flap end: cross scores [34, 293, 34] have lines 1 and 2. A job
   * needs a reverse tool for each (a machine's `maxReverseTools`). Empty when none.
   */
  crossReverseScores: ReverseScoreLines,
  /**
   * Staff typed over the blank, the scores or the ordered sheet (with its number out and
   * trim) that Edit item works out from the style and sizes (`specBlankOf`), so a change to
   * the box does not recalculate it. Null: saved before RL One kept this; the value counts
   * as manual where it differs from the calculation.
   */
  blankManual: Schema.NullOr(Schema.Boolean),
  scoresManual: Schema.NullOr(Schema.Boolean),
  sheetManual: Schema.NullOr(Schema.Boolean),
  /**
   * The second component's blank and number out, for a style of two or more components
   * (OrderlineBOX `dimwidth2`, `dimlength2`, `nodecal2`): 0 and 1 when none is recorded. The
   * fields above are component 1's.
   */
  blank2Width16ths: Sixteenths,
  blank2Length16ths: Sixteenths,
  numberOutDeckle2: PositiveInt,
  numberOutChop2: PositiveInt,
  /**
   * Manual scores of components 2 and 3 (OrderlineBOX `PCKt001ds`, up to three components),
   * as `millScores16ths` and `crossScores16ths` are component 1's; empty when none.
   */
  component2MillScores16ths: Scores,
  component2CrossScores16ths: Scores,
  component3MillScores16ths: Scores,
  component3CrossScores16ths: Scores,
  /**
   * Pieces of component 1's blank, and of component 2's, one unit takes, when the item says (a
   * partition's 2 long and 3 short pieces, Trello card 121); 0 = the style's component
   * quantity. Board to order and the job sheet count sheets with them.
   */
  piecesPerUnit: NonNegativeInt,
  pieces2PerUnit: NonNegativeInt,
  /**
   * Component 2's own sheet, sixteenths (a partition's short pieces on their die's sheet or a
   * stock sheet); 0 = its blank times its number out.
   */
  sheet2Deckle16ths: Sixteenths,
  sheet2Chop16ths: Sixteenths,
  /** A partition's pieces and how they are cut (Trello card 121); null for anything else. */
  partitionPieces: Schema.NullOr(SpecPartition),
  printed: Schema.Boolean,
  printMethod: Schema.NullOr(SpecPrintMethod),
  printRef: Schema.String,
  colours: Colours,
  palletTypeCode: Schema.NullOr(Code),
  palletQty: NonNegativeInt,
  bundled: Schema.Boolean,
  bundleQty: NonNegativeInt,
  /**
   * The quantity per pallet is the customer's and must not change (OrderlineBOX "Fix Pallet
   * Qty"); the job sheet marks it fixed.
   */
  palletQtyFixed: Schema.Boolean,
  /** Labels on each pallet; 0 when the spec does not say. Pallet labels print this many. */
  labelsPerPallet: NonNegativeInt,
  /** Straps round each pallet; 0 when the spec does not say. */
  straps: NonNegativeInt,
  /** Tallest a loaded pallet may be, sixteenths; 0 for no limit. */
  maxPalletHeight16ths: Sixteenths,
  /** The product may overhang the pallet. */
  overhang: Schema.Boolean,
  shrinkWrap: Schema.Boolean,
  shroud: SpecShroud,
  handHoles: SpecHandHoles,
  boughtIn: Schema.Boolean,
  boughtInType: Schema.NullOr(SpecBoughtInType),
  /** Selling price unit, default EAC. */
  priceUnitCode: Code,
  /** Printed on the job sheet. */
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  /**
   * For the office, never printed: what a quote worked out when it was converted (the sheets
   * and scores it priced, its notes, charges still to confirm).
   */
  internalNotes: Schema.String,
  /** Customer-facing: additional charges and special requirements on the quotation. */
  externalNotes: Schema.String,
};

/** The design fields as a save takes them: no size, count or quantity that can't be real. */
const TypedDesignFields = limitFields(SpecDesignFields, {
  sixteenths: [
    "length16ths",
    "width16ths",
    "depth16ths",
    "glueFlap16ths",
    "dieWidth16ths",
    "dieLength16ths",
    "trimDeckle16ths",
    "trimChop16ths",
    "sheetDeckle16ths",
    "sheetChop16ths",
    "orderTrimWidth16ths",
    "orderTrimLength16ths",
    "innerBlankWidth16ths",
    "innerBlankLength16ths",
    "innerCrossScores16ths",
    "blankWidth16ths",
    "blankLength16ths",
    "millScores16ths",
    "crossScores16ths",
    "blank2Width16ths",
    "blank2Length16ths",
    "component2MillScores16ths",
    "component2CrossScores16ths",
    "component3MillScores16ths",
    "component3CrossScores16ths",
    "sheet2Deckle16ths",
    "sheet2Chop16ths",
    "maxPalletHeight16ths",
  ],
  inches: ["partitionPieces"],
  quantity: ["palletQty", "bundleQty"],
  few: [
    "numberOutDeckle",
    "numberOutChop",
    "numberOutDeckle2",
    "numberOutChop2",
    "piecesPerUnit",
    "pieces2PerUnit",
    "labelsPerPallet",
    "straps",
    "crossReverseScores",
  ],
});

/** Every design field optional: the input of create, clone and update. */
export const SpecDesignPatch = Schema.Struct(
  Object.fromEntries(
    Object.entries(TypedDesignFields).map(([key, schema]) => [key, Schema.optionalKey(schema)]),
  ) as { [K in keyof typeof SpecDesignFields]: Schema.optionalKey<(typeof SpecDesignFields)[K]> },
);
export type SpecDesignPatch = typeof SpecDesignPatch.Type;

/**
 * The price before an approved customer increase that is not in effect yet: what is ordered and
 * shipped before `until` takes it, and what ships from then on the raised price on file.
 */
export const BeforeIncrease = Schema.Struct({ priceEach: NonNegative, until: IsoDate });
export type BeforeIncrease = typeof BeforeIncrease.Type;

/**
 * One quantity break: cost snapshot, markup and the approved price each. The cost and markup
 * are null for callers without `costs.view`, the price for callers without `prices.view`.
 */
export class SpecQtyBreak extends Schema.Class<SpecQtyBreak>("SpecQtyBreak")({
  seq: PositiveInt,
  quantity: PositiveInt,
  totalCostPer1000: Schema.NullOr(Schema.Number),
  markupPct: Schema.NullOr(Schema.Number),
  priceEach: Schema.NullOr(NonNegative),
  /** Set while `priceEach` waits for an approved increase's date: today's price, and that date. */
  beforeIncrease: Schema.NullOr(BeforeIncrease),
  /** The price is pinned: a recost keeps it and moves the markup. */
  priceFixed: Schema.Boolean,
  /**
   * The smallest order value (quantity x price) accepted at this break; null for none. Order
   * entry refuses a line below it unless someone accepts it (go-live questionnaire Q6).
   */
  minOrderValue: Schema.NullOr(NonNegative),
}) {}

/**
 * A break to set. Give `markupPct` or `priceEach`, not both: with `totalCostPer1000` the
 * server derives the other (price to 3 dp, markup to 2 dp).
 */
export const SpecQtyBreakInput = Schema.Struct({
  quantity: PositiveInt.check(atMost("quantity")),
  totalCostPer1000: Schema.optionalKey(NonNegative.check(atMost("price"))),
  markupPct: Schema.optionalKey(Schema.Number.check(within("percent"))),
  priceEach: Schema.optionalKey(NonNegative.check(atMost("price"))),
  priceFixed: Schema.optionalKey(Schema.Boolean),
  minOrderValue: Schema.optionalKey(Schema.NullOr(NonNegative.check(atMost("amount")))),
});
export type SpecQtyBreakInput = typeof SpecQtyBreakInput.Type;

export class SpecRouteOp extends Schema.Class<SpecRouteOp>("SpecRouteOp")({
  seq: PositiveInt,
  machineCode: MachineCode,
  operationCode: Schema.NullOr(Code),
  setupMinutes: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: NonNegative,
  operators: NonNegativeInt,
  outsideProcessCode: Schema.NullOr(Code),
  /**
   * What the supplier does on an outside step: the quote's words for it ("Wax coating"), else its
   * process. Null on our own steps.
   */
  outsideProcess: Schema.NullOr(Schema.String),
  piece: SpecRoutePiece,
}) {}

export const SpecRouteOpInput = Schema.Struct({
  seq: PositiveInt,
  machineCode: MachineCode,
  /** Defaults to the machine's standard operation. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the machine's setup time. */
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  /** Defaults to the machine's run speed. */
  runSpeed: Schema.optionalKey(NonNegative.check(atMost("speed"))),
  /** Defaults to the machine's crew. */
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the outer. */
  piece: Schema.optionalKey(SpecRoutePiece),
});
export type SpecRouteOpInput = typeof SpecRouteOpInput.Type;

/** A charge's amount at a quantity break and above (OrderlineBOX `PCKt001dcp`). */
export class SpecChargeAmount extends Schema.Class<SpecChargeAmount>("SpecChargeAmount")({
  quantity: PositiveInt,
  amount: NonNegative,
}) {}

/**
 * An additional charge: a LOT charge is a fixed sum per order, a per-unit one multiplies.
 * `price` applies below the first of `amounts`, which give the charge per quantity break.
 * `price` is null and `amounts` empty for callers without `prices.view`.
 */
export class SpecCharge extends Schema.Class<SpecCharge>("SpecCharge")({
  id: RowId,
  description: Schema.String,
  unitCode: Code,
  price: Schema.NullOr(NonNegative),
  amounts: Schema.Array(SpecChargeAmount),
}) {}

export const SpecChargeInput = Schema.Struct({
  description: Schema.NonEmptyString,
  /** Defaults to LOT. */
  unitCode: Schema.optionalKey(Code),
  price: NonNegative.check(atMost("price")),
  /** The charge per quantity break; quantities unique. Defaults to none (`price` throughout). */
  amounts: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        quantity: PositiveInt.check(atMost("quantity")),
        amount: NonNegative.check(atMost("amount")),
      }),
    ).pipe(Schema.check(Schema.isMaxLength(10))),
  ),
});
export type SpecChargeInput = typeof SpecChargeInput.Type;

/**
 * A charge at `quantity`: the amount of the largest break at or below it, else its price.
 * Null when the caller may not see prices.
 */
export const specChargeAt = (
  charge: {
    readonly price: number | null;
    readonly amounts: ReadonlyArray<{ readonly quantity: number; readonly amount: number }>;
  },
  quantity: number,
): number | null => {
  let best: { readonly quantity: number; readonly amount: number } | undefined;
  for (const a of charge.amounts) {
    if (a.quantity <= quantity && (best === undefined || a.quantity > best.quantity)) best = a;
  }
  return best?.amount ?? charge.price;
};

export class SpecVersionSummary extends Schema.Class<SpecVersionSummary>("SpecVersionSummary")({
  versionNo: PositiveInt,
  status: SpecStatus,
  versionReason: Schema.String,
  createdAt: Schema.Date,
  /** The version's finished part, made with its first order or stock; null before either. */
  partId: Schema.NullOr(RowId),
  /** Finished stock of this version: what is on its part's open pallets. */
  stock: Schema.Number,
  /** Of `stock`, what is not held for a job: the stock `moveSpecVersionStock` moves. */
  freeStock: Schema.Number,
}) {}

/** The version orders use: the latest approved or live one; null when none is approved. */
export const orderedVersion = (
  versions: ReadonlyArray<{ readonly versionNo: number; readonly status: SpecStatus }>,
): number | null =>
  versions
    .filter((v) => v.status === "approved" || v.status === "live")
    .reduce<number | null>((latest, v) => Math.max(latest ?? 0, v.versionNo), null);

const SpecVersionFields = {
  specNo: ItemNo,
  versionNo: PositiveInt,
  latestVersion: PositiveInt,
  customerCode: AccountCode,
  customerName: Schema.String,
  /** What the customer is billed in. The item's own prices and costs are in CAD whatever it is. */
  currencyCode: Code,
  archived: Schema.Boolean,
  status: SpecStatus,
  lostReasonCode: Schema.NullOr(Code),
  /** Estimated value of the spec's business a year, CAD (the spec's, not the version's). */
  potentialValue: Schema.NullOr(NonNegative),
  /** For the commercial invoice when it ships abroad (the item's, not the version's). */
  ...SpecCustomsFields,
  /** The least of it an order takes, how often it is ordered and its lead time (the item's). */
  ordering: ItemOrdering,
  /** What the old system called it (200247); null for an item made in RL One. */
  legacySpecNo: Schema.NullOr(PositiveInt),
  /** The numbers the item had before it was renumbered (`renumberSpec`), newest first. */
  formerItemNos: Schema.Array(ItemNo),
  /**
   * The item was read from an old file by AI (the item's, not the version's); null when a
   * person made it. Until it is marked checked, no version can be approved.
   */
  aiConversion: Schema.NullOr(AiConversion),
  ...SpecDesignFields,
  /**
   * What each pallet costs the customer, CAD, billed on its own: 0 for free, null for no pallet
   * charge, and for callers without `prices.view`. New orders take it (`setSpecPalletPrice`).
   */
  palletPrice: PalletPrice,
  versionReason: Schema.String,
  createdAt: Schema.Date,
  updatedAt: Schema.Date,
};

/** A cutting die or a print plate, named by the reference on the spec. */
export const ToolKind = Schema.Literals(["die", "plate"]);
export type ToolKind = typeof ToolKind.Type;

const ToolRef = Schema.String.pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(30)),
);

/** Where a die or plate is kept (rack, shelf, bin); null when nobody has recorded it. */
export class ToolLocation extends Schema.Class<ToolLocation>("ToolLocation")({
  kind: ToolKind,
  ref: Schema.String,
  location: Schema.NullOr(Schema.String),
}) {}

/**
 * A fingerprint of each part of a version that is edited on its own. It changes when what the
 * part holds does, whoever changed it.
 */
export const SpecRevisions = Schema.Struct({
  design: Schema.String,
  breaks: Schema.String,
  route: Schema.String,
  charges: Schema.String,
});
export type SpecRevisions = typeof SpecRevisions.Type;

/**
 * What a US dollar order of exactly each break's quantity is priced at today, worked out as
 * order entry does (docs/sales.md, "Orders in US dollars").
 */
export const SpecUsdPrices = Schema.Struct({
  /** The US$ selling divisor a new order takes: Canadian dollars per US dollar. */
  rate: Schema.Number,
  breaks: Schema.Array(
    Schema.Struct({
      /** The break's (`SpecQtyBreak`). */
      seq: PositiveInt,
      /** US dollars per piece, as `priceEach` is Canadian ones; null when nothing prices it. */
      priceEach: Schema.NullOr(NonNegative),
      /** The break's price / `rate`, or the customer's price list, which can come before it. */
      from: Schema.Literals(["break", "priceList"]),
      /** The price from the date of an approved increase that is not in effect yet. */
      toCome: Schema.NullOr(Schema.Struct({ priceEach: NonNegative, from: IsoDate })),
    }),
  ),
});
export type SpecUsdPrices = typeof SpecUsdPrices.Type;

/** What a change to the version reaches: the edit window says so before it is saved. */
export const SpecInUse = Schema.Struct({
  /** Ordered or made, samples aside: a change to what is made needs a reason. */
  ordered: Schema.Boolean,
  /** Open jobs nobody has started: they are made to the item as changed. */
  jobsToStart: Schema.Array(Schema.Int),
  /** Jobs under way, made to the item as it was when they started. */
  jobsStarted: Schema.Array(Schema.Int),
  /** Purchase orders with board still to come for `jobsToStart`. */
  boardPoNos: Schema.Array(Schema.Int),
});
export type SpecInUse = typeof SpecInUse.Type;

/**
 * What changed on the version ("size", "board") since its costing and its route were last
 * worked out or checked (`markSpecChecked`); empty when they are up to date.
 */
export const SpecOutdated = Schema.Struct({
  costing: Schema.Array(Schema.String),
  route: Schema.Array(Schema.String),
});
export type SpecOutdated = typeof SpecOutdated.Type;

/** One spec version with its breaks, route, charges and the list of all versions. */
export class SpecDetail extends Schema.Class<SpecDetail>("SpecDetail")({
  ...SpecVersionFields,
  /** The delivery address named by `deliveryAddressId`: its number and name; null for none. */
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressName: Schema.NullOr(Schema.String),
  /**
   * The contact named by `contactId`, forename and surname; null for none, and for callers
   * without `contacts.view`.
   */
  contactName: Schema.NullOr(Schema.String),
  /** Where the die named by `dieRef` is kept, from the tool locations; null if not recorded. */
  dieLocation: Schema.NullOr(Schema.String),
  /** Where the plate named by `printRef` is kept; null if not recorded. */
  plateLocation: Schema.NullOr(Schema.String),
  /**
   * The linerboard combination of the item's board grade (the mill grade's, or the stock
   * board's grade), shown when the item has none of its own; null when the grade has none.
   */
  gradeBoardCombination: Schema.NullOr(BoardCombination),
  /** The style's flute and the board's, which should be the same (`fluteMismatch`). */
  flutes: ItemFlutes,
  qtyBreaks: Schema.Array(SpecQtyBreak),
  /** Null unless the customer is billed in US dollars, and for callers without `prices.view`. */
  usdPrices: Schema.NullOr(SpecUsdPrices),
  route: Schema.Array(SpecRouteOp),
  charges: Schema.Array(SpecCharge),
  /** What each part holds now, to send back as `seen` when saving it. */
  revisions: SpecRevisions,
  versions: Schema.Array(SpecVersionSummary),
  inUse: SpecInUse,
  outdated: SpecOutdated,
  /** What the item has no record of (`ItemGap`): its job sheet and board order go without it. */
  gaps: Schema.Array(ItemGap),
  /** The customer's last order of the item (any version), with the increases since. */
  lastOrder: Schema.NullOr(LastOrder),
  /**
   * The prices the item was quoted at, by date (oldest first) then quantity: old quote
   * letters' dated prices, written by the quote-letter importer. Empty when there are none.
   */
  priceHistory: Schema.Array(SpecPriceHistoryRow),
  /** The latest date of `priceHistory`, with the customer's increases since; null with none. */
  lastPriced: Schema.NullOr(LastPriced),
}) {}

/** A row of the spec catalogue (latest version). */
export class SpecSummary extends Schema.Class<SpecSummary>("SpecSummary")({
  specNo: ItemNo,
  versionNo: PositiveInt,
  customerCode: AccountCode,
  customerName: Schema.String,
  customerRef: Schema.String,
  altRef: Schema.String,
  description: Schema.String,
  status: SpecStatus,
  styleNo: Schema.NullOr(Schema.String),
  fluteCode: Schema.NullOr(Schema.String),
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  /** Board grade, from the supplier material or the stock board. */
  grade: Schema.NullOr(Schema.String),
  /** The flat blank, sixteenths; 0 when not worked out yet (shown on the approval queue). */
  blankWidth16ths: Sixteenths,
  blankLength16ths: Sixteenths,
  /** Finished stock on hand: open pallets of every version's part. */
  stock: Schema.Number,
  archived: Schema.Boolean,
  /** Estimated value of the spec's business a year, CAD. */
  potentialValue: Schema.NullOr(NonNegative),
  /** Converted by AI and not checked yet. */
  aiUnreviewed: Schema.Boolean,
  createdAt: Schema.Date,
  /** Item flags (Setup > Item flags). */
  flagIds: Schema.optionalKey(FlagIds),
}) {}

/** The columns the spec catalogue can be sorted by on the server. */
export const specSorts = ["specNo", "customer", "description", "status", "created"] as const;

/**
 * One page of the spec catalogue (`pageSpecs`), searched, filtered and sorted on the server.
 * Newest first unless `sort` says otherwise.
 */
export const PageSpecsInput = Schema.Struct({
  customerCode: Schema.optionalKey(AccountCode),
  /** Item number, customer ref, alternate ref, description or customer contains. */
  search: Schema.optionalKey(Schema.String),
  /** Any of these statuses. */
  statuses: Schema.optionalKey(Schema.Array(SpecStatus)),
  /** List archived specs instead of current ones. */
  archived: Schema.optionalKey(Schema.Boolean),
  /** Only specs with finished stock on hand. */
  stockedOnly: Schema.optionalKey(Schema.Boolean),
  /** Only specs this member of staff created. */
  createdBy: Schema.optionalKey(StaffEmail),
  /** Only items converted by AI that nobody has checked yet. */
  aiUnreviewed: Schema.optionalKey(Schema.Boolean),
  /**
   * Only items converted by AI that have none of their original quote files (Trello card 115):
   * the ones still to be attached by hand.
   */
  noOriginalQuote: Schema.optionalKey(Schema.Boolean),
  sort: Schema.optionalKey(ListSort(specSorts)),
  ...PageRequest,
});
export type PageSpecsInput = typeof PageSpecsInput.Type;

/** A size search hit: `difference16ths` is |ΔL| + |ΔW| + |ΔD|. */
export class SpecSizeMatch extends Schema.Class<SpecSizeMatch>("SpecSizeMatch")({
  spec: SpecSummary,
  difference16ths: Sixteenths,
}) {}

// ---------------------------------------------------------------------------------------
// Clean-up: copy, move, archive

export const SpecEventKind = Schema.Literals([
  "copied_from",
  "copied_to",
  "moved",
  "archived",
  "restored",
  "ai_reviewed",
  "renumbered",
  "design_changed",
]);
export type SpecEventKind = typeof SpecEventKind.Type;

/**
 * One entry of a spec's history: copied from or to another spec, moved to another customer,
 * renumbered, archived or restored, its AI conversion checked, or why an ordered version was
 * changed in place (what each field was is in the item's changes).
 */
export class SpecEvent extends Schema.Class<SpecEvent>("SpecEvent")({
  id: RowId,
  kind: SpecEventKind,
  occurredAt: Schema.Date,
  /** The other spec of a copy. */
  otherSpecNo: Schema.NullOr(ItemNo),
  /** A move: the customer before and after. */
  fromCustomerCode: Schema.NullOr(AccountCode),
  toCustomerCode: Schema.NullOr(AccountCode),
  /** A renumbering: the item number before and after. */
  fromItemNo: Schema.NullOr(ItemNo),
  toItemNo: Schema.NullOr(ItemNo),
  /** The reason given, or what a bulk archive ran on. */
  note: Schema.String,
  /** Who did it (staff name), when known. */
  byName: Schema.NullOr(Schema.String),
}) {}

/** A spec a bulk archive would put away. */
export class SpecArchiveCandidate extends Schema.Class<SpecArchiveCandidate>(
  "SpecArchiveCandidate",
)({
  specNo: ItemNo,
  versionNo: PositiveInt,
  customerCode: AccountCode,
  customerName: Schema.String,
  customerRef: Schema.String,
  description: Schema.String,
  status: SpecStatus,
  createdOn: IsoDate,
  /** The last order date over every version; null when never ordered. */
  lastOrderedOn: Schema.NullOr(IsoDate),
}) {}

/** What `archiveOldSpecs` would do for the same cut-off. */
export class SpecArchivePreview extends Schema.Class<SpecArchivePreview>("SpecArchivePreview")({
  candidates: Schema.Array(SpecArchiveCandidate),
  /** Specs as old that stay current because they have open orders, open jobs or stock. */
  held: NonNegativeInt,
}) {}

const ArchiveCutOff = {
  /**
   * Specs created before this date and not ordered on or after it. Specs with open order
   * lines, open works orders, open purchase order lines or stock are never archived.
   */
  notOrderedSince: IsoDate,
  /** Only this customer's specs. */
  customerCode: Schema.optionalKey(AccountCode),
};

// ---------------------------------------------------------------------------------------
// Samples

/**
 * A document attached to a spec (OrderlineBOX PCKt001g): artwork, a drawing, the customer's
 * spec sheet. RL One keeps where it is (a link) rather than the file. The job sheet lists the
 * ones marked to remind staff of them there.
 */
export class SpecDocument extends Schema.Class<SpecDocument>("SpecDocument")({
  id: RowId,
  specNo: ItemNo,
  reference: Schema.String,
  /** Where the document is: a web or file-share link; empty when not recorded. */
  url: Schema.String,
  notes: Schema.String,
  /** The job sheet lists it. */
  remindOnJobSheet: Schema.Boolean,
  /** The order acknowledgement should remind staff of it (kept; not printed yet). */
  remindOnAcknowledgement: Schema.Boolean,
  createdAt: Schema.Date,
}) {}

const SpecDocumentFields = {
  reference: Schema.String.pipe(
    Schema.check(Schema.isNonEmpty()),
    Schema.check(Schema.isMaxLength(60)),
  ),
  url: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(500)))),
  notes: Schema.optionalKey(Schema.String),
  remindOnJobSheet: Schema.optionalKey(Schema.Boolean),
  remindOnAcknowledgement: Schema.optionalKey(Schema.Boolean),
};

export const AddSpecDocumentInput = Schema.Struct({ specNo: ItemNo, ...SpecDocumentFields });
export type AddSpecDocumentInput = typeof AddSpecDocumentInput.Type;

export const UpdateSpecDocumentInput = Schema.Struct({
  id: RowId,
  ...SpecDocumentFields,
  reference: Schema.optionalKey(SpecDocumentFields.reference),
});
export type UpdateSpecDocumentInput = typeof UpdateSpecDocumentInput.Type;

export const SpecSampleStatus = Schema.Literals(specSampleStatuses);
export type SpecSampleStatus = typeof SpecSampleStatus.Type;

/**
 * How far making a sample has got, read from its job:
 *
 * - `to_make`: the customer has not answered and no job is raised for it (a cancelled one does
 *   not count).
 * - `being_made`: its job is open or in progress.
 * - `made`: its job is complete.
 * - `sent`: it has gone to the customer (`sendSpecSample`), made on a job or not.
 */
export const SpecSampleMaking = Schema.Literals(specSampleMakings);
export type SpecSampleMaking = typeof SpecSampleMaking.Type;

/** The job making a sample. */
export class SpecSampleJob extends Schema.Class<SpecSampleJob>("SpecSampleJob")({
  woNo: Schema.Int,
  status: Schema.Literals(["open", "in_progress", "complete"]),
  quantity: Schema.Number,
  dueOn: IsoDate,
  /** Good quantity booked on the job's last operation. */
  madeQty: Schema.Number,
  /** Where the job is next: a machine, or "outwork"; null once every step is done. */
  nextMachineCode: Schema.NullOr(Schema.String),
}) {}

/** The sample a job makes: what marks the job as a sample's wherever it is shown. */
export class JobSample extends Schema.Class<JobSample>("JobSample")({
  id: RowId,
  /** Its number on the job's item. */
  sampleNo: PositiveInt,
}) {}

export class SpecSample extends Schema.Class<SpecSample>("SpecSample")({
  id: RowId,
  /** Null for a sample of a quote that is no item yet: converting the quote fills it in. */
  specNo: Schema.NullOr(ItemNo),
  sampleNo: PositiveInt,
  /** Null with no item. */
  versionNo: Schema.NullOr(PositiveInt),
  /** The quote it was asked for from, its key and its number as shown; null for an item's own. */
  quoteNo: Schema.NullOr(PositiveInt),
  quoteReference: Schema.NullOr(Schema.String),
  /** Null only for a sample of a quote whose customer was taken off. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  /** The sample's spec version, as OrderlineBOX's Samples List shows it; else the quote's. */
  customerRef: Schema.String,
  styleNo: Schema.NullOr(Schema.String),
  /** Board grade, from the supplier material or the stock board. */
  grade: Schema.NullOr(Schema.String),
  length16ths: Sixteenths,
  width16ths: Sixteenths,
  depth16ths: Sixteenths,
  requestedBy: Schema.String,
  requestedOn: IsoDate,
  dueOn: Schema.NullOr(IsoDate),
  quantity: NonNegativeInt,
  notes: Schema.String,
  status: SpecSampleStatus,
  repliedBy: Schema.String,
  repliedOn: Schema.NullOr(IsoDate),
  replyNotes: Schema.String,
  /** The job making it (`makeSpecSample`); null with none, or only cancelled ones. */
  job: Schema.NullOr(SpecSampleJob),
  /** Null for a sample answered without a job: there is nothing to make. */
  making: Schema.NullOr(SpecSampleMaking),
  /** When it went to the customer; null until it has. */
  sentOn: Schema.NullOr(IsoDate),
  /** A courier, our truck, a rep taking it; "" when not recorded. */
  sentVia: Schema.String,
  /** The courier's tracking number. */
  sentReference: Schema.String,
  /** The name and address on its packing slip, a line each. */
  sentTo: Schema.String,
}) {}

type SampleOf = Pick<SpecSample, "specNo" | "versionNo" | "quoteReference">;

/** The number a sample goes by: its item's (CPP1001.1), or its quote's until there is one. */
export const sampleOfNumber = (sample: SampleOf): string =>
  sample.specNo !== null && sample.versionNo !== null
    ? itemNumber(sample.specNo, sample.versionNo)
    : (sample.quoteReference ?? "");

/** What a sample is of, as staff read it: "item CPP1001.1", or "quote CPP1001" before that. */
export const sampleSubject = (sample: SampleOf): string =>
  `${sample.specNo === null ? "quote" : "item"} ${sampleOfNumber(sample)}`;

/** What a sent sample's packing slip prints. */
export class SamplePackingSlip extends Schema.Class<SamplePackingSlip>("SamplePackingSlip")({
  sample: SpecSample,
  customerName: Schema.String,
  /** The item version's. */
  description: Schema.String,
}) {}

// ---------------------------------------------------------------------------------------
// Customer prices

/** A price on an order or invoice line, per its price unit: 3 decimals, as `roundUnitPrice`. */
export const roundLinePrice = (price: number) =>
  Math.round(Number((price * 1000).toPrecision(15))) / 1000;

/**
 * A price list's price per piece as staff read and type it. `per` is the item's price unit's
 * `perValue`: 3 decimals for an item priced each (1), and 5 for one priced per 1,000 or a lot,
 * exact for a price per 1,000 in cents. The list keeps 8, so that a lot's price shared over its
 * pieces comes back to the cent.
 */
export const shownPriceEach = (price: number, per: number) =>
  per === 1 ? roundLinePrice(price) : Math.round(price * 100_000) / 100_000;

/**
 * The price to save for one in a form that shows `kept` prices by `shownPriceEach`: the kept
 * one when it still reads the same, so saving a form nobody changed changes no price. Any other
 * is rounded as it is shown.
 */
export const keptPriceEach = (typed: number, kept: ReadonlyArray<number>, per: number) =>
  kept.find((price) => shownPriceEach(price, per) === typed) ?? shownPriceEach(typed, per);

export class CustomerPriceBand extends Schema.Class<CustomerPriceBand>("CustomerPriceBand")({
  fromQty: NonNegativeInt,
  priceEach: NonNegative,
  /** Set while `priceEach` waits for an approved increase's date: today's price, and that date. */
  beforeIncrease: Schema.NullOr(BeforeIncrease),
}) {}

/**
 * A customer's price list for a part: quantity bands with a price each. A list with a
 * delivery address is a deliver-to price: orders delivered to that address take their price
 * from it before the customer's default list (the one with no address).
 */
export class CustomerPrice extends Schema.Class<CustomerPrice>("CustomerPrice")({
  id: RowId,
  customerCode: AccountCode,
  customerName: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  customerPartNo: Schema.String,
  deliveryAddressId: Schema.NullOr(RowId),
  /** The delivery address's number and name, for a deliver-to price. */
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressName: Schema.NullOr(Schema.String),
  description: Schema.String,
  currencyCode: Code,
  live: Schema.Boolean,
  /**
   * The item's first order started it and nobody has set it since: it holds what that order paid,
   * and prices another only when the item has no quantity break.
   */
  startedByOrder: Schema.Boolean,
  /** The item's price unit's `perValue`: 1 each, 1,000 per thousand, 0 a lot. */
  priceUnitPer: NonNegative,
  bands: Schema.Array(CustomerPriceBand),
}) {}

/** One band change: added (old null), changed, or removed (new null). */
export class CustomerPriceChange extends Schema.Class<CustomerPriceChange>("CustomerPriceChange")({
  id: RowId,
  customerPriceId: RowId,
  customerCode: AccountCode,
  customerName: Schema.String,
  partNo: Schema.String,
  customerPartNo: Schema.String,
  /** The delivery address number of a deliver-to price. */
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  changedAt: Schema.Date,
  fromQty: NonNegativeInt,
  /** The price list's currency. */
  currencyCode: Code,
  oldPrice: Schema.NullOr(Schema.Number),
  newPrice: Schema.NullOr(Schema.Number),
  /** As `CustomerPrice.priceUnitPer`. */
  priceUnitPer: NonNegative,
  reason: Schema.String,
}) {}

// ---------------------------------------------------------------------------------------
// Group

const SpecRef = {
  specNo: ItemNo,
  /** Defaults to the latest version. */
  versionNo: Schema.optionalKey(PositiveInt),
};

/**
 * The part's fingerprint (`SpecDetail.revisions`) on the screen a save was made from. Given, the
 * save is refused (`InvalidState`) when the part has changed since, so nobody's work is undone.
 */
const Seen = { seen: Schema.optionalKey(Schema.String) };

/** Why an ordered version is changed in place. */
const ChangeReason = Schema.String.pipe(Schema.check(Schema.isMaxLength(500)));

const SpecWriteError = Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]);

/** A design change may hold a number a sheet its sheet can't (docs/surprising-numbers.md). */
const SpecDesignError = Schema.Union([NeedsConfirming, ...SpecWriteError.members]);

/** What `searchSpecsBySize` and `pageSpecsBySize` filter by. */
const searchSpecsBySizeFilters = {
  length16ths: Sixteenths.check(atMost("sixteenths")),
  width16ths: Sixteenths.check(atMost("sixteenths")),
  depth16ths: Sixteenths.check(atMost("sixteenths")),
  /** Allowed difference per dimension; default `SPEC_SIZE_TOLERANCE_16THS` (1"). */
  tolerance16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
  customerCode: Schema.optionalKey(AccountCode),
  /** Only items of this style, by its number. */
  styleNo: Schema.optionalKey(Schema.String),
  includeArchived: Schema.optionalKey(Schema.Boolean),
};

/** What `listSpecSamples` and `pageSpecSamples` filter by. */
const listSpecSamplesFilters = {
  specNo: Schema.optionalKey(ItemNo),
  /** Those asked for from any version of this quote. */
  quoteNo: Schema.optionalKey(PositiveInt),
  customerCode: Schema.optionalKey(AccountCode),
  status: Schema.optionalKey(SpecSampleStatus),
  /** Only samples at this stage of being made, the earliest due first. */
  making: Schema.optionalKey(SpecSampleMaking),
};

/** What `listCustomerPrices` and `pageCustomerPrices` filter by. */
const listCustomerPricesFilters = {
  customerCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  /** Only the deliver-to prices of this delivery address. */
  deliveryAddressId: Schema.optionalKey(RowId),
  /** Include price lists that are no longer live. */
  includeInactive: Schema.optionalKey(Schema.Boolean),
  /** The customer's code or name, the part, the customer's part or the description. */
  search: Schema.optionalKey(Schema.String),
};

/** What `listCustomerPriceHistory` and `pageCustomerPriceHistory` filter by. */
const listCustomerPriceHistoryFilters = {
  customerPriceId: Schema.optionalKey(RowId),
  customerCode: Schema.optionalKey(AccountCode),
  partId: Schema.optionalKey(RowId),
  /** As the price lists' own search. */
  search: Schema.optionalKey(Schema.String),
};

export class SpecRpcs extends RpcGroup.make(
  Rpc.make("listSpecs", {
    payload: {
      customerCode: Schema.optionalKey(AccountCode),
      status: Schema.optionalKey(SpecStatus),
      /** Spec number, customer ref, alternate ref or description contains. */
      search: Schema.optionalKey(Schema.String),
      /** List archived specs instead of current ones. */
      archived: Schema.optionalKey(Schema.Boolean),
      /** Only specs with finished stock on hand (OrderlineBOX "Specs With Stock"). */
      stockedOnly: Schema.optionalKey(Schema.Boolean),
      /** Specs this member of staff created ("My unapproved specs" on My CRM). */
      createdBy: Schema.optionalKey(StaffEmail),
      ...Paging,
    },
    success: Schema.Array(SpecSummary),
  }),
  Rpc.make("pageSpecs", {
    payload: PageSpecsInput,
    success: ListPage(SpecSummary),
  }),
  Rpc.make("searchSpecsBySize", {
    payload: { ...searchSpecsBySizeFilters, ...Paging },
    success: Schema.Array(SpecSizeMatch),
  }),
  /** `searchSpecsBySize` a page at a time, with no cap. */
  Rpc.make("pageSpecsBySize", {
    payload: { ...searchSpecsBySizeFilters, ...PageRequest },
    success: ListPage(SpecSizeMatch),
  }),
  Rpc.make("getSpec", {
    payload: SpecRef,
    success: SpecDetail,
    error: NotFound,
  }),
  Rpc.make("createSpec", {
    payload: Schema.Struct({
      customerCode: AccountCode,
      ...SpecDesignPatch.fields,
      /** The process route; copied from the style's standard route when omitted. */
      route: Schema.optionalKey(Schema.Array(SpecRouteOpInput)),
      /** The item was read from an old file by AI: it waits for a check before approval. */
      aiConversion: Schema.optionalKey(AiConversionInput),
    }),
    success: SpecDetail,
    error: SpecWriteError,
  }),
  /**
   * Changes a version's design. With `prices.edit`, any version of an item not archived: open
   * jobs nobody has started follow it and their printed job sheets are void; started jobs and
   * issued documents keep the item as it was. `reason` is needed to change what is made, or the
   * price unit, of a version that has been ordered (`specChanges`).
   */
  Rpc.make("updateSpecVersion", {
    payload: Schema.Struct({
      ...SpecRef,
      ...Seen,
      reason: Schema.optionalKey(ChangeReason),
      ...SpecDesignPatch.fields,
    }),
    success: SpecDetail,
    error: SpecDesignError,
  }),
  /**
   * A new pending version, copied from the latest. `design` changes it on the way: what the
   * edit window saves when staff choose a new version over changing an ordered one.
   */
  Rpc.make("raiseSpecVersion", {
    payload: {
      specNo: ItemNo,
      versionReason: Schema.NonEmptyString,
      ...Seen,
      design: Schema.optionalKey(SpecDesignPatch),
    },
    success: SpecDetail,
    error: SpecDesignError,
  }),
  /** Someone checked the version's costing, or its route, against what changed: it still holds. */
  Rpc.make("markSpecChecked", {
    payload: { ...SpecRef, part: Schema.Literals(["costing", "route"]) },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Copies a version to a new pending spec for the same or another customer: the design,
   * route, price breaks and charges. Customer prices, parts, orders and stock stay with the
   * original. Both specs' history records the copy.
   */
  Rpc.make("cloneSpec", {
    payload: {
      ...SpecRef,
      /** Clone for another customer: nothing that is the first one's comes with it. */
      customerCode: Schema.optionalKey(AccountCode),
    },
    success: SpecDetail,
    error: NotFound,
  }),
  /**
   * Moves a spec, every version, to another customer (OrderlineBOX `PCKs022`). Refused while
   * it has open order lines, open works orders, open purchase order lines or stock. Its parts
   * follow it; the old customer's price lists for them stop being live (kept for history);
   * delivery address and contact are cleared. Recorded in the spec's history.
   */
  Rpc.make("moveSpec", {
    payload: {
      specNo: ItemNo,
      customerCode: AccountCode,
      /** Why; kept in the spec's history. */
      reason: Schema.optionalKey(Schema.String),
    },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Gives an item a new number (CPP1000 to ABC1000), every version with it: its finished
   * parts, quotes, recosts, comments and watches take the new number, and orders, jobs, stock,
   * purchase orders, despatches and invoices follow, as they name the item's part by id. The
   * new number must be free: no other item, part or quote has it, no other item had it, and
   * its letters are no other customer's. The old number stays findable in search and opens
   * the item; the item's history records the change. Sent again after it went through
   * (the old number, the same new one), it changes nothing and answers the item.
   */
  Rpc.make("renumberSpec", {
    payload: {
      specNo: ItemNo,
      newSpecNo: ItemNo,
      /** Why; kept in the item's history. */
      reason: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(200)))),
    },
    success: SpecDetail,
    error: Schema.Union([NotFound, ValidationFailed, ItemPrefixTaken]),
  }),
  /**
   * Replaces a version's quantity breaks. With `prices.edit` in place at any status, like the
   * minimum order values (an approved or live version keeps at least one break, each priced);
   * without it, only while the version's design can still change. Orders already entered keep
   * their prices, and the customer's price list is not changed.
   */
  Rpc.make("setSpecQtyBreaks", {
    payload: {
      ...SpecRef,
      ...Seen,
      breaks: Schema.Array(SpecQtyBreakInput).pipe(Schema.check(Schema.isMaxLength(10))),
    },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Sets the minimum order value of a version's quantity breaks, by break quantity, in
   * place at any status (a commercial term, like the prices a price increase changes).
   * Breaks not listed keep theirs; null clears one.
   */
  Rpc.make("setSpecMinOrderValues", {
    payload: {
      ...SpecRef,
      minimums: Schema.Array(
        Schema.Struct({
          quantity: PositiveInt.check(atMost("quantity")),
          minOrderValue: Schema.NullOr(NonNegative.check(atMost("amount"))),
        }),
      ).pipe(Schema.check(Schema.isMaxLength(10))),
    },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Sets a version's price per pallet (null for no pallet charge, 0 for free), in place at any
   * status like the minimum order values. Orders already entered keep the price they took.
   */
  Rpc.make("setSpecPalletPrice", {
    payload: { ...SpecRef, palletPrice: limited(PalletPrice, "price") },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("setSpecRoute", {
    payload: { ...SpecRef, ...Seen, route: Schema.Array(SpecRouteOpInput) },
    success: SpecDetail,
    error: SpecWriteError,
  }),
  /** Replaces a version's additional charges, at any status as `setSpecQtyBreaks` does. */
  Rpc.make("setSpecCharges", {
    payload: { ...SpecRef, ...Seen, charges: Schema.Array(SpecChargeInput) },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * Sets or clears the spec's potential value: the estimated value of its business a year,
   * CAD (go-live questionnaire S4). Kept on the spec, so every version shows it.
   */
  Rpc.make("setSpecPotentialValue", {
    payload: { specNo: ItemNo, potentialValue: Schema.NullOr(NonNegative.check(atMost("amount"))) },
    success: SpecDetail,
    error: NotFound,
  }),
  /**
   * Sets the item's tariff (HS) code and country of origin, for the commercial invoice of a
   * cross-border shipment. Kept on the item, so every version has them, ordered or not.
   */
  Rpc.make("setSpecCustoms", {
    payload: { specNo: ItemNo, ...SpecCustomsFields },
    success: SpecDetail,
    error: NotFound,
  }),
  /**
   * Sets the item's minimum order quantity, how often the customer orders it and its lead time.
   * Kept on the item, so every version has them. Order entry shows them.
   */
  Rpc.make("setSpecOrdering", {
    payload: { specNo: ItemNo, ordering: limited(ItemOrdering, "quantity") },
    success: SpecDetail,
    error: NotFound,
  }),
  /**
   * Marks an item converted by AI as checked: someone has compared it with its source file
   * and corrected it. Its versions can then be approved. Recorded in the item's history.
   */
  Rpc.make("markSpecAiReviewed", {
    payload: { specNo: ItemNo },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("setSpecStatus", {
    payload: {
      ...SpecRef,
      status: SpecStatus,
      /** Only with `dead`. */
      lostReasonCode: Schema.optionalKey(Code),
      /**
       * Only with `approved`: also move the free stock of the version before this one to it,
       * as `moveSpecVersionStock` does (the old system's Transfer Stock on saving a new
       * version). Nothing to move is not an error.
       */
      transferStock: Schema.optionalKey(Schema.Boolean),
    },
    success: SpecDetail,
    /** `Forbidden` when approving without `quotes.approve` (OrderlineBOX's PCKs026). */
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed, Forbidden]),
  }),
  /**
   * Moves the free finished stock of one version of an item to another version, pallet by
   * pallet: each pallet keeps its location, pallet type and cost, and the stock history of
   * both parts shows the move ("TO"/"FROM" the other part). Stock held for a job stays. The
   * version it moves to must be approved or live, and is from then on one that has been
   * used: it cannot be reopened. Refused when there is no free stock to move.
   */
  Rpc.make("moveSpecVersionStock", {
    payload: { specNo: ItemNo, fromVersionNo: PositiveInt, toVersionNo: PositiveInt },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Record where a die or print plate is kept, by its reference, in the tooling register;
   * every spec using it shows the place. A reference not in the register yet is added to it;
   * an empty location clears the place. Allowed on any spec status: moving tooling is not a
   * design change.
   */
  Rpc.make("setToolLocation", {
    payload: {
      kind: ToolKind,
      ref: ToolRef,
      location: Schema.String.pipe(Schema.check(Schema.isMaxLength(30))),
    },
    success: ToolLocation,
  }),
  /**
   * Archive or restore one spec. Archiving is refused while it has open order lines, open
   * works orders, open purchase order lines or stock. Recorded in the spec's history.
   */
  Rpc.make("archiveSpec", {
    payload: { specNo: ItemNo, archived: Schema.Boolean },
    success: SpecDetail,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The specs `archiveOldSpecs` would archive for a cut-off (OrderlineBOX `PCKs020`). */
  Rpc.make("previewSpecArchive", {
    payload: ArchiveCutOff,
    success: SpecArchivePreview,
  }),
  /**
   * Archives the previewed specs that still qualify for the cut-off; returns the spec
   * numbers archived. A spec ordered or changed since the preview is left alone.
   */
  Rpc.make("archiveOldSpecs", {
    payload: {
      ...ArchiveCutOff,
      specNos: Schema.Array(ItemNo).pipe(Schema.check(Schema.isMaxLength(10000))),
    },
    success: Schema.Array(ItemNo),
  }),
  /** A spec's history: copies, moves, archiving and restoring, newest first. */
  Rpc.make("listSpecEvents", {
    payload: { specNo: ItemNo },
    success: Schema.Array(SpecEvent),
    error: NotFound,
  }),

  /** Documents attached to the spec (PCKt001g), oldest first. */
  Rpc.make("listSpecDocuments", {
    payload: { specNo: ItemNo },
    success: Schema.Array(SpecDocument),
    error: NotFound,
  }),
  Rpc.make("addSpecDocument", {
    payload: AddSpecDocumentInput,
    success: SpecDocument,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("updateSpecDocument", {
    payload: UpdateSpecDocumentInput,
    success: SpecDocument,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("removeSpecDocument", {
    payload: { id: RowId },
    error: NotFound,
  }),

  Rpc.make("listSpecSamples", {
    payload: { ...listSpecSamplesFilters, ...Paging },
    success: Schema.Array(SpecSample),
  }),
  /** `listSpecSamples` a page at a time, with no cap. */
  Rpc.make("pageSpecSamples", {
    payload: { ...listSpecSamplesFilters, ...PageRequest },
    success: ListPage(SpecSample),
  }),
  /**
   * Asks for a sample of an item version (`specNo`) or of a quote (`quoteNo`), one of the two.
   * A quote needs no item yet: its samples go on the item it becomes when it is converted, and a
   * job can be raised for them then.
   */
  Rpc.make("createSpecSample", {
    payload: {
      ...SpecRef,
      specNo: Schema.optionalKey(ItemNo),
      quoteNo: Schema.optionalKey(PositiveInt),
      requestedBy: Schema.optionalKey(Schema.String),
      /** Defaults to today. */
      requestedOn: Schema.optionalKey(IsoDate),
      dueOn: Schema.optionalKey(IsoDate),
      quantity: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
      notes: Schema.optionalKey(Schema.String),
    },
    success: SpecSample,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Change a sample request still waiting for the customer's reply. Its job follows a new
   * quantity until work starts on it, and a new due date until it is complete; after that the
   * change is refused (`InvalidState`).
   */
  Rpc.make("updateSpecSample", {
    payload: {
      id: RowId,
      requestedBy: Schema.optionalKey(Schema.String),
      /** Null clears the due date. */
      dueOn: Schema.optionalKey(Schema.NullOr(IsoDate)),
      quantity: Schema.optionalKey(NonNegativeInt.check(atMost("quantity"))),
      notes: Schema.optionalKey(Schema.String),
    },
    success: SpecSample,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /**
   * Raise the job that makes a pending sample: its item version, quantity and due date, on the
   * item's route. The item need not be approved. Calling it again returns the sample with the
   * job it already has; once that job is cancelled, it raises another. `ValidationFailed` names
   * what the sample or its item still lacks (quantity, due date, route, board, sheet size).
   */
  Rpc.make("makeSpecSample", {
    payload: { id: RowId },
    success: SpecSample,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Record that a sample went to the customer, or correct what was recorded: when, how, the
   * tracking number and where to. A null `sentOn` takes it back: it has not gone. Refused while
   * its job is still making it.
   */
  Rpc.make("sendSpecSample", {
    payload: {
      id: RowId,
      sentOn: Schema.NullOr(IsoDate),
      /** Left out, these three stay as they are. */
      sentVia: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(60)))),
      sentReference: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(60)))),
      sentTo: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(500)))),
    },
    success: SpecSample,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** A sent sample's packing slip; `InvalidState` for one not marked as sent. */
  Rpc.make("getSamplePackingSlip", {
    payload: { id: RowId },
    success: SamplePackingSlip,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("replySpecSample", {
    payload: {
      id: RowId,
      status: Schema.Literals(["approved", "rejected"]),
      repliedBy: Schema.optionalKey(Schema.String),
      /** Defaults to today. */
      repliedOn: Schema.optionalKey(IsoDate),
      replyNotes: Schema.optionalKey(Schema.String),
    },
    success: SpecSample,
    error: Schema.Union([NotFound, InvalidState]),
  }),

  Rpc.make("listCustomerPrices", {
    payload: { ...listCustomerPricesFilters, ...Paging },
    success: Schema.Array(CustomerPrice),
  }),
  /** `listCustomerPrices` a page at a time, with no cap. */
  Rpc.make("pageCustomerPrices", {
    payload: { ...listCustomerPricesFilters, ...PageRequest },
    success: ListPage(CustomerPrice),
  }),
  Rpc.make("setCustomerPriceBands", {
    payload: {
      customerCode: AccountCode,
      partId: RowId,
      customerPartNo: Schema.optionalKey(Schema.String),
      /**
       * Part of the list's key with the customer, part and customer part: a delivery address
       * of the customer sets that address's deliver-to price; omit (or null) for the default.
       */
      deliveryAddressId: Schema.optionalKey(Schema.NullOr(RowId)),
      description: Schema.optionalKey(Schema.String),
      currencyCode: Schema.optionalKey(Code),
      live: Schema.optionalKey(Schema.Boolean),
      /** Replaces every band. `fromQty` unique. */
      bands: Schema.Array(
        Schema.Struct({
          fromQty: NonNegativeInt.check(atMost("quantity")),
          priceEach: NonNegative.check(atMost("price")),
        }),
      ).pipe(Schema.check(Schema.isMaxLength(10))),
      /** Why the prices changed; written to the history. */
      reason: Schema.NonEmptyString,
    },
    success: CustomerPrice,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /**
   * A deliver-to price list against cost (OrderlineBOX `PCKt015a`): each band's price, today's
   * cost from the item's costed breaks and the cost it was approved at. Costs are blanked
   * without `costs.view`.
   */
  Rpc.make("getDeliverToPricing", {
    payload: { customerPriceId: RowId },
    success: DeliverToPricing,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * Approves a deliver-to list's prices as set against cost (margin, allowance or recost on
   * screen): saves the bands with a history row each, and records today's cost per band and
   * who approved them. Any later change to the bands clears the approval.
   */
  Rpc.make("approveDeliverToPrices", {
    payload: ApproveDeliverToPricesInput,
    success: DeliverToPricing,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("listCustomerPriceHistory", {
    payload: { ...listCustomerPriceHistoryFilters, ...Paging },
    success: Schema.Array(CustomerPriceChange),
  }),
  /** `listCustomerPriceHistory` a page at a time, with no cap. */
  Rpc.make("pageCustomerPriceHistory", {
    payload: { ...listCustomerPriceHistoryFilters, ...PageRequest },
    success: ListPage(CustomerPriceChange),
  }),
).middleware(Authentication) {}
