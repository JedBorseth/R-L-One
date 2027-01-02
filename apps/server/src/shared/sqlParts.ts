import { UnknownReference } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { notFound } from "./refusals.ts";

/** The conditions of ``input.poNo && sql`…` `` ones whose filter is given, for `sql.and`. */
export const given = (
  ...conditions: ReadonlyArray<Statement.Fragment | false | 0 | "" | null | undefined>
): ReadonlyArray<Statement.Fragment> =>
  conditions.filter((condition): condition is Statement.Fragment => Boolean(condition));

/** The columns a save names, for `sql.update`: one left `undefined` stays as it is. */
export const onlyGiven = (columns: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(columns).filter(([, value]) => value !== undefined));

/** The row of a query for one record, or `refusal` when there is none. */
export const oneOr =
  <X>(refusal: X) =>
  <A, E, R>(rows: Effect.Effect<ReadonlyArray<A>, E, R>): Effect.Effect<A, E | X, R> =>
    Effect.flatMap(rows, ([row]) =>
      row === undefined ? Effect.fail(refusal) : Effect.succeed(row),
    );

/** Refuses a `key` that `table` has no row for; none named is fine. */
export const requireRecord = Effect.fn("requireRecord")(function* (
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

/** Refuses a customer or supplier code nobody has, naming the field; none given is fine. */
export const requireAccount = Effect.fn("requireAccount")(function* (
  sql: SqlClient.SqlClient,
  field: "customerCode" | "supplierCode",
  code: string | null | undefined,
) {
  if (!code) return;
  const table = field === "customerCode" ? "customers" : "suppliers";
  const rows = yield* sql`SELECT 1 FROM ${sql(table)} WHERE code = ${code}`.pipe(Effect.orDie);
  if (rows.length === 0) return yield* new UnknownReference({ field, value: code });
});
