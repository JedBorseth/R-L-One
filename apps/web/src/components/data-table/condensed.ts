/**
 * The compact-view look of `DataTable`, for what it does not draw. Roomy view keeps each
 * table's own sizes, and nothing here prints (`compact:` is for screens).
 */

/**
 * For the `<table>` of a hand-made table: the rows, rules and headings of `DataTable` in compact
 * view. In roomy view it only keeps the columns apart, where the cells set no padding of their
 * own (`:where`, so any they do set wins).
 */
export const condensedTable =
  "[:where(&_:is(th,td))]:px-2 compact:text-[13px] compact:[&_th]:h-(--row-head-h) compact:[&_th]:border-r compact:[&_th]:border-foreground/15 compact:[&_th]:bg-muted compact:[&_th]:px-(--row-px) compact:[&_th]:py-0 compact:[&_td]:h-(--row-h) compact:[&_td]:border-r compact:[&_td]:border-foreground/15 compact:[&_td]:px-(--row-px) compact:[&_td]:py-0.5 compact:[&_tr>:last-child]:border-r-0";

/** For a cell with a note under its text (a name under a code): beside it in compact view. */
export const cellWithNote =
  "flex flex-col leading-tight compact:flex-row compact:items-baseline compact:gap-2";

/**
 * Around a second badge in a Status cell: in compact view it goes beside the first as coloured
 * words, without the pill and dot, so the row stays on one line and the column hardly widens.
 */
export const besideStatus =
  "compact:[&>span]:h-auto compact:[&>span]:bg-transparent compact:[&>span]:px-0 compact:[&>span]:text-[11px] compact:[&>span>span]:hidden";
