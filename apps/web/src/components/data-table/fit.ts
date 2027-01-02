import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

import { type Fact, factsIn, hiddenOf, isWorded, markRows } from "@/components/data-table/facts";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A table that is too wide for the screen. A row is one line, always (docs/ui.md, "One record, one
 * line"): nothing in it wraps and no word is broken. What gives way, in order, until it fits:
 *
 * 1. The headings go onto two lines, and the cells have less room around their words.
 * 2. Long text is cut short, as far as it still reads easily (`COMFORT`), then further (`FLOOR`),
 *    a customer's or supplier's name (`data-name`) least of all.
 * 3. The reference columns (`meta.priority` 3) are left out.
 * 4. Notes beside a value go (`data-aside`: "in 5 days" after a date).
 * 5. Text is cut as far as it goes (`LEAST`), cells have less room around their words again, and
 *    the Canadian figure beside an amount goes (`data-aside="last"`).
 * 6. More columns are left out, 2 before 1 before 0.
 * 7. The table scrolls sideways in its own box.
 *
 * Only words are ever cut: a date, a quantity, an amount, a code or a document number is whole at
 * every step (`facts.ts`), and its column no narrower than that takes.
 *
 * What is cut short, or goes, is in the cell's tooltip (`showCutText`). On a phone, where nothing
 * can be pointed at, text wraps instead. On paper it is written out.
 *
 * A column without a priority always stays, and so does one holding a control (a button, a tick
 * box, a field, a menu). A table that sets no priorities leaves out columns from the right, except
 * the first and those staff act on (`actedOn`), but not on a phone, where such a table scrolls
 * sideways under its pinned headings. The columns dropped are still reachable: the list's View menu
 * shows them, unticked, and ticking one brings it back (and keeps it, even if the list then
 * scrolls). A table with no View menu says under it which columns it left out.
 *
 * The state is per table, shared by the table and its toolbar.
 */
interface FitState {
  /** Columns left out to fit. */
  hidden: ReadonlySet<string>;
  /** Columns the user brought back: never left out again. */
  readonly kept: Set<string>;
  /** The user asked to see every column: none is left out again. */
  all: boolean;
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
      kept: new Set(),
      all: false,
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
    /** **Show them**: every column from now on, even if the table then scrolls. */
    keepAll: () => {
      state.all = true;
      state.hidden = NONE;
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
  /** Numbers: never cut short. */
  readonly numeric?: boolean | undefined;
}

/**
 * Text at least this long, with a space in it, is long text: its column may be cut short. So is
 * a reference of `LONG_WORD` characters or more with none.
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

/** A name, with its code or alone (`purchasing/cells.tsx`): cut after every other text. */
const NAME = "[data-name]";

/** Whether a column holds names. */
const holdsNames = (cells: ReadonlyArray<Element>) =>
  cells.some((cell) => cell.querySelector(NAME) !== null);

/** Fewer letters than this is no text to cut. */
const WORDS = 8;

/**
 * What is read whole or not at all: a button, a badge, a fact (`facts.ts`), a size. Text that is
 * already cut short where it is too long (`OneLine`) is not.
 */
const WHOLE = "button,[data-slot=badge],[data-fact],[data-whole]:not(.truncate)";

/** Whether `cell` holds long text (`LONG_TEXT`) outside any control or `WHOLE` in it. */
const longText = (cell: Element) => {
  let text = cell.textContent ?? "";
  for (const whole of cell.querySelectorAll(`:is(${CONTROL},${WHOLE},.sr-only)`)) {
    text = text.replace(whole.textContent ?? "", " ");
  }
  text = text.trim();
  // A description is words, even one that is mostly a size.
  if (isWorded(cell) && text.length >= LONG_TEXT) return true;
  if (!/\s/.test(text) && text.length >= LONG_WORD) return true;
  // Few words beside a date or a number ("12/31/26 · for the 9 a.m. start") may go, too.
  const beside = cell.querySelector("[data-fact]") !== null;
  if (!beside && !/\s/.test(text)) return false;
  return (beside || text.length >= LONG_TEXT) && text.replace(/[^\p{L}]/gu, "").length >= WORDS;
};

/** CSS that wraps the cells `cell` selects, and the text in them, but nothing in `WHOLE`. */
export const wrapRule = (cell: string) =>
  `${cell}{white-space:normal;overflow-wrap:anywhere;min-width:6rem}${cell} :is(.truncate,.whitespace-nowrap):not(:is(${WHOLE}),:is(${WHOLE}) *){white-space:normal}${cell} :is(${WHOLE}){white-space:nowrap;overflow-wrap:normal}`;

/**
 * CSS that keeps the cells `cell` selects to `width` and one line on screen, cut short. `least` is
 * what the column must have even where its text asks for no room of its own (`OneLine fill`).
 */
export const cutRule = (cell: string, width: number, least = 0) => {
  // What a box to type in is in keeps its width, too: squeezed, it would cut the date in it.
  const inside = `:not(:is(${WHOLE},svg),:is(${WHOLE},svg) *,:has(>input))`;
  return `@media screen{${cell}{max-width:${width}px;min-width:${least}px;overflow:hidden;text-overflow:ellipsis}${cell} *${inside}{min-width:0}${cell} :is(div,.block,.flex,.inline-flex,.inline-block,.grid,.inline-grid)${inside}{max-width:100%}${cell} :is(.flex,.inline-flex,.grid,.inline-grid)>*${inside}{overflow:hidden;text-overflow:ellipsis}}@media print{${wrapRule(cell)}}`;
};

/** How wide a cell of long text stays at first. */
const COMFORT = 200;
/** And while there are reference columns or notes to leave out instead. */
const FLOOR = 104;
/** And when there are none: about five letters, and the rest in the tooltip. */
const LEAST = 56;
/** A name gets this much more room than other text. */
const NAME_SHARE = 1.6;
/** And never less than this, about a dozen letters: fewer don't say whose it is. */
const NAME_LEAST = 104;
/** No text needs more than this before the table is known to fit. */
const MOST = 900;

/** A style sheet of a table's own, removed with it. */
const ownSheet = () => {
  const sheet = document.createElement("style");
  document.head.appendChild(sheet);
  return sheet;
};

/** Cuts the long text of a table short: its columns by the CSS that selects their cells. */
const cutter = (box: HTMLElement, wraps: () => boolean) => {
  const sheet = ownSheet();
  let columns: ReadonlyArray<{ readonly cells: string; readonly names: boolean }> = [];
  /** How wide the text is kept now; null while it has all the room it needs. */
  let width: number | null = null;
  /** What each column's dates, numbers and codes take: it is never narrower (`facts.ts`). */
  let facts: ReadonlyArray<ReadonlyArray<Fact>> | null = null;
  let least: Array<number> = [];
  /** The notes left out (`data-fit-asides`) when that was worked out. */
  let without: string | null = null;
  const draw = (to: number | null) => {
    if (to === width) return;
    width = to;
    write();
  };
  const write = () => {
    const to = width;
    sheet.textContent =
      to === null
        ? ""
        : columns
            .map(({ cells, names }, i) =>
              wraps()
                ? wrapRule(cells)
                : cutRule(
                    cells,
                    Math.ceil(
                      Math.max(names ? Math.max(to * NAME_SHARE, NAME_LEAST) : to, least[i] ?? 0),
                    ),
                    Math.ceil(least[i] ?? 0),
                  ),
            )
            .join("\n");
  };
  /** Cuts every text as far as it goes, and gives back each column what hid part of a fact. */
  const learn = () => {
    facts ??= columns.map(({ cells }) => factsIn([...box.querySelectorAll(cells)].slice(0, 1000)));
    least = columns.map(() => 0);
    width = LEAST;
    // Measured with the table as narrow as it goes: filling the page, a column may show a value
    // whole in room that the others take back once their text is given more.
    const table = box.querySelector("table");
    const was = table?.style.width ?? "";
    table?.style.setProperty("width", "0", "important");
    for (let pass = 0; pass < 4; pass++) {
      write();
      const more = facts.map((all) =>
        all.reduce((most, fact) => {
          const hidden = hiddenOf(fact);
          return hidden === 0
            ? most
            : Math.max(most, fact.cell.getBoundingClientRect().width + hidden);
        }, 0),
      );
      if (more.every((to) => to === 0)) break;
      least = least.map((known, i) => Math.max(known, more[i] ?? 0));
    }
    if (table) table.style.width = was;
    write();
  };
  const fits = (room: number) => box.scrollWidth <= room + 1;
  return {
    sheet,
    /** Gives every text its room, and takes `next` as the columns that may be cut. */
    start: (next: typeof columns) => {
      columns = next;
      facts = null;
      draw(null);
    },
    /** Cuts to `floor`, and names to no less than `NAME_LEAST`: how wide the table is then. */
    cutTo: (floor: number) => {
      if (columns.length > 0 && !wraps()) {
        const asides = box.getAttribute("data-fit-asides");
        if (facts === null || asides !== without) learn();
        without = asides;
      }
      draw(columns.length === 0 ? null : floor);
      return box.scrollWidth;
    },
    /** Gives the text, cut to `floor` and fitting, back what room the table still has. */
    widen: (floor: number, room: number) => {
      if (width === null || wraps()) return;
      let low = floor;
      let high = MOST;
      while (high - low > 12) {
        const middle = Math.round((low + high) / 2);
        draw(middle);
        if (fits(room)) low = middle;
        else high = middle;
      }
      draw(low);
    },
  };
};

/** All a cell says, what is hidden or cut short too. */
const wordsOf = (cell: Element) => {
  const words: Array<string> = [];
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.textContent?.trim();
    if (text && !node.parentElement?.closest(".sr-only, svg")) words.push(text);
  }
  return words.join(" ");
};

/** Whether anything in `cell` is cut short, or left out to fit (`data-aside`). */
const isCut = (cell: Element) =>
  [cell, ...cell.querySelectorAll("*")].some(
    (el) =>
      (el.scrollWidth > el.clientWidth + 1 &&
        el.clientWidth > 0 &&
        getComputedStyle(el).overflowX === "hidden") ||
      (el.hasAttribute("data-aside") && getComputedStyle(el).display === "none"),
  );

/**
 * Puts the whole of a cell in its tooltip while some of it is cut short. Worked out as the cell is
 * pointed at; a title of its own inside the cell comes first, as it is nearer the pointer.
 */
const showCutText = (box: HTMLElement) => {
  const point = (event: Event) => {
    const cell = (event.target as Element).closest?.("td, th[scope=row]");
    if (!cell || !box.contains(cell)) return;
    const own = cell.hasAttribute("data-cut");
    if (cell.hasAttribute("title") && !own) return;
    if (isCut(cell)) {
      cell.setAttribute("title", wordsOf(cell));
      cell.setAttribute("data-cut", "");
    } else if (own) {
      cell.removeAttribute("title");
      cell.removeAttribute("data-cut");
    }
  };
  box.addEventListener("pointerover", point);
  return () => box.removeEventListener("pointerover", point);
};

let tables = 0;

/**
 * Fits the table in `scroller` to its width, before the screen is drawn: see the top of this file.
 * `columns` are the visible ones in order. A table that sets no priority on any column leaves out
 * its columns from the right, all but the first and those marked `keep`.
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
  const key = `${columns.map((c) => `${c.id}:${c.priority ?? ""}:${c.numeric ? 1 : ""}`).join()} ${[...state.kept].join()} ${state.all} ${shown} ${phone}`;
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // The text is cut by a sheet of the table's own, so it takes effect at once.
    const name = `t${++tables}`;
    box.setAttribute("data-fit", name);
    const text = cutter(box, () => phone);
    const unpoint = showCutText(box);
    if (!phone) markRows(box);
    /** The columns of long text on screen. */
    const texts = () =>
      columns.flatMap((c) => {
        if (c.numeric || state.hidden.has(c.id)) return [];
        const cells = cellsOf(box, c.id);
        const names = holdsNames(cells);
        if (!names && !cells.some(longText)) return [];
        return [{ cells: `[data-fit="${name}"] td[data-col="${CSS.escape(c.id)}"]`, names }];
      });
    /** Columns that hold a control: never left out. Found while they are on screen. */
    const controls = new Set<string>();
    /** The columns to leave out, in order: priority 3 first, the rightmost first within one. */
    const order = () =>
      columns
        .map((c, at) => ({ ...c, at }))
        .filter(
          (c): c is FitColumn & { priority: number; at: number } =>
            c.priority !== undefined && !state.all && !state.kept.has(c.id) && !controls.has(c.id),
        )
        .sort((a, b) => b.priority - a.priority || b.at - a.at)
        .map((c) => c.id);
    let level = 0;
    /** The room the table was last fitted to, while nothing in it has changed since. */
    let settled: number | null = null;
    /** How wide the table was with the first `level` columns left out, when too wide. */
    const needs = new Map<number, number>();
    const apply = (next: number) => {
      level = next;
      settled = null;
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
      // Fitting a long table draws it several times over: not again for the size it has just got.
      if (settled === room && box.scrollWidth <= room + 1) return;
      settled = null;
      text.start([]);
      box.removeAttribute("data-fit-asides");
      box.removeAttribute("data-fit-scrolls");
      let wide = box.scrollWidth;
      if (wide > room + 1 && !box.hasAttribute("data-fit-tight")) {
        // `styles.css`, "Tables that fit".
        box.setAttribute("data-fit-tight", "");
        wide = box.scrollWidth;
      }
      let floor: number | null = null;
      if (wide > room + 1) {
        for (const c of columns) {
          if (c.priority !== undefined && !state.hidden.has(c.id) && holdsControl(box, c.id)) {
            controls.add(c.id);
          }
        }
        const ids = order();
        const reference = columns.filter((c) => c.priority === 3 && ids.includes(c.id)).length;
        text.start(texts());
        floor = COMFORT;
        if (!phone) wide = text.cutTo(floor);
        if (!phone && wide > room + 1) {
          floor = FLOOR;
          wide = text.cutTo(floor);
        }
        if (wide > room + 1 && level >= reference) {
          box.setAttribute("data-fit-asides", "notes");
          wide = text.cutTo(floor);
        }
        if (wide > room + 1 && level >= reference) {
          box.setAttribute("data-fit-asides", "all");
          floor = LEAST;
          wide = text.cutTo(floor);
        }
        // Nothing left to give way: from here the table scrolls in its own box.
        box.toggleAttribute("data-fit-scrolls", !phone && wide > room + 1 && level >= ids.length);
        if (wide > room + 1) {
          // Leave out as many as it takes, at once: the reference columns, and the others only
          // once those are gone and the text is cut.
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
        text.widen(floor, room);
      }
      settled = room;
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
    const rows = new MutationObserver((changes) => {
      if (!phone) markRows(box, changes);
      const now = listed();
      if (now === rowsWere) return;
      const more = rowsWere !== "" && now.startsWith(rowsWere);
      rowsWere = now;
      if (more) return measure();
      needs.clear();
      controls.clear();
      apply(0);
      // Nothing was left out, so nothing comes back to change the table's size: see what fits now.
      if (state.hidden.size === 0) measure();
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
      unpoint();
      text.sheet.remove();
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
 * `scroller` is too wide its headings go onto two lines and its long text is cut short.
 */
export function useFitText(scroller: RefObject<HTMLElement | null>, enabled = true) {
  const phone = useIsMobile();
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box || !enabled) return;
    const name = `t${++tables}`;
    box.setAttribute("data-fit", name);
    const text = cutter(box, () => phone);
    const unpoint = showCutText(box);
    if (!phone) markRows(box);
    /** The columns of long text, by position from 1. */
    const texts = () => {
      const columns = new Map<number, Array<Element>>();
      for (const row of box.querySelectorAll<HTMLTableRowElement>("tbody > tr")) {
        if (row.cells.length < 2) continue;
        [...row.cells].forEach((cell, i) => {
          if (cell.tagName !== "TD" || cell.colSpan > 1) return;
          columns.set(i + 1, [...(columns.get(i + 1) ?? []), cell]);
        });
      }
      return [...columns].flatMap(([at, cells]) => {
        const names = holdsNames(cells);
        if (!names && !cells.some(longText)) return [];
        if (cells[0] && getComputedStyle(cells[0]).textAlign === "right") return [];
        return [
          { cells: `[data-fit="${name}"] tbody > tr > td:nth-child(${at}):not([colspan])`, names },
        ];
      });
    };
    let settled: number | null = null;
    const measure = () => {
      const room = box.clientWidth;
      if (room === 0 || (settled === room && box.scrollWidth <= room + 1)) return;
      settled = room;
      text.start([]);
      box.removeAttribute("data-fit-asides");
      box.removeAttribute("data-fit-scrolls");
      if (box.scrollWidth <= room + 1) return;
      box.setAttribute("data-fit-tight", "");
      if (box.scrollWidth <= room + 1) return;
      text.start(texts());
      for (const floor of [COMFORT, FLOOR, LEAST]) {
        if (floor !== COMFORT) {
          box.setAttribute("data-fit-asides", floor === FLOOR ? "notes" : "all");
        }
        if (text.cutTo(floor) <= room + 1) return text.widen(floor, room);
      }
      if (!phone) box.setAttribute("data-fit-scrolls", "");
    };
    const sizes = new ResizeObserver(measure);
    sizes.observe(box);
    const inner = box.firstElementChild;
    if (inner) sizes.observe(inner);
    const rows = new MutationObserver((changes) => {
      markRows(box, changes);
      // The same size with other words in it: what was whole may be cut now.
      if (box.hasAttribute("data-fit-tight")) {
        settled = null;
        measure();
      }
    });
    if (!phone) rows.observe(box, { childList: true, subtree: true, characterData: true });
    measure();
    return () => {
      rows.disconnect();
      sizes.disconnect();
      unpoint();
      text.sheet.remove();
      box.removeAttribute("data-fit");
    };
  }, [scroller, enabled, phone]);
}
