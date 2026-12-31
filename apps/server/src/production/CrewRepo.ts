import {
  BUSINESS_TIME_ZONE,
  type CopyWeekCrewInput,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  NotFound,
  type SetMachineCrewInput,
  type UnknownReference,
  UsualMachine,
  ValidationFailed,
  WeekCrew,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/References.ts";
import { weekday } from "./Calendar.ts";

const decodeWeekCrew = Schema.decodeUnknownEffect(WeekCrew);
const decodeUsualMachines = Schema.decodeUnknownEffect(Schema.Array(UsualMachine));

/** Fails unless `day` is a Monday, the first day of a planning week. */
const requireMonday = (field: string, day: IsoDate) =>
  weekday(day) === 1
    ? Effect.void
    : Effect.fail(new ValidationFailed({ message: `${field} must be a Monday` }));

/**
 * The planning board's weekly crew: which operators run which machine in a week. An
 * operator may be on more than one machine in a week; the board warns about it.
 */
export class CrewRepo extends Context.Service<
  CrewRepo,
  {
    readonly week: (weekOf: IsoDate) => Effect.Effect<WeekCrew, ValidationFailed>;
    /** Replaces one machine's crew for the week; returns the whole week's crew. */
    readonly setMachine: (
      input: SetMachineCrewInput,
    ) => Effect.Effect<
      WeekCrew,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /**
     * Replaces `toWeek`'s crew with a copy of `fromWeek`'s, leaving out operators and
     * machines no longer in use; returns `toWeek`'s crew.
     */
    readonly copyWeek: (
      input: CopyWeekCrewInput,
    ) => Effect.Effect<WeekCrew, ValidationFailed, CurrentUser>;
    /**
     * Each active operator's usual planning line as of `asOf`: the one they booked work on on
     * the most days in the 13 weeks to it (the latest wins a tie), else the one they were
     * crewed on for the most weeks in the 26 weeks to it.
     */
    readonly usualMachines: (asOf: IsoDate) => Effect.Effect<ReadonlyArray<UsualMachine>>;
  }
>()("rl-one/production/CrewRepo") {
  static readonly layer = Layer.effect(
    CrewRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const read = (weekOf: IsoDate) =>
        sql`
          SELECT a.machine_code AS "machineCode", a.operator_code AS "operatorCode",
                 coalesce(nullif(r.description, ''), a.operator_code) AS "operatorName"
          FROM crew_assignments a
          JOIN machines m ON m.code = a.machine_code
          JOIN reference_codes r ON r.kind = 'operator' AND r.code = a.operator_code
          WHERE a.week_of = ${weekOf}::date
          ORDER BY m.planning_seq, m.code, "operatorName", a.operator_code
        `.pipe(
          Effect.flatMap((assignments) => decodeWeekCrew({ weekOf, assignments })),
          Effect.orDie,
        );

      /** Two changes to a week's crew at once: the second waits, and replaces the first. */
      const lockWeek = (weekOf: IsoDate) =>
        sql`SELECT pg_advisory_xact_lock(hashtext(${`crew:${weekOf}`}))`;

      const week = Effect.fn("CrewRepo.week")(function* (weekOf: IsoDate) {
        yield* requireMonday("weekOf", weekOf);
        return yield* read(weekOf);
      });

      const setMachine = Effect.fn("CrewRepo.setMachine")(function* (input: SetMachineCrewInput) {
        yield* requireMonday("weekOf", input.weekOf);
        const machines =
          yield* sql`SELECT code FROM machines WHERE code = ${input.machineCode}`.pipe(
            Effect.orDie,
          );
        if (machines.length === 0) {
          return yield* new NotFound({ entity: "Machine", key: input.machineCode });
        }
        const operatorCodes = [...new Set(input.operatorCodes)];
        for (const code of operatorCodes) {
          yield* references.check("operatorCodes", "operator", code);
        }
        const createdBy = yield* actorId;
        yield* Effect.gen(function* () {
          yield* lockWeek(input.weekOf);
          const crew = (yield* read(input.weekOf)).assignments.filter(
            (a) => a.machineCode === input.machineCode,
          );
          const same = (codes: ReadonlyArray<string>) =>
            codes.length === crew.length && crew.every((a) => codes.includes(a.operatorCode));
          if (input.was !== undefined && !same(input.was) && !same(operatorCodes)) {
            return yield* new InvalidState({
              entity: "Machine",
              key: input.machineCode,
              message: `Somebody else changed the crew of ${input.machineCode} meanwhile: it is now ${
                crew.map((a) => a.operatorName).join(", ") || "nobody"
              }`,
            });
          }
          yield* sql`
            DELETE FROM crew_assignments
            WHERE week_of = ${input.weekOf}::date AND machine_code = ${input.machineCode}
          `;
          if (operatorCodes.length > 0) {
            const rows = operatorCodes.map((operatorCode) => ({
              week_of: input.weekOf,
              machine_code: input.machineCode,
              operator_code: operatorCode,
              created_by: createdBy,
            }));
            yield* sql`INSERT INTO crew_assignments ${sql.insert(rows as [(typeof rows)[0]])}`;
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* read(input.weekOf);
      });

      const copyWeek = Effect.fn("CrewRepo.copyWeek")(function* (input: CopyWeekCrewInput) {
        yield* requireMonday("fromWeek", input.fromWeek);
        yield* requireMonday("toWeek", input.toWeek);
        if (input.fromWeek === input.toWeek) {
          return yield* new ValidationFailed({ message: "fromWeek and toWeek are the same week" });
        }
        const createdBy = yield* actorId;
        yield* Effect.gen(function* () {
          yield* lockWeek(input.toWeek);
          yield* sql`DELETE FROM crew_assignments WHERE week_of = ${input.toWeek}::date`;
          yield* sql`
            INSERT INTO crew_assignments (week_of, machine_code, operator_code, created_by)
            SELECT ${input.toWeek}::date, a.machine_code, a.operator_code, ${createdBy}
            FROM crew_assignments a
            JOIN machines m ON m.code = a.machine_code AND m.active
            JOIN reference_codes r ON r.kind = 'operator' AND r.code = a.operator_code AND r.active
            WHERE a.week_of = ${input.fromWeek}::date
          `;
        }).pipe(sql.withTransaction, Effect.orDie);
        return yield* read(input.toWeek);
      });

      const usualMachines = Effect.fn("CrewRepo.usualMachines")(function* (asOf: IsoDate) {
        const rows = yield* sql`
          WITH booked AS (
            SELECT b.operator_code, coalesce(m.planning_resource_code, m.code) AS machine_code,
                   count(DISTINCT (b.booked_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date) AS days,
                   max(b.booked_at) AS last_at
            FROM production_bookings b
            JOIN job_operations o ON o.id = b.job_operation_id
            JOIN machines m ON m.code = o.machine_code
            WHERE b.operator_code IS NOT NULL AND b.corrects_id IS NULL
              AND (b.booked_at AT TIME ZONE ${BUSINESS_TIME_ZONE})::date
                  BETWEEN ${asOf}::date - 91 AND ${asOf}::date
            GROUP BY 1, 2
          ), crewed AS (
            SELECT a.operator_code, coalesce(m.planning_resource_code, m.code) AS machine_code,
                   count(*) AS days, max(a.week_of)::timestamptz AS last_at
            FROM crew_assignments a
            JOIN machines m ON m.code = a.machine_code
            WHERE a.week_of BETWEEN ${asOf}::date - 182 AND ${asOf}::date
            GROUP BY 1, 2
          ), ranked AS (
            SELECT operator_code, machine_code, 'bookings' AS source, 0 AS rank, days, last_at
            FROM booked
            UNION ALL
            SELECT operator_code, machine_code, 'crew', 1, days, last_at FROM crewed
          )
          SELECT DISTINCT ON (x.operator_code)
                 x.operator_code AS "operatorCode", x.machine_code AS "machineCode", x.source
          FROM ranked x
          JOIN machines m ON m.code = x.machine_code AND m.active
          JOIN reference_codes r ON r.kind = 'operator' AND r.code = x.operator_code AND r.active
          ORDER BY x.operator_code, x.rank, x.days DESC, x.last_at DESC, x.machine_code
        `.pipe(Effect.orDie);
        return yield* decodeUsualMachines(rows).pipe(Effect.orDie);
      });

      return CrewRepo.of({ week, setMachine, copyWeek, usualMachines });
    }),
  );
}
