import {
  AlreadyExists,
  Driver,
  InvalidState,
  NotFound,
  type SaveDriverPayload,
  type SaveTruckPayload,
  TransportSettings,
  Truck,
  type UpdateTransportSettingsPayload,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const decodeDrivers = Schema.decodeUnknownEffect(Schema.Array(Driver));
const decodeTrucks = Schema.decodeUnknownEffect(Schema.Array(Truck));
const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(TransportSettings));

const DRIVER_SELECT = `SELECT code, name, mobile, email, active FROM drivers`;
const TRUCK_SELECT = `
  SELECT t.code, t.name, t.floor_spots AS "floorSpots", t.max_weight_lb::float8 AS "maxWeightLb",
         t.usual_driver_code AS "usualDriverCode", d.name AS "usualDriverName", t.notes, t.active,
         t.registration, t.vehicle_type AS "vehicleType", t.height_ft::float8 AS "heightFt",
         t.gross_weight_lb::float8 AS "grossWeightLb", t.tail_lift AS "tailLift",
         t.rear_loading AS "rearLoading", t.short_vehicle AS "shortVehicle",
         t.pallet_length_in AS "palletLengthIn", t.pallet_width_in AS "palletWidthIn",
         t.pallet_height_in AS "palletHeightIn", t.stack_high AS "stackHigh"
  FROM trucks t LEFT JOIN drivers d ON d.code = t.usual_driver_code`;

/** Drivers, trucks and trip timings (docs/transport.md). */
export class TransportSetupRepo extends Context.Service<
  TransportSetupRepo,
  {
    readonly listDrivers: (includeInactive: boolean) => Effect.Effect<ReadonlyArray<Driver>>;
    readonly saveDriver: (
      input: SaveDriverPayload,
    ) => Effect.Effect<Driver, AlreadyExists | ValidationFailed>;
    readonly setDriverActive: (
      code: string,
      active: boolean,
    ) => Effect.Effect<Driver, NotFound | InvalidState>;
    readonly listTrucks: (includeInactive: boolean) => Effect.Effect<ReadonlyArray<Truck>>;
    readonly saveTruck: (
      input: SaveTruckPayload,
    ) => Effect.Effect<Truck, AlreadyExists | ValidationFailed>;
    readonly setTruckActive: (code: string, active: boolean) => Effect.Effect<Truck, NotFound>;
    readonly settings: Effect.Effect<TransportSettings>;
    readonly updateSettings: (
      input: UpdateTransportSettingsPayload,
    ) => Effect.Effect<TransportSettings>;
  }
>()("rl-one/transport/TransportSetupRepo") {
  static readonly layer = Layer.effect(
    TransportSetupRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const driver = (code: string) =>
        sql`${sql.literal(DRIVER_SELECT)} WHERE code = ${code}`.pipe(
          Effect.flatMap(decodeDrivers),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );
      const truck = (code: string) =>
        sql`${sql.literal(TRUCK_SELECT)} WHERE t.code = ${code}`.pipe(
          Effect.flatMap(decodeTrucks),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      const listDrivers = (includeInactive: boolean) =>
        sql`
          ${sql.literal(DRIVER_SELECT)}
          WHERE ${includeInactive ? sql`true` : sql`active`}
          ORDER BY active DESC, name, code
        `.pipe(Effect.flatMap(decodeDrivers), Effect.orDie, Effect.withSpan("listDrivers"));

      const saveDriver = Effect.fn("TransportSetupRepo.saveDriver")(function* (
        input: SaveDriverPayload,
      ) {
        const name = (input.name ?? (yield* driver(input.code))?.name ?? "").trim();
        if (name === "") return yield* new ValidationFailed({ message: "The driver needs a name" });
        const email = input.email === undefined ? undefined : (input.email?.toLowerCase() ?? null);
        if (email) {
          const [other] = yield* sql`
            SELECT code, name, mobile, email, active FROM drivers
            WHERE email = ${email} AND code <> ${input.code}
          `.pipe(Effect.flatMap(decodeDrivers), Effect.orDie);
          if (other) {
            return yield* new ValidationFailed({
              message: `${email} already signs in as driver ${other.code} (${other.name})`,
            });
          }
        }
        if (input.create) {
          const added = yield* sql`
            INSERT INTO drivers (code, name) VALUES (${input.code}, ${name})
            ON CONFLICT (code) DO NOTHING RETURNING code
          `.pipe(Effect.orDie);
          if (added.length === 0) {
            return yield* new AlreadyExists({ entity: "Driver", key: input.code });
          }
        }
        yield* sql`
          INSERT INTO drivers (code, name, mobile, email)
          VALUES (${input.code}, ${name}, ${input.mobile?.trim() ?? ""}, ${email ?? null})
          ON CONFLICT (code) DO UPDATE SET
            name = CASE WHEN ${input.name === undefined} THEN drivers.name
                        ELSE excluded.name END,
            mobile = CASE WHEN ${input.mobile === undefined} THEN drivers.mobile
                          ELSE excluded.mobile END,
            email = CASE WHEN ${email === undefined} THEN drivers.email ELSE excluded.email END,
            updated_at = now()
        `.pipe(Effect.orDie);
        return (yield* driver(input.code))!;
      });

      const setDriverActive = Effect.fn("TransportSetupRepo.setDriverActive")(function* (
        code: string,
        active: boolean,
      ) {
        const found = yield* driver(code);
        if (!found) return yield* new NotFound({ entity: "Driver", key: code });
        if (!active) {
          const usual = yield* sql`
            ${sql.literal(TRUCK_SELECT)} WHERE t.usual_driver_code = ${code} AND t.active
            ORDER BY t.code
          `.pipe(Effect.flatMap(decodeTrucks), Effect.orDie);
          if (usual.length > 0) {
            return yield* new InvalidState({
              entity: "Driver",
              key: code,
              message: `${found.name} is the usual driver of ${usual.map((t) => t.name).join(", ")}: choose another driver for it first`,
            });
          }
        }
        yield* sql`UPDATE drivers SET active = ${active}, updated_at = now() WHERE code = ${code}`.pipe(
          Effect.orDie,
        );
        return (yield* driver(code))!;
      });

      const listTrucks = (includeInactive: boolean) =>
        sql`
          ${sql.literal(TRUCK_SELECT)}
          WHERE ${includeInactive ? sql`true` : sql`t.active`}
          ORDER BY t.active DESC, t.name, t.code
        `.pipe(Effect.flatMap(decodeTrucks), Effect.orDie, Effect.withSpan("listTrucks"));

      const saveTruck = Effect.fn("TransportSetupRepo.saveTruck")(function* (
        input: SaveTruckPayload,
      ) {
        const before = input.create ? undefined : yield* truck(input.code);
        const name = (input.name ?? before?.name ?? "").trim();
        if (name === "") return yield* new ValidationFailed({ message: "The truck needs a name" });
        const floorSpots = input.floorSpots ?? before?.floorSpots;
        const maxWeightLb = input.maxWeightLb ?? before?.maxWeightLb;
        if (floorSpots === undefined || maxWeightLb === undefined) {
          return yield* new ValidationFailed({
            message: "The truck needs its floor spots and the most it may carry",
          });
        }
        if (input.usualDriverCode) {
          const usual = yield* driver(input.usualDriverCode);
          if (!usual?.active) {
            return yield* new ValidationFailed({
              message: `${input.usualDriverCode} is not an active driver`,
            });
          }
        }
        if (input.create) {
          const added = yield* sql`
            INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
            VALUES (${input.code}, ${name}, ${floorSpots}, ${maxWeightLb})
            ON CONFLICT (code) DO NOTHING RETURNING code
          `.pipe(Effect.orDie);
          if (added.length === 0) {
            return yield* new AlreadyExists({ entity: "Truck", key: input.code });
          }
        }
        yield* sql`
          INSERT INTO trucks (code, name, floor_spots, max_weight_lb, usual_driver_code, notes)
          VALUES (${input.code}, ${name}, ${floorSpots}, ${maxWeightLb},
                  ${input.usualDriverCode ?? null}, ${input.notes?.trim() ?? ""})
          ON CONFLICT (code) DO UPDATE SET
            name = CASE WHEN ${input.name === undefined} THEN trucks.name
                        ELSE excluded.name END,
            floor_spots = CASE WHEN ${input.floorSpots === undefined} THEN trucks.floor_spots
                               ELSE excluded.floor_spots END,
            max_weight_lb = CASE WHEN ${input.maxWeightLb === undefined} THEN trucks.max_weight_lb
                                 ELSE excluded.max_weight_lb END,
            usual_driver_code = CASE WHEN ${input.usualDriverCode === undefined}
                                     THEN trucks.usual_driver_code
                                     ELSE excluded.usual_driver_code END,
            notes = CASE WHEN ${input.notes === undefined} THEN trucks.notes
                         ELSE excluded.notes END,
            updated_at = now()
        `.pipe(Effect.orDie);
        // The vehicle's details: only those given change.
        const vehicle = {
          ...(input.registration === undefined
            ? {}
            : { registration: input.registration.trim().toUpperCase() }),
          ...(input.vehicleType === undefined ? {} : { vehicle_type: input.vehicleType.trim() }),
          ...(input.heightFt === undefined ? {} : { height_ft: input.heightFt }),
          ...(input.grossWeightLb === undefined ? {} : { gross_weight_lb: input.grossWeightLb }),
          ...(input.tailLift === undefined ? {} : { tail_lift: input.tailLift }),
          ...(input.rearLoading === undefined ? {} : { rear_loading: input.rearLoading }),
          ...(input.shortVehicle === undefined ? {} : { short_vehicle: input.shortVehicle }),
          ...(input.palletLengthIn === undefined ? {} : { pallet_length_in: input.palletLengthIn }),
          ...(input.palletWidthIn === undefined ? {} : { pallet_width_in: input.palletWidthIn }),
          ...(input.palletHeightIn === undefined ? {} : { pallet_height_in: input.palletHeightIn }),
          ...(input.stackHigh === undefined ? {} : { stack_high: input.stackHigh }),
        };
        if (Object.keys(vehicle).length > 0) {
          yield* sql`UPDATE trucks SET ${sql.update(vehicle)} WHERE code = ${input.code}`.pipe(
            Effect.orDie,
          );
        }
        return (yield* truck(input.code))!;
      });

      const setTruckActive = Effect.fn("TransportSetupRepo.setTruckActive")(function* (
        code: string,
        active: boolean,
      ) {
        const rows = yield* sql`
          UPDATE trucks SET active = ${active}, updated_at = now() WHERE code = ${code}
          RETURNING code
        `.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "Truck", key: code });
        return (yield* truck(code))!;
      });

      const settings = sql`
        SELECT CASE WHEN plant_lat IS NULL THEN NULL
                    ELSE json_build_object('lat', plant_lat::float8, 'lng', plant_lng::float8)
               END AS "plantLocation",
               depart_at AS "departAt", average_kmh::float8 AS "averageKmh",
               road_factor::float8 AS "roadFactor", stop_minutes AS "stopMinutes",
               reload_minutes AS "reloadMinutes", day_ends_at AS "dayEndsAt"
        FROM transport_settings
      `.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map((rows) => rows[0]!),
        Effect.orDie,
        Effect.withSpan("TransportSetupRepo.settings"),
      );

      const updateSettings = Effect.fn("TransportSetupRepo.updateSettings")(function* (
        input: UpdateTransportSettingsPayload,
      ) {
        const kept = <A>(value: A | undefined, column: string) =>
          value === undefined ? sql.literal(column) : sql`${value}`;
        const plant = input.plantLocation;
        yield* sql`
          UPDATE transport_settings
          SET plant_lat = ${kept(plant === null ? null : plant?.lat, "plant_lat")},
              plant_lng = ${kept(plant === null ? null : plant?.lng, "plant_lng")},
              depart_at = ${kept(input.departAt, "depart_at")},
              average_kmh = ${kept(input.averageKmh, "average_kmh")},
              road_factor = ${kept(input.roadFactor, "road_factor")},
              stop_minutes = ${kept(input.stopMinutes, "stop_minutes")},
              reload_minutes = ${kept(input.reloadMinutes, "reload_minutes")},
              day_ends_at = ${kept(input.dayEndsAt, "day_ends_at")}, updated_at = now()
        `.pipe(Effect.orDie);
        return yield* settings;
      });

      return TransportSetupRepo.of({
        listDrivers,
        saveDriver,
        setDriverActive,
        listTrucks,
        saveTruck,
        setTruckActive,
        settings,
        updateSettings,
      });
    }),
  );
}
