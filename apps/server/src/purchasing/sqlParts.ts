import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { notFound } from "../shared/refusals.ts";

/** The conditions of ``input.poNo && sql`…` `` ones whose filter is given, for `sql.and`. */
export const given = (
  ...conditions: ReadonlyArray<Statement.Fragment | false | 0 | "" | null | undefined>
): ReadonlyArray<Statement.Fragment> =>
  conditions.filter((condition): condition is Statement.Fragment => Boolean(condition));

/** Refuses a `key` that `table` has no row for; none named is fine. */
export const requireRecord = Effect.fn("purchasing.requireRecord")(function* (
  sql: SqlClient.SqlClient,
  entity: string,
  [table, column]: readonly [table: string, column: string],
  key: number | string | null | undefined,
) {
  if (key === null || key === undefined) return;
  const rows = yield* sql`SELECT 1 FROM ${sql(table)} WHERE ${sql(column)} = ${key}`.pipe(
    Effect.orDie,
  );
  if (rows.length === 0) return yield* notFound(entity, key);
});
