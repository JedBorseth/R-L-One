import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  Code,
  IsoDate,
  NonNegative,
  NotFound,
  PositiveInt,
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { machineCapabilities } from "./literals.ts";

/**
 * Estimating master data: flutes, styles with their standard route, board grades and their
 * supplier prices, machines and the working-hours calendar. These feed the costing engine
 * (later) and the spec editor and planner (now).
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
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
}) {}

// ---------------------------------------------------------------------------------------
// Styles

/** One operation of a style's standard route. New specs of the style copy it. */
export class StyleRouteOp extends Schema.Class<StyleRouteOp>("StyleRouteOp")({
  seq: Schema.Int,
  machineCode: MachineCode,
  operationCode: Schema.NullOr(Code),
  setupMinutes: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: NonNegative,
  operators: NonNegativeInt,
  /** Set when a supplier does the step; the machine is where it would run in-house. */
  outsideProcessCode: Schema.NullOr(Code),
}) {}

export const StyleRouteOpInput = Schema.Struct({
  seq: RowId,
  machineCode: MachineCode,
  /** Defaults to the machine's standard operation. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  /** Defaults to the machine's setup time. */
  setupMinutes: Schema.optionalKey(NonNegativeInt),
  /** Defaults to the machine's run speed. */
  runSpeed: Schema.optionalKey(NonNegative),
  /** Defaults to the machine's crew. */
  operators: Schema.optionalKey(NonNegativeInt),
  /** An `outside_process` code when a supplier does the step. */
  outsideProcessCode: Schema.optionalKey(Schema.NullOr(Code)),
});
export type StyleRouteOpInput = typeof StyleRouteOpInput.Type;

const StyleFields = {
  id: RowId,
  styleNo: StyleNo,
  fluteCode: FluteCode,
  description: Schema.String,
  flapRequired: Schema.Boolean,
  twoDimensional: Schema.Boolean,
  manualDimensions: Schema.Boolean,
  nonCorrugated: Schema.Boolean,
  /** The smallest job value charged (a selling price). Null for staff without `prices.view`. */
  minJobValue: Schema.NullOr(NonNegative),
  live: Schema.Boolean,
};

export class Style extends Schema.Class<Style>("Style")(StyleFields) {}

/** A style with its standard process route. */
export class StyleDetail extends Schema.Class<StyleDetail>("StyleDetail")({
  ...StyleFields,
  route: Schema.Array(StyleRouteOp),
}) {}

const StylePatchFields = {
  description: Schema.optionalKey(Schema.String),
  flapRequired: Schema.optionalKey(Schema.Boolean),
  twoDimensional: Schema.optionalKey(Schema.Boolean),
  manualDimensions: Schema.optionalKey(Schema.Boolean),
  nonCorrugated: Schema.optionalKey(Schema.Boolean),
  minJobValue: Schema.optionalKey(NonNegative),
  live: Schema.optionalKey(Schema.Boolean),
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

/** A board grade, e.g. "ECT 32 B". */
export class Material extends Schema.Class<Material>("Material")({
  id: RowId,
  grade: Schema.String,
  fluteCode: Schema.NullOr(FluteCode),
  description: Schema.String,
  lbsPerMsf: NonNegative,
  active: Schema.Boolean,
}) {}

const MaterialPatchFields = {
  fluteCode: Schema.optionalKey(Schema.NullOr(FluteCode)),
  description: Schema.optionalKey(Schema.String),
  lbsPerMsf: Schema.optionalKey(NonNegative),
  active: Schema.optionalKey(Schema.Boolean),
};

export const CreateMaterialInput = Schema.Struct({
  grade: Schema.NonEmptyString,
  ...MaterialPatchFields,
});
export type CreateMaterialInput = typeof CreateMaterialInput.Type;

export const UpdateMaterialInput = Schema.Struct({
  id: RowId,
  grade: Schema.optionalKey(Schema.NonEmptyString),
  ...MaterialPatchFields,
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
  active: Schema.Boolean,
  bands: Schema.Array(SupplierMaterialPriceBand),
}) {}

export const UpsertSupplierMaterialInput = Schema.Struct({
  materialId: RowId,
  supplierCode: AccountCode,
  supplierRef: Schema.optionalKey(Schema.String),
  /** Defaults to CAD on create. */
  currencyCode: Schema.optionalKey(Code),
  transportCost: Schema.optionalKey(NonNegative),
  active: Schema.optionalKey(Schema.Boolean),
  /** Replaces every band when given: ascending, not overlapping, at most 10. */
  bands: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ fromFt2: NonNegative, toFt2: NonNegative, pricePerMsf: NonNegative }),
    ).pipe(Schema.check(Schema.isMaxLength(10))),
  ),
});
export type UpsertSupplierMaterialInput = typeof UpsertSupplierMaterialInput.Type;

// ---------------------------------------------------------------------------------------
// Machines

export const MachineCapability = Schema.Literals(machineCapabilities);
export type MachineCapability = typeof MachineCapability.Type;

const MachineSettingFields = {
  description: Schema.String,
  operationCode: Schema.NullOr(Code),
  costCentreCode: Schema.NullOr(Code),
  operators: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: NonNegative,
  setupMinutes: NonNegativeInt,
  /**
   * OrderlineBOX's usual day length for the machine. Planning capacity comes from the
   * working week and the calendar instead (`workingWeek`, `listCalendarDays`).
   */
  hoursPerDay: NonNegative,
  /** Per hour. */
  labourRate: Schema.Number,
  variableRate: Schema.Number,
  fixedRate: Schema.Number,
  minOrderQty: NonNegativeInt,
  minOrderPenalty: Schema.Number,
  boardWastePct: Schema.Number,
  capabilities: Schema.Array(MachineCapability),
  /** The machine that carries this one on the planning board (e.g. JMP on JSP). */
  planningResourceCode: Schema.NullOr(MachineCode),
  isPlanningResource: Schema.Boolean,
  planningSeq: Schema.Int,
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
  minBoardFt2: Schema.NullOr(NonNegative),
  /** The largest job quantity it should take; null = no limit. */
  maxOrderQty: Schema.NullOr(PositiveInt),
};

/** A machine. Its rates and minimum order charge are costs: null without `costs.view`. */
export class Machine extends Schema.Class<Machine>("Machine")({
  code: MachineCode,
  ...MachineSettingFields,
  labourRate: Schema.NullOr(Schema.Number),
  variableRate: Schema.NullOr(Schema.Number),
  fixedRate: Schema.NullOr(Schema.Number),
  minOrderPenalty: Schema.NullOr(Schema.Number),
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
}

/** One way a job is outside a machine's limits. */
export type JobMisfit =
  | SheetMisfit
  | {
      readonly dimension: "panel" | "chop";
      readonly limit: "min" | "max";
      readonly limit16ths: number;
    }
  | { readonly dimension: "quantity"; readonly limit: "max"; readonly limitQty: number }
  | { readonly dimension: "board"; readonly limit: "min"; readonly limitFt2: number };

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
  >,
  fit: JobFit,
): ReadonlyArray<JobMisfit> => {
  const out: Array<JobMisfit> = [...sheetMisfits(machine, fit.sheet)];
  const sheet = fit.sheet !== null && fit.sheet.length16ths > 0 ? fit.sheet : null;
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
  return out;
};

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

const MachinePatchFields = Object.fromEntries(
  Object.entries(MachineSettingFields).map(([key, schema]) => [key, Schema.optionalKey(schema)]),
) as {
  [K in keyof typeof MachineSettingFields]: Schema.optionalKey<(typeof MachineSettingFields)[K]>;
};

export const CreateMachineInput = Schema.Struct({ code: MachineCode, ...MachinePatchFields });
export type CreateMachineInput = typeof CreateMachineInput.Type;

export const UpdateMachineInput = Schema.Struct({ code: MachineCode, ...MachinePatchFields });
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
      description: Schema.optionalKey(Schema.String),
      glueFlap16ths: Schema.optionalKey(Sixteenths),
      thickness16ths: Schema.optionalKey(Sixteenths),
      stackHeight: Schema.optionalKey(NonNegativeInt),
      active: Schema.optionalKey(Schema.Boolean),
    },
    success: Flute,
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
    payload: { id: RowId, route: Schema.Array(StyleRouteOpInput) },
    success: StyleDetail,
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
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
    error: Schema.Union([AlreadyExists, NotFound]),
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
    error: Schema.Union([NotFound, UnknownReference, ValidationFailed]),
  }),

  Rpc.make("listCalendarDays", {
    payload: {
      /** Omit for the plant calendar. */
      machineCode: Schema.optionalKey(MachineCode),
      /** With `machineCode`, also return the plant days. */
      includePlant: Schema.optionalKey(Schema.Boolean),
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
