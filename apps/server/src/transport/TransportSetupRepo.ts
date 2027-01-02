import {
  AlreadyExists,
  Driver,
  type SaveDriverPayload,
  type SaveTruckPayload,
  TransportSettings,
  Truck,
  type UpdateTransportSettingsPayload,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { onlyGiven } from "../shared/given.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs } from "../shared/rows.ts";

const readDrivers = rowsAs(Driver);
const readTrucks = rowsAs(Truck);
const readSettings = rowsAs(TransportSettings);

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
export class TransportSetupRepo extends Context.Service<TransportSetupRepo>()(
  "rl-one/transport/TransportSetupRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** `value` for a column, or what `column` has when the save leaves it out. */
      const kept = <A>(value: A | undefined, column: string) =>
        value === undefined ? sql.literal(column) : sql`${value}`;

      const driver = (code: string) =>
        sql`${sql.literal(DRIVER_SELECT)} WHERE code = ${code}`.pipe(
          readDrivers,
          Effect.map((rows) => rows[0]),
        );
      const truck = (code: string) =>
        sql`${sql.literal(TRUCK_SELECT)} WHERE t.code = ${code}`.pipe(
          readTrucks,
          Effect.map((rows) => rows[0]),
        );

      const listDrivers = (includeInactive: boolean) =>
        sql`
          ${sql.literal(DRIVER_SELECT)}
          WHERE ${includeInactive ? sql`true` : sql`active`}
          ORDER BY active DESC, name, code
        `.pipe(readDrivers, Effect.withSpan("listDrivers"));

      const saveDriver = Effect.fn("TransportSetupRepo.saveDriver")(function* (
        input: SaveDriverPayload,
      ) {
        const name = (input.name ?? (yield* driver(input.code))?.name ?? "").trim();
        if (name === "") return yield* invalid("The driver needs a name");
        const email = input.email === undefined ? undefined : (input.email?.toLowerCase() ?? null);
        if (email) {
          const [other] = yield* sql`
            ${sql.literal(DRIVER_SELECT)} WHERE email = ${email} AND code <> ${input.code}
          `.pipe(readDrivers);
          if (other) {
            return yield* invalid(
              `${email} already signs in as driver ${other.code} (${other.name})`,
            );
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
            name = ${kept(input.name && name, "drivers.name")},
            mobile = ${kept(input.mobile?.trim(), "drivers.mobile")},
            email = ${kept(email, "drivers.email")},
            updated_at = now()
        `.pipe(Effect.orDie);
        return (yield* driver(input.code))!;
      });

      const setDriverActive = Effect.fn("TransportSetupRepo.setDriverActive")(function* (
        code: string,
        active: boolean,
      ) {
        const found = yield* driver(code);
        if (!found) return yield* notFound("Driver", code);
        if (!active) {
          const usual = yield* sql`
            ${sql.literal(TRUCK_SELECT)} WHERE t.usual_driver_code = ${code} AND t.active
            ORDER BY t.code
          `.pipe(readTrucks);
          if (usual.length > 0) {
            return yield* invalidState(
              "Driver",
              code,
              `${found.name} is the usual driver of ${usual.map((t) => t.name).join(", ")}: choose another driver for it first`,
            );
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
        `.pipe(readTrucks, Effect.withSpan("listTrucks"));

      const saveTruck = Effect.fn("TransportSetupRepo.saveTruck")(function* (
        input: SaveTruckPayload,
      ) {
        const before = input.create ? undefined : yield* truck(input.code);
        const name = (input.name ?? before?.name ?? "").trim();
        if (name === "") return yield* invalid("The truck needs a name");
        const floorSpots = input.floorSpots ?? before?.floorSpots;
        const maxWeightLb = input.maxWeightLb ?? before?.maxWeightLb;
        if (floorSpots === undefined || maxWeightLb === undefined) {
          return yield* invalid("The truck needs its floor spots and the most it may carry");
        }
        if (input.usualDriverCode) {
          const usual = yield* driver(input.usualDriverCode);
          if (!usual?.active) {
            return yield* invalid(`${input.usualDriverCode} is not an active driver`);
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
            name = ${kept(input.name && name, "trucks.name")},
            floor_spots = ${kept(input.floorSpots, "trucks.floor_spots")},
            max_weight_lb = ${kept(input.maxWeightLb, "trucks.max_weight_lb")},
            usual_driver_code = ${kept(input.usualDriverCode, "trucks.usual_driver_code")},
            notes = ${kept(input.notes?.trim(), "trucks.notes")},
            updated_at = now()
        `.pipe(Effect.orDie);
        const vehicle = onlyGiven({
          registration: input.registration?.trim().toUpperCase(),
          vehicle_type: input.vehicleType?.trim(),
          height_ft: input.heightFt,
          gross_weight_lb: input.grossWeightLb,
          tail_lift: input.tailLift,
          rear_loading: input.rearLoading,
          short_vehicle: input.shortVehicle,
          pallet_length_in: input.palletLengthIn,
          pallet_width_in: input.palletWidthIn,
          pallet_height_in: input.palletHeightIn,
          stack_high: input.stackHigh,
        });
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
        if (rows.length === 0) return yield* notFound("Truck", code);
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
        readSettings,
        Effect.map((rows) => rows[0]!),
        Effect.withSpan("TransportSetupRepo.settings"),
      );

      const updateSettings = Effect.fn("TransportSetupRepo.updateSettings")(function* (
        input: UpdateTransportSettingsPayload,
      ) {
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

      /** One a trip may be given: there, and not retired. */
      const activeTruck = Effect.fn("TransportSetupRepo.activeTruck")(function* (code: string) {
        const found = yield* truck(code);
        if (!found) return yield* notFound("Truck", code);
        if (!found.active) return yield* invalid(`${found.name} is retired`);
        return found;
      });
      const activeDriver = Effect.fn("TransportSetupRepo.activeDriver")(function* (code: string) {
        const found = yield* driver(code);
        if (!found) return yield* notFound("Driver", code);
        if (!found.active) return yield* invalid(`${found.name} is retired`);
      });

      return {
        activeTruck,
        activeDriver,
        listDrivers,
        saveDriver,
        setDriverActive,
        listTrucks,
        saveTruck,
        setTruckActive,
        settings,
        updateSettings,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(TransportSetupRepo, TransportSetupRepo.make);
}
