import { type BoardCombination, cleanCombination } from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsAs } from "../shared/rows.ts";
import { onlyGiven } from "../shared/sqlParts.ts";

/** A decode failure is a bug, so it becomes a defect. */
export const decodeRows = <A>(schema: Schema.Decoder<A>) => {
  const read = rowsAs(schema);
  return <E, R>(
    self: Effect.Effect<ReadonlyArray<unknown>, E, R>,
  ): Effect.Effect<ReadonlyArray<A>, never, R> => self.pipe(Effect.orDie, read);
};

export const pageOf = (paging: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(paging.limit ?? 100, 500),
  offset: paging.offset ?? 0,
});

/** The fields of `input` that are present, by their columns. */
export const toColumns = <K extends string>(
  input: { readonly [P in NoInfer<K>]?: unknown },
  columns: Record<K, string>,
): Record<string, unknown> => {
  const entries = Object.entries(columns) as Array<[K, string]>;
  return onlyGiven(Object.fromEntries(entries.map(([field, column]) => [column, input[field]])));
};

/** The column of each of a contract's fields: `blank2Width16ths` is `blank2_width_16ths`. */
export const columnsOf = <K extends string>(fields: Readonly<Record<K, unknown>>) =>
  Object.fromEntries(
    Object.keys(fields).map((field) => [
      field,
      field.replace(/[A-Z]|16ths$/g, (part) => `_${part.toLowerCase()}`),
    ]),
  ) as Record<K, string>;

/** `col AS "field", ...`. Column names come from code, never from input. */
export const selectList = <K extends string>(
  alias: string,
  columns: Record<K, string>,
  decimals: ReadonlyArray<K> = [],
) =>
  (Object.entries(columns) as Array<[K, string]>)
    .map(([f, column]) => `${alias}.${column}${decimals.includes(f) ? "::float8" : ""} AS "${f}"`)
    .join(", ");

/** Inserts `rows` into `table`, when there are any. */
export const insertRows = (
  sql: SqlClient.SqlClient,
  table: string,
  rows: ReadonlyArray<Record<string, unknown>>,
) =>
  Arr.isReadonlyArrayNonEmpty(rows)
    ? sql`INSERT INTO ${sql(table)} ${sql.insert(rows)}`
    : Effect.succeed([]);

/** Half away from zero. */
export const round = (value: number, dp: number) => {
  const factor = 10 ** dp;
  return Math.sign(value) * (Math.round(Math.abs(value) * factor + 1e-9) / factor);
};

/** A linerboard combination as stored: null when blank or cleared. */
export const combinationColumn = (input: {
  readonly boardCombination?: BoardCombination | null | undefined;
}): Record<string, unknown> => {
  if (input.boardCombination === undefined) return {};
  const combination = cleanCombination(input.boardCombination);
  return { board_combination: combination === null ? null : JSON.stringify(combination) };
};
