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
  RowId,
  Sixteenths,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Estimating master data: flutes, styles with their standard route, board grades and their
 * supplier prices, machines and the working-hours calendar. These feed the costing engine
 * (later) and the spec editor and planner (now).
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));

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
  minJobValue: NonNegative,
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

/** A board area band: price per 1000 ft² for orders from `fromFt2` to `toFt2`. */
export class SupplierMaterialPriceBand extends Schema.Class<SupplierMaterialPriceBand>(
  "SupplierMaterialPriceBand",
)({
  fromFt2: NonNegative,
  toFt2: NonNegative,
  pricePerMsf: NonNegative,
}) {}

/** A grade as one supplier sells it, with up to 10 area price bands. */
export class SupplierMaterial extends Schema.Class<SupplierMaterial>("SupplierMaterial")({
  id: RowId,
  materialId: RowId,
  grade: Schema.String,
  supplierCode: AccountCode,
  supplierRef: Schema.String,
  currencyCode: Code,
  transportCost: NonNegative,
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

export const MachineCapability = Schema.Literals([
  "die_cutter",
  "slotter",
  "slitter",
  "gluer",
  "stitcher",
  "printer",
  "case_maker",
  "assembler",
]);
export type MachineCapability = typeof MachineCapability.Type;

const MachineSettingFields = {
  description: Schema.String,
  operationCode: Schema.NullOr(Code),
  costCentreCode: Schema.NullOr(Code),
  operators: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: NonNegative,
  setupMinutes: NonNegativeInt,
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
};

export class Machine extends Schema.Class<Machine>("Machine")({
  code: MachineCode,
  ...MachineSettingFields,
}) {}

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
 * A working-hours exception for one day: for the whole plant (`machineCode` null) or for one
 * machine, which overrides the plant. 0 hours is a closed day. A day without a row is a
 * normal day (the machine's hours per day).
 */
export class CalendarDay extends Schema.Class<CalendarDay>("CalendarDay")({
  id: RowId,
  machineCode: Schema.NullOr(MachineCode),
  day: IsoDate,
  hours: NonNegative,
  note: Schema.String,
}) {}

const Hours = Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 0, maximum: 24 })));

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
      note: Schema.optionalKey(Schema.String),
    },
    success: CalendarDay,
    error: NotFound,
  }),
  Rpc.make("deleteCalendarDay", {
    payload: { id: RowId },
    error: NotFound,
  }),
).middleware(Authentication) {}
