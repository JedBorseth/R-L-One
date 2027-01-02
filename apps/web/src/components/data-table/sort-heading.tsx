import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon, Loader2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { cn } from "@/lib/utils";

/** What a row sorts by. Nothing (null, undefined, "") comes last either way. */
export type SortValue = string | number | Date | null | undefined;

interface Sorting {
  /** The column's name (`columnIds`). */
  readonly column: string;
  readonly desc: boolean;
}

/** An instant as a number, to sort by. */
const sortable = (value: SortValue) => (value instanceof Date ? value.getTime() : value);

const inText = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

export const blank = (value: unknown) => value === null || value === undefined || value === "";

/** Figures by size, words by letter and number, and nothing last. */
export const inOrder = (a: unknown, b: unknown) => {
  if (blank(a) || blank(b)) return Number(blank(a)) - Number(blank(b));
  if (typeof a === "number" && typeof b === "number") return a - b;
  return inText.compare(String(a), String(b));
};

/** The rows in the order of `by`, those with nothing in the column last. */
export const sortRows = <T,>(
  rows: ReadonlyArray<T>,
  by: (row: T) => SortValue,
  desc: boolean,
): ReadonlyArray<T> =>
  rows
    .map((row) => ({ row, value: sortable(by(row)) }))
    .sort((a, b) => {
      const order = inOrder(a.value, b.value);
      return desc && !blank(a.value) && !blank(b.value) ? -order : order;
    })
    .map(({ row }) => row);

export const sortIcon = (sorted: "asc" | "desc" | false | undefined) =>
  sorted ? (sorted === "asc" ? ArrowUpIcon : ArrowDownIcon) : ChevronsUpDownIcon;

/** A heading that sorts: up, then down, then back to the order the rows came in. */
export function SortHeading({
  children,
  sorted,
  right,
  waiting = false,
  onSort,
}: {
  readonly children: ReactNode;
  /** The rows still to come are being loaded to sort them all. */
  readonly waiting?: boolean;
  readonly sorted: "asc" | "desc" | undefined;
  readonly right: boolean | undefined;
  readonly onSort: () => void;
}) {
  const Icon = waiting ? Loader2Icon : sortIcon(sorted);
  return (
    <button
      type="button"
      onClick={onSort}
      className={cn(
        "hover:text-foreground -mx-1.5 inline-flex h-7 items-center gap-1 rounded px-1.5 transition-colors compact:h-6",
        sorted && "text-foreground",
        right && "flex-row-reverse",
        // At the table's edge its room around the words would stick out past it.
        "[.pr-0>&]:mr-0 [.pr-0>&]:pr-0",
      )}
    >
      {children}
      <Icon
        className={cn(
          "size-3.5 shrink-0 print:hidden",
          waiting && "animate-spin",
          !sorted && "opacity-40",
        )}
      />
    </button>
  );
}

/** How a table is sorted now: by which column, and up, then down, then as the rows came. */
export const useSorting = () => {
  const [sorting, setSorting] = useState<Sorting | undefined>(undefined);
  return {
    sorting,
    clear: () => setSorting(undefined),
    next: (column: string) =>
      setSorting((now) =>
        now?.column !== column
          ? { column, desc: false }
          : now.desc
            ? undefined
            : { column, desc: true },
      ),
    /** Undefined for a column the rows are not sorted by. */
    by: (column: string) =>
      sorting?.column !== column ? undefined : sorting.desc ? ("desc" as const) : ("asc" as const),
  };
};

/** `aria-sort` of a heading that sorts. */
export const ariaSort = (sorted: "asc" | "desc" | false | undefined) =>
  sorted ? (`${sorted}ending` as const) : ("none" as const);

/**
 * Sorting for a table written out by hand: what each heading sorts by, by its name. `th` gives the
 * heading its words, its button and `aria-sort`: `<th {...sort.th("Due")} />`.
 */
export const useSortedRows = <T,>(
  rows: ReadonlyArray<T>,
  by: Readonly<Record<string, (row: T) => SortValue>>,
) => {
  const sorts = useSorting();
  const value = sorts.sorting && by[sorts.sorting.column];
  return {
    rows: sorts.sorting && value ? sortRows(rows, value, sorts.sorting.desc) : rows,
    th: (column: string, right = false) => ({
      "aria-sort": ariaSort(sorts.by(column)),
      children: (
        <SortHeading sorted={sorts.by(column)} right={right} onSort={() => sorts.next(column)}>
          {column}
        </SortHeading>
      ),
    }),
  };
};
