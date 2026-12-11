import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/**
 * Small helpers shared by the estimating and spec services.
 */

/** Decode query rows with `schema`; a decode failure is a bug, so it becomes a defect. */
export const decodeRows = <A>(schema: Schema.Decoder<A>) => {
  const decode = Schema.decodeUnknownEffect(Schema.Array(schema));
  return <E, R>(
    self: Effect.Effect<ReadonlyArray<unknown>, E, R>,
  ): Effect.Effect<ReadonlyArray<A>, never, R> =>
    self.pipe(Effect.orDie, Effect.flatMap(decode), Effect.orDie);
};

/** `limit` defaults to 100 and is capped at 500. */
export const pageOf = (paging: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(paging.limit ?? 100, 500),
  offset: paging.offset ?? 0,
});

/**
 * Picks the fields of `input` that are present and renames them to their columns, e.g.
 * `{ glueFlap16ths: 26 }` -> `{ glue_flap_16ths: 26 }`. Absent fields are left out, so the
 * result is a patch.
 */
export const toColumns = <K extends string>(
  input: { readonly [P in NoInfer<K>]?: unknown },
  columns: Record<K, string>,
): Record<string, unknown> => {
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(columns) as Array<K>) {
    if (input[key] !== undefined) row[columns[key]] = input[key];
  }
  return row;
};

/** `col AS "field", ...` for a select list. Column names come from code, never from input. */
export const selectList = (alias: string, columns: Record<string, string>) =>
  Object.entries(columns)
    .map(([field, column]) => `${alias}.${column} AS "${field}"`)
    .join(", ");

/** Round to `dp` decimal places, half away from zero (to the cent with `dp` 2). */
export const round = (value: number, dp: number) => {
  const factor = 10 ** dp;
  return Math.sign(value) * (Math.round(Math.abs(value) * factor + 1e-9) / factor);
};
