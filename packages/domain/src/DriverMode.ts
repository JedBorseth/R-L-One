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
 * Driver mode: the driver's phone screen (docs/transport.md, "Driver mode"). The driver whose email
 * the signed-in user has sees their own trips for the day, with addresses and phone numbers but no
 * prices. Calls need `deliveries.drive` (the Driver role) or `despatch.edit`, which may open any
 * driver's day.
 */

/**
 * The delivery and collection trips they drive on it, each in order. Today also has the trips of
 * earlier days not finished, and those done in the last `DRIVER_CHANGE_MINUTES`.
 */
export const DriverDay = Schema.Struct({
  date: IsoDate,
  /** Null when the signed-in user is not a driver and named none. */
  driver: Schema.NullOr(Driver),
  trips: Schema.Array(Trip),
  collectionTrips: Schema.Array(CollectionTrip),
  /** RL One's clock as it answered, for a phone whose own is wrong. Not in an older answer kept. */
  now: Schema.optionalKey(Schema.Date),
  /** In stock, to count those collected. Missing on a day kept on a phone. */
  palletSizes: Schema.optionalKey(
    Schema.Array(Schema.Struct({ code: Schema.String, description: Schema.String })),
  ),
});
export type DriverDay = typeof DriverDay.Type;

export const GetDriverDayPayload = Schema.Struct({
  date: Schema.optionalKey(IsoDate),
  /** Despatch staff only. Defaults to the signed-in user's own. */
  driverCode: Schema.optionalKey(TransportCode),
});
export type GetDriverDayPayload = typeof GetDriverDayPayload.Type;

/** 1 MB: it is emailed. */
export const CUSTOMER_COPY_MAX_BYTES = 1024 * 1024;

const imageUpTo = (maxBytes: number, tooBig: string) =>
  Schema.Uint8ArrayFromBase64.check(
    Schema.makeFilter((bytes: Uint8Array) =>
      bytes.length > 0 && bytes.length <= maxBytes ? undefined : tooBig,
    ),
  );
const Receipt = imageUpTo(PROOF_MAX_BYTES, "At most 5 MB");

/** What the phone's queue sends again with the same key is recorded once. */
const IdempotencyKey = Schema.String.check(Schema.isMinLength(8), Schema.isMaxLength(100));

/**
 * When something was recorded, and sent, by the phone's clock. That clock may be wrong, so RL One
 * counts back from its own by the time between the two. Without `sentAt` (an older phone page) it
 * takes the phone's word.
 */
const Captured = {
  capturedAt: Schema.Date,
  sentAt: Schema.optionalKey(Schema.Date),
};

/**
 * `receipt` is the proof of delivery the phone draws (a JPEG); it becomes the despatch's proof
 * unless one was uploaded by hand.
 */
export const RecordDeliveryPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNo: RowId,
  outcome: SignedOutcome,
  /** Or who refused it; required unless refused. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when the outcome is not "delivered". */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  ...DeliveryCounts,
  location: Schema.NullOr(GeoPoint),
  ...Captured,
  receipt: Receipt,
  /**
   * The customer's copy (a JPEG), without the photo, the location or the driver's note: what the
   * customer is emailed (docs/transport.md, "Emailing the proof of delivery"). Missing from
   * deliveries a phone queued before it drew one: those are never emailed.
   */
  customerCopy: Schema.optionalKey(imageUpTo(CUSTOMER_COPY_MAX_BYTES, "At most 1 MB")),
  idempotencyKey: IdempotencyKey,
});
export type RecordDeliveryPayload = typeof RecordDeliveryPayload.Type;

/** The goods come back, and the BOL waits for another trip (docs/transport.md, "Not delivered"). */
export const RecordNotDeliveredPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNo: RowId,
  /** "Customer closed". */
  reason: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  location: Schema.NullOr(GeoPoint),
  ...Captured,
  idempotencyKey: IdempotencyKey,
});
export type RecordNotDeliveredPayload = typeof RecordNotDeliveredPayload.Type;

/**
 * A correction (docs/transport.md, "Changing a delivery"). The signature and the time stay; the
 * record as it was is kept in `pastDeliveries`.
 */
export const ChangeDeliveryPayload = Schema.Struct({
  despatchNo: RowId,
  outcome: DeliveryOutcome,
  /** Required unless refused or not delivered. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when anything but all good. */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  reason: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX))),
  /** Left out, the counts stay as they were (short lines only while it is still short). */
  ...DeliveryCounts,
});
export type ChangeDeliveryPayload = typeof ChangeDeliveryPayload.Type;

/**
 * What became of a BOL a carrier took or the customer picked up (docs/transport.md, "Recording a
 * delivery from the office").
 */
export const RecordDeliveryWithoutTripPayload = Schema.Struct({
  despatchNo: RowId,
  outcome: DeliveryOutcome,
  /** Required unless refused or not delivered. */
  receiverName: Schema.String.check(Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when anything but all good. */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  ...DeliveryCounts,
  /** Not in the future. */
  capturedAt: Schema.Date,
  /**
   * Drawn from a signature on screen (a JPEG): the BOL's proof of delivery unless one was uploaded
   * by hand. A signed BOL is uploaded as a file instead.
   */
  receipt: Schema.optionalKey(Receipt),
  idempotencyKey: IdempotencyKey,
});
export type RecordDeliveryWithoutTripPayload = typeof RecordDeliveryWithoutTripPayload.Type;

export class DriverRpcs extends RpcGroup.make(
  Rpc.make("getDriverDay", {
    payload: GetDriverDayPayload,
    success: DriverDay,
    error: NotFound,
  }),
  /** The first on a planned trip marks it out; the last of its stops marks it done. */
  Rpc.make("recordDelivery", {
    payload: RecordDeliveryPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * It counts as done on its trip, and the BOL is free to go on another. Refused once a delivery is
   * recorded: `changeDelivery` is for that.
   */
  Rpc.make("recordNotDelivered", {
    payload: RecordNotDeliveredPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /** The truck can't finish its trip (it broke down). Answers the trip the rest goes on. */
  Rpc.make("moveRestOfTrip", {
    payload: MoveRestOfTripPayload,
    success: Trip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * From the office. Refused for a BOL on a trip or going on our own truck (its driver records it),
   * and once a delivery is recorded. Nobody outside RL is emailed.
   */
  Rpc.make("recordDeliveryWithoutTrip", {
    payload: RecordDeliveryWithoutTripPayload,
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Despatch staff may at any time; a driver only their own record, within `DRIVER_CHANGE_MINUTES`
   * of it arriving. Sending what already stands changes nothing. Nobody is emailed.
   */
  Rpc.make("changeDelivery", {
    payload: ChangeDeliveryPayload,
    success: Schema.Void,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * A collection picked up at the supplier (or not after all). The first on a planned trip marks it
   * out; the last of its collections marks it done. `quantity` is what was picked up when not all
   * the trip was to collect; the rest can go on another trip.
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
   * A quick stop (docs/transport.md, "Board stops") ticked done, or not done after all. Like a
   * delivery, the first puts a planned trip on the road and the last makes it done.
   */
  Rpc.make("markQuickStopDone", {
    payload: { tripNo: TripNo, pickupId: RowId, done: Schema.Boolean },
    success: Trip,
    error: NotFound,
  }),
  Rpc.make("markStopCalled", {
    payload: { tripNo: TripNo, despatchNo: RowId, called: Schema.Boolean },
    success: Trip,
    error: NotFound,
  }),
).middleware(Authentication) {}
