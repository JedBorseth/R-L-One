import { MAX_PAGE_SIZE, type PageCursor } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/**
 * Paging for the `page*` RPCs, which list with no cap (`ListPage` in the domain).
 *
 * Where the list's order allows, a page starts after the previous page's last row (keyset):
 * new rows above it neither repeat nor push rows past it, and a deep page costs no more than
 * the first. The cursor carries that row's sort keys. A list whose repository only takes an
 * offset pages by offset (`offsetPage`). Either way the cursor is opaque to the caller.
 */

/** What a `page*` RPC answers (`ListPage` in the domain). */
export interface ListPageOf<Row> {
  readonly rows: ReadonlyArray<Row>;
  readonly next: PageCursor | null;
}

/** The rows of a list a repository is asked for: what `offsetPage` passes it. */
export interface PageBounds {
  readonly limit?: number;
  readonly offset?: number;
}

/** Rows on a page when the caller names no `limit`. */
export const DEFAULT_PAGE_SIZE = 100;

export const pageLimit = (limit: number | undefined) =>
  Math.max(1, Math.min(limit ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE));

type Cursor = { readonly k: ReadonlyArray<KeyValue> } | { readonly o: number };
type KeyValue = string | number | boolean;

const toBase64Url = (text: string) => {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const fromBase64Url = (text: string) => {
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
};

export const encodeCursor = (cursor: Cursor): PageCursor => toBase64Url(JSON.stringify(cursor));

/** The cursor `after` names; undefined for none, or one this server did not write. */
export const decodeCursor = (after: string | undefined): Cursor | undefined => {
  if (after === undefined || after === "") return undefined;
  try {
    const value: unknown = JSON.parse(fromBase64Url(after));
    if (typeof value !== "object" || value === null) return undefined;
    if ("o" in value && Number.isSafeInteger(value.o) && (value.o as number) >= 0) {
      return { o: value.o as number };
    }
    if ("k" in value && Array.isArray(value.k)) {
      const keys = value.k as Array<unknown>;
      if (keys.every((v) => ["string", "number", "boolean"].includes(typeof v))) {
        return { k: keys as Array<KeyValue> };
      }
    }
  } catch {
    // Not one of ours: start from the top.
  }
  return undefined;
};

/**
 * One column a keyset page is ordered by. `sql` is a trusted expression that is never null
 * (wrap a nullable column in `coalesce`), `type` the Postgres type its cursor value is cast
 * to, and `value` the same expression worked out from a returned row. The last key must make
 * the order unique (the primary key). Words go through `wordKeys` and anything a row may have
 * none of through `blankLast`, so every list sorts as the lists sorted in the browser do.
 */
export interface SortKey<Row> {
  readonly sql: string;
  readonly type: "int" | "bigint" | "numeric" | "text" | "date" | "timestamptz" | "boolean";
  /** Compared in lower case; the database lowers the cursor's value too, so both agree. */
  readonly anyCase?: boolean;
  readonly value: (row: Row) => KeyValue;
  /** Descending when the list is in its natural direction; `desc` on the request flips it. */
  readonly desc?: boolean;
  /** Keeps its direction when the list is flipped. */
  readonly fixed?: boolean;
}

/** Puts the rows `blank` is true of after all the others, whichever way the list is sorted. */
export const blankLast = <Row>(blank: string, isBlank: (row: Row) => boolean): SortKey<Row> => ({
  sql: `(${blank})`,
  type: "boolean",
  value: isBlank,
  fixed: true,
});

/** Words in alphabetical order, capitals or not, with the blank ones last. */
export const wordKeys = <Row>(
  sql: string,
  value: (row: Row) => string,
): readonly [SortKey<Row>, SortKey<Row>] => [
  blankLast(`${sql} = ''`, (row) => value(row) === ""),
  { sql: `lower(${sql})`, type: "text", value, anyCase: true },
];

/**
 * Keyset paging over `keys`: `where` (undefined on the first page) goes with the list's own
 * conditions, `orderBy` after ORDER BY, `limit` after LIMIT (one row more than the page, to
 * tell whether there is another), and `page` turns the rows read into the RPC's answer.
 */
export const keysetPage = <Row>(
  sql: SqlClient.SqlClient,
  keys: ReadonlyArray<SortKey<Row>>,
  request: {
    readonly after?: string | undefined;
    readonly limit?: number | undefined;
    readonly flip?: boolean;
  },
) => {
  const size = pageLimit(request.limit);
  const flip = request.flip ?? false;
  const descending = (key: SortKey<Row>) => (key.desc ?? false) !== (flip && !key.fixed);
  const cursor = decodeCursor(request.after);
  const values = cursor && "k" in cursor && cursor.k.length === keys.length ? cursor.k : undefined;
  const cast = (value: KeyValue, key: SortKey<Row>) =>
    key.anyCase
      ? sql`lower(${value}::${sql.literal(key.type)})`
      : sql`${value}::${sql.literal(key.type)}`;
  const where: Statement.Fragment | undefined =
    values === undefined
      ? undefined
      : sql.or(
          keys.map((key, i) =>
            sql.and([
              ...keys
                .slice(0, i)
                .map((k, j) => sql`${sql.literal(k.sql)} = ${cast(values[j] as KeyValue, k)}`),
              sql`${sql.literal(key.sql)} ${sql.literal(descending(key) ? "<" : ">")} ${cast(
                values[i] as KeyValue,
                key,
              )}`,
            ]),
          ),
        );
  const orderBy = sql.literal(
    keys.map((key) => `${key.sql} ${descending(key) ? "DESC" : "ASC"}`).join(", "),
  );
  const page = (rows: ReadonlyArray<Row>): ListPageOf<Row> => {
    const shown = rows.slice(0, size);
    const last = shown.at(-1);
    return {
      rows: shown,
      next:
        rows.length > size && last !== undefined
          ? encodeCursor({ k: keys.map((key) => key.value(last)) })
          : null,
    };
  };
  return { where, orderBy, limit: size + 1, page } as const;
};

/**
 * A page of a list whose repository takes `limit` and `offset`: the cursor holds the offset.
 * A full page always says there may be more, so the last page can come back empty.
 */
export const offsetPage = <Input extends object, Row, E, R>(
  list: (
    input: Input & { readonly limit: number; readonly offset: number },
  ) => Effect.Effect<ReadonlyArray<Row>, E, R>,
  input: Input & { readonly after?: string | undefined; readonly limit?: number | undefined },
) => {
  const { after, limit, ...rest } = input;
  const cursor = decodeCursor(after);
  const offset = cursor && "o" in cursor ? cursor.o : 0;
  const size = pageLimit(limit);
  return list({ ...(rest as unknown as Input), limit: size, offset }).pipe(
    Effect.map(
      (rows): ListPageOf<Row> => ({
        rows,
        next: rows.length >= size ? encodeCursor({ o: offset + rows.length }) : null,
      }),
    ),
  );
};

/**
 * Runs `visible` (a handler's redaction over a list's rows) on the rows of one page, keeping
 * its cursor.
 */
export const onRows = <Row, E, R, E2, R2>(
  page: Effect.Effect<ListPageOf<Row>, E, R>,
  visible: (rows: Effect.Effect<ReadonlyArray<Row>>) => Effect.Effect<ReadonlyArray<Row>, E2, R2>,
): Effect.Effect<ListPageOf<Row>, E | E2, R | R2> =>
  Effect.flatMap(page, ({ rows, next }) =>
    Effect.map(visible(Effect.succeed(rows)), (shown) => ({ rows: shown, next })),
  );
