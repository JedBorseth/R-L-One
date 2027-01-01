import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  InvalidState,
  IsoDate,
  ListPage,
  NotFound,
  PageRequest,
  PrintedAddress,
  RowId,
  ValidationFailed,
  within,
} from "./Common.ts";
import { TimeOfDay, TransportCode } from "./Transport.ts";

/**
 * Collections from suppliers (docs/transport.md, "Collection trips"): OrderlineBOX's
 * Collection Trips (PCKm031) and the collection status on the Collection Schedule (PCKe019).
 *
 * A collection trip is a trip, numbered with the delivery trips (RT-…), on one of our trucks
 * with one of our drivers, planned, out or done like any other. What it carries is purchase
 * order lines to fetch from suppliers rather than despatches to drop.
 */

/** The PO line's collection status, OrderlineBOX's On Order / Ready / Collected / Late. */
export const CollectionStatus = Schema.Literals(["on_order", "ready", "collected", "late"]);
export type CollectionStatus = typeof CollectionStatus.Type;

export const COLLECTION_STATUS_LABELS: Record<CollectionStatus, string> = {
  on_order: "On order",
  ready: "Ready",
  collected: "Collected",
  late: "Late",
};

/** Pallets of one type on a collection trip's line. */
export const TripCollectionPallets = Schema.Struct({
  palletTypeCode: Schema.String,
  /** The pallet type's description. */
  description: Schema.String,
  pallets: Schema.Int,
});
export type TripCollectionPallets = typeof TripCollectionPallets.Type;

/** A purchase order line on a collection trip, in collection order. */
export const TripCollection = Schema.Struct({
  seq: Schema.Int,
  poLineId: RowId,
  poNo: RowId,
  lineNo: RowId,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  /** Where to collect: the PO's supplier address, else the supplier's own. */
  collectFrom: PrintedAddress,
  partNo: Schema.NullOr(Schema.String),
  description: Schema.String,
  /** What the line ordered, and what is still to come (0 once received or closed). */
  quantity: Schema.Number,
  outstandingQty: Schema.Number,
  receivedQty: Schema.Number,
  unitCode: Schema.String,
  dueOn: Schema.NullOr(IsoDate),
  /** The sales order and customer it is bought for, when it is for one. */
  linkedOrderNo: Schema.NullOr(Schema.Int),
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  /**
   * What this trip collects of the line: what it collected once it has, else what was set by
   * hand, else all that is still to collect (the line's quantity less what it has received or
   * other trips have collected, whichever is more), else the whole line.
   */
  tripQty: Schema.Number,
  /** The trip's quantity was set by hand. */
  tripQtySet: Schema.Boolean,
  /** What the trip collected, recorded by the driver or when the trip was done. */
  collectedQty: Schema.NullOr(Schema.Number),
  /**
   * Pallets it takes: the total of its pallet types when it has any, else set by hand, else the
   * trip's quantity over the item's pallet quantity, at least one.
   */
  pallets: Schema.Int,
  palletsSet: Schema.Boolean,
  /** Its pallets by type (OrderlineBOX PCKm031p); empty when none were given. */
  palletTypes: Schema.Array(TripCollectionPallets),
  /** Area, ft²: the trip's quantity times its sheet or blank area; null when unknown. */
  areaFt2: Schema.NullOr(Schema.Number),
  /** Estimated weight of the trip's quantity, lb, pallets included; null when unknown. */
  weightLb: Schema.NullOr(Schema.Number),
  collectionStatus: CollectionStatus,
  /** Other trips this line is on, as RT numbers: those that collected part of it, or the next. */
  otherTripNos: Schema.Array(RowId),
});
export type TripCollection = typeof TripCollection.Type;

export const CollectionTrip = Schema.Struct({
  tripNo: RowId,
  tripDate: IsoDate,
  status: Schema.Literals(["planned", "dispatched", "done"]),
  truckCode: Schema.String,
  truckName: Schema.String,
  floorSpots: Schema.Int,
  stackHigh: Schema.Int,
  driverCode: Schema.NullOr(Schema.String),
  driverName: Schema.NullOr(Schema.String),
  /** When it leaves the plant, HH:MM; null for the trip settings' first departure. */
  departAt: Schema.NullOr(TimeOfDay),
  notes: Schema.String,
  collections: Schema.Array(TripCollection),
  /** Distinct suppliers it calls at. */
  suppliers: Schema.Int,
  pallets: Schema.Int,
  areaFt2: Schema.Number,
  dispatchedAt: Schema.NullOr(Schema.Date),
  doneAt: Schema.NullOr(Schema.Date),
});
export type CollectionTrip = typeof CollectionTrip.Type;

/** OrderlineBOX's trips filter: outstanding (planned or out), complete (done), or all. */
export const CollectionTripListStatus = Schema.Literals([
  "outstanding",
  "planned",
  "dispatched",
  "done",
]);

export const ListCollectionTripsPayload = Schema.Struct({
  from: Schema.optionalKey(IsoDate),
  to: Schema.optionalKey(IsoDate),
  /** Omitted: every status. */
  status: Schema.optionalKey(CollectionTripListStatus),
  truckCode: Schema.optionalKey(TransportCode),
  driverCode: Schema.optionalKey(TransportCode),
});
export type ListCollectionTripsPayload = typeof ListCollectionTripsPayload.Type;

/** At most this many collection trips come back from `listCollectionTrips`, the latest first. */
export const COLLECTION_TRIP_LIST_LIMIT = 300;

export const CreateCollectionTripPayload = Schema.Struct({
  tripDate: IsoDate,
  truckCode: TransportCode,
  /** Defaults to the truck's usual driver; null for none yet. */
  driverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  departAt: Schema.optionalKey(Schema.NullOr(TimeOfDay)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /** PO lines to collect, in order. */
  poLineIds: Schema.optionalKey(Schema.Array(RowId).check(Schema.isMaxLength(200))),
});
export type CreateCollectionTripPayload = typeof CreateCollectionTripPayload.Type;

/** Fields left out stay as they are. Only a planned trip changes. */
export const UpdateCollectionTripPayload = Schema.Struct({
  tripNo: RowId,
  tripDate: Schema.optionalKey(IsoDate),
  truckCode: Schema.optionalKey(TransportCode),
  driverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  departAt: Schema.optionalKey(Schema.NullOr(TimeOfDay)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export type UpdateCollectionTripPayload = typeof UpdateCollectionTripPayload.Type;

const PalletCount = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }));

/**
 * The trip's collections in order, replacing those it had: each a PO line with something left
 * to collect, on no other trip that has yet to collect it (one on another planned trip moves
 * here). A quantity, pallets or pallet types set by hand stay unless given; null goes back to
 * the estimate. Pallet types given set the pallets to their total.
 */
export const SetTripCollectionsPayload = Schema.Struct({
  tripNo: RowId,
  collections: Schema.Array(
    Schema.Struct({
      poLineId: RowId,
      quantity: Schema.optionalKey(
        Schema.NullOr(Schema.Number.check(within("quantity")).check(Schema.isGreaterThan(0))),
      ),
      pallets: Schema.optionalKey(Schema.NullOr(PalletCount)),
      palletTypes: Schema.optionalKey(
        Schema.NullOr(
          Schema.Array(
            Schema.Struct({ palletTypeCode: Schema.String, pallets: PalletCount }),
          ).check(Schema.isMaxLength(12)),
        ),
      ),
    }),
  ).check(Schema.isMaxLength(200)),
});
export type SetTripCollectionsPayload = typeof SetTripCollectionsPayload.Type;

/**
 * Put PO lines on a planned collection trip from the schedule, at its end (OrderlineBOX's
 * PCKm031s), or take them off their planned trip (null). A line moves from another planned
 * trip; one on a trip that has left and not collected it stays there. A line a trip has
 * collected part of goes on another for the rest.
 */
export const PlanCollectionsPayload = Schema.Struct({
  tripNo: Schema.NullOr(RowId),
  poLineIds: Schema.Array(RowId).check(Schema.isMinLength(1), Schema.isMaxLength(200)),
});
export type PlanCollectionsPayload = typeof PlanCollectionsPayload.Type;

/** OrderlineBOX's UpdateStatus: the collection statuses the schedule changed. */
export const SetCollectionStatusesPayload = Schema.Struct({
  changes: Schema.Array(Schema.Struct({ poLineId: RowId, status: CollectionStatus })).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(500),
  ),
});
export type SetCollectionStatusesPayload = typeof SetCollectionStatusesPayload.Type;

export class CollectionTripRpcs extends RpcGroup.make(
  /** Collection trips across days (OrderlineBOX's PCKm031 summary). */
  Rpc.make("listCollectionTrips", {
    payload: ListCollectionTripsPayload,
    success: Schema.Array(CollectionTrip),
  }),
  /** `listCollectionTrips` a page at a time, with no cap. */
  Rpc.make("pageCollectionTrips", {
    payload: { ...ListCollectionTripsPayload.fields, ...PageRequest },
    success: ListPage(CollectionTrip),
  }),
  Rpc.make("getCollectionTrip", {
    payload: { tripNo: RowId },
    success: CollectionTrip,
    error: NotFound,
  }),
  Rpc.make("createCollectionTrip", {
    payload: CreateCollectionTripPayload,
    success: CollectionTrip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("updateCollectionTrip", {
    payload: UpdateCollectionTripPayload,
    success: CollectionTrip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  Rpc.make("setTripCollections", {
    payload: SetTripCollectionsPayload,
    success: CollectionTrip,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * planned → dispatched → done; dispatched back to planned to change it. Done marks its
   * lines collected.
   */
  Rpc.make("setCollectionTripStatus", {
    payload: { tripNo: RowId, status: Schema.Literals(["planned", "dispatched", "done"]) },
    success: CollectionTrip,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** Only a planned trip; its lines can go on another. */
  Rpc.make("deleteCollectionTrip", {
    payload: { tripNo: RowId },
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("planCollections", {
    payload: PlanCollectionsPayload,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** The collection schedule's UpdateStatus. */
  Rpc.make("setCollectionStatuses", {
    payload: SetCollectionStatusesPayload,
    error: NotFound,
  }),
).middleware(Authentication) {}
