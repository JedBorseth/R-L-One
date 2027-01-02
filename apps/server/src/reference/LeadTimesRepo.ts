import { type IsoDate, LeadTimes, type ProposedDueDateInput } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { rowsAs } from "../shared/rows.ts";

const readRows = rowsAs(LeadTimes);

/** The day `days` of the plant's working days after `from` (docs/sales.md, "Due dates"), as SQL. */
export const workingDaysAfter = (sql: SqlClient.SqlClient, from: string, days: number) => sql`
  (WITH RECURSIVE worked(n, day) AS (
     SELECT 0, ${from}::date
     UNION ALL SELECT n + 1, plant_open_day(day + 1) FROM worked WHERE n < ${days}::int
   ) SELECT max(day) FROM worked)`;

/**
 * Lead times (OrderlineBOX PCKs014), one row of `system_parameters`, and the due dates they
 * suggest: `plant_due_on` steps over the plant's closures and holidays. Purchasing reads the
 * purchase lead time itself when it proposes a line's due date.
 */
export class LeadTimesRepo extends Context.Service<LeadTimesRepo>()(
  "rl-one/reference/LeadTimesRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const columns = sql`sales_lead_days AS "salesDays", purchase_lead_days AS "purchaseDays",
                          updated_at AS "updatedAt"`;
      const get = sql`SELECT ${columns} FROM system_parameters`.pipe(
        readRows,
        Effect.map((rows) => rows[0]!),
      );
      const set = Effect.fn("LeadTimesRepo.set")(function* (input: {
        readonly salesDays: number;
        readonly purchaseDays: number;
      }) {
        const [row] = yield* sql`
          INSERT INTO system_parameters (id, sales_lead_days, purchase_lead_days, updated_at)
          VALUES (true, ${input.salesDays}, ${input.purchaseDays}, now())
          ON CONFLICT (id) DO UPDATE
          SET sales_lead_days = excluded.sales_lead_days,
              purchase_lead_days = excluded.purchase_lead_days, updated_at = now()
          RETURNING ${columns}
        `.pipe(readRows);
        return row!;
      });
      const proposedDueOn = Effect.fn("LeadTimesRepo.proposedDueOn")(function* (
        input: ProposedDueDateInput,
      ) {
        if (input.workingDays !== undefined) {
          const [row] = yield* sql<{ dueOn: IsoDate }>`
            SELECT ${workingDaysAfter(sql, input.from, input.workingDays)}::text AS "dueOn"
          `.pipe(Effect.orDie);
          return row!.dueOn;
        }
        const [row] = yield* sql<{ dueOn: IsoDate }>`
          SELECT plant_due_on(${input.from}::date,
                              coalesce(${input.days ?? null}::int, sales_lead_days))::text AS "dueOn"
          FROM system_parameters
        `.pipe(Effect.orDie);
        return row!.dueOn;
      });
      return { get, set, proposedDueOn };
    }),
  },
) {
  static readonly layer = Layer.effect(LeadTimesRepo, LeadTimesRepo.make);
}
