import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  atMost,
  InvalidState,
  IsoDate,
  NonNegative,
  NonNegativeInt,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { PurchaseOrder } from "./Purchasing.ts";
import { PurchaseRefusals } from "./Surprising.ts";

/**
 * Masonite and chipboard rolls (Trello card 72), bought by the ton a full truck at a time, stocked
 * by weight one roll per pallet, and sheeted off for jobs. A grade's basis weight turns weight into
 * square and linear feet (`Roll.ts`). Purchasing works in tons, jobs in linear feet.
 */

const GradeCode = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

export class RollGradeWidth extends Schema.Class<RollGradeWidth>("RollGradeWidth")({
  /** Across the roll. */
  widthIn: Positive.check(Schema.isLessThanOrEqualTo(99_999)),
  /** In rolls; on order counts. */
  minRolls: NonNegativeInt,
  /** What a full roll usually weighs: turns rolls into pounds to order. */
  rollLbs: Positive.check(Schema.isLessThanOrEqualTo(999_999_999)),
}) {}

export class RollGrade extends Schema.Class<RollGrade>("RollGrade")({
  id: RowId,
  /** As items and roll parts name it (case ignored). */
  code: Schema.String,
  description: Schema.String,
  /** Basis weight. */
  lbPerMsf: Schema.Number,
  /** Points (thousandths of an inch); null when not entered. */
  caliperPt: Schema.NullOr(Schema.Number),
  /** Sheets must follow the grain: never turned on the roll. */
  directional: Schema.Boolean,
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
  widths: Schema.Array(RollGradeWidth),
  /** Stock records of this grade. */
  rollParts: Schema.Int,
}) {}

export const UpsertRollGradeInput = Schema.Struct({
  /** Omit to add a grade. */
  id: Schema.optionalKey(RowId),
  /** Adding a grade needs these two; left out of a change, each stays as it is. */
  code: Schema.optionalKey(GradeCode),
  description: Schema.optionalKey(Schema.String),
  lbPerMsf: Schema.optionalKey(Positive.check(Schema.isLessThanOrEqualTo(999_999))),
  caliperPt: Schema.optionalKey(Schema.NullOr(Positive.check(Schema.isLessThanOrEqualTo(999_999)))),
  directional: Schema.optionalKey(Schema.Boolean),
  supplierCode: Schema.optionalKey(Schema.NullOr(AccountCode)),
  active: Schema.optionalKey(Schema.Boolean),
  /** Replaces the stocked widths when given. */
  widths: Schema.optionalKey(Schema.Array(RollGradeWidth)),
});
export type UpsertRollGradeInput = typeof UpsertRollGradeInput.Type;

export class RollSupplierRule extends Schema.Class<RollSupplierRule>("RollSupplierRule")({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** That make a full truck. */
  minRolls: PositiveInt,
  /** Null = no limit. */
  maxRolls: Schema.NullOr(PositiveInt),
  /** Null = no limit. */
  maxLbs: Schema.NullOr(Schema.Number),
  /** False: the defaults show. */
  saved: Schema.Boolean,
  /** As "ZZCHIP 36". */
  widths: Schema.Array(Schema.String),
}) {}

export const DEFAULT_TRUCK_ROLLS = 22;

export const SetRollSupplierRuleInput = Schema.Struct({
  supplierCode: AccountCode,
  minRolls: PositiveInt.check(atMost("pallets")),
  maxRolls: Schema.optionalKey(Schema.NullOr(PositiveInt.check(atMost("pallets")))),
  maxLbs: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
});
export type SetRollSupplierRuleInput = typeof SetRollSupplierRuleInput.Type;

/** One pallet of a roll part. */
export class RollOnHand extends Schema.Class<RollOnHand>("RollOnHand")({
  palletId: RowId,
  partId: RowId,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  lbs: Schema.Number,
  tons: Schema.Number,
  linFt: Schema.Number,
  sqFt: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
  /** Null when it did not come in on one. */
  poRef: Schema.NullOr(Schema.String),
  /** Null = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Planned off this roll by open jobs and not yet used (card 99). */
  heldLinFt: Schema.Number,
  heldFor: Schema.Array(Schema.Int),
}) {}

export class RollWidthStock extends Schema.Class<RollWidthStock>("RollWidthStock")({
  grade: Schema.String,
  /** Null when roll parts name a grade nobody has set up. */
  gradeId: Schema.NullOr(RowId),
  supplierCode: Schema.NullOr(Schema.String),
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  rolls: Schema.Int,
  lbs: Schema.Number,
  tons: Schema.Number,
  linFt: Schema.Number,
  sqFt: Schema.Number,
  onOrderLbs: Schema.Number,
  /** Still to come off this width for open jobs: what no roll holds for them yet. */
  demandLbs: Schema.Number,
  demandLinFt: Schema.Number,
  /** Planned off rolls of this width and not yet used. */
  heldLbs: Schema.Number,
  heldLinFt: Schema.Number,
  /** 0 when the width is not set up. */
  minRolls: Schema.Int,
  /** A full roll's; null when the width is not set up. */
  rollLbs: Schema.NullOr(Schema.Number),
  /** On hand plus on order is. */
  belowMin: Schema.Boolean,
  /** More than on hand plus on order. */
  demandOverStock: Schema.Boolean,
}) {}

export class RollStock extends Schema.Class<RollStock>("RollStock")({
  widths: Schema.Array(RollWidthStock),
  rolls: Schema.Array(RollOnHand),
}) {}

export const RollDemandProblem = Schema.Literals(["no_sheet_size", "no_widths", "does_not_fit"]);

/** With the roll width that fits it best and what it takes. */
export class RollJobDemand extends Schema.Class<RollJobDemand>("RollJobDemand")({
  woNo: Schema.Int,
  status: Schema.String,
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  grade: Schema.String,
  directional: Schema.Boolean,
  sheetWidthIn: Schema.NullOr(Schema.Number),
  sheetLengthIn: Schema.NullOr(Schema.Number),
  sheets: Schema.Int,
  /** Null with a `problem`. */
  widthIn: Schema.NullOr(Schema.Number),
  /** Side by side across the roll. */
  across: Schema.NullOr(Schema.Int),
  /** The sheet's length runs across the roll. */
  turned: Schema.Boolean,
  /** For the whole job, waste included. */
  linFt: Schema.NullOr(Schema.Number),
  sqFt: Schema.NullOr(Schema.Number),
  /** Trim and part rows, 0 to 1. */
  wastePct: Schema.NullOr(Schema.Number),
  lbs: Schema.NullOr(Schema.Number),
  /** Roll stock of the grade. */
  issuedLbs: Schema.Number,
  /** Planned off a roll and not yet used (card 99). */
  heldLbs: Schema.Number,
  /** Not yet used, as "#123 48"". */
  plannedRolls: Schema.Array(Schema.String),
  /** Not issued, nor held on a roll. */
  remainingLbs: Schema.Number,
  remainingLinFt: Schema.Number,
  problem: Schema.NullOr(RollDemandProblem),
}) {}

/** Card 99: the feet it holds, and what was used once booked. */
export class JobRollPlan extends Schema.Class<JobRollPlan>("JobRollPlan")({
  id: RowId,
  palletId: RowId,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  rollLinFt: Schema.Number,
  /** Of `rollLinFt`, planned by other open jobs. */
  heldElsewhereLinFt: Schema.Number,
  /** Null when the sheet does not fit across the roll. */
  across: Schema.NullOr(Schema.Int),
  /** The sheet's length runs across the roll. */
  turned: Schema.Boolean,
  /** Of each cut down the roll, inches. */
  cutIn: Schema.NullOr(Schema.Number),
  cuts: Schema.Int,
  trimIn: Schema.NullOr(Schema.Number),
  /** Covered by this roll. */
  sheets: Schema.Int,
  /** Planned, set-up waste included on the first roll. */
  linFt: Schema.Number,
  /** False = worked out from the job (and kept up to date). */
  typed: Schema.Boolean,
  /** As worked out now. */
  calculatedLinFt: Schema.Number,
  wasteLinFt: Schema.Number,
  /** More feet planned than the roll has free: add a second roll. */
  short: Schema.Boolean,
  /** Null while it holds the feet. */
  usedOn: Schema.NullOr(IsoDate),
  usedLinFt: Schema.NullOr(Schema.Number),
}) {}

/** In stock and of the job's grade, with what the job would take off it. */
export class JobRollChoice extends Schema.Class<JobRollChoice>("JobRollChoice")({
  palletId: RowId,
  partNo: Schema.String,
  widthIn: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
  rollLinFt: Schema.Number,
  /** Less other open jobs' planned feet. */
  freeLinFt: Schema.Number,
  across: Schema.NullOr(Schema.Int),
  turned: Schema.Boolean,
  trimIn: Schema.NullOr(Schema.Number),
  /** For the job less what rolls used cover, set-up waste included. */
  linFt: Schema.NullOr(Schema.Number),
  wastePct: Schema.NullOr(Schema.Number),
  /** It has those feet free. */
  enough: Schema.Boolean,
}) {}

export const JobRollProblem = Schema.Literals([
  "not_roll",
  "no_sheet_size",
  "does_not_fit",
  "no_rolls",
]);
export type JobRollProblem = typeof JobRollProblem.Type;

/** Card 99. */
export class JobRolls extends Schema.Class<JobRolls>("JobRolls")({
  woNo: Schema.Int,
  status: Schema.String,
  /** The job's board grade is a roll grade: false and the rest is empty. */
  onRoll: Schema.Boolean,
  grade: Schema.NullOr(Schema.String),
  directional: Schema.Boolean,
  sheetWidthIn: Schema.NullOr(Schema.Number),
  sheetLengthIn: Schema.NullOr(Schema.Number),
  sheets: Schema.Int,
  /** Added to the first roll. */
  wasteLinFt: Schema.Number,
  /** Not yet used, in the order they run. */
  plans: Schema.Array(JobRollPlan),
  /** When the run was booked. */
  used: Schema.Array(JobRollPlan),
  /** So far, planned or not, less any returned. */
  issued: Schema.Array(Schema.Struct({ widthIn: Schema.Number, linFt: Schema.Number })),
  /** Not covered by the planned rolls' feet. */
  shortSheets: Schema.Int,
  /** The one to start with first. */
  choices: Schema.Array(JobRollChoice),
  /** The width that wastes least, the oldest roll with the feet free. */
  suggestedPalletId: Schema.NullOr(RowId),
  problem: Schema.NullOr(JobRollProblem),
}) {}

export const PlanJobRollInput = Schema.Struct({
  woNo: PositiveInt,
  palletId: RowId,
  /** Changes this plan's roll instead of adding one. */
  planId: Schema.optionalKey(RowId),
  /** Null or omitted = work them out from the job. */
  linFt: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
});
export type PlanJobRollInput = typeof PlanJobRollInput.Type;

export const TruckWarning = Schema.Literals(["below_full_truck", "over_max_rolls", "over_max_lbs"]);

export class RollOrderLine extends Schema.Class<RollOrderLine>("RollOrderLine")({
  grade: Schema.String,
  widthIn: Schema.Number,
  lbPerMsf: Schema.Number,
  rollLbs: Schema.Number,
  onHandLbs: Schema.Number,
  onOrderLbs: Schema.Number,
  demandLbs: Schema.Number,
  minRolls: Schema.Int,
  /** Issued in the last 90 days plus open demand: ranks the top-up. */
  usageLbs: Schema.Number,
  shortLbs: Schema.Number,
  shortRolls: Schema.Int,
  topUpRolls: Schema.Int,
  rolls: Schema.Int,
  lbs: Schema.Number,
  /** Null = raising the PO adds one. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /** For this roll, in the proposal's currency; null without `costs.view`. */
  lastPricePerTon: Schema.NullOr(Schema.Number),
}) {}

/** What each width is short, and the full truck proposed. */
export class RollOrderProposal extends Schema.Class<RollOrderProposal>("RollOrderProposal")({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's, which its PO is in. */
  currencyCode: Schema.String,
  minRolls: Schema.Int,
  maxRolls: Schema.NullOr(Schema.Int),
  maxLbs: Schema.NullOr(Schema.Number),
  lines: Schema.Array(RollOrderLine),
  rolls: Schema.Int,
  lbs: Schema.Number,
  /** Below their minimum, or demand over stock. */
  shortWidths: Schema.Int,
  warnings: Schema.Array(TruckWarning),
}) {}

export const RaiseRollStockOrderInput = Schema.Struct({
  supplierCode: AccountCode,
  lines: Schema.Array(
    Schema.Struct({
      grade: GradeCode,
      widthIn: Positive.check(atMost("inches")),
      rolls: PositiveInt.check(atMost("pallets")),
      /** Default: rolls x the width's full-roll weight. */
      lbs: Schema.optionalKey(Positive.check(atMost("quantity"))),
    }),
  ).check(Schema.isMinLength(1)),
  /** In the supplier's currency; defaults to the last price paid for each roll, else 0. */
  pricePerTon: Schema.optionalKey(NonNegative.check(atMost("price"))),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaiseRollStockOrderInput = typeof RaiseRollStockOrderInput.Type;

export class RollStockRpcs extends RpcGroup.make(
  Rpc.make("listRollGrades", { success: Schema.Array(RollGrade) }),
  /**
   * Its basis weight is copied to every roll part of the grade, so their stock converts the same
   * way.
   */
  Rpc.make("upsertRollGrade", {
    payload: UpsertRollGradeInput,
    success: RollGrade,
    error: Schema.Union([NotFound, AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  /** Its roll parts and their stock stay. */
  Rpc.make("deleteRollGrade", {
    payload: { id: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /** Suppliers named on a grade or with a rule. */
  Rpc.make("listRollSupplierRules", { success: Schema.Array(RollSupplierRule) }),
  Rpc.make("setRollSupplierRule", {
    payload: SetRollSupplierRuleInput,
    success: RollSupplierRule,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  Rpc.make("rollStock", { success: RollStock }),
  Rpc.make("rollJobDemand", { success: Schema.Array(RollJobDemand) }),
  /** Card 99. */
  Rpc.make("jobRolls", {
    payload: { woNo: PositiveInt },
    success: JobRolls,
    error: NotFound,
  }),
  /**
   * Also changes a plan's roll or feet, which are held until the run is booked. Refused for a job
   * not on a roll grade, a roll of another grade, an empty roll and one allocated to another job.
   */
  Rpc.make("planJobRoll", {
    payload: PlanJobRollInput,
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Releases its feet. Refused once it has been used. */
  Rpc.make("removeJobRoll", {
    payload: { planId: RowId },
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("setJobRollWaste", {
    payload: { woNo: PositiveInt, wasteLinFt: NonNegative.check(atMost("quantity")) },
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** A full truck for each roll supplier. */
  Rpc.make("rollStockToOrder", {
    payload: { supplierCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(RollOrderProposal),
  }),
  /**
   * One board PO priced per ton, each width's rolls in pounds, to general stock. Adds a roll part
   * for a grade and width that has none.
   */
  Rpc.make("raiseRollStockOrder", {
    payload: RaiseRollStockOrderInput,
    success: PurchaseOrder,
    error: Schema.Union(PurchaseRefusals),
  }),
).middleware(Authentication) {}
