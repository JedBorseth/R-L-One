import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { Column } from "@/components/data-table";
import { condensedTable } from "@/components/data-table/condensed";
import { useFitColumns, useFitToWidth } from "@/components/data-table/fit";
import { TableFrame } from "@/components/data-table/frozen";
import { useGrowingRows } from "@/components/data-table/growing";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const compare = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Rows in the order of `by`, those with nothing in the column last either way. */
const sorted = <T,>(rows: ReadonlyArray<T>, by: NonNullable<Column<T>["sort"]>, desc: boolean) => {
  const blank = (v: unknown) => v === null || v === undefined || v === "";
  return [...rows].sort((a, b) => {
    const [x, y] = [by(a), by(b)];
    if (blank(x) || blank(y)) return Number(blank(x)) - Number(blank(y));
    const order =
      typeof x === "number" && typeof y === "number"
        ? x - y
        : compare.compare(String(x), String(y));
    return desc ? -order : order;
  });
};

/**
 * The plain `DataTable`'s columns (sorted by their headings, left out by `priority` when the
 * screen is too narrow) for a table that needs what it has no room for: a name of its own for
 * screen readers and tests, attributes on its rows, or rows that wait for Load more.
 */
export function LabelledTable<T>({
  label,
  rows: given,
  columns,
  rowKey,
  rowProps,
  auto = true,
  footClassName,
}: {
  /** The table's accessible name. */
  readonly label: string;
  readonly rows: ReadonlyArray<T>;
  readonly columns: ReadonlyArray<Column<T>>;
  readonly rowKey: (row: T) => string | number;
  readonly rowProps?: (row: T) => {
    readonly className?: string | undefined;
    readonly "data-testid"?: string;
  };
  /** False where the page goes on under the table: more rows only with Load more. */
  readonly auto?: boolean;
  /** Space around what is under the table. */
  readonly footClassName?: string;
}) {
  const [sorting, setSorting] = useState<{ readonly at: number; readonly desc: boolean }>();
  const by = sorting && columns[sorting.at]?.sort;
  const rows = useMemo(
    () => (by && sorting ? sorted(given, by, sorting.desc) : given),
    // The columns are often made anew each render: which one sorts is what counts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [given, sorting, by === undefined],
  );
  const nextSort = (at: number) =>
    setSorting((now) =>
      now?.at !== at ? { at, desc: false } : now.desc ? undefined : { at, desc: true },
    );

  const instance = useRef({});
  const scroller = useRef<HTMLDivElement>(null);
  const fit = useFitColumns(instance.current);
  useFitToWidth(
    instance.current,
    scroller,
    columns.map((c, at) => ({ id: String(at), priority: c.priority, numeric: c.numeric })),
    rows.length > 0,
  );
  const shown = columns.flatMap((column, at) =>
    fit.hidden.has(String(at)) ? [] : [{ column, at }],
  );
  const leftOut = columns.flatMap((column, at) =>
    fit.hidden.has(String(at)) ? [{ column, at }] : [],
  );
  const { drawn, foot } = useGrowingRows(rows.length, { id: label, auto });

  return (
    <TableFrame
      scrollerRef={scroller}
      footer={
        (leftOut.length > 0 || foot) && (
          <div className={cn("mt-2 space-y-2", footClassName)}>
            {leftOut.length > 0 && (
              <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs print:hidden">
                <span>
                  Left out to fit the screen: {leftOut.map(({ column }) => column.header).join(", ")}
                </span>
                <Button
                  type="button"
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={() => fit.keep(leftOut.map(({ at }) => String(at)))}
                >
                  Show them
                </Button>
              </p>
            )}
            {foot}
          </div>
        )
      }
    >
      <table className={cn("w-full text-sm", condensedTable)} aria-label={label}>
        <thead data-slot="table-header" className="text-muted-foreground text-xs">
          <tr className="border-b text-left">
            {shown.map(({ column, at }) => {
              const order = by && sorting?.at === at ? (sorting.desc ? "desc" : "asc") : undefined;
              const Icon =
                order === "asc"
                  ? ArrowUpIcon
                  : order === "desc"
                    ? ArrowDownIcon
                    : ChevronsUpDownIcon;
              return (
                <th
                  key={at}
                  data-col={at}
                  aria-sort={
                    column.sort &&
                    (order === "asc" ? "ascending" : order === "desc" ? "descending" : "none")
                  }
                  className={cn(
                    "py-2 font-medium whitespace-nowrap",
                    column.numeric && "text-right",
                    column.className,
                  )}
                >
                  {column.sort ? (
                    <button
                      type="button"
                      onClick={() => nextSort(at)}
                      className={cn(
                        "hover:text-foreground inline-flex items-center gap-1 rounded transition-colors",
                        order && "text-foreground",
                        column.numeric && "flex-row-reverse",
                      )}
                    >
                      {column.header}
                      <Icon className={cn("size-3.5 print:hidden", !order && "opacity-40")} />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, drawn).map((row) => {
            const { className, ...props } = rowProps?.(row) ?? {};
            return (
              <tr
                key={rowKey(row)}
                {...props}
                className={cn("border-b last:border-b-0", className)}
              >
                {shown.map(({ column, at }) => (
                  <td
                    key={at}
                    data-col={at}
                    className={cn(
                      "py-2 whitespace-nowrap",
                      column.numeric && "text-right tabular",
                      column.className,
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </TableFrame>
  );
}
