import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { CollectionTrip } from "./CollectionTrip.ts";
import { InvalidState, IsoDate, NotFound, RowId, ValidationFailed } from "./Common.ts";
import { DeliveryOutcome } from "./Delivery.ts";
import { PROOF_MAX_BYTES } from "./Despatch.ts";
import { GeoPoint } from "./Geo.ts";
import { Driver, TransportCode } from "./Transport.ts";
import { Trip, TripNo } from "./Trip.ts";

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
 * the collection trips (PCKm031), each with what to pick up from suppliers in order.
 */
export const DriverDay = Schema.Struct({
  date: IsoDate,
  /** Null when the signed-in user is not a driver and named none. */
  driver: Schema.NullOr(Driver),
  trips: Schema.Array(Trip),
  collectionTrips: Schema.Array(CollectionTrip),
});
export type DriverDay = typeof DriverDay.Type;

export const GetDriverDayPayload = Schema.Struct({
  /** Defaults to today. */
  date: Schema.optionalKey(IsoDate),
  /** Another driver's day; despatch staff only. Defaults to the signed-in user's own. */
  driverCode: Schema.optionalKey(TransportCode),
});
export type GetDriverDayPayload = typeof GetDriverDayPayload.Type;

/** The longest receiver's name and note a delivery can have. */
export const RECEIVER_NAME_MAX = 100;
export const RECEIPT_NOTE_MAX = 500;

/** The largest customer's copy of a delivery receipt, in bytes (1 MB): it is emailed. */
export const CUSTOMER_COPY_MAX_BYTES = 1024 * 1024;

/**
 * A delivery recorded at the door. `receipt` is the proof of delivery the phone draws (a
 * JPEG with the despatch, who signed, the outcome, the signature, the photo and the
 * location); it becomes the despatch's proof unless one was uploaded by hand.
 */
export const RecordDeliveryPayload = Schema.Struct({
  tripNo: TripNo,
  despatchNo: RowId,
  outcome: DeliveryOutcome,
  receiverName: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(RECEIVER_NAME_MAX)),
  /** Required when the outcome is not "delivered". */
  note: Schema.String.check(Schema.isMaxLength(RECEIPT_NOTE_MAX)),
  location: Schema.NullOr(GeoPoint),
  capturedAt: Schema.Date,
  receipt: Schema.Uint8ArrayFromBase64.check(
    Schema.makeFilter((bytes: Uint8Array) =>
      bytes.length > 0 && bytes.length <= PROOF_MAX_BYTES ? undefined : "At most 5 MB",
    ),
  ),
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
      quantity: Schema.optionalKey(Schema.Number.check(Schema.isGreaterThan(0))),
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
