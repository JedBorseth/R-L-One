import { createContext } from "react";
import type { CsvColumn, CsvValue } from "@/lib/csv";
import { dateTimeForCsv } from "@/lib/format";
import type { FetchAll } from "@/lib/paged-list";

/**
 * What an exporting `DataTable` (`exportAs`) needs to know of the view that loads its rows, so
 * the file holds the whole list: `PagedView` gives the way to fetch every row, and `QueryView`
 * says when a list it loads page after page is not all there yet.
 */
export const ListRows = createContext<{
  // biome-ignore lint/suspicious/noExplicitAny: the rows of the table inside, whatever they are.
  readonly fetchAll?: FetchAll<any>;
  readonly loading?: boolean;
  /** Loads every row, for a heading that sorts them here (`InfiniteList.loadAll`). */
  readonly loadAll?: () => void;
}>({});

/** What a plain table's column writes to a CSV file. */
interface ExportedColumn<T> {
  readonly header: unknown;
  readonly sort?: ((row: T) => CsvValue | Date | undefined) | null;
  readonly csv?: ((row: T) => CsvValue | undefined) | ReadonlyArray<CsvColumn<T>>;
}

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;
const asCsv = (value: CsvValue | Date | undefined): CsvValue =>
  value === undefined
    ? null
    : value instanceof Date
      ? dateTimeForCsv(value)
      : typeof value === "string" && TIMESTAMP.test(value)
        ? dateTimeForCsv(new Date(value))
        : value;

/**
 * A plain table's columns as a CSV file's: each column's `csv`, else what it sorts by, under its
 * heading. A column with neither (row buttons, a tick box) is not data and is left out.
 */
export const csvColumnsOf = <T>(
  columns: ReadonlyArray<ExportedColumn<T>>,
): ReadonlyArray<CsvColumn<T>> =>
  columns.flatMap(({ header, sort, csv }): ReadonlyArray<CsvColumn<T>> => {
    if (typeof csv === "object") return csv;
    const value = csv ?? sort ?? undefined;
    if (value === undefined || typeof header !== "string") return [];
    return [{ header, value: (row) => asCsv(value(row)) }];
  });
