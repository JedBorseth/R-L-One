import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Child lists as JSON columns, so a detail read fetches a record and all its lists in one
 * statement. The database is a long round trip from the Worker; a read that runs one query
 * per list pays it once per list.
 */

/**
 * SQL for the rows of `select` as one JSON array (`[]` when there are none), aggregated in
 * `orderBy` order. `select` is a correlated sub-select over the outer row's aliases; its
 * output columns are `x`, so `orderBy` names them, e.g. `x."lineNo"`. Both come from code,
 * never from input.
 */
export const jsonRows = (select: string, orderBy: string) =>
  `coalesce((SELECT json_agg(x ORDER BY ${orderBy}) FROM (${select}) x), '[]'::json)`;

/**
 * Decodes a `jsonRows` column into `schema`'s rows. JSON carries timestamps as ISO strings,
 * so this uses the schema's JSON codec; a row that does not decode is a bug, so a defect.
 */
export const decodeJsonRows = <S extends Schema.Top & { readonly DecodingServices: never }>(
  schema: S,
) => {
  const decode = Schema.decodeUnknownEffect(Schema.toCodecJson(Schema.Array(schema)));
  return (value: unknown): Effect.Effect<ReadonlyArray<S["Type"]>> => Effect.orDie(decode(value));
};
