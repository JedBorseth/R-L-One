import { type RefObject, useLayoutEffect, useSyncExternalStore } from "react";

import {
  type Fact,
  factsIn,
  headingOf,
  hiddenOf,
  isWorded,
  markRows,
} from "@/components/data-table/facts";
import { useIsMobile } from "@/hooks/use-mobile";

/**
 * A table that is too wide for the screen. A row is one line (docs/ui.md, "One record, one line")
 * until names need two: nothing else in it wraps and no word is broken. What gives way, in order, until it fits:
 *
 * 1. The headings go onto two lines, and the cells have less room around their words.
 * 2. Long text is cut short, as far as it still reads easily (`COMFORT`), then further (`FLOOR`).
 *    A customer's or supplier's name (`data-name`) stays whole, and a description keeps its first
 *    words, the style and the size.
 * 3. Headings lose the arrows that say they sort, all but the one the rows are sorted by.
 * 4. The reference columns (`meta.priority` 3) are left out.
 * 5. Notes beside a value go (`data-aside`: "in 5 days" after a date).
 * 6. Names and descriptions go onto two lines (`data-fit-two`), with the reference columns back as
 *    far as that makes room for them: a row of two lines that can be read beats one that can't.
 * 7. Text is cut as far as it goes (`LEAST`), cells have less room around their words again, and
 *    the Canadian figure beside an amount goes (`data-aside="last"`).
 * 8. More columns are left out, 2 before 1 before 0. So a name is never cut for a column that can go.
 * 9. Names and descriptions get narrower still (`SQUEEZED`), on three lines.
 * 10. The table scrolls sideways in its own box.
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

/**
 * How readily a column is left out of a table too wide for its box: 3 first, 0 last of all.
 * `"phone"` is for figures the list is read for: left out on a phone only, and on a wider screen
 * the table scrolls in its own box instead.
 */
export type FitPriority = 0 | 1 | 2 | 3 | "phone";

export interface FitColumn {
  readonly id: string;
  /** `meta.priority`. */
  readonly priority: FitPriority | undefined;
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

/** Fewer letters than this is no text to cut. */
const WORDS = 8;

/**
 * What is read whole or not at all: a button, a badge, a fact or kept words (`facts.ts`), a size. Text that is
 * already cut short where it is too long (`OneLine`) is not.
 */
const WHOLE = "button,[data-slot=badge],[data-fact],[data-kept],[data-whole]:not(.truncate)";

/** Whether `cell` holds long text (`LONG_TEXT`) outside any control, `WHOLE` or `but` in it. */
const longText = (cell: Element, but = ".sr-only") => {
  let text = cell.textContent ?? "";
  for (const whole of cell.querySelectorAll(`:is(${CONTROL},${WHOLE},.sr-only,${but})`)) {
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

/** On paper: CSS that wraps the cells `cell` selects, and the text in them, but nothing in `WHOLE`. */
const paperRule = (cell: string) =>
  `${cell}{white-space:normal;overflow-wrap:break-word;min-width:6rem}${cell} :is(.truncate,.whitespace-nowrap):not(:is(${WHOLE}),:is(${WHOLE}) *){white-space:normal}${cell} :is(${WHOLE}){white-space:nowrap;overflow-wrap:normal}`;

/** On a phone a column has this much of the screen, or its longest word. */
const PHONE_COLUMN = 96;
/** And a name this much, on as many lines as it takes; a word longer than that ends in "…". */
const PHONE_NAME = 112;
/** What stays on one line on a phone, too. */
const PHONE_WHOLE = "button,button *,[data-slot=badge],[data-whole]:not(.truncate)";

/**
 * On a phone: CSS that wraps the cells `cell` selects between their words, and puts what is side by
 * side one under the other. A word is never broken (`break-word` counts whole words in a column's
 * least width), so a long one makes its column wider. An amount (`numeric`) stays whole, and what
 * follows it goes under it.
 */
export const phoneRule = (cell: string, numeric = false) =>
  `${cell}{white-space:normal;overflow-wrap:break-word;min-width:${PHONE_COLUMN}px}${cell} :is(.flex,.inline-flex):not(:has(${CONTROL})){flex-wrap:wrap}${
    numeric
      ? ""
      : `${cell} :is(.truncate,.whitespace-nowrap):not(${PHONE_WHOLE}){white-space:normal;overflow-wrap:normal}${cell} ${NAME}{max-width:${PHONE_NAME}px}`
  }`;

/** CSS that cuts short, on one line on screen, what the cells `cell` selects have no room for. */
const cutRule = (cell: string) => {
  // What a box to type in is in keeps its width, too: squeezed, it would cut the date in it.
  const inside = `:not(:is(${WHOLE},svg),:is(${WHOLE},svg) *,:has(>input))`;
  return `@media screen{${cell}{overflow:hidden;text-overflow:ellipsis}${cell} *${inside}{min-width:0}${cell} :is(div,.block,.flex,.inline-flex,.inline-block,.grid,.inline-grid)${inside}{max-width:100%}${cell} :is(.flex,.inline-flex,.grid,.inline-grid)>*${inside}{overflow:hidden;text-overflow:ellipsis}}@media print{${paperRule(cell)}}`;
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
/** The most room a name is kept on one line for, with its code: about forty letters. */
const NAME_MOST = 264;
/** What a line of a name on two may leave empty, as a word goes to the next. */
const NAME_SLACK = 22;
/** A description's first words, its style and size, on one line and on two (`sized`). */
const SIZED_ONE = 188;
const SIZED_TWO = 108;
/** And a name on two, once there is nothing else to leave out but columns staff work by. */
const NAME_TWO = 124;
/** And both, on three, in a table that leaves out all it can and is too wide still. */
const SQUEEZED = { name: 92, sized: 76 };
/** No text needs more than this before the table is known to fit. */
const MOST = 900;

/** A style sheet of a table's own, removed with it. */
const ownSheet = () => {
  const sheet = document.createElement("style");
  document.head.appendChild(sheet);
  return sheet;
};
/** Writes `css` to `sheet`, unless it says so already. */
const draft = (sheet: HTMLStyleElement, css: string) => {
  if (sheet.textContent !== css) sheet.textContent = css;
};

/** A column that gives up room: the CSS that selects its cells, and what is in them. */
interface TextColumn {
  readonly cells: string;
  /**
   * What is in them: names, and nothing else that is long; names among other text; descriptions,
   * which start with the style and the size; or any other text.
   */
  readonly holds: "names" | "mixed" | "sized" | "text";
  /** A name's or description's room on one line: what nearly all of them take. */
  readonly whole: number;
  readonly numeric?: boolean | undefined;
}

/** What nineteen in twenty of `widths` are no wider than. */
const nearlyAll = (widths: ReadonlyArray<number>) =>
  widths.toSorted((a, b) => a - b)[Math.ceil(widths.length * 0.95) - 1] ?? 0;

/** Headings of columns whose first words say what the row is: "0201 C 26.5 × 24 × 7.25". */
const SAYS = /^(description|title)$/i;

/** What a column holding `cells`, which `selector` selects, gives up; null when it is no text. */
const textColumn = (selector: string, cells: ReadonlyArray<Element>): TextColumn | null => {
  const names = cells.flatMap((cell) => [...cell.querySelectorAll(NAME)]);
  if (names.length > 0) {
    const mixed = cells.some((cell) => cell.querySelector(NAME) !== null && longText(cell, NAME));
    const whole = Math.min(
      nearlyAll(names.map((el) => el.getBoundingClientRect().width)),
      NAME_MOST,
    );
    return { cells: selector, holds: mixed ? "mixed" : "names", whole };
  }
  if (!cells.some((cell) => longText(cell))) return null;
  const sized = cells[0] !== undefined && SAYS.test(headingOf(cells[0]));
  return {
    cells: selector,
    holds: sized ? "sized" : "text",
    whole: sized ? nearlyAll(cells.map((c) => (c.querySelector(".truncate") ?? c).scrollWidth)) : 0,
  };
};

/** How wide what follows the text in `cell` is, on the same line: "4 prices" after a title. */
const besideText = (cell: Element) => {
  let wide = 0;
  let next = cell.querySelector(".truncate")?.nextElementSibling;
  for (; next; next = next.nextElementSibling) {
    const { width } = next.getBoundingClientRect();
    if (width > 0) wide += width + 6;
  }
  return wide;
};

/**
 * CSS that leaves the end of the last line of each name `name` selects to the code after it
 * (`NameAndCode`): the name is cut there, and the code never. A copy of the code that isn't seen
 * holds its place among the words, as only what comes before them can.
 */
const codeRule = (name: string, lines: number) => {
  const words = `${name}>[data-code]`;
  return `${name}:has(>[data-code]){display:flex;align-items:stretch;position:relative;overflow:visible}${words}{flex:1;display:-webkit-box!important;-webkit-box-orient:vertical;-webkit-line-clamp:${lines}}${words}::before{content:attr(data-code);float:right;height:100%;margin-left:.375rem;font-family:var(--font-mono);font-size:11.5px;font-weight:400;white-space:nowrap;visibility:hidden;shape-outside:inset(calc(100% - 1lh) 0 0)}${words}+*{position:absolute;right:0;bottom:0}`;
};

/** CSS that puts the names in `cells` on `lines`, a code never cut. */
const nameRule = (cells: string, lines: number) =>
  lines === 1
    ? ""
    : `@media screen{${cells} ${NAME}{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};overflow:hidden}${cells} ${NAME},${cells} ${NAME} *{white-space:normal!important;overflow-wrap:anywhere}${cells} ${NAME} .truncate{display:inline}${cells} ${NAME} [data-fact]{white-space:nowrap!important}${codeRule(`${cells} ${NAME}`, lines)}}`;

/** CSS that puts the text in `cells`, cut to a width (`cutRule`), on `lines`. */
const linesRule = (cells: string, lines: number) =>
  `@media screen{${cells} .truncate{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${lines};white-space:normal!important}${cells} .truncate *{white-space:normal!important}}`;

/**
 * Keeps `box` as wide as it is until the function it gives back is called. A step that leaves the
 * rows lower can take the page's scroll bar away: the table would fill the room that leaves, be
 * too wide for the room it is being fitted to, and lose columns it has room for.
 */
const holdWidth = (box: HTMLElement) => {
  box.style.maxWidth = `${box.offsetWidth}px`;
  return () => {
    box.style.maxWidth = "";
  };
};

/** Whether the table in `box` fits it. */
const fitsIn = (box: HTMLElement) => box.scrollWidth <= box.clientWidth + 1;

/** Cuts the long text of a table short, or on a phone wraps it. */
const cutter = (box: HTMLElement, wraps: () => boolean) => {
  // At each change to a sheet the browser tries every rule in it on every element of the page: the
  // widths, which change many times before the table fits, are in a small one of their own.
  const how = ownSheet();
  const widths = ownSheet();
  let columns: ReadonlyArray<TextColumn> = [];
  /** How wide the text is kept now; null while it has all the room it needs. */
  let width: number | null = null;
  /** Whether names and descriptions are on two lines (`data-fit-two`). */
  let two = false;
  /** Whether they are as narrow as they go (`SQUEEZED`). */
  let squeezed = false;
  /** What each column's dates, numbers and codes take: it is never narrower (`facts.ts`). */
  let facts: ReadonlyArray<ReadonlyArray<Fact>> | null = null;
  let known: Array<number> = [];
  /** The notes left out (`data-fit-asides`) when that was worked out. */
  let without = "";
  const draw = (to: number | null) => {
    if (to === width) return;
    width = to;
    write();
  };
  /** The most each column has, or the name in it, with its text cut to `to`, and the least. */
  const roomsAt = (to: number) =>
    columns.map(({ holds, whole }, i): readonly [most: number, least: number] => {
      if (holds === "names") {
        const half = squeezed
          ? SQUEEZED.name
          : to === LEAST
            ? NAME_TWO
            : Math.max(whole / 2 + NAME_SLACK, NAME_LEAST);
        return [Math.ceil(two ? Math.min(Math.max(half, to * NAME_SHARE), whole) : whole), 0];
      }
      const beside = known[i] ?? 0;
      const least =
        holds === "mixed"
          ? NAME_LEAST
          : holds === "sized"
            ? Math.min(squeezed ? SQUEEZED.sized : two ? SIZED_TWO : SIZED_ONE, whole + 16)
            : 0;
      const room = Math.ceil(
        Math.max(
          holds === "mixed" || (holds === "sized" && !squeezed) ? to * NAME_SHARE : to,
          least,
        ),
      );
      // What it must have even where its text asks for no room of its own (`OneLine fill`).
      const keeps = Math.ceil(holds === "sized" ? least + beside : beside);
      return [Math.max(room, keeps), keeps];
    });
  const write = () => {
    const shown = width === null ? [] : columns;
    const phone = wraps();
    const lines = squeezed ? 3 : two ? 2 : 1;
    const rules = shown.map(({ cells, numeric, holds }) => {
      if (phone) return phoneRule(cells, numeric);
      if (holds === "names") return nameRule(cells, lines);
      if (!two || holds === "text") return cutRule(cells);
      return cutRule(cells) + (holds === "mixed" ? nameRule : linesRule)(cells, lines);
    });
    const rooms = (width === null || phone ? [] : roomsAt(width)).map(([most, least], i) => {
      const { cells = "", holds } = columns[i] ?? {};
      if (holds === "names") return `${cells} ${NAME}{${two ? "min" : "max"}-width:${most}px}`;
      const name = two && holds === "mixed" ? `${cells} ${NAME}{min-width:0px}` : "";
      return `${cells}{max-width:${most}px;min-width:${least}px}${name}`;
    });
    draft(how, rules.join("\n"));
    draft(widths, rooms.length === 0 ? "" : `@media screen{${rooms.join("")}}`);
  };
  /** Cuts every text as far as it goes, and gives back each column what hid part of a fact. */
  const learn = () => {
    facts ??= columns.map(({ cells, holds }) =>
      // A name or a description is cut by itself, never what is beside it.
      holds === "names" || holds === "sized"
        ? []
        : factsIn([...box.querySelectorAll(cells)].slice(0, 1000)),
    );
    known = columns.map(() => 0);
    width = LEAST;
    write();
    known = columns.map(({ cells, holds }) =>
      holds === "sized" ? nearlyAll([...box.querySelectorAll(cells)].map(besideText)) : 0,
    );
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
      known = known.map((was, i) => Math.max(was, more[i] ?? 0));
    }
    if (table) table.style.width = was;
    write();
  };
  return {
    remove: () => {
      how.remove();
      widths.remove();
    },
    /** Gives every text its room, and takes `next` as the columns that may be cut. */
    start: (next: typeof columns) => {
      columns = next;
      facts = null;
      two = false;
      squeezed = false;
      draw(null);
    },
    /** Puts the names and descriptions on two lines, as wide as what nearly all of them take. */
    onTwo: () => {
      two = columns.some(({ holds }) => holds !== "text") && !wraps();
      if (two) box.setAttribute("data-fit-two", "");
      return two;
    },
    /** Cuts to `floor`, but names and descriptions no further than they still say what they are. */
    cutTo: (floor: number) => {
      if (columns.length > 0 && !wraps()) {
        // What a cell says while another column is left out counts, too.
        const now = `${box.dataset.fitAsides} ${box.dataset.leftOut} ${two}`;
        if (facts === null || now !== without) learn();
        without = now;
      }
      draw(columns.length === 0 ? null : floor);
    },
    /** The last of what names and descriptions can give, on three lines. */
    squeeze: () => {
      squeezed = two;
      if (!two) return;
      box.setAttribute("data-fit-two", "three");
      write();
    },
    /** Gives the text, cut to `floor` and fitting, back what room the table still has. */
    widen: (floor: number) => {
      if (width === null || wraps()) return;
      let fitting = floor;
      let tooWide = MOST;
      /** Whether the table fits with its text cut to `to`: known, past a width tried before. */
      const fitsAt = (to: number) => {
        if (to > fitting && to < tooWide) {
          draw(to);
          if (fitsIn(box)) fitting = to;
          else tooWide = to;
        }
        return to <= fitting;
      };
      const search = (fits: (to: number) => boolean) => {
        let low = floor;
        let high = MOST;
        while (high - low > 12) {
          const middle = Math.round((low + high) / 2);
          if (fits(middle)) low = middle;
          else high = middle;
        }
        return [low, high] as const;
      };
      // Most often there is room for all of it. If not, its columns say about how much there is:
      // that is tried, and a little more, so that few widths between are left to try.
      if (!fitsAt(search(() => true)[0])) {
        const over = box.scrollWidth - box.clientWidth - 1;
        const now = roomsAt(width).map(([most], i) => {
          const { cells = "", holds } = columns[i] ?? {};
          return holds === "names"
            ? most
            : (box.querySelector(cells)?.getBoundingClientRect().width ?? 0);
        });
        const [low, high] = search(
          (to) =>
            roomsAt(to).reduce((less, [most], i) => less + Math.max((now[i] ?? 0) - most, 0), 0) >=
            over,
        );
        fitsAt(high);
        fitsAt(low);
      }
      draw(search(fitsAt)[0]);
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
      ((el.scrollWidth > el.clientWidth + 1 ||
        (el.matches("span") && el.scrollHeight > el.clientHeight + 4)) &&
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

/** What a list has of a letter page on its side, in pixels, between its margins and its card's. */
const PAPER = 900;

/**
 * On paper: every column of the table in `box`, scaled down to the page's width (`--paper-zoom`,
 * styles.css, so never on screen). Printing tells the page so while it is still as wide as the
 * window. Gives back what takes it off again.
 */
const fitPaper = (box: HTMLElement, paper: MediaQueryList) => {
  const scale = () => {
    box.style.removeProperty("--paper-zoom");
    const table = box.querySelector("table");
    // A printed document has its own sizes.
    if (!paper.matches || !table?.offsetWidth || box.closest(".print-document")) return;
    // The box grows with its table on paper, where nothing scrolls: measured without it.
    table.style.display = "none";
    const room = Math.min(box.clientWidth, PAPER);
    table.style.display = "";
    // What the table can't do without: one filling a wide window narrows by itself.
    table.style.setProperty("width", "0", "important");
    const least = table.offsetWidth;
    table.style.width = "";
    if (least > room) {
      box.style.setProperty("--paper-zoom", String(Math.floor((room / least) * 100) / 100));
    }
  };
  paper.addEventListener("change", scale);
  return () => {
    paper.removeEventListener("change", scale);
    box.style.removeProperty("--paper-zoom");
  };
};

let tables = 0;

/** What `styles.css` goes by, on the table's box: how far it has given way. */
const MARKS = [
  "data-fit-tight",
  "data-fit-plain",
  "data-fit-asides",
  "data-fit-two",
  "data-fit-scrolls",
];

/** A table's rows as it says them, a line each, and whether two lists are the same rows in another order. */
const linesOf = (box: HTMLElement) => {
  const lines: Array<string> = [];
  for (const body of box.querySelectorAll("tbody")) {
    for (const row of [...body.rows].slice(0, 300)) {
      // What a row opened to (`DataTable`'s `expand`) takes no width of its own.
      if (!row.hasAttribute("data-detail")) lines.push(row.textContent ?? "");
    }
  }
  return lines;
};
/** On a phone nothing is cut: what was marked as never cut, on a wider screen, may wrap. */
const unmark = (box: HTMLElement) => {
  for (const fact of box.querySelectorAll("[data-fact]")) fact.removeAttribute("data-fact");
};
const sameRows = (a: ReadonlyArray<string>, b: ReadonlyArray<string>) => {
  if (a.length !== b.length) return false;
  const sorted = b.toSorted();
  return a.toSorted().every((line, i) => line === sorted[i]);
};

/**
 * Fits the table in `scroller` to its width, before the screen is drawn: see the top of this file.
 * `columns` are the visible ones in order. A table that sets no priority on any column leaves out
 * its columns from the right, all but the first and those marked `keep`.
 *
 * The cells of a column left out stay in the page, hidden by the table's own style sheet: trying
 * the table without one draws nothing twice, a sort never flashes the columns it can't show, and
 * paper, which has no such sheet, has them all. So every cell of a column needs its `data-col`.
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
      ? given.map((c) => ({
          ...c,
          priority: c.priority === "phone" ? (phone ? 1 : undefined) : c.priority,
        }))
      : given.map((c, at) => ({ ...c, priority: at === 0 || c.keep ? undefined : 1 }));
  const key = `${columns.map((c) => `${c.id}:${c.priority ?? ""}:${c.numeric ? 1 : ""}`).join()} ${[...state.kept].join()} ${state.all} ${shown} ${phone}`;
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    // The text is cut, and columns hidden, by sheets of the table's own, so it takes effect at once.
    const name = `t${++tables}`;
    box.setAttribute("data-fit", name);
    const text = cutter(box, () => phone);
    const left = ownSheet();
    const unpoint = showCutText(box);
    if (phone) unmark(box);
    else markRows(box);
    const paper = window.matchMedia("print");
    /** A cell over several columns (`data-over`) is over those still shown: on paper, all of them. */
    const span = () => {
      const out = paper.matches ? [] : (box.dataset.leftOut ?? "").split(" ");
      for (const cell of box.querySelectorAll<HTMLTableCellElement>("td[data-over]")) {
        const over = (cell.dataset.over ?? "").split(" ").filter((id) => !out.includes(id)).length;
        if (cell.colSpan !== over) cell.colSpan = over;
      }
    };
    paper.addEventListener("change", span);
    const unscale = fitPaper(box, paper);
    /** Leaves out the columns `ids`, on screen. */
    const hide = (ids: ReadonlyArray<string>) => {
      const cells = (id: string, of = "") =>
        `[data-fit="${name}"]>table>*>tr>${of}[data-col="${CSS.escape(id)}"]`;
      const last = columns.findLast((c) => !ids.includes(c.id))?.id;
      draft(
        left,
        ids.length === 0
          ? ""
          : `@media screen{${ids.map((id) => cells(id)).join()}{display:none}${
              // The heading row's edge, where the column at the end is left out.
              last === undefined || last === columns.at(-1)?.id
                ? ""
                : `${cells(last, "th")}{border-right-width:1px}`
            }}`,
      );
      // For what a row says elsewhere while a column is out: `in-[[data-left-out~=id]]:…`.
      if (ids.length === 0) box.removeAttribute("data-left-out");
      else box.setAttribute("data-left-out", ids.join(" "));
      span();
    };
    const publish = (ids: ReadonlyArray<string>) => {
      if (ids.length === state.hidden.size && ids.every((id) => state.hidden.has(id))) return;
      state.hidden = new Set(ids);
      bump(state);
    };
    /** The columns of long text; on a phone, every one that is wide. */
    const texts = () =>
      columns.flatMap((c): ReadonlyArray<TextColumn> => {
        if (phone) {
          const cells = `[data-fit="${name}"] td[data-col="${CSS.escape(c.id)}"]`;
          return widthOf(c.id) > PHONE_COLUMN
            ? [{ cells, holds: "text", whole: 0, numeric: c.numeric }]
            : [];
        }
        if (c.numeric) return [];
        const cells = cellsOf(box, c.id);
        // Where a cell may have more lines its words wrap; only a name in it is cut.
        const wrapped = cells.some((cell) => cell.hasAttribute("data-many-lines"));
        if (wrapped && !cells.some((cell) => cell.querySelector(NAME) !== null)) return [];
        const column = textColumn(`[data-fit="${name}"] td[data-col="${CSS.escape(c.id)}"]`, cells);
        return column === null ? [] : [column];
      });
    /** The columns to leave out, in order: priority 3 first, the rightmost first within one. */
    const order = () =>
      columns
        .map((c, at) => ({ ...c, at }))
        .filter(
          (c): c is FitColumn & { priority: number; at: number } =>
            c.priority !== undefined &&
            !state.all &&
            !state.kept.has(c.id) &&
            !holdsControl(box, c.id),
        )
        .sort((a, b) => b.priority - a.priority || b.at - a.at);
    const widthOf = (id: string) =>
      box.querySelector(`th[data-col="${CSS.escape(id)}"]`)?.getBoundingClientRect().width ?? 0;
    const fits = () => fitsIn(box);

    /** Gives way step by step until the table fits its box, and returns the columns left out. */
    const fit = (): ReadonlyArray<string> => {
      hide([]);
      text.start([]);
      for (const mark of MARKS) {
        box.removeAttribute(mark);
      }
      if (fits()) return [];
      // `styles.css`, "Tables that fit".
      box.setAttribute("data-fit-tight", "");
      if (fits()) return [];
      const spare = order();
      const ids = spare.map((c) => c.id);
      let out = 0;
      /** Leaves out as many of the first `most` as it takes. */
      const drop = (most: number) => {
        while (out < most && !fits()) {
          let over = box.scrollWidth - box.clientWidth;
          while (over > 0 && out < most) {
            over -= Math.max(widthOf(ids[out] as string), 1);
            out += 1;
          }
          hide(ids.slice(0, out));
        }
      };
      const reference = spare.filter((c) => c.priority === 3).length;
      text.start(texts());
      const notes = () => {
        // On a phone they are under the value, as there is no tooltip to read them in.
        if (!phone) box.setAttribute("data-fit-asides", "notes");
        text.cutTo(FLOOR);
      };
      const steps = [
        () => text.cutTo(COMFORT),
        () => text.cutTo(FLOOR),
        () => box.setAttribute("data-fit-plain", ""),
        () => drop(reference),
        notes,
      ];
      for (const [at, give] of steps.entries()) {
        give();
        if (!fits()) continue;
        text.widen(at === 0 ? COMFORT : FLOOR);
        return ids.slice(0, out);
      }
      // Names and descriptions on two lines may leave room for the reference columns again.
      if (text.onTwo()) {
        out = 0;
        hide([]);
        text.cutTo(FLOOR);
        drop(reference);
        if (fits()) {
          text.widen(FLOOR);
          return ids.slice(0, out);
        }
      }
      if (!phone) box.setAttribute("data-fit-asides", "all");
      text.cutTo(LEAST);
      drop(ids.length);
      if (!fits()) text.squeeze();
      if (fits()) text.widen(LEAST);
      else if (!phone) {
        // Nothing left to give way: from here the table scrolls in its own box.
        box.setAttribute("data-fit-scrolls", state.all ? "all" : "");
        // With every column asked for, and the table scrolling anyway, nothing need be squeezed.
        if (state.all) {
          box.removeAttribute("data-fit-asides");
          box.removeAttribute("data-fit-two");
          text.start([]);
          text.start(texts());
          text.cutTo(COMFORT);
        }
      }
      return ids.slice(0, out);
    };

    /** The room the table was last fitted to and how wide it was then, until its rows change. */
    let settled: { readonly room: number; readonly wide: number } | null = null;
    const measure = () => {
      const room = box.clientWidth;
      if (room === 0) return;
      if (settled !== null) {
        const wide = box.scrollWidth;
        if (settled.room === room && settled.wide === wide) return;
        // A column coming back can make the page tall enough to need a scroll bar, which takes the
        // room away again: only for more room than that.
        if (room >= settled.room && room < settled.room + SPARE && wide <= room + 1) return;
      }
      const release = holdWidth(box);
      const out = fit();
      settled = { room, wide: box.scrollWidth };
      release();
      publish(out);
    };
    let rowsWere = linesOf(box);
    // Other rows (a search, a filter) need other widths: start again from every column, or the
    // widths the first rows needed would keep out columns that now fit. The same rows in another
    // order need the same, and more rows under the same ones (a list growing as it scrolls, or
    // drawn whole to print) make no column fit that didn't: only see that they fit.
    const rows = new MutationObserver((changes) => {
      if (!phone) markRows(box, changes);
      const now = linesOf(box);
      const more = rowsWere.length > 0 && rowsWere.every((line, i) => line === now[i]);
      const same = more || sameRows(now, rowsWere);
      rowsWere = now;
      if (!same) settled = null;
      span();
      measure();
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
    measure();
    return () => {
      rows.disconnect();
      sizes.disconnect();
      unpoint();
      text.remove();
      left.remove();
      box.removeAttribute("data-fit");
      box.removeAttribute("data-left-out");
      paper.removeEventListener("change", span);
      unscale();
      publish([]);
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
    const unscale = fitPaper(box, window.matchMedia("print"));
    if (phone) unmark(box);
    else markRows(box);
    /** The columns of long text, by position from 1; on a phone, every one that is wide. */
    const texts = (): ReadonlyArray<TextColumn> => {
      const columns = new Map<number, Array<Element>>();
      for (const row of box.querySelectorAll<HTMLTableRowElement>("tbody > tr")) {
        if (row.cells.length < 2) continue;
        [...row.cells].forEach((cell, i) => {
          if (cell.tagName !== "TD" || cell.colSpan > 1) return;
          columns.set(i + 1, [...(columns.get(i + 1) ?? []), cell]);
        });
      }
      return [...columns].flatMap(([at, cells]) => {
        const column = `[data-fit="${name}"] tbody > tr > td:nth-child(${at}):not([colspan])`;
        const numeric = cells[0] !== undefined && getComputedStyle(cells[0]).textAlign === "right";
        if (phone) {
          const wide = (cells[0]?.getBoundingClientRect().width ?? 0) > PHONE_COLUMN;
          return wide ? [{ cells: column, holds: "text", whole: 0, numeric }] : [];
        }
        const text = numeric ? null : textColumn(column, cells);
        return text === null ? [] : [text];
      });
    };
    let settled: number | null = null;
    const give = () => {
      text.start([]);
      for (const mark of MARKS) box.removeAttribute(mark);
      if (fitsIn(box)) return;
      box.setAttribute("data-fit-tight", "");
      if (fitsIn(box)) return;
      text.start(texts());
      for (const floor of [COMFORT, FLOOR, LEAST]) {
        if (floor !== COMFORT) {
          box.setAttribute("data-fit-plain", "");
          if (!phone) box.setAttribute("data-fit-asides", floor === FLOOR ? "notes" : "all");
        }
        text.cutTo(floor);
        if (fitsIn(box)) return text.widen(floor);
        if (floor === FLOOR && text.onTwo()) {
          text.cutTo(floor);
          if (fitsIn(box)) return text.widen(floor);
        }
      }
      if (!phone) box.setAttribute("data-fit-scrolls", "");
    };
    const measure = () => {
      const room = box.clientWidth;
      if (room === 0 || (settled === room && fitsIn(box))) return;
      settled = room;
      const release = holdWidth(box);
      give();
      release();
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
      unscale();
      text.remove();
      box.removeAttribute("data-fit");
    };
  }, [scroller, enabled, phone]);
}
