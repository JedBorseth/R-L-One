import {
  type DashboardId,
  DashboardLayout,
  ListPageSize,
  NotFound,
  type SetStaffPreferencesInput,
  StaffPreferences,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

const PreferenceRow = Schema.Struct({
  defaultLocationCode: Schema.NullOr(Schema.String),
  repCode: Schema.NullOr(Schema.String),
  orderDesk: Schema.Boolean,
  printImmediately: Schema.Boolean,
  listPageSize: Schema.NullOr(ListPageSize),
  accessFrom: Schema.NullOr(Schema.String),
  accessUntil: Schema.NullOr(Schema.String),
  dashboards: Schema.Unknown,
  compactView: Schema.Boolean,
});
/** Stored layouts, skipping any that no longer decode (a dashboard since renamed). */
const layoutsOf = (value: unknown): ReadonlyArray<DashboardLayout> =>
  Array.isArray(value) ? value.filter(Schema.is(DashboardLayout)) : [];
const decodeRows = Schema.decodeUnknownEffect(Schema.Array(PreferenceRow));

const DEFAULTS = new StaffPreferences({
  defaultLocationCode: null,
  repCode: null,
  orderDesk: false,
  printImmediately: false,
  listPageSize: null,
  accessHours: null,
  dashboards: [],
  compactView: true,
});

/**
 * Per-user preferences and access hours (`staff_preferences`, OrderlineBOX `UTLm001`). The
 * website's `/rpc` proxy reads the access hours on every call (`apps/web/src/server/access.ts`).
 */
export class PreferencesRepo extends Context.Service<
  PreferencesRepo,
  {
    /** The user's preferences, or the defaults; NotFound when there is no such user. */
    readonly get: (userId: string) => Effect.Effect<StaffPreferences, NotFound>;
    /** The signed-in user's own: the defaults when none are kept. */
    readonly mine: (userId: string) => Effect.Effect<StaffPreferences>;
    readonly set: (
      actorId: string,
      input: SetStaffPreferencesInput,
    ) => Effect.Effect<StaffPreferences, NotFound | UnknownReference | ValidationFailed>;
    /**
     * Sets the panels of one of the user's own dashboards, in order (duplicates dropped);
     * null forgets it, so it shows the role's default.
     */
    readonly setDashboard: (
      userId: string,
      dashboard: DashboardId,
      panels: ReadonlyArray<string> | null,
    ) => Effect.Effect<StaffPreferences>;
    /** Turns compact view on or off for the user. */
    readonly setCompactView: (userId: string, compact: boolean) => Effect.Effect<StaffPreferences>;
  }
>()("rl-one/PreferencesRepo") {
  static readonly layer = Layer.effect(
    PreferencesRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const read = (userId: string) =>
        sql`
          SELECT default_location_code AS "defaultLocationCode",
                 rep_code AS "repCode", order_desk AS "orderDesk",
                 print_immediately AS "printImmediately",
                 list_page_size AS "listPageSize",
                 to_char(access_from, 'HH24:MI') AS "accessFrom",
                 to_char(access_until, 'HH24:MI') AS "accessUntil",
                 dashboards, compact_view AS "compactView"
          FROM staff_preferences WHERE user_id = ${userId}
        `.pipe(
          Effect.flatMap(decodeRows),
          Effect.map(([row]) =>
            row === undefined
              ? DEFAULTS
              : new StaffPreferences({
                  defaultLocationCode: row.defaultLocationCode,
                  repCode: row.repCode,
                  orderDesk: row.orderDesk,
                  printImmediately: row.printImmediately,
                  listPageSize: row.listPageSize,
                  accessHours:
                    row.accessFrom === null || row.accessUntil === null
                      ? null
                      : { from: row.accessFrom, until: row.accessUntil },
                  dashboards: layoutsOf(row.dashboards),
                  compactView: row.compactView,
                }),
          ),
          Effect.orDie,
        );

      const ensureUser = (userId: string) =>
        sql`SELECT 1 AS ok FROM auth_user WHERE id = ${userId}`.pipe(
          Effect.orDie,
          Effect.flatMap((rows) =>
            rows.length === 0
              ? Effect.fail(new NotFound({ entity: "user", key: userId }))
              : Effect.void,
          ),
        );

      const get = Effect.fn("PreferencesRepo.get")(function* (userId: string) {
        yield* ensureUser(userId);
        return yield* read(userId);
      });

      const checkCode = Effect.fn("PreferencesRepo.checkCode")(function* (
        field: string,
        kind: string,
        code: string | null,
      ) {
        if (code === null) return;
        const rows = yield* sql`
          SELECT 1 AS ok FROM reference_codes WHERE kind = ${kind} AND code = ${code} AND active
        `.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new UnknownReference({ field, value: code });
      });

      const set = Effect.fn("PreferencesRepo.set")(
        function* (actorId: string, input: SetStaffPreferencesInput) {
          yield* ensureUser(input.userId);
          yield* checkCode("defaultLocationCode", "location", input.defaultLocationCode);
          const before = yield* read(input.userId);
          const repCode = input.repCode === undefined ? before.repCode : input.repCode;
          // A code since retired stays with whoever has it until an admin picks another.
          if (repCode !== before.repCode) yield* checkCode("repCode", "rep", repCode);
          const hours = input.accessHours;
          const sameHours =
            (hours === null && before.accessHours === null) ||
            (hours !== null &&
              before.accessHours !== null &&
              hours.from === before.accessHours.from &&
              hours.until === before.accessHours.until);
          if (input.userId === actorId && hours !== null && !sameHours) {
            return yield* new ValidationFailed({
              message: "You can't restrict your own access hours. Ask another admin.",
            });
          }
          yield* sql`
            INSERT INTO staff_preferences (user_id, default_location_code, rep_code,
                                           print_immediately, list_page_size, access_from,
                                           access_until, order_desk, updated_by)
            VALUES (${input.userId}, ${input.defaultLocationCode}, ${repCode},
                    ${input.printImmediately},
                    ${input.listPageSize === undefined ? before.listPageSize : input.listPageSize}::int,
                    ${hours?.from ?? null}::time, ${hours?.until ?? null}::time,
                    ${input.orderDesk ?? before.orderDesk}, ${actorId})
            ON CONFLICT (user_id) DO UPDATE
              SET default_location_code = EXCLUDED.default_location_code,
                  rep_code = EXCLUDED.rep_code,
                  print_immediately = EXCLUDED.print_immediately,
                  list_page_size = EXCLUDED.list_page_size,
                  access_from = EXCLUDED.access_from,
                  access_until = EXCLUDED.access_until,
                  order_desk = EXCLUDED.order_desk,
                  updated_by = EXCLUDED.updated_by,
                  updated_at = now()
          `.pipe(Effect.orDie);
          return yield* read(input.userId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setDashboard = Effect.fn("PreferencesRepo.setDashboard")(
        function* (userId: string, dashboard: DashboardId, panels: ReadonlyArray<string> | null) {
          const before = yield* read(userId);
          // Only the dashboards change: `updated_by` stays the admin who set the rest.
          const others = before.dashboards.filter((d) => d.dashboard !== dashboard);
          const next =
            panels === null ? others : [...others, { dashboard, panels: [...new Set(panels)] }];
          yield* sql`
            INSERT INTO staff_preferences (user_id, dashboards, updated_by)
            VALUES (${userId}, ${JSON.stringify(next)}::jsonb, ${userId})
            ON CONFLICT (user_id) DO UPDATE SET dashboards = EXCLUDED.dashboards
          `.pipe(Effect.orDie);
          return yield* read(userId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setCompactView = Effect.fn("PreferencesRepo.setCompactView")(function* (
        userId: string,
        compact: boolean,
      ) {
        // Only this changes: `updated_by` stays the admin who set the rest.
        yield* sql`
          INSERT INTO staff_preferences (user_id, compact_view, updated_by)
          VALUES (${userId}, ${compact}, ${userId})
          ON CONFLICT (user_id) DO UPDATE SET compact_view = EXCLUDED.compact_view
        `.pipe(Effect.orDie);
        return yield* read(userId);
      });

      return PreferencesRepo.of({ get, mine: read, set, setDashboard, setCompactView });
    }),
  );
}
