import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Reads a query's rows, each with `fields`: ``yield* sql`SELECT id …`.pipe(rowsOf({ id: Schema.Int }))``.
 * A query that fails, or a row that does not fit, is a bug and dies.
 */
export const rowsOf = <const F extends Schema.Struct.Fields>(fields: F) =>
  rowsAs(Schema.Struct(fields));

/** `rowsOf` for rows that are a schema of the contract's. */
export const rowsAs = <S extends Schema.Top>(row: S) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(row));
  return <E, R>(query: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
    query.pipe(Effect.flatMap(decode), Effect.orDie);
};

/** The row of a query that always gives one, read with `rowsAs`. */
export const rowAs = <S extends Schema.Top>(row: S) => {
  const read = rowsAs(row);
  return <E, R>(query: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
    Effect.map(read(query), ([first]) => first!);
};

/**
 * All of an effect's writes or none: `Effect.fn("Repo.save")(function* () { … }, atomic(sql))`.
 * A database failure dies; a refusal rolls back and passes through.
 */
export const atomic =
  (sql: SqlClient.SqlClient) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));
