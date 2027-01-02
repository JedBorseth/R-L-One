import type { LinkProps } from "@tanstack/react-router";
import type { RowData } from "@tanstack/react-table";
import type { ComponentProps } from "react";
import {
  DataTable,
  DataTableColumnHeader,
  type DataTableInstance,
  type SubRow,
} from "@/components/data-table/data-table";
import { DataTableScrollRows } from "@/components/data-table/infinite";

export const Dash = () => <span className="text-muted-foreground/60">—</span>;

interface Sortable {
  readonly column: ComponentProps<typeof DataTableColumnHeader<RowData, never>>["column"];
}

export const head =
  (title: string) =>
  ({ column }: { readonly column: unknown }) => (
    <DataTableColumnHeader column={column as Sortable["column"]} title={title} />
  );

export const titled = <M extends object>(title: string, meta?: M) => ({
  header: head(title),
  meta: { label: title, ...meta },
});

export const RECORD_ROWS = 25;

export function RecordTable<T extends RowData>({
  table,
  noun,
  getRowLink,
  linkColumn,
  subRows,
}: {
  readonly table: DataTableInstance<T>;
  readonly noun: string;
  readonly getRowLink?: ((row: T) => LinkProps) | undefined;
  readonly linkColumn?: string;
  readonly subRows?: (row: T) => ReadonlyArray<SubRow>;
}) {
  return (
    <div className="space-y-4">
      <DataTable<T>
        table={table}
        dense
        {...(getRowLink && { getRowLink })}
        {...(linkColumn && { linkColumn })}
        {...(subRows && { subRows })}
      />
      {table.getFilteredRowModel().rows.length > RECORD_ROWS && (
        <DataTableScrollRows table={table} noun={noun} step={RECORD_ROWS} />
      )}
    </div>
  );
}
