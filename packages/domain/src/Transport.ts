import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { Authentication } from "./Auth.ts";
import {
  AlreadyExists,
  atMost,
  Code,
  InvalidState,
  NotFound,
  StaffEmail,
  ValidationFailed,
} from "./Common.ts";
import { GeoPoint } from "./Geo.ts";

/** Transport setup: the drivers, the trucks and how trips are timed (docs/transport.md). */

/** "ZZ1", "TRUCK24". */
export const TransportCode = Code;

/** `HH:MM` on the 24-hour clock. */
export const TimeOfDay = Schema.String.check(
  Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/, { message: "A time like 07:30" }),
);

export const Driver = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  /** The number the office and customers call. */
  mobile: Schema.String,
  /**
   * Signing in with it opens driver mode on their own trips. Null until the driver has an account.
   */
  email: Schema.NullOr(Schema.String),
  active: Schema.Boolean,
});
export type Driver = typeof Driver.Type;

export const SaveDriverPayload = Schema.Struct({
  code: TransportCode,
  /** Adding one: refused (`AlreadyExists`) when the code is taken, by a retired one too. */
  create: Schema.optionalKey(Schema.Boolean),
  /** Adding one needs it; left out of a change, it stays as it is, as the rest do. */
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))),
  mobile: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  email: Schema.optionalKey(Schema.NullOr(StaffEmail)),
});
export type SaveDriverPayload = typeof SaveDriverPayload.Type;

const WeightLb = Schema.Number.check(Schema.isGreaterThan(0), atMost("weight"));
const PalletInches = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }));

export const truckPallets = (truck: { floorSpots: number; stackHigh: number }) =>
  truck.floorSpots * truck.stackHigh;

/** "24 pallet spaces (12 on the floor, 2 high)". */
export const truckRoomText = (truck: { floorSpots: number; stackHigh: number }) => {
  const spaces = truckPallets(truck);
  return `${spaces} pallet ${spaces === 1 ? "space" : "spaces"}${
    truck.stackHigh > 1 ? ` (${truck.floorSpots} on the floor, ${truck.stackHigh} high)` : ""
  }`;
};

export const Truck = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  /** One pallet takes one, a 48×96 sheet pallet two. */
  floorSpots: Schema.Int,
  /** The most it may carry. */
  maxWeightLb: Schema.Number,
  /** New trips on this truck start with this driver. */
  usualDriverCode: Schema.NullOr(Schema.String),
  usualDriverName: Schema.NullOr(Schema.String),
  notes: Schema.String,
  active: Schema.Boolean,
  registration: Schema.String,
  vehicleType: Schema.String,
  /** Null when not recorded. */
  heightFt: Schema.NullOr(Schema.Number),
  /** Null when not recorded. */
  grossWeightLb: Schema.NullOr(Schema.Number),
  tailLift: Schema.Boolean,
  rearLoading: Schema.Boolean,
  /** Short enough for a site that asks for a short vehicle. */
  shortVehicle: Schema.Boolean,
  /** The standard pallet; null when not recorded. */
  palletLengthIn: Schema.NullOr(Schema.Int),
  palletWidthIn: Schema.NullOr(Schema.Int),
  palletHeightIn: Schema.NullOr(Schema.Int),
  /** It takes `floorSpots` × `stackHigh` pallets. */
  stackHigh: Schema.Int,
});
export type Truck = typeof Truck.Type;

export const SaveTruckPayload = Schema.Struct({
  code: TransportCode,
  /** Adding one: refused (`AlreadyExists`) when the code is taken, by a retired one too. */
  create: Schema.optionalKey(Schema.Boolean),
  /** Adding one needs these three; left out of a change, each stays as it is. */
  name: Schema.optionalKey(Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(100))),
  floorSpots: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 60 }))),
  maxWeightLb: Schema.optionalKey(WeightLb),
  /** An active driver, or null for none. */
  usualDriverCode: Schema.optionalKey(Schema.NullOr(TransportCode)),
  notes: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(500))),
  /** Left out, each of these stays as it is (a new truck takes none, false or 1). */
  registration: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(20))),
  vehicleType: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(40))),
  heightFt: Schema.optionalKey(
    Schema.NullOr(Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 20 }))),
  ),
  grossWeightLb: Schema.optionalKey(Schema.NullOr(WeightLb)),
  tailLift: Schema.optionalKey(Schema.Boolean),
  rearLoading: Schema.optionalKey(Schema.Boolean),
  shortVehicle: Schema.optionalKey(Schema.Boolean),
  palletLengthIn: Schema.optionalKey(Schema.NullOr(PalletInches)),
  palletWidthIn: Schema.optionalKey(Schema.NullOr(PalletInches)),
  palletHeightIn: Schema.optionalKey(Schema.NullOr(PalletInches)),
  stackHigh: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 4 }))),
});
export type SaveTruckPayload = typeof SaveTruckPayload.Type;

/**
 * Drive times are straight-line distance times `roadFactor` at `averageKmh`, plus `stopMinutes` at
 * each stop, so every time shown is an estimate.
 */
export const TransportSettings = Schema.Struct({
  /** Null until set. */
  plantLocation: Schema.NullOr(GeoPoint),
  /** When the first trip of the day leaves. */
  departAt: TimeOfDay,
  averageKmh: Schema.Number.check(Schema.isBetween({ minimum: 5, maximum: 120 })),
  roadFactor: Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  /** Unloading time at each stop. */
  stopMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 240 })),
  /** Back at the plant, loading the next trip. */
  reloadMinutes: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 240 })),
  /** A trip that runs past it is warned of, not refused. */
  dayEndsAt: TimeOfDay,
});
export type TransportSettings = typeof TransportSettings.Type;

/** One left out keeps what is saved. */
export const UpdateTransportSettingsPayload = TransportSettings.mapFields(
  Struct.map(Schema.optionalKey),
);
export type UpdateTransportSettingsPayload = typeof UpdateTransportSettingsPayload.Type;

export const ListTransportPayload = Schema.Struct({
  includeInactive: Schema.optionalKey(Schema.Boolean),
});

export class TransportSetupRpcs extends RpcGroup.make(
  Rpc.make("listDrivers", {
    payload: ListTransportPayload,
    success: Schema.Array(Driver),
  }),
  /** Adds the driver, or, without `create`, changes the one with that code. */
  Rpc.make("saveDriver", {
    payload: SaveDriverPayload,
    success: Driver,
    error: Schema.Union([AlreadyExists, ValidationFailed]),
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
  /** Adds the truck, or, without `create`, changes the one with that code. */
  Rpc.make("saveTruck", {
    payload: SaveTruckPayload,
    success: Truck,
    error: Schema.Union([AlreadyExists, ValidationFailed]),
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
    payload: UpdateTransportSettingsPayload,
    success: TransportSettings,
  }),
).middleware(Authentication) {}
