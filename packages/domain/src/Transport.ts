import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import { Code, InvalidState, NotFound, StaffEmail, ValidationFailed } from "./Common.ts";
import { GeoPoint } from "./Geo.ts";

/**
 * Transport setup: the drivers, the trucks and how trips are timed (docs/transport.md).
 * OrderlineBOX keeps drivers (code, name, mobile) and vehicles (capacities, default driver)
 * in PCKm025 and PCKm026; RL One's trucks carry what the trip planner needs: floor spots,
 * a maximum weight and the usual driver, as the reference app's trucks do.
 */

/** A driver's or truck's code, e.g. "ZZ1", "TRUCK24". */
export const TransportCode = Code;

/** A time of day, `HH:MM` on the 24-hour clock. */
export const TimeOfDay = Schema.String.check(
  Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
);

export const Driver = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  /** The number the office and customers call. */
  mobile: Schema.String,
  /**
   * The driver's work email: signing in with it opens driver mode on their own trips. Null
   * until the driver has an account.
   */
  email: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
});
export type Driver = typeof Driver.Type;

export const SaveDriverPayload = Schema.Struct({
  code: TransportCode,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  mobile: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  email: Schema.optionalKey(Schema.NullOr(StaffEmail)),
});
export type SaveDriverPayload = typeof SaveDriverPayload.Type;

export const Truck = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  /** Pallet floor spots: one pallet takes one, a 48×96 sheet pallet two. */
  floorSpots: Schema.Int,
  /** The most it may carry, in lb. */
  maxWeightLb: Schema.Number,
  /** New trips on this truck start with this driver. */
  usualDriverCode: Schema.NullOr(Schema.String),
  usualDriverName: Schema.NullOr(Schema.String),
  notes: Schema.String,
  active: Schema.Boolean,
});
export type Truck = typeof Truck.Type;

export const SaveTruckPayload = Schema.Struct({
  code: TransportCode,
  name: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100)),
  floorSpots: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 })),
  maxWeightLb: Schema.Number.check(Schema.isGreaterThan(0)),
  /** An active driver, or null for none. */
  usualDriverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
});
export type SaveTruckPayload = typeof SaveTruckPayload.Type;

/**
 * How trips are timed and where they start. Drive times are straight-line distance times
 * `roadFactor` at `averageKmh`, plus `stopMinutes` at each stop, so every time shown is an
 * estimate; Google Maps gives the real one.
 */
export const TransportSettings = Schema.Struct({
  /** Where trucks leave from and come back to; null until set. */
  plantLocation: Schema.NullOr(GeoPoint),
  /** When the first trip of the day leaves. */
  departAt: TimeOfDay,
  averageKmh: Schema.Number.check(Schema.isBetween({ minimum: 5, maximum: 120 })),
  roadFactor: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  /** Unloading time at each stop. */
  stopMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 240 })),
  /** Back at the plant, loading the next trip. */
  reloadMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 240 })),
});
export type TransportSettings = typeof TransportSettings.Type;

export const ListTransportPayload = Schema.Struct({
  includeInactive: Schema.optionalKey(Schema.Boolean),
});

export class TransportSetupRpcs extends RpcGroup.make(
  Rpc.make("listDrivers", {
    payload: ListTransportPayload,
    success: Schema.Array(Driver),
  }),
  /** Adds the driver, or changes the one with that code. */
  Rpc.make("saveDriver", {
    payload: SaveDriverPayload,
    success: Driver,
    error: ValidationFailed,
  }),
  /** A driver usual on an active truck can't be made inactive. */
  Rpc.make("setDriverActive", {
    payload: { code: TransportCode, active: Schema.Boolean },
    success: Driver,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("listTrucks", {
    payload: ListTransportPayload,
    success: Schema.Array(Truck),
  }),
  /** Adds the truck, or changes the one with that code. */
  Rpc.make("saveTruck", {
    payload: SaveTruckPayload,
    success: Truck,
    error: ValidationFailed,
  }),
  Rpc.make("setTruckActive", {
    payload: { code: TransportCode, active: Schema.Boolean },
    success: Truck,
    error: NotFound,
  }),
  Rpc.make("getTransportSettings", {
    success: TransportSettings,
  }),
  Rpc.make("updateTransportSettings", {
    payload: TransportSettings,
    success: TransportSettings,
  }),
).middleware(Authentication) {}
