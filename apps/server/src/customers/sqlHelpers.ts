import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** List paging: `limit` defaults to 100 and is capped at 500. */
export const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

/** A case-insensitive "contains" pattern for ILIKE, with LIKE wildcards escaped. */
export const containsPattern = (text: string) => `%${text.trim().replace(/[\\%_]/g, "\\$&")}%`;

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/**
 * The given fields of a patch as `snake_case` columns, leaving out keys that are absent or
 * `undefined`, for `sql.insert` / `sql.update`. Domain field names map 1:1 to column names,
 * except a map `location` (`{ lat, lng }` or null), which is stored as `latitude` and
 * `longitude`.
 */
export const columnsOf = (
  patch: { readonly [key: string]: unknown },
  omit: ReadonlyArray<string> = [],
): Record<string, unknown> => {
  const columns: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined || omit.includes(key)) continue;
    if (key === "location") {
      const point = value as { readonly lat: number; readonly lng: number } | null;
      columns.latitude = point?.lat ?? null;
      columns.longitude = point?.lng ?? null;
    } else {
      columns[snake(key)] = value;
    }
  }
  return columns;
};

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** The `id` of the first row a `RETURNING id` statement gave back. */
export const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
  );
