import type { Column } from "@/components/data-table";

/** Columns a list has only sometimes: for staff who see costs, or when a row fills them. */
export const columnIf = <T>(
  shown: boolean,
  ...columns: ReadonlyArray<Column<T>>
): ReadonlyArray<Column<T>> => (shown ? columns : []);
