/**
 * `DataTable`'s compact view, for what it does not draw. Roomy view keeps each table's own sizes,
 * and nothing here prints.
 */

/**
 * A hand-made `<table>`. In roomy view it only keeps the columns apart (`:where`, so a cell's own
 * padding wins).
 */
export const condensedTable =
  "[:where(&_:is(th,td))]:px-2 compact:text-[13px] compact:[&_th]:h-(--row-head-h) compact:[&_th]:border-r compact:[&_th]:border-foreground/15 compact:[&_th]:bg-muted compact:[&_th]:px-(--row-px) compact:[&_th]:py-0 compact:[&_td]:h-(--row-h) compact:[&_td]:border-r compact:[&_td]:border-foreground/15 compact:[&_td]:px-(--row-px) compact:[&_td]:py-0.5 compact:[&_tr>:last-child]:border-r-0";

/** A cell with a note beside its text, on one line. */
export const cellWithNote = "flex items-baseline gap-2 leading-tight";

/**
 * Round a second badge in a Status cell: in compact view coloured words without pill or dot, so the
 * row stays on one line.
 */
export const besideStatus =
  "compact:[&>span]:h-auto compact:[&>span]:bg-transparent compact:[&>span]:px-0 compact:[&>span]:text-[11px] compact:[&>span>span]:hidden";
