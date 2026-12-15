import type { RowData } from "@tanstack/react-table";
import { DownloadIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { todayIso } from "@/lib/format";
import type { DataTableInstance } from "./data-table";

/**
 * Downloads a list as a CSV file Excel opens: the rows the table shows after its search,
 * filters and sort, on every page, with every column in `columns` (hidden ones included).
 * The rows are the ones the server already sent, blanked as the user may see them, so an
 * export never shows more than the screen does. Put it in the list's `DataTableToolbar`.
 */
export function ExportCsvButton<TData extends RowData>({
  table,
  columns,
  filename,
}: {
  readonly table: DataTableInstance<TData>;
  readonly columns: ReadonlyArray<CsvColumn<TData>>;
  /** The file's name without date or extension: "customers" saves customers-2026-12-15.csv. */
  readonly filename: string;
}) {
  const rows = table.getPrePaginatedRowModel().rows;
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8"
      disabled={rows.length === 0}
      onClick={() =>
        downloadCsv(
          `${filename}-${todayIso()}.csv`,
          csvOf(
            columns,
            rows.map((row) => row.original),
          ),
        )
      }
    >
      <DownloadIcon />
      Export CSV
    </Button>
  );
}
