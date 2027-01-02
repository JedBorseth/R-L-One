import type { RowData } from "@tanstack/react-table";
import { DownloadIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { type CsvColumn, csvOf, downloadCsv } from "@/lib/csv";
import { rowsSoFar, todayIso } from "@/lib/format";
import type { FetchAll } from "@/lib/paged-list";
import type { DataTableInstance } from "./data-table";

type Columns<Row> = ReadonlyArray<CsvColumn<Row>>;

interface ExportProps<Row> {
  /**
   * The columns, or what gives them for the rows saved: as many prices as any has, or a list's
   * columns from `components/exports`, loaded when somebody asks for the file.
   */
  readonly columns:
    | Columns<Row>
    | ((rows: ReadonlyArray<Row>) => Columns<Row> | Promise<Columns<Row>>);
  /** The file's name without date or extension: "customers" saves customers-2026-12-15.csv. */
  readonly filename: string;
  /** Every row that matches, for a list the server pages: see `ExportCsvButton`. */
  readonly fetchAll?: FetchAll<Row> | undefined;
}

/**
 * Export CSV for a list that is not a `useDataTable`: saves `rows`, or what `fetchAll` brings.
 * A plain `DataTable` puts it above itself when given `exportAs`.
 *
 * A list long enough to take more than one request says how many rows it has so far while it
 * fetches, so a slow export is seen to be working.
 */
export function ExportRowsButton<Row>({
  rows,
  columns,
  filename,
  fetchAll,
  loading = false,
}: ExportProps<Row> & {
  readonly rows: ReadonlyArray<Row>;
  /** Later rows are still on their way, and `rows` is not the whole list yet. */
  readonly loading?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [fetched, setFetched] = useState<number | null>(null);
  const save = async () => {
    setBusy(true);
    try {
      const saved = fetchAll ? await fetchAll(setFetched) : rows;
      const shown = typeof columns === "function" ? await columns(saved) : columns;
      downloadCsv(`${filename}-${todayIso()}.csv`, csvOf(shown, saved));
    } catch {
      toast.error("Couldn't export the list. Try again.");
    } finally {
      setBusy(false);
      setFetched(null);
    }
  };
  return (
    <Button
      variant="outline"
      size="sm"
      className="h-8 tabular-nums"
      disabled={rows.length === 0 || busy || loading}
      onClick={() => void save()}
    >
      {busy || loading ? <Loader2Icon className="animate-spin" /> : <DownloadIcon />}
      {fetched === null ? "Export CSV" : `Exporting… ${rowsSoFar(fetched)}`}
    </Button>
  );
}

/**
 * Downloads a list as a CSV file Excel opens: the rows the table shows after its search,
 * filters and sort, on every page, with every column in `columns` (hidden ones included).
 * The rows are the ones the server sends, blanked as the user may see them, so an export
 * never shows more than the screen does. Put it in the list's `DataTableToolbar`.
 *
 * A list the server pages (`useInfiniteList`) passes its `fetchAll`, so the file holds every
 * row that matches, not only the pages scrolled to.
 */
export function ExportCsvButton<TData extends RowData>({
  table,
  ...props
}: ExportProps<TData> & {
  readonly table: DataTableInstance<TData>;
  readonly loading?: boolean;
}) {
  const rows = table.getPrePaginatedRowModel().rows.map((row) => row.original);
  return <ExportRowsButton rows={rows} {...props} />;
}
