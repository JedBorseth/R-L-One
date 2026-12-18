import {
  type CurrentUser,
  DailyTasks,
  type IsoDate,
  type SaveDailyTasksInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";

const decodeDailyTasks = Schema.decodeUnknownEffect(DailyTasks);

/** How far back a new day's sheet looks for the one to start from. */
const LOOK_BACK_DAYS = 14;

/**
 * The daily tasks sheet, one per day, kept as the planner last left it. It is the planner's
 * own paper: nothing on it changes the plan or the crew.
 */
export class DailyTasksRepo extends Context.Service<
  DailyTasksRepo,
  {
    /** The day's sheet if one was kept, and the latest kept in the two weeks before it. */
    readonly get: (day: IsoDate) => Effect.Effect<DailyTasks>;
    readonly save: (input: SaveDailyTasksInput) => Effect.Effect<void, never, CurrentUser>;
    readonly clear: (day: IsoDate) => Effect.Effect<void>;
  }
>()("rl-one/production/DailyTasksRepo") {
  static readonly layer = Layer.effect(
    DailyTasksRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = Effect.fn("DailyTasksRepo.get")(function* (day: IsoDate) {
        const [kept] = yield* sql<{
          sheet: unknown;
          updatedAt: Date;
          updatedBy: string | null;
        }>`
          SELECT s.sheet, s.updated_at AS "updatedAt",
                 coalesce(nullif(u.name, ''), u.email) AS "updatedBy"
          FROM daily_task_sheets s
          LEFT JOIN auth_user u ON u.id = s.updated_by
          WHERE s.day = ${day}::date
        `.pipe(Effect.orDie);
        const [previous] = yield* sql<{ day: string; sheet: unknown }>`
          SELECT day::text AS day, sheet FROM daily_task_sheets
          WHERE day < ${day}::date AND day >= ${day}::date - ${LOOK_BACK_DAYS}::int
          ORDER BY day DESC
          LIMIT 1
        `.pipe(Effect.orDie);
        return yield* decodeDailyTasks({
          day,
          sheet: kept?.sheet ?? null,
          updatedAt: kept?.updatedAt ?? null,
          updatedBy: kept?.updatedBy ?? null,
          previous: previous ?? null,
        }).pipe(Effect.orDie);
      });

      const save = Effect.fn("DailyTasksRepo.save")(function* (input: SaveDailyTasksInput) {
        const by = yield* actorId;
        yield* sql`
          INSERT INTO daily_task_sheets (day, sheet, updated_by)
          VALUES (${input.day}::date, ${JSON.stringify(input.sheet)}::jsonb, ${by})
          ON CONFLICT (day) DO UPDATE
          SET sheet = EXCLUDED.sheet, updated_by = EXCLUDED.updated_by, updated_at = now()
        `.pipe(Effect.orDie);
      });

      const clear = Effect.fn("DailyTasksRepo.clear")(function* (day: IsoDate) {
        yield* sql`DELETE FROM daily_task_sheets WHERE day = ${day}::date`.pipe(Effect.orDie);
      });

      return DailyTasksRepo.of({ get, save, clear });
    }),
  );
}
