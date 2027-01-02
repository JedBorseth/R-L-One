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

/** A column's heading, which sorts it. */
export const head =
  (title: string) =>
  ({ column }: { readonly column: unknown }) => (
    <DataTableColumnHeader column={column as Sortable["column"]} title={title} />
  );

/** `head`, and the same words where the columns are listed. */
export const titled = <M extends object>(title: string, meta?: M) => ({
  header: head(title),
  meta: { label: title, ...meta },
});

/** Rows a record-page table shows at a time. */
export const RECORD_ROWS = 25;

/** A record-page table: no toolbar, and a foot only when there are more than the first rows. */
export function RecordTable<T extends RowData>({
  table,
  noun,
  getRowLink,
  linkColumn,
  subRows,
}: {
  readonly table: DataTableInstance<T>;
  /** What the rows are, plural ("orders"). */
  readonly noun: string;
  /** The record a row opens, as a real link (Ctrl-click opens it in a new tab). */
  readonly getRowLink?: ((row: T) => LinkProps) | undefined;
  /** The column holding the record's number, which carries the link. */
  readonly linkColumn?: string;
  /** Lines under an open row (`DataTable`). */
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
