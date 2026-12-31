import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  FollowFilters,
  IsoDate,
  ListPage,
  PageRequest,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import { DeliveryMethod } from "./Delivery.ts";
import { PostCodeColour } from "./Freight.ts";
import { ItemNo } from "./ItemNumber.ts";
import { JobBoardState } from "./JobBoard.ts";
import { TripStatus } from "./Trip.ts";

/**
 * The delivery schedule: open order lines due between two dates, with the stock that covers
 * them, where the job is and the trip each is planned on (OrderlineBOX's Delivery Schedule,
 * PCKe014), and the same lines over ten working days, a table a day (Delivery Schedule By
 * Day, PCKe016). What a line in instalments has left to call off is on neither: it has no
 * date yet. docs/transport.md, "Delivery schedule".
 */

export const ScheduleRow = Schema.Struct({
  salesOrderLineId: RowId,
  orderNo: RowId,
  lineNo: RowId,
  /** The call-off instalment the row is for; null for a line without a schedule. */
  callOffSeq: Schema.NullOr(Schema.Int),
  /** The instalment's date, else the line's. */
  dueOn: IsoDate,
  customerCode: Schema.String,
  customerName: Schema.String,
  /** How the customer's goods usually go. */
  deliveryMethod: DeliveryMethod,
  /** The delivery address's name, else the account's. */
  deliverToName: Schema.String,
  /** "" for staff without `contacts.view`. */
  city: Schema.String,
  postcode: Schema.String,
  /**
   * The delivery address's zone, else the zone its post code maps to (PCKm020), else the
   * account's.
   */
  zoneCode: Schema.NullOr(Schema.String),
  /** The colour its post code highlights the row in (PCKm020); null when none is set. */
  postcodeColour: Schema.NullOr(PostCodeColour),
  customerPo: Schema.String,
  /** What the customer calls the item (the spec's customer reference); "" when it has none. */
  customerRef: Schema.String,
  partId: RowId,
  partNo: Schema.String,
  /** The item (spec) and version the line's part is made to; null for a part with no spec. */
  specNo: Schema.NullOr(ItemNo),
  versionNo: Schema.NullOr(Schema.Int),
  description: Schema.String,
  /** Still to deliver on this row. */
  quantity: Schema.Number,
  /** Pallets it should take: the quantity over the spec's pallet quantity, at least one. */
  pallets: Schema.Int,
  /** Estimated gross weight in lb, pallets included; null when the item's board has no weight. */
  weightLb: Schema.NullOr(Schema.Number),
  /** On open pallets of the line's job. */
  allocatedStock: Schema.Number,
  /**
   * On open pallets of the part held for no job, less what the part's orders due before this one
   * need of it.
   */
  freeStock: Schema.Number,
  /** The job's stock and the free stock cover the line's whole outstanding quantity. */
  covered: Schema.Boolean,
  worksOrderNo: Schema.NullOr(RowId),
  jobStatus: Schema.NullOr(Schema.String),
  /** Where the job is: the machine of its latest operation with goods booked; null before. */
  lastMachine: Schema.NullOr(Schema.String),
  /** Where the job's board is; null without a job. */
  board: Schema.NullOr(JobBoardState),
  /**
   * Late: due before today and not delivered, or not covered by stock with the job's last
   * operation planned after the due date.
   */
  late: Schema.Boolean,
  /** The order line is rush. */
  rush: Schema.optionalKey(Schema.Boolean),
  tripNo: Schema.NullOr(Schema.Int),
  tripDate: Schema.NullOr(IsoDate),
  tripStatus: Schema.NullOr(TripStatus),
});
export type ScheduleRow = typeof ScheduleRow.Type;

export const SchedulePlanned = Schema.Literals(["planned", "unplanned"]);
export type SchedulePlanned = typeof SchedulePlanned.Type;

export const ScheduleStock = Schema.Literals(["sufficient", "insufficient"]);
export type ScheduleStock = typeof ScheduleStock.Type;

export const ScheduleSort = Schema.Literals(["due", "customer", "zone", "trip"]);
export type ScheduleSort = typeof ScheduleSort.Type;

/** A schedule covers at most this many days. */
export const SCHEDULE_MAX_DAYS = 92;
/** At most this many rows come back. */
export const SCHEDULE_LIMIT = 1000;

export const DeliverySchedulePayload = Schema.Struct({
  /** Due dates, inclusive. */
  from: IsoDate,
  to: IsoDate,
  /** Also what was due before `from` and today and hasn't shipped, however long ago. */
  overdue: Schema.optionalKey(Schema.Boolean),
  /** On a trip or not; omitted, both. */
  planned: Schema.optionalKey(SchedulePlanned),
  /** Covered by stock or not; omitted, both. */
  stock: Schema.optionalKey(ScheduleStock),
  /** Default `due`. */
  sortBy: Schema.optionalKey(ScheduleSort),
  ...FollowFilters,
});
export type DeliverySchedulePayload = typeof DeliverySchedulePayload.Type;

export const ScheduleDay = Schema.Struct({
  date: IsoDate,
  /** Not the day's own: what was due before it and today and hasn't shipped. */
  overdue: Schema.optionalKey(Schema.Boolean),
  rows: Schema.Array(ScheduleRow),
});
export type ScheduleDay = typeof ScheduleDay.Type;

/** How many working days the by-day schedule shows. */
export const SCHEDULE_WORKING_DAYS = 10;

export class DeliveryScheduleRpcs extends RpcGroup.make(
  Rpc.make("deliverySchedule", {
    payload: DeliverySchedulePayload,
    success: Schema.Array(ScheduleRow),
    error: ValidationFailed,
  }),
  /** `deliverySchedule` a page at a time, with no cap. */
  Rpc.make("pageDeliverySchedule", {
    payload: { ...DeliverySchedulePayload.fields, ...PageRequest },
    success: ListPage(ScheduleRow),
    error: ValidationFailed,
  }),
  /**
   * Ten of the plant's working days from `from`, a table a day. A line due on a day the plant
   * is shut shows on the working day before it. With `overdue`, lines due earlier and not
   * shipped come first, as a day of their own, when there are any.
   */
  Rpc.make("deliveryScheduleByDay", {
    payload: { from: IsoDate, overdue: Schema.optionalKey(Schema.Boolean), ...FollowFilters },
    success: Schema.Array(ScheduleDay),
  }),
).middleware(Authentication) {}
