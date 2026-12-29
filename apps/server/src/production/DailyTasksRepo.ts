import {
  type CurrentUser,
  DailyTasks,
  dateText,
  InvalidState,
  type IsoDate,
  type SaveDailyTasksInput,
  UPCOMING_JOBS_LIMIT,
  UpcomingJob,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { ROUTE_TEXT } from "./jobBoardSql.ts";
import { NEXT_PLACE } from "./stepSql.ts";

const decodeDailyTasks = Schema.decodeUnknownEffect(DailyTasks);
const decodeUpcoming = Schema.decodeUnknownEffect(Schema.Array(UpcomingJob));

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
    /** Keeps the day's sheet; refused when it was changed since `was`. Gives the new `updatedAt`. */
    readonly save: (
      input: SaveDailyTasksInput,
    ) => Effect.Effect<{ readonly updatedAt: Date }, InvalidState, CurrentUser>;
    readonly clear: (day: IsoDate) => Effect.Effect<void>;
    /** Outstanding jobs due from `from` (any time before, without it) to `through`. */
    readonly upcoming: (input: {
      readonly from?: IsoDate;
      readonly through: IsoDate;
    }) => Effect.Effect<ReadonlyArray<UpcomingJob>>;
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
        return yield* Effect.gen(function* () {
          // One save at a time for a day, so the check below sees the one before.
          yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`daily_tasks:${input.day}`}))`;
          if (input.was !== undefined) {
            const [now] = yield* sql<{ updatedAt: Date; updatedBy: string | null }>`
              SELECT s.updated_at AS "updatedAt",
                     coalesce(nullif(u.name, ''), u.email) AS "updatedBy"
              FROM daily_task_sheets s
              LEFT JOIN auth_user u ON u.id = s.updated_by
              WHERE s.day = ${input.day}::date
            `;
            if ((now?.updatedAt.getTime() ?? null) !== (input.was?.getTime() ?? null)) {
              return yield* new InvalidState({
                entity: "DailyTasks",
                key: input.day,
                message: now
                  ? `${now.updatedBy ?? "Somebody else"} changed the sheet for ${dateText(input.day)} meanwhile`
                  : `Somebody else started the sheet for ${dateText(input.day)} again meanwhile`,
              });
            }
          }
          const [saved] = yield* sql<{ updatedAt: Date }>`
            INSERT INTO daily_task_sheets (day, sheet, updated_by)
            VALUES (${input.day}::date, ${JSON.stringify(input.sheet)}::jsonb, ${by})
            ON CONFLICT (day) DO UPDATE
            SET sheet = EXCLUDED.sheet, updated_by = EXCLUDED.updated_by,
                updated_at = clock_timestamp()
            RETURNING updated_at AS "updatedAt"
          `;
          return { updatedAt: saved!.updatedAt };
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
      });

      const clear = Effect.fn("DailyTasksRepo.clear")(function* (day: IsoDate) {
        yield* sql`DELETE FROM daily_task_sheets WHERE day = ${day}::date`.pipe(Effect.orDie);
      });

      const upcoming = Effect.fn("DailyTasksRepo.upcoming")(function* ({
        from,
        through,
      }: {
        readonly from?: IsoDate;
        readonly through: IsoDate;
      }) {
        return yield* sql`
          SELECT w.wo_no AS "woNo", p.part_no AS "partNo", w.due_on::text AS "dueOn",
                 ${sql.literal(ROUTE_TEXT)} AS route, w.quantity::float8 AS quantity,
                 ${sql.literal(NEXT_PLACE)} AS "nextMachineCode",
                 (SELECT min(o.planned_on)::text FROM job_operations o
                  WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL) AS "plannedOn"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          WHERE w.status IN ('open', 'in_progress') AND w.due_on <= ${through}::date
            AND ${from === undefined ? sql`true` : sql`w.due_on >= ${from}::date`}
          ORDER BY w.due_on, w.wo_no
          LIMIT ${UPCOMING_JOBS_LIMIT}
        `.pipe(Effect.flatMap(decodeUpcoming), Effect.orDie);
      });

      return DailyTasksRepo.of({ get, save, clear, upcoming });
    }),
  );
}
