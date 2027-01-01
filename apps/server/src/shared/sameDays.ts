import type { IsoDate } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether the day in `column` is in the month before `asOf`'s, no later in it than `asOf` is in its
 * own: what this month so far is compared with. A month that ended sooner counts whole.
 */
export const sameDaysLastMonth = (sql: SqlClient.SqlClient, column: string, asOf: IsoDate) => {
  const day = sql.literal(column);
  return sql`(${day} >= date_trunc('month', ${asOf}::date) - interval '1 month'
    AND ${day} < date_trunc('month', ${asOf}::date)
    AND extract(day FROM ${day}) <= extract(day FROM ${asOf}::date))`;
};
