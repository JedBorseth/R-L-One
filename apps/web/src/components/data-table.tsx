import type { ReactNode } from "react";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export interface Column<T> {
  header: ReactNode;
  cell: (row: T) => ReactNode;
  /** Right-align numbers. */
  numeric?: boolean;
  className?: string;
}

/**
 * A read-only table of rows. `limit` is the page size the list RPC was called with: when the
 * result fills it, a note says more rows exist than are shown.
 */
export function DataTable<T>({
  rows,
  columns,
  rowKey,
  empty = "Nothing to show.",
  limit,
}: {
  rows: ReadonlyArray<T>;
  columns: ReadonlyArray<Column<T>>;
  rowKey: (row: T) => string | number;
  empty?: ReactNode;
  limit?: number;
}) {
  if (rows.length === 0) {
    return <p className="text-muted-foreground py-6 text-center text-sm">{empty}</p>;
  }
  return (
    <div className="space-y-2">
      <Table>
        <TableHeader>
          <TableRow>
            {columns.map((column, i) => (
              <TableHead key={i} className={cn(column.numeric && "text-right", column.className)}>
                {column.header}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => (
            <TableRow key={rowKey(row)}>
              {columns.map((column, i) => (
                <TableCell
                  key={i}
                  className={cn(column.numeric && "text-right tabular-nums", column.className)}
                >
                  {column.cell(row)}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {limit !== undefined && rows.length >= limit && (
        <p className="text-muted-foreground text-xs">
          Showing the first {limit}. Narrow the filters to see the rest.
        </p>
      )}
    </div>
  );
}
