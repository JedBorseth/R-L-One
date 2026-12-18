import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

/**
 * A list that is too wide for the screen drops its least needed columns instead of scrolling
 * sideways. A column says how much it can be spared with `meta.priority` (3 goes first, then 2,
 * then 1); one without a priority always stays. The columns dropped are still reachable: the
 * list's View menu shows them, unticked, and ticking one brings it back (and keeps it, even if
 * the list then scrolls). A table with no View menu says under it which columns it left out.
 *
 * The state is per table instance, shared by the table and its toolbar.
 */
interface FitState {
  /** Columns left out to fit. */
  hidden: ReadonlySet<string>;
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
    state = { hidden: NONE, kept: new Set(), menus: 0, listeners: new Set() };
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
 * Leaves out `columns`' spare ones, by priority, while the table in `scroller` is wider than
 * it. `columns` are the visible ones in order, with their priority.
 */
export function useFitToWidth(
  table: object,
  scroller: RefObject<HTMLElement | null>,
  columns: ReadonlyArray<{ readonly id: string; readonly priority: number | undefined }>,
) {
  const state = stateOf(table);
  const key = `${columns.map((c) => `${c.id}:${c.priority ?? ""}`).join()} ${[...state.kept].join()}`;
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    /** The columns to leave out, in order: priority 3 first, the rightmost first within one. */
    const order = () =>
      columns
        .map((c, at) => ({ ...c, at }))
        .filter(
          (c): c is { id: string; priority: number; at: number } =>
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
    /** A column's width now, from its heading (`data-col`). */
    const widthOf = (id: string) =>
      box.querySelector(`th[data-col="${CSS.escape(id)}"]`)?.getBoundingClientRect().width ?? 0;
    const measure = () => {
      const room = box.clientWidth;
      if (room === 0) return;
      const wide = box.scrollWidth;
      const ids = order();
      if (wide > room + 1) {
        // Leave out as many as it takes, at once.
        let next = level;
        let over = wide - room;
        while (over > 0 && next < ids.length) {
          needs.set(next, room + over);
          over -= Math.max(widthOf(ids[next] as string), 1);
          next += 1;
        }
        if (next !== level) apply(next);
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
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    const inner = box.firstElementChild;
    if (inner) sizes.observe(inner);
    apply(0);
    measure();
    return () => {
      sizes.disconnect();
      if (state.hidden.size > 0) {
        state.hidden = NONE;
        bump(state);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, scroller, key]);
}
