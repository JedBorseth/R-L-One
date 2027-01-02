import type { Column } from "@/components/data-table";
import { fillColumn, OneLine } from "@/components/one-line";
import { column } from "@/components/setup/setup-parts";
import { qty } from "@/lib/format";

/** The long column of a list, which takes the room the others leave. */
export const wide = <T,>(
  header: string,
  value: (row: T) => string | null,
  more: Partial<Column<T>> = {},
) =>
  column(header, value, (words) => <OneLine fill>{words}</OneLine>, {
    className: fillColumn,
    ...more,
  });

/** Shows a figure there may be none of: a dash for 0. */
export const some =
  (show: (value: number) => string = qty) =>
  (value: number) =>
    value > 0 ? show(value) : "—";

/** A column only some staff have, or none. */
export const only = <T,>(may: boolean, ...columns: ReadonlyArray<Column<T>>) =>
  may ? columns : [];
