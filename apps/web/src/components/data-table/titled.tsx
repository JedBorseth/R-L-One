import type { Column, ColumnMeta, RowData } from "@tanstack/react-table";
import { DataTableColumnHeader } from "./data-table";
import type { DataTableFeatures } from "./features";

/** A column's heading and, for the column menu and the filters, its `meta`, both called `label`. */
export const titled = <Meta extends Partial<ColumnMeta<DataTableFeatures, RowData, unknown>>>(
  label: string,
  meta?: Meta,
) => ({
  header: <TData extends RowData, TValue>({
    column,
  }: {
    readonly column: Column<DataTableFeatures, TData, TValue>;
  }) => <DataTableColumnHeader column={column} title={label} />,
  meta: { label, ...meta },
});
