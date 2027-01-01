import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { BoardCombination } from "./BoardCombination.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  Code,
  InvalidState,
  IsoDate,
  limitFields,
  NonNegative,
  NonNegativeInt,
  NonNegativeUpTo,
  NotFound,
  Opened,
  PositiveInt,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
  WholeNumber,
} from "./Common.ts";
import { boardTypes, machineCapabilities } from "./literals.ts";

/**
 * Estimating master data: flutes, styles with their standard route, board grades and their
 * supplier prices, machines and the working-hours calendar. These feed the costing engine
 * (later) and the spec editor and planner (now).
 */

/** Rates and prices are kept to cents in `numeric(12, 2)` columns, or finer. */
const Rate = NonNegativeUpTo(9_999_999);
const Area = NonNegativeUpTo(9_999_999_999);
const Percent = NonNegativeUpTo(9_999);
const PositiveQty = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 99 })));
const PositiveSixteenths = Sixteenths.pipe(Schema.check(Schema.isGreaterThan(0)));

/** Flute code, e.g. "B", "BC". Upper-case letters and digits, 1-6 chars. */
export const FluteCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

/** Machine code, e.g. "JSP", "GL1". Upper-case letters and digits, 1-6 chars. */
export const MachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

/** Style number, e.g. "201". Upper-case letters and digits, 1-10 chars. */
export const StyleNo = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,10}$/)));

// ---------------------------------------------------------------------------------------
// Flutes

export class Flute extends Schema.Class<Flute>("Flute")({
  code: FluteCode,
  description: Schema.String,
  glueFlap16ths: Sixteenths,
  thickness16ths: Sixteenths,
  /** Blanks per stack, used for pallet quantities. */
  stackHeight: NonNegativeInt,
  active: Schema.Boolean,
  /** The board flutes it is made of, up to three (OrderlineBOX `boardflute1..3`): BC is B and C. */
  boardFlutes: Schema.Array(FluteCode),
  /** Take-up factor of the fluted medium (OrderlineBOX `takeup`), e.g. 1.43; 0 when not set. */
  takeUp: NonNegativeUpTo(999),
  /** Partitions: the end cell difference from and to, sixteenths (`celldifffrom`/`celldiffto`). */
  cellDiffFrom16ths: Sixteenths,
  cellDiffTo16ths: Sixteenths,
}) {}

const BoardFlutes = Schema.Array(FluteCode).pipe(Schema.check(Schema.isMaxLength(3)));

// ---------------------------------------------------------------------------------------
// Styles

/**
 * How a style's sizes are worked out (OrderlineBOX `manualdims`): `calculated` works out the
 * blank and its scores from L x W x D; `manual_scores` works out the blank but the scores are
 * keyed; `manual` keys both.
 */
export const StyleDimsMode = Schema.Literals(["calculated", "manual", "manual_scores"]);
export type StyleDimsMode = typeof StyleDimsMode.Type;

/**
 * The FEFCO family the quoting engine lays a style's blank out as (docs/departures.md,
 * "Styles follow FEFCO"): `rsc` 0201, `hsc` 0200, `fol` 0203, `sleeve`, `tray`, `wrap`
 * (5-panel), `pad` and `die_cut` (a flat blank from the CAD). Null: the engine has no layout
 * for it, so its blank is keyed.
 */
export const StyleBlankLayout = Schema.Literals([
  "rsc",
  "hsc",
  "fol",
  "sleeve",
  "tray",
  "wrap",
  "pad",
  "die_cut",
]);
export type StyleBlankLayout = typeof StyleBlankLayout.Type;

/** A route-row condition that is met by a yes, a no, or anything. */
export const RouteCondition = Schema.Literals(["any", "yes", "no"]);
export type RouteCondition = typeof RouteCondition.Type;

/** The join a route row needs: glued, stitched, joined (any joint), unjoined, or any. */
export const RouteJoinCondition = Schema.Literals([
  "any",
  "glued",
  "stitched",
  "joined",
  "unjoined",
]);
export type RouteJoinCondition = typeof RouteJoinCondition.Type;

const ComponentNo = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 5 })));
const PrintColours = Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 5 })));

/** The conditions of a style route row (OrderlineBOX PCKm003da). */
const RouteConditionFields = {
  joinCondition: RouteJoinCondition,
  /** null = any print; 0 = plain only; 1-5 = only that many colours. */
  printColours: Schema.NullOr(PrintColours),
  /** Only for items with hand holes. */
  handHoles: Schema.Boolean,
  /** null = every component; else only the component that number (1-5) of the style. */
  componentNo: Schema.NullOr(ComponentNo),
  /** Cut from stock board (yes), from board bought for the job (no), or either. */
  stockBoard: RouteCondition,
  dieCut: RouteCondition,
  caseMaker: RouteCondition,
};

/** One operation of a style's standard route. New specs of the style copy it. */
export class StyleRouteOp extends Schema.Class<StyleRouteOp>("StyleRouteOp")({
  seq: Schema.Int,
  machineCode: MachineCode,
  operationCode: Schema.NullOr(Code),
  /** The cost centre the step is costed to (`cost_centre` codes). */
  costCentreCode: Schema.NullOr(Code),
  setupMinutes: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: Rate,
  operators: NonNegativeInt,
  /** Set when a supplier does the step; the machine is where it would run in-house. */
  outsideProcessCode: Schema.NullOr(Code),
  ...RouteConditionFields,
}) {}

/** What a new spec's design says, for deciding which style route rows it copies. */
export interface RouteDesignFacts {
  readonly joint: "internal" | "external" | "both" | "none";
  readonly closure: string;
  readonly printed: boolean;
  readonly colourCount: number;
  readonly dieCut: boolean;
  readonly stockBoard: boolean;
  /** The spec has hand holes of any kind; rows that need them are left out without. */
  readonly handHoles?: boolean;
  /**
   * RL One specs record nothing a case-maker condition can test yet, so it is never given and
   * rows that need a case maker are left out.
   */
  readonly caseMaker?: boolean;
  /** The style's component count (1 when it has none recorded). */
  readonly components: number;
}

const yesNo = (condition: RouteCondition, value: boolean) =>
  condition === "any" || (condition === "yes") === value;

/**
 * Whether a new spec copies a style route row (OrderlineBOX copies the style route "filtered
 * by route-row conditions"). Glued means a glued closure (glue, stitch and glue, hot glue),
 * stitched a stitched one (stitch, stitch and glue); joined is any joint, unjoined none.
 */
export const styleRouteApplies = (
  op: Pick<StyleRouteOp, keyof typeof RouteConditionFields>,
  facts: RouteDesignFacts,
): boolean => {
  const glued = ["glue", "stitch_and_glue", "hot_glue"].includes(facts.closure);
  const stitched = ["stitch", "stitch_and_glue"].includes(facts.closure);
  const joined = facts.joint !== "none";
  const join = {
    any: true,
    glued,
    stitched,
    joined,
    unjoined: !joined,
  }[op.joinCondition];
  const colours = facts.printed ? Math.max(1, facts.colourCount) : 0;
  const print = op.printColours === null || op.printColours === colours;
  const component = op.componentNo === null || op.componentNo <= Math.max(1, facts.components);
  return (
    join &&
    print &&
    component &&
    (!op.handHoles || facts.handHoles === true) &&
    yesNo(op.stockBoard, facts.stockBoard) &&
    yesNo(op.dieCut, facts.dieCut) &&
    yesNo(op.caseMaker, facts.caseMaker ?? false)
  );
};

export const StyleRouteOpInput = Schema.Struct({
  seq: RowId,
  machineCode: MachineCode,
  /** Defaults to the machine's standard operation. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the machine's setup time. */
  setupMinutes: Schema.optionalKey(NonNegativeInt.check(atMost("minutes"))),
  /** Defaults to the machine's run speed. */
  runSpeed: Schema.optionalKey(Rate),
  /** Defaults to the machine's crew. */
  operators: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
  /** An `outside_process` code when a supplier does the step. */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the machine's cost centre. */
  costCentreCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Conditions default to any (the row is always copied). */
  joinCondition: Schema.optionalKey(RouteJoinCondition),
  printColours: Schema.optionalKey(Schema.NullOr(PrintColours)),
  handHoles: Schema.optionalKey(Schema.Boolean),
  componentNo: Schema.optionalKey(Schema.NullOr(ComponentNo)),
  stockBoard: Schema.optionalKey(RouteCondition),
  dieCut: Schema.optionalKey(RouteCondition),
  caseMaker: Schema.optionalKey(RouteCondition),
});
export type StyleRouteOpInput = typeof StyleRouteOpInput.Type;

const StyleFields = {
  id: RowId,
  styleNo: StyleNo,
  fluteCode: FluteCode,
  description: Schema.String,
  flapRequired: Schema.Boolean,
  twoDimensional: Schema.Boolean,
  /** True when `dimsMode` is `manual` (kept for older callers). */
  manualDimensions: Schema.Boolean,
  nonCorrugated: Schema.Boolean,
  /** The smallest job value charged (a selling price). Null for staff without `prices.view`. */
  minJobValue: Schema.NullOr(NonNegative),
  live: Schema.Boolean,
  dimsMode: StyleDimsMode,
  blankLayout: Schema.NullOr(StyleBlankLayout),
  /** OrderlineBOX "Percentage of flat". */
  flatPct: NonNegative,
  printScores: Schema.Boolean,
  multiDepth: Schema.Boolean,
  divisions: Schema.Boolean,
  buffers: Schema.Boolean,
  pads: Schema.Boolean,
  slits: Schema.Boolean,
  reverseSlits: Schema.Boolean,
  /** Pallet stack factor, %. */
  stackFactorPct: NonNegative,
};

export class Style extends Schema.Class<Style>("Style")(StyleFields) {}

/** A piece one box of the style is made of, and how many of it a box takes. */
export class StyleComponent extends Schema.Class<StyleComponent>("StyleComponent")({
  componentNo: ComponentNo,
  description: Schema.String,
  quantity: PositiveQty,
}) {}

/** A style with its components and standard process route. */
export class StyleDetail extends Schema.Class<StyleDetail>("StyleDetail")({
  ...StyleFields,
  /** Empty: the style is one piece. */
  components: Schema.Array(StyleComponent),
  route: Schema.Array(StyleRouteOp),
}) {}

export const StyleComponentInput = Schema.Struct({
  description: Schema.String,
  quantity: PositiveQty,
});
export type StyleComponentInput = typeof StyleComponentInput.Type;

const StylePatchFields = {
  description: Schema.optionalKey(Schema.String),
  flapRequired: Schema.optionalKey(Schema.Boolean),
  twoDimensional: Schema.optionalKey(Schema.Boolean),
  /** Sets `dimsMode` to manual (true) or calculated (false) when `dimsMode` is not given. */
  manualDimensions: Schema.optionalKey(Schema.Boolean),
  nonCorrugated: Schema.optionalKey(Schema.Boolean),
  minJobValue: Schema.optionalKey(Rate),
  live: Schema.optionalKey(Schema.Boolean),
  dimsMode: Schema.optionalKey(StyleDimsMode),
  blankLayout: Schema.optionalKey(Schema.NullOr(StyleBlankLayout)),
  flatPct: Schema.optionalKey(Percent),
  printScores: Schema.optionalKey(Schema.Boolean),
  multiDepth: Schema.optionalKey(Schema.Boolean),
  divisions: Schema.optionalKey(Schema.Boolean),
  buffers: Schema.optionalKey(Schema.Boolean),
  pads: Schema.optionalKey(Schema.Boolean),
  slits: Schema.optionalKey(Schema.Boolean),
  reverseSlits: Schema.optionalKey(Schema.Boolean),
  stackFactorPct: Schema.optionalKey(Percent),
  /** Replaces the components, numbered 1-5 in order; empty for a one-piece style. */
  components: Schema.optionalKey(
    Schema.Array(StyleComponentInput).pipe(Schema.check(Schema.isMaxLength(5))),
  ),
};

export const CreateStyleInput = Schema.Struct({
  styleNo: StyleNo,
  fluteCode: FluteCode,
  ...StylePatchFields,
  route: Schema.optionalKey(Schema.Array(StyleRouteOpInput)),
});
export type CreateStyleInput = typeof CreateStyleInput.Type;

export const UpdateStyleInput = Schema.Struct({ id: RowId, ...StylePatchFields });
export type UpdateStyleInput = typeof UpdateStyleInput.Type;

// ---------------------------------------------------------------------------------------
// Board materials

/** A board grade's wall: single, double or triple wall, or other. */
export const BoardType = Schema.Literals(boardTypes);
export type BoardType = typeof BoardType.Type;

/** How staff call each board type. */
export const boardTypeLabels: Record<BoardType, string> = {
  single: "Single wall",
  double: "Double wall",
  triple: "Triple wall",
  other: "Other",
};

/** A board grade, e.g. "ECT 32 B". */
export class Material extends Schema.Class<Material>("Material")({
  id: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(FluteCode),
  boardType: BoardType,
  description: Schema.String,
  lbsPerMsf: NonNegative,
  /** Edge crush test, lb/in ("32 ECT"); null when the grade is not ECT-rated or not known. */
  ect: Schema.NullOr(Schema.Int),
  /** Mullen burst test, lb/in² ("200#"); null when the grade is not burst-rated or not known. */
  burstLbs: Schema.NullOr(Schema.Int),
  /** What the mill makes it from: liners, mediums and flutes; null when none is entered. */
  boardCombination: Schema.NullOr(BoardCombination),
  active: Schema.Boolean,
}) {}

/** An edge crush test value, lb/in. */
export const EctValue = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 200 })),
);
/** A Mullen burst test value, lb/in². */
export const BurstValue = Schema.Int.pipe(
  Schema.check(Schema.isBetween({ minimum: 1, maximum: 2000 })),
);

const MaterialPatchFields = {
  fluteCode: Schema.optionalKey(Schema.NullOr(FluteCode)),
  /** Defaults to single wall on create. */
  boardType: Schema.optionalKey(BoardType),
  description: Schema.optionalKey(Schema.String),
  lbsPerMsf: Schema.optionalKey(Rate),
  /** Null clears it. On create, omitted: read from the grade's name ("ECT 32 C" is 32). */
  ect: Schema.optionalKey(Schema.NullOr(EctValue)),
  /** Null clears it. On create, omitted: read from the grade's name ("200# C" is 200). */
  burstLbs: Schema.optionalKey(Schema.NullOr(BurstValue)),
  /** Null (or a blank one) clears it. */
  boardCombination: Schema.optionalKey(Schema.NullOr(BoardCombination)),
  active: Schema.optionalKey(Schema.Boolean),
};

/**
 * Add rl-erp's standard grades (`BOARD_TESTS` keys) in one flute, named as OrderlineBOX names
 * them ("ECT 32 C"), each with its test. A grade already set up under that name is left as it
 * is and not returned.
 */
export const AddStandardMaterialsInput = Schema.Struct({
  fluteCode: FluteCode,
  keys: Schema.Array(Schema.String).pipe(Schema.check(Schema.isMinLength(1))),
});
export type AddStandardMaterialsInput = typeof AddStandardMaterialsInput.Type;

export const CreateMaterialInput = Schema.Struct({
  grade: Schema.NonEmptyString,
  ...MaterialPatchFields,
});
export type CreateMaterialInput = typeof CreateMaterialInput.Type;

export const UpdateMaterialInput = Schema.Struct({
  id: RowId,
  grade: Schema.optionalKey(Schema.NonEmptyString),
  ...MaterialPatchFields,
  ...Opened,
});
export type UpdateMaterialInput = typeof UpdateMaterialInput.Type;

/**
 * A board area band: price per 1000 ft² for orders from `fromFt2` to `toFt2`. The price is a
 * cost: null for staff without `costs.view`.
 */
export class SupplierMaterialPriceBand extends Schema.Class<SupplierMaterialPriceBand>(
  "SupplierMaterialPriceBand",
)({
  fromFt2: NonNegative,
  toFt2: NonNegative,
  pricePerMsf: Schema.NullOr(NonNegative),
}) {}

/**
 * A grade as one supplier sells it, with up to 10 area price bands. Its prices and transport
 * cost are null for staff without `costs.view`.
 */
export class SupplierMaterial extends Schema.Class<SupplierMaterial>("SupplierMaterial")({
  id: RowId,
  materialId: RowId,
  grade: Schema.String,
  supplierCode: AccountCode,
  supplierRef: Schema.String,
  currencyCode: Code,
  transportCost: Schema.NullOr(NonNegative),
  /** The prices are agreed on a contract with the supplier, not its list (Contract Prices). */
  contractPrices: Schema.Boolean,
  active: Schema.Boolean,
  bands: Schema.Array(SupplierMaterialPriceBand),
}) {}

export const UpsertSupplierMaterialInput = Schema.Struct({
  materialId: RowId,
  supplierCode: AccountCode,
  /** Adding a price: refused (ValidationFailed) when the supplier already has one. */
  create: Schema.optionalKey(Schema.Boolean),
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to the supplier's currency on create. */
  currencyCode: Schema.optionalKey(Code),
  transportCost: Schema.optionalKey(Rate),
  contractPrices: Schema.optionalKey(Schema.Boolean),
  active: Schema.optionalKey(Schema.Boolean),
  /** Kept with the old and new bands in the price history when the bands change. */
  reason: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(500)))),
  /** Replaces every band when given: ascending, not overlapping, at most 10. */
  bands: Schema.optionalKey(
    Schema.Array(Schema.Struct({ fromFt2: Area, toFt2: Area, pricePerMsf: Rate })).pipe(
      Schema.check(Schema.isMaxLength(10)),
    ),
  ),
});
export type UpsertSupplierMaterialInput = typeof UpsertSupplierMaterialInput.Type;

// ---------------------------------------------------------------------------------------
// Machines

export const MachineCapability = Schema.Literals(machineCapabilities);
export type MachineCapability = typeof MachineCapability.Type;

/**
 * A machine kept as an alternate for another (OrderlineBOX WIPm002a), for jobs whose sheet
 * width (along the deckle, sixteenths) is within its range; a null bound is no limit.
 */
export const MachineAlternate = Schema.Struct({
  machineCode: MachineCode,
  minSheetWidth16ths: Schema.NullOr(PositiveSixteenths),
  maxSheetWidth16ths: Schema.NullOr(PositiveSixteenths),
});
export type MachineAlternate = typeof MachineAlternate.Type;

/** At most this many kept alternates per machine. */
export const MAX_MACHINE_ALTERNATES = 5;

const MachineSettingFields = {
  description: Schema.String,
  operationCode: Schema.NullOr(Code),
  costCentreCode: Schema.NullOr(Code),
  operators: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: Rate,
  setupMinutes: NonNegativeInt,
  /**
   * OrderlineBOX's usual day length for the machine. Planning capacity comes from the
   * working week and the calendar instead (`workingWeek`, `listCalendarDays`).
   */
  hoursPerDay: NonNegativeUpTo(999),
  /** Per hour. */
  labourRate: Rate,
  variableRate: Rate,
  fixedRate: Rate,
  minOrderQty: NonNegativeInt,
  minOrderPenalty: Rate,
  boardWastePct: Percent,
  capabilities: Schema.Array(MachineCapability),
  /** The machine that carries this one on the planning board (e.g. JMP on JSP). */
  planningResourceCode: Schema.NullOr(MachineCode),
  isPlanningResource: Schema.Boolean,
  planningSeq: WholeNumber,
  active: Schema.Boolean,
  /**
   * The board sheets the machine takes, sixteenths of an inch; null = no limit. Width runs
   * along the deckle, length along the chop. Planning warns when a job's sheet is outside.
   */
  minSheetWidth16ths: Schema.NullOr(PositiveSixteenths),
  maxSheetWidth16ths: Schema.NullOr(PositiveSixteenths),
  minSheetLength16ths: Schema.NullOr(PositiveSixteenths),
  maxSheetLength16ths: Schema.NullOr(PositiveSixteenths),
  /** A box's length and width panels the machine takes, sixteenths; null = no limit. */
  minPanel16ths: Schema.NullOr(PositiveSixteenths),
  maxPanel16ths: Schema.NullOr(PositiveSixteenths),
  /** The sheet lengths (along the chop) the machine cuts or feeds, sixteenths; null = no limit. */
  minChop16ths: Schema.NullOr(PositiveSixteenths),
  maxChop16ths: Schema.NullOr(PositiveSixteenths),
  /** Trim a machine that does not die-cut takes off the sheet, across the deckle and the chop. */
  deckleTrim16ths: Sixteenths,
  chopTrim16ths: Sixteenths,
  /**
   * Crew added to `operators` when a job's sheet is wider than `extraOperatorsWidth16ths` or
   * longer than `extraOperatorsLength16ths` (a null size never adds crew). A step takes it
   * with the machine's standards.
   */
  extraOperators: NonNegativeInt,
  extraOperatorsWidth16ths: Schema.NullOr(PositiveSixteenths),
  extraOperatorsLength16ths: Schema.NullOr(PositiveSixteenths),
  /** When the machine's day starts, "HH:MM"; null when not set. */
  dayStart: Schema.NullOr(
    Schema.String.pipe(Schema.check(Schema.isPattern(/^([01][0-9]|2[0-3]):[0-5][0-9]$/))),
  ),
  /** Dies, knives and reverse tools it carries at once; null = no limit. */
  maxTools: Schema.NullOr(NonNegativeInt),
  maxKnives: Schema.NullOr(NonNegativeInt),
  maxReverseTools: Schema.NullOr(NonNegativeInt),
  /** The least board an order should run on it, square feet of sheets; null = no minimum. */
  minBoardFt2: Schema.NullOr(Area),
  /** The largest job quantity it should take; null = no limit. */
  maxOrderQty: Schema.NullOr(PositiveInt),
  /**
   * Machines kept as its alternates, in order (WIPm002a): offered first, beside the ones worked
   * out, when a job's sheet width is within the alternate's range. Saving replaces the list.
   */
  alternates: Schema.Array(MachineAlternate).pipe(
    Schema.check(Schema.isMaxLength(MAX_MACHINE_ALTERNATES)),
  ),
};

/** A machine. Its rates and minimum order charge are costs: null without `costs.view`. */
export class Machine extends Schema.Class<Machine>("Machine")({
  code: MachineCode,
  ...MachineSettingFields,
  labourRate: Schema.NullOr(Schema.Number),
  variableRate: Schema.NullOr(Schema.Number),
  fixedRate: Schema.NullOr(Schema.Number),
  minOrderPenalty: Schema.NullOr(Schema.Number),
  boardWastePct: Schema.Number,
}) {}

/** A board sheet: width along the deckle, length along the chop, sixteenths of an inch. */
export interface SheetSize {
  readonly width16ths: number;
  readonly length16ths: number;
}

/** One way a sheet is outside a machine's limits. */
export interface SheetMisfit {
  readonly dimension: "width" | "length";
  readonly limit: "min" | "max";
  readonly limit16ths: number;
}

/**
 * How a sheet is outside a machine's sheet limits; empty when it fits, the machine has no
 * limits, or the sheet size is unknown. The sheet is not turned: a machine feeds one way.
 */
export const sheetMisfits = (
  machine: Pick<
    Machine,
    "minSheetWidth16ths" | "maxSheetWidth16ths" | "minSheetLength16ths" | "maxSheetLength16ths"
  >,
  sheet: SheetSize | null,
): ReadonlyArray<SheetMisfit> => {
  if (sheet === null || sheet.width16ths <= 0 || sheet.length16ths <= 0) return [];
  const out: Array<SheetMisfit> = [];
  const check = (
    dimension: "width" | "length",
    size: number,
    min: number | null,
    max: number | null,
  ) => {
    if (min !== null && size < min) out.push({ dimension, limit: "min", limit16ths: min });
    if (max !== null && size > max) out.push({ dimension, limit: "max", limit16ths: max });
  };
  check("width", sheet.width16ths, machine.minSheetWidth16ths, machine.maxSheetWidth16ths);
  check("length", sheet.length16ths, machine.minSheetLength16ths, machine.maxSheetLength16ths);
  return out;
};

/** A job as the machine limits see it (`jobMisfits`). */
export interface JobFit {
  /** The board sheet; null when unknown. */
  readonly sheet: SheetSize | null;
  /** The box's length and width panels, sixteenths; null for a job that is not a box. */
  readonly panels: { readonly length16ths: number; readonly width16ths: number } | null;
  readonly quantity: number;
  /** Blanks on a sheet (number out across the deckle times along the chop); at least 1. */
  readonly numberUp: number;
  /**
   * The blanks laid out on the sheet without trim (blank times number out); null or omitted
   * when unknown. A machine that does not die-cut needs them plus its trim (`sheetOnMachine`).
   */
  readonly blanks?: SheetSize | null;
  /** What the machine sets for the job (`toolingNeeds`); null or omitted when unknown. */
  readonly tooling?: {
    /** Cross (slotter) score lines on the blank. */
    readonly crossScoreLines: number;
    /** Of those, the lines scored from the other side (reverse scores); omitted is none. */
    readonly reverseScoreLines?: number;
    /** Blanks across the deckle. */
    readonly numberOutDeckle: number;
  } | null;
}

/** A machine's trim and tooling, as `jobMisfits` reads them; omitted fields are no trim or limit. */
type MachineTrimAndTooling = Partial<
  Pick<
    Machine,
    | "capabilities"
    | "deckleTrim16ths"
    | "chopTrim16ths"
    | "maxTools"
    | "maxKnives"
    | "maxReverseTools"
  >
>;

/** The machine trims the sheet's edges: it does not die-cut and has a non-die-cut trim. */
const trims = (machine: MachineTrimAndTooling) =>
  !(machine.capabilities ?? []).includes("die_cutter") &&
  ((machine.deckleTrim16ths ?? 0) > 0 || (machine.chopTrim16ths ?? 0) > 0);

/**
 * The sheet a job needs on a machine (OrderlineBOX's non-die-cut trim, WIPm002): a machine
 * that does not die-cut trims the sheet's edges, so it needs at least the blanks plus its
 * deckle and chop trim. A sheet already that big is unchanged. The board ordered and its cost
 * stay the spec's (docs/departures.md, "Sheet sizes are checked against the machine").
 */
export const sheetOnMachine = (
  machine: MachineTrimAndTooling,
  fit: Pick<JobFit, "sheet" | "blanks">,
): SheetSize | null => {
  const { sheet } = fit;
  const blanks = fit.blanks ?? null;
  if (blanks === null || !trims(machine)) return sheet;
  const width = blanks.width16ths + (machine.deckleTrim16ths ?? 0);
  const length = blanks.length16ths + (machine.chopTrim16ths ?? 0);
  if (sheet === null) return { width16ths: width, length16ths: length };
  return {
    width16ths: Math.max(sheet.width16ths, width),
    length16ths: Math.max(sheet.length16ths, length),
  };
};

/**
 * What a machine sets for a job: a scoring tool for each cross score line (`maxTools`), a
 * reverse tool in place of it for each line scored from the other side (`maxReverseTools`),
 * and a knife for each slit across the deckle, between the blanks and at both trimmed edges
 * (`maxKnives`). Null when the job's spec does not say.
 */
export const toolingNeeds = (
  machine: MachineTrimAndTooling,
  fit: Pick<JobFit, "tooling">,
): {
  readonly tools: number;
  readonly reverseTools: number;
  readonly knives: number;
} | null => {
  const tooling = fit.tooling ?? null;
  if (tooling === null) return null;
  const edges = trims(machine) && (machine.deckleTrim16ths ?? 0) > 0 ? 2 : 0;
  const lines = Math.max(0, tooling.crossScoreLines);
  const reverseTools = Math.min(lines, Math.max(0, tooling.reverseScoreLines ?? 0));
  return {
    tools: lines - reverseTools,
    reverseTools,
    knives: Math.max(0, tooling.numberOutDeckle - 1) + edges,
  };
};

/** One way a job is outside a machine's limits. */
export type JobMisfit =
  | SheetMisfit
  | {
      readonly dimension: "panel" | "chop";
      readonly limit: "min" | "max";
      readonly limit16ths: number;
    }
  | { readonly dimension: "quantity"; readonly limit: "max"; readonly limitQty: number }
  | { readonly dimension: "board"; readonly limit: "min"; readonly limitFt2: number }
  | {
      readonly dimension: "tools" | "reverseTools" | "knives";
      readonly limit: "max";
      readonly needed: number;
      readonly limitCount: number;
    };

/** Sheets a job runs: its quantity over the number up, rounded up (RL orders no overs). */
export const sheetsFor = (fit: Pick<JobFit, "quantity" | "numberUp">) =>
  Math.ceil(fit.quantity / Math.max(1, fit.numberUp));

/** Square feet of board a job runs: its sheets times the sheet's area. */
export const boardFt2 = (fit: JobFit): number | null =>
  fit.sheet === null
    ? null
    : (sheetsFor(fit) * fit.sheet.width16ths * fit.sheet.length16ths) / 36864;

/**
 * Every way a job is outside a machine's limits (OrderlineBOX's "outside machine
 * tolerances"): its sheet against the sheet and chop limits, a box's panels against the panel
 * limits, its quantity against the largest order, and its board against the least board.
 * Empty when it fits or the machine sets no limits.
 */
export const jobMisfits = (
  machine: Pick<
    Machine,
    | "minSheetWidth16ths"
    | "maxSheetWidth16ths"
    | "minSheetLength16ths"
    | "maxSheetLength16ths"
    | "minPanel16ths"
    | "maxPanel16ths"
    | "minChop16ths"
    | "maxChop16ths"
    | "maxOrderQty"
    | "minBoardFt2"
  > &
    MachineTrimAndTooling,
  fit: JobFit,
): ReadonlyArray<JobMisfit> => {
  // The limits apply to the sheet the machine is fed: with its trim when it trims.
  const fed = sheetOnMachine(machine, fit);
  const out: Array<JobMisfit> = [...sheetMisfits(machine, fed)];
  const sheet = fed !== null && fed.length16ths > 0 ? fed : null;
  if (sheet !== null) {
    const { minChop16ths: min, maxChop16ths: max } = machine;
    if (min !== null && sheet.length16ths < min) {
      out.push({ dimension: "chop", limit: "min", limit16ths: min });
    }
    if (max !== null && sheet.length16ths > max) {
      out.push({ dimension: "chop", limit: "max", limit16ths: max });
    }
  }
  const sizes = fit.panels
    ? [fit.panels.length16ths, fit.panels.width16ths].filter((n) => n > 0)
    : [];
  if (sizes.length > 0) {
    const { minPanel16ths: min, maxPanel16ths: max } = machine;
    if (min !== null && Math.min(...sizes) < min) {
      out.push({ dimension: "panel", limit: "min", limit16ths: min });
    }
    if (max !== null && Math.max(...sizes) > max) {
      out.push({ dimension: "panel", limit: "max", limit16ths: max });
    }
  }
  if (machine.maxOrderQty !== null && fit.quantity > machine.maxOrderQty) {
    out.push({ dimension: "quantity", limit: "max", limitQty: machine.maxOrderQty });
  }
  const area = boardFt2(fit);
  if (machine.minBoardFt2 !== null && machine.minBoardFt2 > 0 && area !== null) {
    if (area < machine.minBoardFt2) {
      out.push({ dimension: "board", limit: "min", limitFt2: machine.minBoardFt2 });
    }
  }
  const needs = toolingNeeds(machine, fit);
  if (needs !== null) {
    const { maxTools, maxReverseTools, maxKnives } = machine;
    if (maxTools != null && needs.tools > maxTools) {
      out.push({ dimension: "tools", limit: "max", needed: needs.tools, limitCount: maxTools });
    }
    if (maxReverseTools != null && needs.reverseTools > maxReverseTools) {
      out.push({
        dimension: "reverseTools",
        limit: "max",
        needed: needs.reverseTools,
        limitCount: maxReverseTools,
      });
    }
    if (maxKnives != null && needs.knives > maxKnives) {
      out.push({ dimension: "knives", limit: "max", needed: needs.knives, limitCount: maxKnives });
    }
  }
  return out;
};

/**
 * The machines kept as `machine`'s alternates (WIPm002a) whose board width range takes a sheet
 * `width16ths` wide, in their order; every kept one when the width is unknown.
 */
export const keptAlternates = (
  machine: Pick<Machine, "alternates">,
  width16ths: number | null,
): ReadonlyArray<string> =>
  machine.alternates
    .filter(
      (a) =>
        width16ths === null ||
        ((a.minSheetWidth16ths === null || width16ths >= a.minSheetWidth16ths) &&
          (a.maxSheetWidth16ths === null || width16ths <= a.maxSheetWidth16ths)),
    )
    .map((a) => a.machineCode);

/**
 * The crew a machine's standards give a step on a job with `sheet`: its operators, plus its
 * extra operators when the sheet is wider or longer than the sizes that call for them.
 */
export const standardCrew = (
  machine: Pick<
    Machine,
    "operators" | "extraOperators" | "extraOperatorsWidth16ths" | "extraOperatorsLength16ths"
  >,
  sheet: SheetSize | null,
): number => {
  if (machine.extraOperators <= 0 || sheet === null) return machine.operators;
  const { extraOperatorsWidth16ths: width, extraOperatorsLength16ths: length } = machine;
  const big =
    (width !== null && sheet.width16ths > width) || (length !== null && sheet.length16ths > length);
  return big ? machine.operators + machine.extraOperators : machine.operators;
};

/** A machine's settings as a save takes them: no size, crew or time that can't be real. */
const TypedMachineFields = limitFields(MachineSettingFields, {
  machineSixteenths: [
    "minSheetWidth16ths",
    "maxSheetWidth16ths",
    "minSheetLength16ths",
    "maxSheetLength16ths",
    "minPanel16ths",
    "maxPanel16ths",
    "minChop16ths",
    "maxChop16ths",
    "deckleTrim16ths",
    "chopTrim16ths",
    "extraOperatorsWidth16ths",
    "extraOperatorsLength16ths",
    "alternates",
  ],
  few: ["operators", "extraOperators", "maxTools", "maxKnives", "maxReverseTools"],
  minutes: ["setupMinutes"],
  quantity: ["minOrderQty", "maxOrderQty"],
});

const MachinePatchFields = Object.fromEntries(
  Object.entries(TypedMachineFields).map(([key, schema]) => [key, Schema.optionalKey(schema)]),
) as {
  [K in keyof typeof MachineSettingFields]: Schema.optionalKey<(typeof MachineSettingFields)[K]>;
};

export const CreateMachineInput = Schema.Struct({ code: MachineCode, ...MachinePatchFields });
export type CreateMachineInput = typeof CreateMachineInput.Type;

export const UpdateMachineInput = Schema.Struct({
  code: MachineCode,
  ...MachinePatchFields,
  ...Opened,
});
export type UpdateMachineInput = typeof UpdateMachineInput.Type;

// ---------------------------------------------------------------------------------------
// Calendar

/**
 * A dated day's class: `normal` (working, plannable), `closed`, `holiday` (a public holiday,
 * closed), `short` (fewer hours than usual) or `catch_up` (overtime: planned by hand only).
 * Closed and holiday days have 0 hours; the others have hours.
 */
export const CalendarDayClass = Schema.Literals([
  "normal",
  "closed",
  "holiday",
  "short",
  "catch_up",
]);
export type CalendarDayClass = typeof CalendarDayClass.Type;

/** Classes of a day with no hours. */
export const closedDayClasses: ReadonlyArray<CalendarDayClass> = ["closed", "holiday"];

/**
 * A working-hours exception for one day: for the whole plant (`machineCode` null) or for one
 * machine, which overrides the plant. 0 hours is a closed day. A day without a row follows
 * the working week (`workingWeek`).
 */
export class CalendarDay extends Schema.Class<CalendarDay>("CalendarDay")({
  id: RowId,
  machineCode: Schema.NullOr(MachineCode),
  day: IsoDate,
  hours: NonNegative,
  /**
   * A catch-up or overtime day: planners can plan onto it by hand, but planning suggestions
   * and automatic pushes skip it.
   */
  catchUp: Schema.Boolean,
  /** What kind of day it is: a holiday and a short day are told apart from a plain closure. */
  dayClass: CalendarDayClass,
  note: Schema.String,
}) {}

const Hours = Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 24 })));

export const SetCalendarDaysInput = Schema.Struct({
  /** Omit for the plant calendar. */
  machineCode: Schema.optionalKey(MachineCode),
  from: IsoDate,
  /** At most 366 days after `from`. */
  to: IsoDate,
  /** ISO weekdays to set (1 = Monday ... 7 = Sunday); every day when omitted. */
  weekdays: Schema.optionalKey(
    Schema.Array(Schema.Int.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 7 })))),
  ),
  hours: Hours,
  /** Defaults from the hours: 0 is closed, otherwise normal (catch-up with `catchUp`). */
  dayClass: Schema.optionalKey(CalendarDayClass),
  catchUp: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String),
});
export type SetCalendarDaysInput = typeof SetCalendarDaysInput.Type;

export class CalendarRangeResult extends Schema.Class<CalendarRangeResult>("CalendarRangeResult")({
  /** Days set or cleared. */
  days: NonNegativeInt,
}) {}

export class CopyMachineCalendarResult extends Schema.Class<CopyMachineCalendarResult>(
  "CopyMachineCalendarResult",
)({
  /** Machines given the calendar. */
  machines: NonNegativeInt,
  /** Dated days copied to each machine. */
  days: NonNegativeInt,
  /** Weekday overrides copied to each machine. */
  weekdays: NonNegativeInt,
}) {}

export class ApplyMachineStandardsResult extends Schema.Class<ApplyMachineStandardsResult>(
  "ApplyMachineStandardsResult",
)({
  /** Spec route steps changed. */
  specRouteOps: NonNegativeInt,
  /** Job steps changed. */
  jobOperations: NonNegativeInt,
}) {}

// ---------------------------------------------------------------------------------------
// Group

export class EstimatingRpcs extends RpcGroup.make(
  Rpc.make("listFlutes", {
    payload: { includeInactive: Schema.optionalKey(Schema.Boolean) },
    success: Schema.Array(Flute),
  }),
  Rpc.make("upsertFlute", {
    payload: {
      code: FluteCode,
      /** Adding a flute: refused when the code is taken, so it can't write over that one. */
      create: Schema.optionalKey(Schema.Boolean),
      description: Schema.optionalKey(Schema.String),
      glueFlap16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      thickness16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      stackHeight: Schema.optionalKey(NonNegativeInt.check(atMost("few"))),
      active: Schema.optionalKey(Schema.Boolean),
      boardFlutes: Schema.optionalKey(BoardFlutes),
      takeUp: Schema.optionalKey(NonNegativeUpTo(999)),
      cellDiffFrom16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      cellDiffTo16ths: Schema.optionalKey(Sixteenths.check(atMost("sixteenths"))),
      ...Opened,
    },
    success: Flute,
    error: Schema.Union([AlreadyExists, InvalidState]),
  }),

  Rpc.make("listStyles", {
    payload: {
      styleNo: Schema.optionalKey(StyleNo),
      fluteCode: Schema.optionalKey(FluteCode),
      /** Include styles that are no longer live. */
      includeRetired: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(Style),
  }),
  Rpc.make("getStyle", {
    payload: { id: RowId },
    success: StyleDetail,
    error: NotFound,
  }),
  Rpc.make("createStyle", {
    payload: CreateStyleInput,
    success: StyleDetail,
    error: Schema.Union([AlreadyExists, NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("updateStyle", {
    payload: UpdateStyleInput,
    success: StyleDetail,
    error: NotFound,
  }),
  Rpc.make("setStyleRoute", {
    payload: {
      id: RowId,
      route: Schema.Array(StyleRouteOpInput),
      /**
       * The route as the editor opened with it: refused (ValidationFailed) when somebody else
       * has changed it since.
       */
      seen: Schema.optionalKey(Schema.Array(StyleRouteOpInput)),
    },
    success: StyleDetail,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /**
   * Copies a style, with its components and standard route, to a new style number or flute
   * (OrderlineBOX "Clone to new style/flute"). The copy starts live.
   */
  Rpc.make("cloneStyle", {
    payload: {
      id: RowId,
      styleNo: StyleNo,
      fluteCode: FluteCode,
      /** Defaults to the original's. */
      description: Schema.optionalKey(Schema.String),
    },
    success: StyleDetail,
    error: Schema.Union([AlreadyExists, NotFound]),
  }),

  Rpc.make("listMaterials", {
    payload: {
      /** Grade or description contains. */
      search: Schema.optionalKey(Schema.String),
      fluteCode: Schema.optionalKey(FluteCode),
      includeInactive: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(Material),
  }),
  Rpc.make("createMaterial", {
    payload: CreateMaterialInput,
    success: Material,
    error: Schema.Union([AlreadyExists, NotFound]),
  }),
  Rpc.make("updateMaterial", {
    payload: UpdateMaterialInput,
    success: Material,
    error: Schema.Union([AlreadyExists, InvalidState, NotFound]),
  }),
  /** The grades it added; refuses (ValidationFailed) a key that is not a standard grade. */
  Rpc.make("addStandardMaterials", {
    payload: AddStandardMaterialsInput,
    success: Schema.Array(Material),
    error: Schema.Union([NotFound, ValidationFailed]),
  }),

  Rpc.make("listSupplierMaterials", {
    payload: {
      materialId: Schema.optionalKey(RowId),
      supplierCode: Schema.optionalKey(AccountCode),
      includeInactive: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(SupplierMaterial),
  }),
  Rpc.make("upsertSupplierMaterial", {
    payload: UpsertSupplierMaterialInput,
    success: SupplierMaterial,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),
  /**
   * Delete a supplier's price for a grade with its price bands. Refused (InvalidState) while a
   * spec version uses it: make it inactive instead.
   */
  Rpc.make("deleteSupplierMaterial", {
    payload: { id: RowId },
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState]),
  }),

  Rpc.make("listMachines", {
    payload: {
      includeInactive: Schema.optionalKey(Schema.Boolean),
      capability: Schema.optionalKey(MachineCapability),
      /** Only machines that are planning resources (on the planning board). */
      planningResourcesOnly: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(Machine),
  }),
  Rpc.make("getMachine", {
    payload: { code: MachineCode },
    success: Machine,
    error: NotFound,
  }),
  Rpc.make("createMachine", {
    payload: CreateMachineInput,
    success: Machine,
    error: Schema.Union([AlreadyExists, NotFound, UnknownReference, ValidationFailed]),
  }),
  Rpc.make("updateMachine", {
    payload: UpdateMachineInput,
    success: Machine,
    error: Schema.Union([InvalidState, NotFound, UnknownReference, ValidationFailed]),
  }),

  Rpc.make("listCalendarDays", {
    payload: {
      /** Omit for the plant calendar. */
      machineCode: Schema.optionalKey(MachineCode),
      /** With `machineCode`, also return the plant days. */
      includePlant: Schema.optionalKey(Schema.Boolean),
      /** Without `machineCode`, every machine's own days with the plant's. */
      everyMachine: Schema.optionalKey(Schema.Boolean),
      from: Schema.optionalKey(IsoDate),
      to: Schema.optionalKey(IsoDate),
    },
    success: Schema.Array(CalendarDay),
    error: NotFound,
  }),
  Rpc.make("setCalendarDay", {
    payload: {
      /** Omit for the plant calendar. */
      machineCode: Schema.optionalKey(MachineCode),
      day: IsoDate,
      hours: Hours,
      /** Needs hours above 0. Default false. */
      catchUp: Schema.optionalKey(Schema.Boolean),
      /** Defaults from the hours and `catchUp`: 0 hours is closed, otherwise normal. */
      dayClass: Schema.optionalKey(CalendarDayClass),
      note: Schema.optionalKey(Schema.String),
    },
    success: CalendarDay,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("deleteCalendarDay", {
    payload: { id: RowId },
    error: NotFound,
  }),
  /**
   * Sets every day from `from` to `to` (a whole year at most) on the chosen weekdays to the
   * same hours and class: a shutdown week, a year of short Fridays. Replaces the days' rows.
   */
  Rpc.make("setCalendarDays", {
    payload: SetCalendarDaysInput,
    success: CalendarRangeResult,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /** Removes the dated rows from `from` to `to`, so those days follow the working week again. */
  Rpc.make("clearCalendarDays", {
    payload: {
      /** Omit for the plant calendar. */
      machineCode: Schema.optionalKey(MachineCode),
      from: IsoDate,
      to: IsoDate,
    },
    success: CalendarRangeResult,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * Gives every other active machine this machine's calendar (OrderlineBOX's "Apply To All
   * Machines"): its dated days from `from` (today by default) and, unless
   * `includeWorkingWeek` is false, its weekday overrides. Each machine's own rows in that
   * range are replaced.
   */
  Rpc.make("copyMachineCalendar", {
    payload: {
      machineCode: MachineCode,
      from: Schema.optionalKey(IsoDate),
      includeWorkingWeek: Schema.optionalKey(Schema.Boolean),
    },
    success: CopyMachineCalendarResult,
    error: NotFound,
  }),
  /**
   * Carries the machine's standards (setup, speed and crew, its extra crew included) to the
   * spec routes that can still change (pending or unapproved latest versions never ordered)
   * and to the steps of open jobs not yet started (OrderlineBOX's "Update Route and Works
   * Orders?"). Steps a supplier does, ticked complete or with bookings keep theirs.
   */
  Rpc.make("applyMachineStandards", {
    payload: { code: MachineCode },
    success: ApplyMachineStandardsResult,
    error: NotFound,
  }),
).middleware(Authentication) {}
