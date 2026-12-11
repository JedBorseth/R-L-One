import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  AlreadyExists,
  Code,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Paging,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";

/**
 * Production: works orders (jobs) with their routing of operations, manual planning per
 * machine and day, production bookings (good, scrap, time) and material issued to jobs.
 *
 * A job's routing holds machine operations only. Board goes to the job with
 * `issueMaterial`; finished goods come off it with `bookToStock`, which puts them on pallets
 * allocated to the job. (OrderlineBOX models both as pseudo machines ISM and BTS in every
 * route; see docs/orderline-departures.md, "Routing holds machine steps only".)
 *
 * Job numbers: an order line's job is order number x 100 + line (300146 line 1 = 30014601);
 * a stock job has its own 7-digit series.
 */

const NonNegativeInt = Schema.Int.pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)));
const JobMachineCode = Schema.String.pipe(Schema.check(Schema.isPattern(/^[A-Z0-9]{1,6}$/)));

export const WorksOrderStatus = Schema.Literals(["open", "in_progress", "complete", "cancelled"]);
export type WorksOrderStatus = typeof WorksOrderStatus.Type;

// ---------------------------------------------------------------------------------------
// Outputs

export class JobOperation extends Schema.Class<JobOperation>("JobOperation")({
  id: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  setupMinutes: NonNegativeInt,
  /** Blanks per hour. */
  runSpeed: Schema.Number,
  operators: NonNegativeInt,
  plannedQty: Schema.Number,
  plannedOn: Schema.NullOr(IsoDate),
  /** Run order within the machine's day. */
  sequenceOnDay: Schema.NullOr(Schema.Int),
  /** A locked date is not moved by cascades. */
  dateLocked: Schema.Boolean,
  bookedQty: Schema.Number,
  scrappedQty: Schema.Number,
  /** max(planned - booked - scrapped, 0). */
  remainingQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  /** Crew-hours still to do: setup / 60 + remaining / speed x crew. */
  estimatedHours: Schema.Number,
  bookingCount: NonNegativeInt,
  completedAt: Schema.NullOr(Schema.Date),
}) {}

export class ProductionBooking extends Schema.Class<ProductionBooking>("ProductionBooking")({
  id: RowId,
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  goodQty: Schema.Number,
  scrapQty: Schema.Number,
  setupHours: Schema.Number,
  runHours: Schema.Number,
  downHours: Schema.Number,
  reasonCode: Schema.NullOr(Schema.String),
  operatorCode: Schema.NullOr(Schema.String),
  bookedAt: Schema.Date,
  notes: Schema.String,
  /** Set on a correcting booking: the booking it corrects (its values are deltas). */
  correctsId: Schema.NullOr(RowId),
  idempotencyKey: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

/** Finished goods booked off a job into stock, on one or more pallets. */
export class JobReceipt extends Schema.Class<JobReceipt>("JobReceipt")({
  id: RowId,
  woNo: Schema.Int,
  quantity: Schema.Number,
  /** Cost per unit the pallets carry (the order line's cost price). */
  unitCost: Schema.Number,
  receivedAt: Schema.Date,
  notes: Schema.String,
  palletIds: Schema.Array(RowId),
  idempotencyKey: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

export class MaterialIssue extends Schema.Class<MaterialIssue>("MaterialIssue")({
  id: RowId,
  woNo: Schema.Int,
  palletId: RowId,
  partId: RowId,
  partNo: Schema.String,
  /** Negative on a return. */
  quantity: Schema.Number,
  unitCost: Schema.Number,
  issuedAt: Schema.Date,
  /** Set on a return: the issue it reverses. */
  reversalOf: Schema.NullOr(RowId),
  /** On an issue: quantity still returnable (issued less returns). */
  returnableQty: Schema.Number,
}) {}

/** A pallet of finished stock the job produced. */
export class WorksOrderPallet extends Schema.Class<WorksOrderPallet>("WorksOrderPallet")({
  palletId: RowId,
  partNo: Schema.String,
  /** Quantity booked onto the pallet. */
  producedQty: Schema.Number,
  /** Quantity on the pallet now. */
  quantity: Schema.Number,
  locationCode: Schema.String,
  palletTypeCode: Schema.NullOr(Schema.String),
  createdAt: Schema.Date,
}) {}

const WorksOrderSummaryFields = {
  woNo: Schema.Int,
  /** Null for a stock job. */
  salesOrderLineId: Schema.NullOr(RowId),
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The order's customer, or the part's customer for a stock job. */
  customerCode: Schema.NullOr(AccountCode),
  customerName: Schema.NullOr(Schema.String),
  partId: RowId,
  partNo: Schema.String,
  specNo: Schema.NullOr(Schema.Int),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  quantity: Schema.Number,
  dueOn: IsoDate,
  status: WorksOrderStatus,
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  completedAt: Schema.NullOr(Schema.Date),
  /** Machine of the first incomplete machine operation. */
  nextMachineCode: Schema.NullOr(Schema.String),
  /** Earliest planned date of an incomplete operation. */
  plannedOn: Schema.NullOr(IsoDate),
  /** Quantity booked to stock (`bookToStock`). */
  bookedToStockQty: Schema.Number,
  /** Material issued to the job, net of returns (all parts). */
  issuedQty: Schema.Number,
  createdAt: Schema.Date,
};

export class WorksOrderSummary extends Schema.Class<WorksOrderSummary>("WorksOrderSummary")(
  WorksOrderSummaryFields,
) {}

export class WorksOrder extends Schema.Class<WorksOrder>("WorksOrder")({
  ...WorksOrderSummaryFields,
  jobNotes: Schema.String,
  specialRequirements: Schema.String,
  operations: Schema.Array(JobOperation),
  bookings: Schema.Array(ProductionBooking),
  materialIssues: Schema.Array(MaterialIssue),
  receipts: Schema.Array(JobReceipt),
  pallets: Schema.Array(WorksOrderPallet),
}) {}

/** One planned operation on the machine schedule. */
export class ScheduledOperation extends Schema.Class<ScheduledOperation>("ScheduledOperation")({
  operationId: RowId,
  woNo: Schema.Int,
  seq: Schema.Int,
  machineCode: Schema.String,
  operationCode: Schema.NullOr(Schema.String),
  plannedOn: IsoDate,
  sequenceOnDay: Schema.NullOr(Schema.Int),
  dateLocked: Schema.Boolean,
  plannedQty: Schema.Number,
  bookedQty: Schema.Number,
  remainingQty: Schema.Number,
  estimatedHours: Schema.Number,
  completedAt: Schema.NullOr(Schema.Date),
  jobStatus: WorksOrderStatus,
  jobDueOn: IsoDate,
  /** Planned after the job's due date. */
  late: Schema.Boolean,
  orderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  description: Schema.String,
}) {}

/** One machine's load on one day. */
export class MachineDayLoad extends Schema.Class<MachineDayLoad>("MachineDayLoad")({
  machineCode: Schema.String,
  day: IsoDate,
  operationCount: NonNegativeInt,
  plannedHours: Schema.Number,
  /** Working hours of the machine that day (0 = closed). */
  capacityHours: Schema.Number,
}) {}

export class MachineSchedule extends Schema.Class<MachineSchedule>("MachineSchedule")({
  from: IsoDate,
  to: IsoDate,
  operations: Schema.Array(ScheduledOperation),
  days: Schema.Array(MachineDayLoad),
}) {}

// ---------------------------------------------------------------------------------------
// Inputs

export const ListWorksOrdersInput = Schema.Struct({
  status: Schema.optionalKey(WorksOrderStatus),
  /** Open and in-progress jobs. */
  outstandingOnly: Schema.optionalKey(Schema.Boolean),
  customerCode: Schema.optionalKey(AccountCode),
  /** Jobs with an incomplete operation on this machine. */
  machineCode: Schema.optionalKey(JobMachineCode),
  dueFrom: Schema.optionalKey(IsoDate),
  dueTo: Schema.optionalKey(IsoDate),
  /** Outstanding job sheets: `false`. */
  jobSheetPrinted: Schema.optionalKey(Schema.Boolean),
  ...Paging,
});
export type ListWorksOrdersInput = typeof ListWorksOrdersInput.Type;

export const CreateStockWorksOrderInput = Schema.Struct({
  /** A finished part; the job copies its spec version's route. */
  partId: RowId,
  quantity: Positive,
  dueOn: IsoDate,
  jobNotes: Schema.optionalKey(Schema.String),
  specialRequirements: Schema.optionalKey(Schema.String),
});
export type CreateStockWorksOrderInput = typeof CreateStockWorksOrderInput.Type;

export const UpdateWorksOrderInput = Schema.Struct({
  woNo: PositiveInt,
  jobNotes: Schema.optionalKey(Schema.String),
  specialRequirements: Schema.optionalKey(Schema.String),
  /** Also the planned quantity of operations not yet complete. */
  quantity: Schema.optionalKey(Positive),
  dueOn: Schema.optionalKey(IsoDate),
});
export type UpdateWorksOrderInput = typeof UpdateWorksOrderInput.Type;

export const AddJobOperationInput = Schema.Struct({
  woNo: PositiveInt,
  /** Unique in the job. */
  seq: PositiveInt,
  machineCode: JobMachineCode,
  /** Machine standards are the defaults. */
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  setupMinutes: Schema.optionalKey(NonNegativeInt),
  runSpeed: Schema.optionalKey(NonNegative),
  operators: Schema.optionalKey(NonNegativeInt),
  plannedOn: Schema.optionalKey(IsoDate),
});
export type AddJobOperationInput = typeof AddJobOperationInput.Type;

export const UpdateJobOperationInput = Schema.Struct({
  operationId: RowId,
  /** Not on an operation with bookings; takes the new machine's standards unless given. */
  machineCode: Schema.optionalKey(JobMachineCode),
  operationCode: Schema.optionalKey(Schema.NullOr(Code)),
  setupMinutes: Schema.optionalKey(NonNegativeInt),
  runSpeed: Schema.optionalKey(NonNegative),
  operators: Schema.optionalKey(NonNegativeInt),
  plannedQty: Schema.optionalKey(NonNegative),
});
export type UpdateJobOperationInput = typeof UpdateJobOperationInput.Type;

export const PlanOperationInput = Schema.Struct({
  operationId: RowId,
  /** Snapped forward to the machine's next working day. */
  plannedOn: IsoDate,
  sequenceOnDay: Schema.optionalKey(Schema.NullOr(NonNegativeInt)),
  /** Lock the date against cascades. */
  lock: Schema.optionalKey(Schema.Boolean),
  /** Move later unlocked machine operations planned before the new date (default true). */
  pushLater: Schema.optionalKey(Schema.Boolean),
});
export type PlanOperationInput = typeof PlanOperationInput.Type;

export const MachineScheduleInput = Schema.Struct({
  /** Omit for every machine. */
  machineCode: Schema.optionalKey(JobMachineCode),
  from: IsoDate,
  /** At most 92 days after `from`. */
  to: IsoDate,
  includeComplete: Schema.optionalKey(Schema.Boolean),
});
export type MachineScheduleInput = typeof MachineScheduleInput.Type;

export const BookingPalletInput = Schema.Struct({
  quantity: Positive,
  palletTypeCode: Schema.optionalKey(Code),
});
export type BookingPalletInput = typeof BookingPalletInput.Type;

export const BookProductionInput = Schema.Struct({
  operationId: RowId,
  goodQty: NonNegative,
  scrapQty: Schema.optionalKey(NonNegative),
  setupHours: Schema.optionalKey(NonNegative),
  runHours: Schema.optionalKey(NonNegative),
  downHours: Schema.optionalKey(NonNegative),
  reasonCode: Schema.optionalKey(Code),
  operatorCode: Schema.optionalKey(Code),
  bookedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retried request with the same key returns the first booking. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookProductionInput = typeof BookProductionInput.Type;

export const BookToStockInput = Schema.Struct({
  woNo: PositiveInt,
  quantity: Positive,
  /** How the quantity is palletised (sum = quantity). Default one pallet. */
  pallets: Schema.optionalKey(Schema.Array(BookingPalletInput)),
  receivedAt: Schema.optionalKey(Schema.Date),
  notes: Schema.optionalKey(Schema.String),
  /** A retried request with the same key returns the first receipt. */
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type BookToStockInput = typeof BookToStockInput.Type;

export const CorrectBookingInput = Schema.Struct({
  bookingId: RowId,
  /** Deltas: negative to reduce. */
  goodQty: Schema.optionalKey(Schema.Number),
  scrapQty: Schema.optionalKey(Schema.Number),
  setupHours: Schema.optionalKey(Schema.Number),
  runHours: Schema.optionalKey(Schema.Number),
  downHours: Schema.optionalKey(Schema.Number),
  notes: Schema.optionalKey(Schema.String),
});
export type CorrectBookingInput = typeof CorrectBookingInput.Type;

export const ListBookingsInput = Schema.Struct({
  machineCode: Schema.optionalKey(JobMachineCode),
  woNo: Schema.optionalKey(PositiveInt),
  operationId: Schema.optionalKey(RowId),
  /** Booking date range, inclusive. */
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  ...Paging,
});
export type ListBookingsInput = typeof ListBookingsInput.Type;

export const IssueMaterialInput = Schema.Struct({
  woNo: PositiveInt,
  palletId: RowId,
  quantity: Positive,
  idempotencyKey: Schema.optionalKey(Schema.NonEmptyString),
});
export type IssueMaterialInput = typeof IssueMaterialInput.Type;

export const ReverseMaterialIssueInput = Schema.Struct({
  issueId: RowId,
  /** Defaults to everything still returnable. */
  quantity: Schema.optionalKey(Positive),
});
export type ReverseMaterialIssueInput = typeof ReverseMaterialIssueInput.Type;

export const CompleteOperationInput = Schema.Struct({
  operationId: RowId,
  /** `false` reopens the operation. Default true. */
  complete: Schema.optionalKey(Schema.Boolean),
});
export type CompleteOperationInput = typeof CompleteOperationInput.Type;

// ---------------------------------------------------------------------------------------
// The group

const WoNoPayload = { woNo: PositiveInt };

export class ProductionRpcs extends RpcGroup.make(
  Rpc.make("listWorksOrders", {
    payload: ListWorksOrdersInput,
    success: Schema.Array(WorksOrderSummary),
  }),
  Rpc.make("getWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: NotFound,
  }),
  Rpc.make("createStockWorksOrder", {
    payload: CreateStockWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  Rpc.make("updateWorksOrder", {
    payload: UpdateWorksOrderInput,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("markJobSheetPrinted", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("addJobOperation", {
    payload: AddJobOperationInput,
    success: JobOperation,
    error: Schema.Union([
      NotFound,
      InvalidState,
      ValidationFailed,
      AlreadyExists,
      UnknownReference,
    ]),
  }),
  Rpc.make("updateJobOperation", {
    payload: UpdateJobOperationInput,
    success: JobOperation,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("deleteJobOperation", {
    payload: { operationId: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("planOperation", {
    payload: PlanOperationInput,
    /** The job's operations after the change. */
    success: Schema.Array(JobOperation),
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("machineSchedule", {
    payload: MachineScheduleInput,
    success: MachineSchedule,
    error: ValidationFailed,
  }),
  Rpc.make("bookProduction", {
    payload: BookProductionInput,
    success: ProductionBooking,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("correctBooking", {
    payload: CorrectBookingInput,
    success: ProductionBooking,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("listBookings", {
    payload: ListBookingsInput,
    success: Schema.Array(ProductionBooking),
  }),
  /** Put finished goods from a job into stock, on pallets allocated to the job. */
  Rpc.make("bookToStock", {
    payload: BookToStockInput,
    success: JobReceipt,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed, UnknownReference]),
  }),
  Rpc.make("issueMaterial", {
    payload: IssueMaterialInput,
    success: MaterialIssue,
    error: Schema.Union([NotFound, InvalidState, InsufficientStock]),
  }),
  Rpc.make("reverseMaterialIssue", {
    payload: ReverseMaterialIssueInput,
    success: MaterialIssue,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("completeOperation", {
    payload: CompleteOperationInput,
    success: JobOperation,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("completeWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("cancelWorksOrder", {
    payload: WoNoPayload,
    success: WorksOrder,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}
