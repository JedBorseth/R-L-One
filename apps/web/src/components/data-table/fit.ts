import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A list that is too wide for the screen drops its least needed columns instead of scrolling
 * sideways. A row stays on one line while it can: the headings wrap onto two lines and the
 * reference columns (`meta.priority` 3) are left out first. Then columns of long text (names,
 * descriptions) wrap onto more lines (never a date or a size), a customer's or supplier's name
 * beside its code (`purchasing/cells.tsx`) is narrowed as far as the table needs, onto more lines, and then
 * more columns are left out, 2 before 1 before 0. An amount
 * with its Canadian figure beside it puts that underneath. A word is
 * split only when all that is not enough. A column without a priority always stays, and so does one holding a
 * control (a button, a tick box, a field, a menu). A table that sets no priorities leaves out
 * columns from the right, except the first and those staff act on (`actedOn`), but not on a
 * phone, where such a table scrolls sideways under its pinned headings. The columns dropped are still reachable: the
 * list's View menu shows them, unticked, and ticking one brings it back (and keeps it, even if
 * the list then scrolls). A table with no View menu says under it which columns it left out.
 *
 * The state is per table, shared by the table and its toolbar.
 */
interface FitState {
  /** Columns left out to fit. */
  hidden: ReadonlySet<string>;
  /** Columns of long text that wrap to fit: kept while the table is on screen. */
  readonly wrapped: Set<string>;
  /** Columns of names beside their codes, narrowed to fit. */
  readonly names: Set<string>;
  /** Columns of amounts with their Canadian figure underneath, and how wide each must stay. */
  readonly stacked: Map<string, number>;
  /** Nothing else fitted the table: wrapped text may break inside a word. */
  splitWords: boolean;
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

/**
 * What a table's state is kept under. `useTable` hands out a new object each time the page
 * renders; the store inside it stays. Kept under the object, opening a row's menu would fit the
 * table again, moving the rows under the pointer, and forget the columns the user brought back.
 */
const keyOf = (table: object): object =>
  "store" in table && typeof table.store === "object" && table.store !== null ? table.store : table;

const stateOf = (given: object): FitState => {
  const table = keyOf(given);
  let state = states.get(table);
  if (!state) {
    state = {
      hidden: NONE,
      wrapped: new Set(),
      names: new Set(),
      stacked: new Map(),
      splitWords: false,
      kept: new Set(),
      menus: 0,
      listeners: new Set(),
    };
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
  /\b(status|state|stage|due|ship|ships|shipped|deliver|delivery|to come|to make|to ship|to book|outstanding|left|balance|qty|quantity|quantities|ordered|price|required|need|needed|short)\b/i;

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

/**
 * Text at least this long, with a space in it, is long text: its column may wrap. So is a
 * reference of `LONG_WORD` characters or more with none.
 */
const LONG_TEXT = 16;
const LONG_WORD = 20;

/** A field, button, tick box or menu: a column holding one is never left out. */
const CONTROL =
  "input, select, textarea, button, [role=checkbox], [role=combobox], [role=switch], [role=button]";

/** The first cells of column `id` (`td` with `data-col`). */
const cellsOf = (box: HTMLElement, id: string) =>
  [...box.querySelectorAll<HTMLElement>(`td[data-col="${CSS.escape(id)}"]`)].slice(0, 1000);

/** Whether a column's heading or any of its first cells holds a control staff use. */
const holdsControl = (box: HTMLElement, id: string) =>
  box.querySelector(`th[data-col="${CSS.escape(id)}"] :is(input, [role=checkbox])`) !== null ||
  cellsOf(box, id).some((cell) => cell.querySelector(CONTROL) !== null);

/** Whether a column holds names beside their codes. */
const holdsNames = (box: HTMLElement, id: string) =>
  cellsOf(box, id).some((cell) => cell.querySelector(NAME) !== null);

/** Fewer letters than this, and what is spaced out is a date, a time, a size or a grade. */
const WORDS = 8;

/**
 * Whether `cell` holds long text (`LONG_TEXT`) outside any control in it. A date with its time or
 * a size reads wrong broken over two lines, so it counts only when `anything` does.
 */
const longText = (cell: Element, anything = false) => {
  let text = cell.textContent ?? "";
  for (const control of cell.querySelectorAll(CONTROL)) {
    text = text.replace(control.textContent ?? "", " ");
  }
  text = text.trim();
  if (!/\s/.test(text)) return text.length >= LONG_WORD;
  return text.length >= LONG_TEXT && (anything || text.replace(/[^\p{L}]/gu, "").length >= WORDS);
};

/** Whether a column holds long text. */
const holdsLongText = (box: HTMLElement, id: string, anything: boolean) =>
  cellsOf(box, id).some((cell) => longText(cell, anything));

/** A button, a badge or a number: broken over two lines it spills out of its box or misreads. */
const WHOLE = "button,[data-slot=badge],[data-whole]";

/**
 * CSS that wraps the cells `cell` selects, and the text in them that is kept on one line, but
 * nothing in `WHOLE`. With `splitWords` false a word longer than the column widens it instead of
 * breaking (`break-word` counts whole words in the column's least width, `anywhere` does not).
 */
export const wrapRule = (cell: string, splitWords = true) =>
  `${cell}{white-space:normal;overflow-wrap:${splitWords ? "anywhere" : "break-word"};min-width:6rem}${cell} :is(.truncate,.whitespace-nowrap):not(:is(${WHOLE}),:is(${WHOLE}) *){white-space:normal}${cell} :is(${WHOLE}){white-space:nowrap;overflow-wrap:normal}`;

/** A code with its name (`nameRoom` in `purchasing/cells.tsx`), which wraps within its own width (`nameRule`). */
const NAME = "[data-name]";
/**
 * How narrow a name goes: about seventeen letters a line, and lines
 * break between words, so forty letters and a code can need all four (`nameRoom`). Narrower only in a table that nothing else
 * fits (`splitWords`).
 */
const NAME_FLOOR = 120;
const NAME_LEAST = 96;

/** CSS that keeps the names in the cells `cell` selects to `width`, on screen: paper has its own. */
export const nameRule = (cell: string, width: number) =>
  `@media screen{${cell} ${NAME}{max-width:${width}px}}`;

/** "$1,234.50 USD ($1,703.61 CAD)": an amount, and what it is in the other currency. */
const TWO_AMOUNTS = /^(.*\S)\s+(\(.*)$/;

/**
 * How wide column `id` is with its second amounts under the first, or null when none of its cells
 * has two. Figures are all about as wide, so each line has its share of the letters.
 */
const stackedWidth = (box: HTMLElement, id: string) => {
  let width = 0;
  let found = false;
  const range = document.createRange();
  for (const cell of cellsOf(box, id)) {
    const text = (cell.textContent ?? "").trim();
    range.selectNodeContents(cell);
    const { width: wide } = range.getBoundingClientRect();
    const [, first = "", second = ""] = TWO_AMOUNTS.exec(text) ?? [];
    found ||= second !== "";
    const share = second === "" ? 1 : Math.max(first.length, second.length) / text.length;
    width = Math.max(width, wide * share);
  }
  // A letter or two to spare, and the cell's own sides.
  return found ? Math.ceil(width) + 28 : null;
};

/** A style sheet of a table's own, removed with it. */
const ownSheet = () => {
  const sheet = document.createElement("style");
  document.head.appendChild(sheet);
  return sheet;
};

let tables = 0;

/**
 * Fits the table in `scroller` to its width, before the screen is drawn. While it is too
 * wide: the headings wrap onto two lines, then columns of priority 3 are left out, then columns
 * of long text wrap (`td[data-col]`), then the other spare columns are left out by priority. `columns` are the visible ones in order. A table that
 * sets no priority on any column leaves out its columns from the right instead, all but the
 * first and those marked `keep`.
 */
export function useFitToWidth(
  table: object,
  scroller: RefObject<HTMLElement | null>,
  given: ReadonlyArray<FitColumn>,
  /** Whether the table is on screen yet, for one that shows a note instead while it has no rows. */
  shown = true,
) {
  const state = stateOf(table);
  const phone = useIsMobile();
  const anyPriority = given.some((c) => c.priority !== undefined);
  const columns =
    anyPriority || phone
      ? given
      : given.map((c, at) => ({ ...c, priority: at === 0 || c.keep ? undefined : 1 }));
  const key = `${columns.map((c) => `${c.id}:${c.priority ?? ""}:${c.numeric ? 1 : ""}`).join()} ${[...state.kept].join()} ${shown}`;
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // Wrapped columns are styled by a sheet of the table's own, so wrapping takes effect at once.
    const name = `t${++tables}`;
    box.setAttribute("data-fit", name);
    const sheet = ownSheet();
    /** How wide the names may be, once the table is too wide for them; null while they needn't care. */
    let nameWidth: number | null = null;
    const drawWrapped = () => {
      const cellOf = (id: string) => `[data-fit="${name}"] td[data-col="${CSS.escape(id)}"]`;
      sheet.textContent = [
        ...[...state.wrapped].map((id) => wrapRule(cellOf(id), state.splitWords)),
        ...(nameWidth === null
          ? []
          : [...state.names].map((id) => nameRule(cellOf(id), nameWidth ?? NAME_FLOOR))),
        ...[...state.stacked].map(
          ([id, width]) =>
            `${cellOf(id)},${cellOf(id)} .whitespace-nowrap{white-space:normal}${cellOf(id)}{min-width:${width}px}`,
        ),
      ].join("\n");
    };
    drawWrapped();
    const narrowNames = () => {
      nameWidth = state.names.size === 0 ? null : state.splitWords ? NAME_LEAST : NAME_FLOOR;
      drawWrapped();
    };
    /** Gives the names, narrowed as far as they go, back what room the table still has. */
    const widenNames = (room: number) => {
      if (nameWidth === null) return;
      let fits = nameWidth;
      nameWidth = null;
      drawWrapped();
      if (box.scrollWidth <= room + 1) return;
      const names = [...state.names].flatMap((id) =>
        cellsOf(box, id).flatMap((cell) => [...cell.querySelectorAll(NAME)]),
      );
      let over = Math.max(fits, ...names.map((el) => el.getBoundingClientRect().width));
      while (over - fits > 4) {
        nameWidth = Math.round((fits + over) / 2);
        drawWrapped();
        if (box.scrollWidth <= room + 1) fits = nameWidth;
        else over = nameWidth;
      }
      nameWidth = fits;
      drawWrapped();
    };
    /** Columns that hold a control: never left out. Found while they are on screen. */
    const controls = new Set<string>();
    /** The columns to leave out, in order: priority 3 first, the rightmost first within one. */
    const order = () =>
      columns
        .map((c, at) => ({ ...c, at }))
        .filter(
          (c): c is FitColumn & { priority: number; at: number } =>
            c.priority !== undefined && !state.kept.has(c.id) && !controls.has(c.id),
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
      // How wide the table must be: its names as narrow as they go, widened again below.
      if (state.names.size > 0) narrowNames();
      let wide = box.scrollWidth;
      if (wide > room + 1 && !box.hasAttribute("data-fit-tight")) {
        // `styles.css`, "Tables that fit".
        box.setAttribute("data-fit-tight", "");
        wide = box.scrollWidth;
      }
      if (wide > room + 1) {
        for (const c of columns) {
          if (c.priority !== undefined && !state.hidden.has(c.id) && holdsControl(box, c.id)) {
            controls.add(c.id);
          }
        }
      }
      const ids = order();
      const reference = columns.filter((c) => c.priority === 3 && ids.includes(c.id)).length;
      if (wide > room + 1 && level >= reference) {
        const last = level >= ids.length;
        const names: Array<string> = [];
        for (const c of columns) {
          if (state.hidden.has(c.id) || state.wrapped.has(c.id) || state.names.has(c.id)) continue;
          if (c.numeric) {
            const width = state.stacked.has(c.id) ? null : stackedWidth(box, c.id);
            if (width !== null) {
              state.stacked.set(c.id, width);
              drawWrapped();
            }
            continue;
          }
          if (holdsNames(box, c.id)) {
            names.push(c.id);
            continue;
          }
          // A wrapped column stays wrapped: with room to spare it is as wide as its text anyway.
          if (holdsLongText(box, c.id, last)) {
            state.wrapped.add(c.id);
            drawWrapped();
          }
        }
        wide = box.scrollWidth;
        if (wide > room + 1 && names.length > 0) {
          for (const id of names) state.names.add(id);
          narrowNames();
          wide = box.scrollWidth;
        }
        if (wide > room + 1 && last && !state.splitWords) {
          state.splitWords = true;
          narrowNames();
          return;
        }
      }
      if (wide > room + 1) {
        // Leave out as many as it takes, at once: the reference columns, and the others only
        // once those are gone and the text has wrapped.
        const last = level < reference ? reference : ids.length;
        let next = level;
        let over = wide - room;
        while (over > 0 && next < last) {
          needs.set(next, room + over);
          over -= Math.max(widthOf(ids[next] as string), 1);
          next += 1;
        }
        // Drawn without them the table changes size, which measures it again (`sizes`).
        if (next !== level) apply(next);
        return;
      }
      widenNames(room);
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
    /**
     * What the rows say, in the columns that always show: a row drawn again is no change, nor
     * is a column left out or brought back. A row whose status moved on may now hold a button
     * in a column that was left out, so that starts again too.
     */
    const spare = new Set(columns.filter((c) => c.priority !== undefined).map((c) => c.id));
    const listed = () => {
      let out = "";
      for (const body of box.querySelectorAll("tbody")) {
        for (const row of [...body.rows].slice(0, 300)) {
          // What a row opened to (`DataTable`'s `expand`) takes no width of its own.
          if (row.hasAttribute("data-detail")) continue;
          for (const cell of row.cells) {
            const col = cell.getAttribute("data-col");
            if (col === null || !spare.has(col)) out += `${cell.textContent ?? ""}|`;
          }
          out += "\n";
        }
      }
      return out;
    };
    let rowsWere = listed();
    // Other rows (a search, a filter) need other widths: start again from every column, or the
    // widths the first rows needed would keep out columns that now fit. More rows under the same
    // ones (a list growing as it scrolls, or drawn whole to print) make no column fit that didn't:
    // only see that they fit, now, as printing doesn't wait for the size observer.
    const rows = new MutationObserver(() => {
      const now = listed();
      if (now === rowsWere) return;
      const more = rowsWere !== "" && now.startsWith(rowsWere);
      rowsWere = now;
      if (more) return measure();
      needs.clear();
      controls.clear();
      apply(0);
    });
    for (const body of box.querySelectorAll("tbody")) {
      rows.observe(body, { childList: true, subtree: true, characterData: true });
    }
    const sizes = new ResizeObserver(() => {
      measure();
      // A row's open menu may have placed itself while the table was too wide, its button off the
      // screen. It follows the scroller, so have it look again at each size the table is drawn.
      box.dispatchEvent(new Event("scroll"));
    });
    sizes.observe(box);
    const inner = box.firstElementChild;
    if (inner) sizes.observe(inner);
    apply(0);
    measure();
    return () => {
      rows.disconnect();
      sizes.disconnect();
      sheet.remove();
      box.removeAttribute("data-fit");
      if (state.hidden.size > 0) {
        state.hidden = NONE;
        bump(state);
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state, scroller, key]);
}

/**
 * For a plain table with no columns to leave out (`components/ui/table.tsx`): while the table in
 * `scroller` is too wide, its columns of long text wrap and its headings wrap onto two lines.
 */
export function useFitText(scroller: RefObject<HTMLElement | null>, enabled = true) {
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !enabled) return;
    const name = `t${++tables}`;
    box.setAttribute("data-fit", name);
    const sheet = ownSheet();
    /** Wrapped columns, by position from 1. */
    const wrapped = new Set<number>();
    const measure = () => {
      if (box.clientWidth === 0 || box.scrollWidth <= box.clientWidth + 1) return;
      let added = false;
      for (const row of box.querySelectorAll<HTMLTableRowElement>("tbody > tr")) {
        if (row.cells.length < 2) continue;
        [...row.cells].forEach((cell, i) => {
          if (wrapped.has(i + 1) || cell.colSpan > 1 || !longText(cell, true)) return;
          if (getComputedStyle(cell).textAlign === "right") return;
          wrapped.add(i + 1);
          added = true;
        });
      }
      if (added) {
        sheet.textContent = [...wrapped]
          .map((n) => `[data-fit="${name}"] tbody > tr > td:nth-child(${n})`)
          .map((cell) => `${wrapRule(cell)}${nameRule(cell, NAME_FLOOR)}`)
          .join("\n");
      }
      if (box.scrollWidth > box.clientWidth + 1) box.setAttribute("data-fit-tight", "");
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    const inner = box.firstElementChild;
    if (inner) sizes.observe(inner);
    measure();
    return () => {
      sizes.disconnect();
      sheet.remove();
      box.removeAttribute("data-fit");
    };
  }, [scroller, enabled]);
}
