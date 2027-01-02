import { sizePattern, sizeSearch, sizeSpellings, typedSize } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowAs } from "../shared/rows.ts";

/** List paging: `limit` defaults to 100 and is capped at 500. */
export const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const escapeLike = (text: string) => text.trim().replace(/[\\%_]/g, "\\$&");

/** A case-insensitive "contains" pattern for ILIKE, with LIKE wildcards escaped. */
export const containsPattern = (text: string) => `%${escapeLike(text)}%`;

/** A "starts with" pattern for LIKE, with its wildcards escaped. */
export const startsPattern = (text: string) => `${escapeLike(text)}%`;

/**
 * Whether a column (a name, never input) contains `text`, with a size in it matched in decimals
 * or in fractions (descriptions saved before sizes were shown in decimals hold "12 1/4"), and
 * with or without spaces: "12.25x10" finds "12.25 × 10".
 */
export const containsSized = (sql: SqlClient.SqlClient, column: string, text: string) =>
  sql.or(
    sizeSpellings(text.trim()).map((t) => {
      const size = sizePattern(t);
      return size === null
        ? sql`${sql.literal(column)} ILIKE ${containsPattern(t)}`
        : sql`${sql.literal(column)} ~* ${size}`;
    }),
  );

/**
 * Whether the row of `table` (a name, never input) is the size `text` is, when `text` is nothing
 * but a size: an item's description need not say its size.
 */
export const isSizeTyped = (sql: SqlClient.SqlClient, table: string, text: string) => {
  const size = typedSize(text);
  if (size === null) return sql`false`;
  const t = sql.literal(table);
  return sql`(${t}.length_16ths = ${size.length} AND ${t}.width_16ths = ${size.width}
              AND ${size.depth === null ? sql`true` : sql`${t}.depth_16ths = ${size.depth}`})`;
};

/**
 * Whether part `p` (a row of `parts`) is what `text` looks for: in its number, its description or
 * `columns` (names, never input), or, for board, by its sheet size with any grade typed beside it.
 * Older part numbers hold the size in sixteenths, so the text alone would miss it.
 */
export const partFound = (
  sql: SqlClient.SqlClient,
  text: string,
  columns: ReadonlyArray<string> = [],
) => {
  const size = sizeSearch(text);
  return sql.or([
    ...["p.part_no", "p.description", ...columns].map((c) => containsSized(sql, c, text)),
    ...(size !== null && size.width16ths <= MAX_16THS
      ? [
          sql`(p.deckle_16ths = ${size.width16ths}
               AND trim_scale(p.chop_16ths / 16.0)::text LIKE ${startsPattern(size.length)}
               -- "ECT 32 C" is the grade "ECT32 C".
               AND replace(p.part_no, ' ', '')
                     ILIKE ${containsPattern(size.rest.replace(/\s+/g, ""))})`,
        ]
      : []),
  ]);
};

/** Wider than any sheet, and well inside an integer: a longer number typed is no size. */
const MAX_16THS = 100_000;

/**
 * Whether `column` (a name, never input) holds the code of a customer whose code or name matches
 * the ILIKE `pattern`; a null code never matches. Searching customers on their own, rather than
 * `c.code ILIKE … OR c.name ILIKE …` on a joined row, lets the customers trigram index find
 * them once instead of testing every row of the list.
 */
export const customerMatches = (sql: SqlClient.SqlClient, column: string, pattern: string) =>
  sql`${sql.literal(column)} IN (SELECT mc.code FROM customers mc
                                 WHERE mc.code ILIKE ${pattern} OR mc.name ILIKE ${pattern})`;

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/**
 * The `fields` of a contract row as the columns of a `SELECT`, each under its own name: the
 * `snake_case` column of `table`, or what `from` says instead.
 */
export const selecting = <K extends string>(
  fields: { readonly [key in K]: unknown },
  from: { readonly [key in K]?: string } = {},
  table = "",
) =>
  (Object.keys(fields) as Array<K>)
    .map((key) => `${from[key] ?? `${table}${snake(key)}`} AS "${key}"`)
    .join(", ");

/** The pin of an address, from its `latitude` and `longitude`. */
export const LOCATION = `CASE WHEN latitude IS NOT NULL
  THEN json_build_object('lat', latitude::float8, 'lng', longitude::float8) END`;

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

const readId = rowAs(Schema.Struct({ id: Schema.Int }));

/** The `id` of the first row a `RETURNING id` statement gave back. */
export const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(readId(rows), ({ id }) => id);
