import { sizePattern, sizeSearch, sizeSpellings, typedSize } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowAs } from "../shared/rows.ts";

export const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const escapeLike = (text: string) => text.trim().replace(/[\\%_]/g, "\\$&");

export const containsPattern = (text: string) => `%${escapeLike(text)}%`;

export const startsPattern = (text: string) => `${escapeLike(text)}%`;

/**
 * `column` is a name, never input. Descriptions saved before sizes were shown in decimals hold "12
 * 1/4", so a size matches either way, and with or without spaces.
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
 * `text` is nothing but a size: an item's description need not say its size. `table` is never
 * input.
 */
export const isSizeTyped = (sql: SqlClient.SqlClient, table: string, text: string) => {
  const size = typedSize(text);
  if (size === null) return sql`false`;
  const t = sql.literal(table);
  return sql`(${t}.length_16ths = ${size.length} AND ${t}.width_16ths = ${size.width}
              AND ${size.depth === null ? sql`true` : sql`${t}.depth_16ths = ${size.depth}`})`;
};

/**
 * By number, description or `columns` (names, never input), or board by its sheet size: older part
 * numbers hold the size in sixteenths, so the text alone would miss it.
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
 * `column` is a name, never input. Searching customers on their own, not on a joined row, lets
 * their trigram index find them once instead of testing every row of the list.
 */
export const customerMatches = (sql: SqlClient.SqlClient, column: string, pattern: string) =>
  sql`${sql.literal(column)} IN (SELECT mc.code FROM customers mc
                                 WHERE mc.code ILIKE ${pattern} OR mc.name ILIKE ${pattern})`;

const snake = (key: string) => key.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

/** A contract row's `fields` as columns under their own names: `table`'s, or what `from` says. */
export const selecting = <K extends string>(
  fields: { readonly [key in K]: unknown },
  from: { readonly [key in K]?: string } = {},
  table = "",
) =>
  (Object.keys(fields) as Array<K>)
    .map((key) => `${from[key] ?? `${table}${snake(key)}`} AS "${key}"`)
    .join(", ");

export const LOCATION = `CASE WHEN latitude IS NOT NULL
  THEN json_build_object('lat', latitude::float8, 'lng', longitude::float8) END`;

/** The fields given, as columns; a map `location` is stored as `latitude` and `longitude`. */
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

export const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(readId(rows), ({ id }) => id);
