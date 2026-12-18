import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

/**
 * A list that is too wide for the screen drops its least needed columns instead of scrolling
 * sideways. Columns of long text wrap first (`useFitWrapped`). Then a column says how much it can
 * be spared with `meta.priority` (3 goes first, then 2, then 1); one without a priority always
 * stays. A table that sets no priorities leaves out columns from the right, except the first
 * and those staff act on (`actedOn`). The columns dropped are still reachable: the
 * list's View menu shows them, unticked, and ticking one brings it back (and keeps it, even if
 * the list then scrolls). A table with no View menu says under it which columns it left out.
 *
 * The state is per table instance, shared by the table and its toolbar.
 */
interface FitState {
  /** Columns left out to fit. */
  hidden: ReadonlySet<string>;
  /** Columns of long text that wrap to fit. */
  wrapped: ReadonlySet<string>;
  /** Columns the user brought back: never left out again. */
  readonly kept: Set<string>;
  /** How many View menus show this table's columns. */
  menus: number;
  readonly listeners: Set<() => void>;
}

const NONE: ReadonlySet<string> = new Set();
/** Room a left-out column needs beyond its own width before it comes back. */
const SPARE = 24;
const states = new WeakMap<object, FitState>();

const stateOf = (table: object): FitState => {
  let state = states.get(table);
  if (!state) {
    state = { hidden: NONE, wrapped: NONE, kept: new Set(), menus: 0, listeners: new Set() };
    states.set(table, state);
  }
  return state;
};

const changed = (state: FitState) => {
  for (const listener of state.listeners) listener();
};

/** A snapshot that changes whenever anything in the state does. */
const versions = new WeakMap<FitState, number>();
const bump = (state: FitState) => {
  versions.set(state, (versions.get(state) ?? 0) + 1);
  changed(state);
};

const useFitState = (table: object) => {
  const state = stateOf(table);
  useSyncExternalStore(
    (listener) => {
      state.listeners.add(listener);
      return () => state.listeners.delete(listener);
    },
    () => versions.get(state) ?? 0,
    () => 0,
  );
  return state;
};

/** The columns `table` leaves out to fit, and a way to bring one back. */
export function useFitColumns(table: object) {
  const state = useFitState(table);
  return {
    hidden: state.hidden,
    hasMenu: state.menus > 0,
    keep: (ids: ReadonlyArray<string>) => {
      for (const id of ids) state.kept.add(id);
      state.hidden = new Set([...state.hidden].filter((id) => !ids.includes(id)));
      bump(state);
    },
    /** The user hid the column themselves: it may be left out to fit again later. */
    release: (id: string) => {
      if (state.kept.delete(id)) bump(state);
    },
  };
}

/** Counts a View menu for `table`, so the table needn't say what it left out. */
export function useFitMenu(table: object) {
  const state = stateOf(table);
  useLayoutEffect(() => {
    state.menus += 1;
    bump(state);
    return () => {
      state.menus -= 1;
      bump(state);
    };
  }, [state]);
}

/**
 * Headings of columns staff act on: what is due, what state a record is in, how much is still
 * to come or to ship. A table that sets no priorities never leaves these out (`useFitToWidth`).
 */
const ACTED_ON =
  /\b(status|state|stage|due|ship|ships|shipped|deliver|delivery|to come|to make|to ship|outstanding|left|balance|qty|quantity|quantities|ordered|required|need|needed|short)\b/i;

/** Whether a column headed `label` is one staff act on, so it never drops out by default. */
export const actedOn = (label: string | undefined) => label !== undefined && ACTED_ON.test(label);

export interface FitColumn {
  readonly id: string;
  /** `meta.priority`: 3 is left out first. */
  readonly priority: number | undefined;
  /**
   * Never left out by default, in a table that sets no priorities: the column that names the
   * row, a checkbox or action menu, or one staff act on (`actedOn`).
   */
  readonly keep?: boolean | undefined;
  /** Numbers: never wrapped. */
  readonly numeric?: boolean | undefined;
}

/** Text at least this long, with a space in it, is long text: its column may wrap. */
const LONG_TEXT = 24;

/**
 * Columns holding long text (a name, a description, a reference): ones whose cells (`td` with
 * `data-col`) hold text of `LONG_TEXT` characters or more with a space, and no field or button.
 */
const longTextColumns = (box: HTMLElement, columns: ReadonlyArray<FitColumn>) => {
  const found: Array<string> = [];
  for (const column of columns) {
    if (column.numeric) continue;
    const cells = box.querySelectorAll<HTMLElement>(`td[data-col="${CSS.escape(column.id)}"]`);
    let long = false;
    let n = 0;
    for (const cell of cells) {
      if (++n > 200) break;
      const text = cell.textContent?.trim() ?? "";
      if (text.length < LONG_TEXT || !/\s/.test(text)) continue;
      if (cell.querySelector("input, select, textarea, button, [role=checkbox], [role=combobox]"))
        continue;
      long = true;
      break;
    }
    if (long) found.push(column.id);
  }
  return found;
};

/** Columns `table` wraps to fit (they hold long text), shared by its cells. */
export function useFitWrapped(table: object): ReadonlySet<string> {
  return useFitState(table).wrapped;
}

/**
 * Fits the table in `scroller` to its width. First, columns of long text wrap onto more lines;
 * then, while it is still too wide, its spare columns are left out by priority. `columns` are
 * the visible ones in order. A table that sets no priority on any column leaves out its columns
 * from the right instead, all but the first and those marked `keep`.
 */
export function useFitToWidth(
  table: object,
  scroller: RefObject<HTMLElement | null>,
  given: ReadonlyArray<FitColumn>,
) {
  const state = stateOf(table);
  const anyPriority = given.some((c) => c.priority !== undefined);
  const columns = anyPriority
    ? given
    : given.map((c, at) => ({ ...c, priority: at === 0 || c.keep ? undefined : 1 }));
  const key = `${columns.map((c) => `${c.id}:${c.priority ?? ""}:${c.numeric ? 1 : ""}`).join()} ${[...state.kept].join()}`;
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    /** The columns to leave out, in order: priority 3 first, the rightmost first within one. */
    const order = () =>
      columns
        .map((c, at) => ({ ...c, at }))
        .filter(
          (c): c is FitColumn & { priority: number; at: number } =>
            c.priority !== undefined && !state.kept.has(c.id),
        )
        .sort((a, b) => b.priority - a.priority || b.at - a.at)
        .map((c) => c.id);
    let level = 0;
    /** How wide the table was with the first `level` columns left out, when too wide. */
    const needs = new Map<number, number>();
    const apply = (next: number) => {
      level = next;
      const hidden = new Set(order().slice(0, level));
      const same =
        hidden.size === state.hidden.size && [...hidden].every((id) => state.hidden.has(id));
      if (same) return;
      state.hidden = hidden;
      bump(state);
    };
    let frame = 0;
    const later = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    /** A column's width now, from its heading (`data-col`). */
    const widthOf = (id: string) =>
      box.querySelector(`th[data-col="${CSS.escape(id)}"]`)?.getBoundingClientRect().width ?? 0;
    function measure() {
      const room = box?.clientWidth ?? 0;
      if (!box || room === 0) return;
      const wide = box.scrollWidth;
      const ids = order();
      if (wide > room + 1) {
        // Long text wraps before any column is left out. A wrapped column stays wrapped: with
        // room to spare it is as wide as its text anyway.
        const wrap = longTextColumns(
          box,
          columns.filter((c) => !state.wrapped.has(c.id) && !state.hidden.has(c.id)),
        );
        if (wrap.length > 0) {
          state.wrapped = new Set([...state.wrapped, ...wrap]);
          bump(state);
          later();
          return;
        }
        // Leave out as many as it takes, at once.
        let next = level;
        let over = wide - room;
        while (over > 0 && next < ids.length) {
          needs.set(next, room + over);
          over -= Math.max(widthOf(ids[next] as string), 1);
          next += 1;
        }
        if (next !== level) {
          apply(next);
          later();
        }
        return;
      }
      // With room to spare: a column coming back can make the page tall enough to need a
      // scroll bar, which takes the room away again.
      let next = level;
      while (next > 0) {
        const before = needs.get(next - 1);
        if (before !== undefined && before + SPARE > room) break;
        next -= 1;
        if (before === undefined) break;
      }
      if (next !== level) apply(next);
    }
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    const inner = box.firstElementChild;
    if (inner) sizes.observe(inner);
    apply(0);
    measure();
    return () => {
      cancelAnimationFrame(frame);
      sizes.disconnect();
      if (state.hidden.size > 0) {
        state.hidden = NONE;
        bump(state);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, scroller, key]);
}
