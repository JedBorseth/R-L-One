import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { CollectionTrip } from "./CollectionTrip.ts";
import { InvalidState, IsoDate, NotFound, RowId, ValidationFailed, within } from "./Common.ts";
import {
  DeliveryCounts,
  DeliveryOutcome,
  RECEIPT_NOTE_MAX,
  RECEIVER_NAME_MAX,
  SignedOutcome,
} from "./Delivery.ts";
import { PROOF_MAX_BYTES } from "./Despatch.ts";
import { GeoPoint } from "./Geo.ts";
import { Driver, TransportCode } from "./Transport.ts";
import { MoveRestOfTripPayload, Trip, TripNo } from "./Trip.ts";

/**
 * Driver mode: the driver's phone screen (docs/transport.md, "Driver mode"). A driver signs
 * in with their work account; the driver whose email it is sees their own trips for the day,
 * with the customers' addresses and phone numbers but no prices, and records each delivery:
 * who signed, how it went, a signature, a photo and where the phone was, and confirms each
 * collection picked up from a supplier. Despatch staff can open any driver's day, to cover
 * for them.
 *
 * Calls need `deliveries.drive` (the Driver role) or `despatch.edit`; a driver reaches only
 * the trips they drive.
 */

/**
 * One driver's day: the delivery trips they drive on it, each with its stops in order, and
 * the collection trips (PCKm031), each with what to pick up from suppliers in order. Today also
 * has the trips of earlier days still out, first, and those done in the last
 * `DRIVER_CHANGE_MINUTES`.
 */
export const DriverDay = Schema.Struct({
  date: IsoDate,
  /** Null when the signed-in user is not a driver and named none. */
  driver: Schema.NullOr(Driver),
  trips: Schema.Array(Trip),
  collectionTrips: Schema.Array(CollectionTrip),
  /** RL One's clock as it answered, for a phone whose own is wrong. Not in an older answer kept. */
  now: Schema.optionalKey(Schema.Date),
  /** The empty pallet sizes in stock, to count those collected. Missing on a day kept on a phone. */
  palletSizes: Schema.optionalKey(
    Schema.Array(Schema.Struct({ code: Schema.String, description: Schema.String })),
  ),
});
export type DriverDay = typeof DriverDay.Type;

export const GetDriverDayPayload = Schema.Struct({
  /** Defaults to today. */
  date: Schema.optionalKey(IsoDate),
  /** Another driver's day; despatch staff only. Defaults to the signed-in user's own. */
  driverCode: Schema.optionalKey(TransportCode),
});
export type GetDriverDayPayload = typeof GetDriverDayPayload.Type;

/** The largest customer's copy of a delivery receipt, in bytes (1 MB): it is emailed. */
export const CUSTOMER_COPY_MAX_BYTES = 1024 * 1024;

const Receipt = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter((bytes: Uint8Array) =>
    bytes.length > 0 && bytes.length <= PROOF_MAX_BYTES ? undefined : "At most 5 MB",
  ),
);

/**
 * When something was recorded at the door, by the phone's clock, and what that clock said as it
 * was sent. The phone's clock may be wrong, so RL One counts back from its own by the time
 * between the two. Without `sentAt` (an older phone page) it takes the phone's word.
 */
const Captured = {
  capturedAt: Schema.Date,
  sentAt: Schema.optionalKey(Schema.Date),
};

/**
 * A delivery recorded at the door. `receipt` is the proof of delivery the phone draws (a
 * JPEG with the despatch, who signed, the outcome, the signature, the photo and the
 * location); it becomes the despatch's proof unless one was uploaded by hand.
 */
export const RecordDeliveryPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNo: RowId,
  outcome: SignedOutcome,
  /** Who received it, or who refused it; required unless refused. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when the outcome is not "delivered". */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  ...DeliveryCounts,
  location: Schema.NullOr(GeoPoint),
  ...Captured,
  receipt: Receipt,
  /**
   * The customer's copy (a JPEG): the BOL number, when it was delivered, who received it and
   * the signature, without the photo, the location or the driver's note. It is what the
   * customer is emailed (docs/transport.md, "Emailing the proof of delivery"). Optional, as a
   * phone may still hold deliveries queued before it drew one: those are never emailed.
   */
  customerCopy: Schema.optionalKey(
    Schema.Uint8ArrayFromBase64.check(
      Schema.makeFilter((bytes: Uint8Array) =>
        bytes.length > 0 && bytes.length <= CUSTOMER_COPY_MAX_BYTES ? undefined : "At most 1 MB",
      ),
    ),
  ),
  /**
   * The same delivery sent again (the phone retries when it gets signal) is recorded once.
   */
  idempotencyKey: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(100)),
});
export type RecordDeliveryPayload = typeof RecordDeliveryPayload.Type;

/**
 * A stop the driver could not deliver (docs/transport.md, "Not delivered"): the goods come
 * back, and the BOL waits for another trip.
 */
export const RecordNotDeliveredPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNo: RowId,
  /** Why: "Customer closed". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  location: Schema.NullOr(GeoPoint),
  ...Captured,
  /** Sent again by the phone's queue, it is recorded once. */
  idempotencyKey: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(100)),
});
export type RecordNotDeliveredPayload = typeof RecordNotDeliveredPayload.Type;

/**
 * A correction to what was recorded for a BOL (docs/transport.md, "Changing a delivery"). The
 * signature and the time stay; the record as it was is kept in `pastDeliveries`.
 */
export const ChangeDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  outcome: DeliveryOutcome,
  /** Who received it; required unless refused or not delivered. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when anything but all good. */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  /** Why it is being changed, if there is anything to say. */
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX))),
  /** Left out, the counts stay as they were (short lines only while it is still short). */
  ...DeliveryCounts,
});
export type ChangeDeliveryPayload = typeof ChangeDeliveryPayload.Type;

/**
 * What became of a BOL that went on none of our trips: a carrier took it, or the customer
 * picked it up (docs/transport.md, "Recording a delivery from the office").
 */
export const RecordDeliveryWithoutTripPayload = Schema.Struct({
  despatchNo: RowId,
  outcome: DeliveryOutcome,
  /** Who received it; required unless refused or not delivered. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when anything but all good; why, when not delivered. */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  ...DeliveryCounts,
  /** When it was delivered or picked up; not in the future. */
  capturedAt: Schema.Date,
  /**
   * The receipt drawn from a signature on screen (a JPEG), as in driver mode: the BOL's proof
   * of delivery unless one was uploaded by hand. A signed BOL is uploaded as a file instead.
   */
  receipt: Schema.optionalKey(Receipt),
  /** The same record sent again is saved once. */
  idempotencyKey: Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(100)),
});
export type RecordDeliveryWithoutTripPayload = typeof RecordDeliveryWithoutTripPayload.Type;

export class DriverRpcs extends RpcGroup.make(
  Rpc.make("getDriverDay", {
    payload: GetDriverDayPayload,
    success: DriverDay,
    error: NotFound,
  }),
  /**
   * Record a delivery. The first on a planned trip marks it out; the last of its stops marks
   * it done.
   */
  Rpc.make("recordDelivery", {
    payload: RecordDeliveryPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A stop that could not be delivered, with why. It counts as done on its trip, and the BOL is
   * free to go on another. Refused once a delivery is recorded: `changeDelivery` is for that.
   */
  Rpc.make("recordNotDelivered", {
    payload: RecordNotDeliveredPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * The truck can't finish its trip (it broke down): everything on it not delivered goes on another
   * trip, planned already or made here. Each is recorded as not delivered on the first, with why.
   * Gives the trip they go on.
   */
  Rpc.make("moveRestOfTrip", {
    payload: MoveRestOfTripPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * What became of a BOL a carrier took or the customer picked up, from the office. Refused for
   * one on a trip or going on our own truck (its driver records it), and once a delivery is
   * recorded: `changeDelivery` is for that. Nobody outside RL is emailed.
   */
  Rpc.make("recordDeliveryWithoutTrip", {
    payload: RecordDeliveryWithoutTripPayload,
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Correct what was recorded for a BOL. Despatch staff may at any time; a driver only their own
   * record, within `DRIVER_CHANGE_MINUTES` of it arriving. Sending what already stands changes
   * nothing. Nobody is emailed.
   */
  Rpc.make("changeDelivery", {
    payload: ChangeDeliveryPayload,
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A collection picked up at the supplier (or not after all), from the driver's phone. The
   * first on a planned trip marks it out; the last of its collections marks it done. The
   * quantity is what was picked up when it was not all the trip was to collect; the rest can
   * go on another trip.
   */
  Rpc.make("confirmCollection", {
    payload: {
      tripNo: TripNo,
      poLineId: RowId,
      collected: Schema.Boolean,
      quantity: Schema.optionalKey(
        Schema.Number.check(within("quantity")).check(Schema.isGreaterThan(0)),
      ),
    },
    success: CollectionTrip,
    error: Schema.Union([NotFound, ValidationFailed]),
  }),
  /**
   * A quick stop on a delivery trip (docs/transport.md, "Board stops") ticked done, or not
   * done after all, from the driver's phone. Like a delivery, the first puts a planned trip on
   * the road and the last of its stops makes it done.
   */
  Rpc.make("markQuickStopDone", {
    payload: { tripNo: TripNo, pickupId: RowId, done: Schema.Boolean },
    success: Trip,
    error: NotFound,
  }),
  /** The call-ahead tick, from the driver's phone. */
  Rpc.make("markStopCalled", {
    payload: { tripNo: TripNo, despatchNo: RowId, called: Schema.Boolean },
    success: Trip,
    error: NotFound,
  }),
).middleware(Authentication) {}
