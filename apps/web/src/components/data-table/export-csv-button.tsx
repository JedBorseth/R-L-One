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
  /** The columns, or what gives them for the rows saved, loaded when somebody asks for the file. */
  readonly columns:
    | Columns<Row>
    | ((rows: ReadonlyArray<Row>) => Columns<Row> | Promise<Columns<Row>>);
  /** Without date or extension. */
  readonly filename: string;
  readonly fetchAll?: FetchAll<Row> | undefined;
}

/**
 * Export CSV for a list that is not a `useDataTable`, of `rows` or what `fetchAll` brings. One that
 * takes more than one request says how far it is, so it is seen to be working.
 */
export function ExportRowsButton<Row>({
  rows,
  columns,
  filename,
  fetchAll,
  loading = false,
}: ExportProps<Row> & {
  readonly rows: ReadonlyArray<Row>;
  /** `rows` is not the whole list yet. */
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
 * Saves the rows a table shows after its search, filters and sort, with every column in `columns`;
 * of a list the server pages, `fetchAll` brings them all. The server blanks what the user may not
 * see, so an export never shows more than the screen.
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
