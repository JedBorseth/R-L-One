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
import { NeedsConfirming } from "./Surprising.ts";

/**
 * Roll stock (Trello card 72): Masonite and chipboard rolls, bought by the ton from a few
 * suppliers a full truck at a time, stocked by weight one roll per pallet, and sheeted off for
 * jobs. Each grade's basis weight turns a roll's weight into square and linear feet (`Roll.ts`);
 * each supplier's rules say how many rolls make a truck; each stocked width keeps a minimum on
 * hand. Purchasing works in tons, jobs in linear feet.
 */

const GradeCode = Schema.Trimmed.check(Schema.isNonEmpty(), Schema.isMaxLength(40));

/** A width of a grade RL keeps in stock. */
export class RollGradeWidth extends Schema.Class<RollGradeWidth>("RollGradeWidth")({
  /** Inches across the roll. */
  widthIn: Positive.check(Schema.isLessThanOrEqualTo(99_999)),
  /** The least to keep on hand, in rolls (on order counts). */
  minRolls: NonNegativeInt,
  /** What a full roll of this width usually weighs, lb: turns rolls into pounds to order. */
  rollLbs: Positive.check(Schema.isLessThanOrEqualTo(999_999_999)),
}) {}

/** A grade of roll RL buys, and the conversions it drives. */
export class RollGrade extends Schema.Class<RollGrade>("RollGrade")({
  id: RowId,
  /** As items and roll parts name the grade (matched without regard to case). */
  code: Schema.String,
  description: Schema.String,
  /** Basis weight: pounds per 1,000 sq ft. */
  lbPerMsf: Schema.Number,
  /** Caliper in points (thousandths of an inch); null when not entered. */
  caliperPt: Schema.NullOr(Schema.Number),
  /** Sheets must follow the grain: never turned on the roll. */
  directional: Schema.Boolean,
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
  widths: Schema.Array(RollGradeWidth),
  /** Roll parts of this grade (stock records). */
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

/** How a roll supplier's trucks are ordered. */
export class RollSupplierRule extends Schema.Class<RollSupplierRule>("RollSupplierRule")({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** Rolls that make a full truck; 22 until someone sets it. */
  minRolls: PositiveInt,
  /** Most rolls a truck takes; null = no limit. */
  maxRolls: Schema.NullOr(PositiveInt),
  /** Most pounds a truck takes; null = no limit. */
  maxLbs: Schema.NullOr(Schema.Number),
  /** False: no rule saved yet, so the defaults show. */
  saved: Schema.Boolean,
  /** The widths stocked from the supplier, as "ZZCHIP 36", ...". */
  widths: Schema.Array(Schema.String),
}) {}

/** A truck is 22 rolls unless the supplier's rule says otherwise. */
export const DEFAULT_TRUCK_ROLLS = 22;

export const SetRollSupplierRuleInput = Schema.Struct({
  supplierCode: AccountCode,
  minRolls: PositiveInt.check(atMost("pallets")),
  maxRolls: Schema.optionalKey(Schema.NullOr(PositiveInt.check(atMost("pallets")))),
  maxLbs: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
});
export type SetRollSupplierRuleInput = typeof SetRollSupplierRuleInput.Type;

/** One roll in stock (one pallet of a roll part), with its weight in every unit. */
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
  /** The day it came in. */
  receivedOn: IsoDate,
  /** The PO it came in on; null when it did not come in on one. */
  poRef: Schema.NullOr(Schema.String),
  /** Held for a job; null = free stock. */
  worksOrderNo: Schema.NullOr(Schema.Int),
  /** Linear feet open jobs have planned off this roll and not yet used (card 99). */
  heldLinFt: Schema.Number,
  /** The jobs holding feet on it. */
  heldFor: Schema.Array(Schema.Int),
}) {}

/** A grade and width: its rolls on hand, on order and wanted by open jobs. */
export class RollWidthStock extends Schema.Class<RollWidthStock>("RollWidthStock")({
  grade: Schema.String,
  /** The grade in setup; null when roll parts name a grade nobody has set up. */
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
  /**
   * Open jobs' linear feet still to come off this width, as pounds and linear feet: what no roll
   * holds for them yet (feet held on a roll are in `heldLbs`, not here).
   */
  demandLbs: Schema.Number,
  demandLinFt: Schema.Number,
  /** Feet open jobs have planned off rolls of this width and not yet used. */
  heldLbs: Schema.Number,
  heldLinFt: Schema.Number,
  /** Setup's minimum on hand, rolls; 0 when the width is not set up. */
  minRolls: Schema.Int,
  /** Setup's full-roll weight; null when the width is not set up. */
  rollLbs: Schema.NullOr(Schema.Number),
  /** On hand plus on order is less than the minimum. */
  belowMin: Schema.Boolean,
  /** Open job demand is more than on hand plus on order. */
  demandOverStock: Schema.Boolean,
}) {}

export class RollStock extends Schema.Class<RollStock>("RollStock")({
  widths: Schema.Array(RollWidthStock),
  rolls: Schema.Array(RollOnHand),
}) {}

/** Why a job's roll demand could not be worked out. */
export const RollDemandProblem = Schema.Literals(["no_sheet_size", "no_widths", "does_not_fit"]);
export type RollDemandProblem = typeof RollDemandProblem.Type;

/** An open job sheeted off a roll grade: the width that fits it best and what it takes. */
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
  /** Sheets the job needs. */
  sheets: Schema.Int,
  /** The best roll width; null with a `problem`. */
  widthIn: Schema.NullOr(Schema.Number),
  /** Sheets side by side across the roll. */
  across: Schema.NullOr(Schema.Int),
  /** The sheet's length runs across the roll. */
  turned: Schema.Boolean,
  /** Linear feet the whole job takes, waste included. */
  linFt: Schema.NullOr(Schema.Number),
  sqFt: Schema.NullOr(Schema.Number),
  /** Share of the board taken that is trim and part rows, 0 to 1. */
  wastePct: Schema.NullOr(Schema.Number),
  lbs: Schema.NullOr(Schema.Number),
  /** Roll stock of the grade already issued to the job, lb. */
  issuedLbs: Schema.Number,
  /** Feet planned off a roll for the job and not yet used, as pounds (card 99). */
  heldLbs: Schema.Number,
  /** The rolls planned for the job and not yet used, as "#123 48"". */
  plannedRolls: Schema.Array(Schema.String),
  /** Still to come off a roll and not held on one: issued and held feet come off. */
  remainingLbs: Schema.Number,
  remainingLinFt: Schema.Number,
  problem: Schema.NullOr(RollDemandProblem),
}) {}

/** A roll planned for a job (card 99): the feet it holds, and what was used once booked. */
export class JobRollPlan extends Schema.Class<JobRollPlan>("JobRollPlan")({
  id: RowId,
  palletId: RowId,
  partNo: Schema.String,
  grade: Schema.String,
  widthIn: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  /** Linear feet the roll holds now. */
  rollLinFt: Schema.Number,
  /** Of those, feet other open jobs have planned. */
  heldElsewhereLinFt: Schema.Number,
  /** Sheets side by side across the roll; null when the sheet does not fit across it. */
  across: Schema.NullOr(Schema.Int),
  /** The sheet's length runs across the roll. */
  turned: Schema.Boolean,
  /** Length of each cut down the roll, inches. */
  cutIn: Schema.NullOr(Schema.Number),
  cuts: Schema.Int,
  trimIn: Schema.NullOr(Schema.Number),
  /** Sheets this roll covers. */
  sheets: Schema.Int,
  /** Planned linear feet, set-up waste included on the first roll. */
  linFt: Schema.Number,
  /** The planner typed the feet; false = worked out from the job (and kept up to date). */
  typed: Schema.Boolean,
  /** The feet as worked out now. */
  calculatedLinFt: Schema.Number,
  wasteLinFt: Schema.Number,
  /** More feet planned than the roll has free: add a second roll. */
  short: Schema.Boolean,
  /** When the run was booked and the roll used; null while it holds the feet. */
  usedOn: Schema.NullOr(IsoDate),
  usedLinFt: Schema.NullOr(Schema.Number),
}) {}

/** A roll in stock of the job's grade, and what the job would take off it. */
export class JobRollChoice extends Schema.Class<JobRollChoice>("JobRollChoice")({
  palletId: RowId,
  partNo: Schema.String,
  widthIn: Schema.Number,
  locationCode: Schema.NullOr(Schema.String),
  receivedOn: IsoDate,
  rollLinFt: Schema.Number,
  /** What it holds less other open jobs' planned feet. */
  freeLinFt: Schema.Number,
  across: Schema.NullOr(Schema.Int),
  turned: Schema.Boolean,
  trimIn: Schema.NullOr(Schema.Number),
  /** Linear feet the job, less what rolls used cover, takes off this roll, set-up waste included. */
  linFt: Schema.NullOr(Schema.Number),
  wastePct: Schema.NullOr(Schema.Number),
  /** It has those feet free. */
  enough: Schema.Boolean,
}) {}

/** Why a job's roll can't be planned. */
export const JobRollProblem = Schema.Literals([
  "not_roll",
  "no_sheet_size",
  "does_not_fit",
  "no_rolls",
]);
export type JobRollProblem = typeof JobRollProblem.Type;

/** A job's rolls (card 99): the rolls planned for it, and the rolls it could run off. */
export class JobRolls extends Schema.Class<JobRolls>("JobRolls")({
  woNo: Schema.Int,
  status: Schema.String,
  /** The job's board grade is a roll grade: false and the rest is empty. */
  onRoll: Schema.Boolean,
  grade: Schema.NullOr(Schema.String),
  directional: Schema.Boolean,
  sheetWidthIn: Schema.NullOr(Schema.Number),
  sheetLengthIn: Schema.NullOr(Schema.Number),
  /** Sheets the job needs. */
  sheets: Schema.Int,
  /** Set-up waste added to the first roll, linear feet. */
  wasteLinFt: Schema.Number,
  /** Rolls planned and not yet used, first first. */
  plans: Schema.Array(JobRollPlan),
  /** Rolls used when the run was booked. */
  used: Schema.Array(JobRollPlan),
  /** Feet of the grade issued to the job so far, planned or not, less any returned. */
  issued: Schema.Array(Schema.Struct({ widthIn: Schema.Number, linFt: Schema.Number })),
  /** Sheets the planned rolls' feet do not cover. */
  shortSheets: Schema.Int,
  /** Rolls of the grade in stock, the one to start with first. */
  choices: Schema.Array(JobRollChoice),
  /** The roll to start with: the width that wastes least, the oldest roll with the feet free. */
  suggestedPalletId: Schema.NullOr(RowId),
  problem: Schema.NullOr(JobRollProblem),
}) {}

export const PlanJobRollInput = Schema.Struct({
  woNo: PositiveInt,
  /** The roll (its pallet). */
  palletId: RowId,
  /** Change this plan's roll instead of adding one. */
  planId: Schema.optionalKey(RowId),
  /** Linear feet to plan; null or omitted = work them out from the job. */
  linFt: Schema.optionalKey(Schema.NullOr(Positive.check(atMost("quantity")))),
});
export type PlanJobRollInput = typeof PlanJobRollInput.Type;

export const TruckWarning = Schema.Literals(["below_full_truck", "over_max_rolls", "over_max_lbs"]);

/** One width on the truck proposed. */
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
  /** The roll part ordered; null = raising the PO adds one. */
  partId: Schema.NullOr(RowId),
  partNo: Schema.NullOr(Schema.String),
  /**
   * The last price paid per ton for this roll, in the proposal's currency; null without
   * `costs.view`.
   */
  lastPricePerTon: Schema.NullOr(Schema.Number),
}) {}

/** A supplier's truck: what each width is short and the full truck proposed. */
export class RollOrderProposal extends Schema.Class<RollOrderProposal>("RollOrderProposal")({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** The supplier's currency, which its PO is in. */
  currencyCode: Schema.String,
  minRolls: Schema.Int,
  maxRolls: Schema.NullOr(Schema.Int),
  maxLbs: Schema.NullOr(Schema.Number),
  lines: Schema.Array(RollOrderLine),
  rolls: Schema.Int,
  lbs: Schema.Number,
  /** Widths short now (below their minimum, or demand over stock). */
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
      /** Pounds to order; default rolls x the width's full-roll weight. */
      lbs: Schema.optionalKey(Positive.check(atMost("quantity"))),
    }),
  ).pipe(Schema.check(Schema.isMinLength(1))),
  /** In the supplier's currency; defaults to the last price paid for each roll, else 0. */
  pricePerTon: Schema.optionalKey(NonNegative.check(atMost("price"))),
  dueOn: Schema.optionalKey(IsoDate),
  notes: Schema.optionalKey(Schema.String),
});
export type RaiseRollStockOrderInput = typeof RaiseRollStockOrderInput.Type;

export class RollStockRpcs extends RpcGroup.make(
  /** Every roll grade with its stocked widths. */
  Rpc.make("listRollGrades", { success: Schema.Array(RollGrade) }),
  /**
   * Adds or changes a roll grade. Its basis weight is copied to every roll part of the grade, so
   * their stock converts the same way.
   */
  Rpc.make("upsertRollGrade", {
    payload: UpsertRollGradeInput,
    success: RollGrade,
    error: Schema.Union([NotFound, AlreadyExists, UnknownReference, ValidationFailed]),
  }),
  /** Removes a grade from setup; its roll parts and their stock stay. */
  Rpc.make("deleteRollGrade", {
    payload: { id: RowId },
    success: Schema.Void,
    error: NotFound,
  }),
  /** Each roll supplier (named on a grade or with a rule) and how its trucks are ordered. */
  Rpc.make("listRollSupplierRules", { success: Schema.Array(RollSupplierRule) }),
  Rpc.make("setRollSupplierRule", {
    payload: SetRollSupplierRuleInput,
    success: RollSupplierRule,
    error: Schema.Union([UnknownReference, ValidationFailed]),
  }),
  /** Every roll in stock, and the totals per grade and width against minimums and demand. */
  Rpc.make("rollStock", { success: RollStock }),
  /** Open jobs sheeted off a roll grade, each with its best roll width and linear feet. */
  Rpc.make("rollJobDemand", { success: Schema.Array(RollJobDemand) }),
  /**
   * A job's rolls (card 99): the rolls planned for it with the linear feet worked out from its
   * sheet size and quantity, the rolls used, and the rolls of its grade it could run off.
   */
  Rpc.make("jobRolls", {
    payload: { woNo: PositiveInt },
    success: JobRolls,
    error: NotFound,
  }),
  /**
   * Plans a roll for an open job, or changes a plan's roll or feet. The feet are held on the roll
   * until the run is booked, which uses them. Refused for a job not on a roll grade, a roll of
   * another grade, an empty roll and one allocated to another job.
   */
  Rpc.make("planJobRoll", {
    payload: PlanJobRollInput,
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** Takes a roll off a job's plan, releasing its feet. Refused once it has been used. */
  Rpc.make("removeJobRoll", {
    payload: { planId: RowId },
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Sets a job's set-up waste, linear feet added to its first roll. */
  Rpc.make("setJobRollWaste", {
    payload: { woNo: PositiveInt, wasteLinFt: NonNegative.check(atMost("quantity")) },
    success: JobRolls,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Roll stock to order: a full truck proposed for each roll supplier. */
  Rpc.make("rollStockToOrder", {
    payload: { supplierCode: Schema.optionalKey(AccountCode) },
    success: Schema.Array(RollOrderProposal),
  }),
  /**
   * Raises one roll PO (a board PO priced per ton) for a supplier's truck, as edited: each
   * width's rolls in pounds, to general stock. Adds a roll part for a grade and width that has
   * none.
   */
  Rpc.make("raiseRollStockOrder", {
    payload: RaiseRollStockOrderInput,
    success: PurchaseOrder,
    error: Schema.Union([
      NeedsConfirming,
      NotFound,
      UnknownReference,
      InvalidState,
      ValidationFailed,
    ]),
  }),
).middleware(Authentication) {}
