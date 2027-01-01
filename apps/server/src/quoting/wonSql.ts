import type { IsoDate } from "@rl-one/domain";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Whether quote `q` was won between two days (either may be left out): by the day the customer
 * accepted it, not its date. An old item quoted again to fill it in is no new business. The
 * dashboard's "Quotes won" and the quotes list it opens both go by it.
 */
export const wonBetween = (
  sql: SqlClient.SqlClient,
  from: IsoDate | undefined,
  to: IsoDate | undefined,
) => sql`(q.status = 'won' AND q.rebuild_spec_version_id IS NULL
  AND ${from === undefined ? sql`true` : sql`q.decided_at >= ${from}::date`}
  AND ${to === undefined ? sql`true` : sql`q.decided_at < ${to}::date + 1`})`;
