import type { ReactNode } from "react";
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
    return <p className="text-muted-foreground py-10 text-center text-sm">{empty}</p>;
  }
  return (
    <div className="space-y-2">
      <div className="relative w-full overflow-x-auto">
        <table className="w-full caption-bottom border-separate border-spacing-0 text-sm">
          <thead>
            <tr>
              {columns.map((column, i) => (
                <th
                  key={i}
                  className={cn(
                    "text-muted-foreground bg-muted/40 h-9 border-y px-3 text-left text-xs font-medium whitespace-nowrap first:rounded-l-md first:border-l first:pl-4 last:rounded-r-md last:border-r last:pr-4",
                    column.numeric && "text-right",
                    column.className,
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={rowKey(row)} className="transition-colors hover:bg-muted/50">
                {columns.map((column, i) => (
                  <td
                    key={i}
                    className={cn(
                      "border-border/70 h-11 border-b px-3 whitespace-nowrap first:pl-4 last:pr-4",
                      column.numeric && "text-right tabular",
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {limit !== undefined && rows.length >= limit && (
        <p className="text-muted-foreground text-xs">
          Showing the first {limit}. Narrow the filters to see the rest.
        </p>
      )}
    </div>
  );
}
