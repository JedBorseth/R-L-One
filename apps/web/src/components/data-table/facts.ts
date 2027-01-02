/**
 * What a table never cuts short: a date, a time, a quantity, an amount, a percentage, a size, a
 * code or a document number. Half of one reads as another ("160,00" for 160,000), which is worse
 * than a table that scrolls. Only words give way: names, descriptions, notes, addresses.
 */

/** Fewer letters than this beside its figures, and it is a date, a time, a size or a grade. */
const WORDS = 8;
/** A word with figures in it is a code or a number up to this long; past it, somebody's own text. */
const LONG_WORD = 20;

/** And text set as a code is one up to this long. */
const LONG_CODE = 32;

/** An email address, a web address or a file's name: text, whatever figures are in it. */
const ADDRESS = /@|:\/\/|\.[a-z]{2,4}$/i;

/** The figure a longer text starts with: "$1,250.00 credit", "12/31/26 at their dock", "PO 1234 …". */
const LEADING =
  /^(?:(?:PO|BOL|job|order|invoice|quote|line)\s?)?#?(?:(?:US|CA|C)?\$\s?)?[-−]?\d[\d,.:/]*%?(?:\s?[ap]\.?m\.?)?/i;

/** Headings of columns of words, where a size or a number is part of what somebody wrote. */
const WORDED =
  /\b(descriptions?|notes?|comments?|address|reason|why|names?|title|products?|customer ref|deliver to|ships? to)\b/i;

/** What a piece of text is set as: a code (`font-mono`), or words (`WORDED`, a name). */
export type SetAs = "code" | "words" | undefined;

/**
 * How much of `text`, from its start, is never cut: all of it, the figure it starts with, or
 * nothing. A code is one whatever it says; among words only a figure on its own is kept.
 */
export const factLength = (text: string, as?: SetAs): number => {
  const words = text.trim();
  if (words === "" || ADDRESS.test(words)) return 0;
  if (as === "code" && words.length <= LONG_CODE) return text.length;
  if (!/\d/.test(words)) return 0;
  const letters = words.replace(/[^\p{L}]/gu, "").length;
  if (as === "words") return letters === 0 ? text.length : 0;
  if (!/\s/.test(words) && words.length < LONG_WORD) return text.length;
  if (letters < WORDS) return text.length;
  const start = text.length - text.trimStart().length;
  const figure = LEADING.exec(words);
  return figure ? start + figure[0].length : 0;
};

/** On an element that is a fact and nothing else: `styles.css` keeps it from shrinking. */
const FACT = "data-fact";

/** What the column `cell` is in is headed. */
export const headingOf = (cell: Element) => {
  const rows = cell.closest("table")?.tHead?.rows;
  const heading = rows?.[rows.length - 1]?.cells[(cell as HTMLTableCellElement).cellIndex];
  return heading?.textContent?.trim() ?? "";
};

/** Whether the heading of the column `cell` is in says it is one of words. */
export const isWorded = (cell: Element) => WORDED.test(headingOf(cell));

/** Headings of columns that say whose a row is, or what it is called. */
const NAMED = /^(customer|supplier|mill|(customer |supplier )?name)$/i;

/**
 * Marks the one piece of text in `cell`, in a column of names, as a name (`data-name`), which keeps
 * its room when a table is too wide (`fit.ts`): a list says so itself only where more is in the cell.
 */
const markName = (cell: Element) => {
  const text = cell.querySelector(".truncate");
  if (!text || cell.querySelector("[data-name]") || cell.closest("[data-many-lines]")) return;
  if (text.textContent !== cell.textContent || !NAMED.test(headingOf(cell))) return;
  text.setAttribute("data-name", "");
};

/** What `el`'s own text is set as, in `cell`. */
const setAs = (el: Element, cell: Element): SetAs => {
  const font = el.closest(".font-mono, .font-sans, td");
  // A customer's PO in an order's reference is drawn like our number beside it, but may be words.
  const theirs = el.closest("[data-ref] > :first-child") !== null;
  if (!theirs && font && font !== cell && font.matches(".font-mono")) return "code";
  if (el.matches("[data-name]")) return "words";
  return isWorded(cell) ? "words" : undefined;
};

/**
 * Not read for facts: a note beside a value (`data-aside`), which goes as a whole, and a sentence
 * (`data-words`), whose figures are part of it.
 */
const SKIP = ".sr-only, svg, option, [data-aside=note], [data-words]";

/** The pieces of text in `cell` that are drawn, and the element each is in. */
function* textIn(cell: Element) {
  const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const parent = node.parentElement;
    if (!parent || !node.textContent?.trim() || parent.closest(SKIP)) continue;
    yield { node, text: node.textContent, parent };
  }
}

/**
 * Marks the elements in `cell` that are a fact and nothing else, with a word as short as its unit
 * ("ea", "in") at most.
 */
const markFacts = (cell: Element) => {
  markName(cell);
  for (const old of cell.querySelectorAll(`[${FACT}]`)) old.removeAttribute(FACT);
  for (const { text, parent } of textIn(cell)) {
    if (parent === cell || factLength(text, setAs(parent, cell)) < text.length) continue;
    let fact: Element | null = null;
    for (let el: Element | null = parent; el && el !== cell; el = el.parentElement) {
      if (el.querySelector("[data-aside]")) break;
      if ((el.textContent ?? "").trim().length > text.trim().length + 4) break;
      fact = el;
    }
    fact?.setAttribute(FACT, "");
  }
};

/** Marks the facts in the rows of `box`, or in those that `changes` drew. */
export const markRows = (box: HTMLElement, changes?: ReadonlyArray<MutationRecord>) => {
  const cells = new Set<Element>();
  const within = (el: Element) => {
    const cell = el.closest("td");
    if (cell) cells.add(cell);
    else for (const inner of el.querySelectorAll("td")) cells.add(inner);
  };
  if (!changes) within(box);
  for (const change of changes ?? []) {
    if (change.type === "characterData" || change.target instanceof HTMLTableCellElement) {
      const at = change.target instanceof Element ? change.target : change.target.parentElement;
      if (at) within(at);
      continue;
    }
    const at = change.target as Element;
    if (at.closest("td")) within(at);
    for (const added of change.addedNodes) if (added instanceof Element) within(added);
  }
  for (const cell of cells) markFacts(cell);
};

/** What is never cut, text or a control, where it is drawn, and the cell it is in. */
export type Fact = {
  readonly what: Range | Element;
  readonly parent: Element;
  readonly cell: Element;
  /** Nothing is written after it in the cell, so no "…" takes room beside it. */
  readonly last: boolean;
};

/**
 * A box to type in, a menu, a button or a badge: whole, as what it says is. So are the few words a
 * column is for (`data-kept`): "Job sheet not printed", "Ask supplier for credit".
 */
const CONTROL = "input, select, textarea, button, [role=combobox], [data-slot=badge], [data-kept]";

/** Every fact in `cells`, and every control. */
export const factsIn = (cells: Iterable<Element>): ReadonlyArray<Fact> => {
  const facts: Array<Fact> = [];
  for (const cell of cells) {
    for (const what of cell.querySelectorAll(CONTROL)) {
      if (what.parentElement) facts.push({ what, parent: what.parentElement, cell, last: false });
    }
    const texts = [...textIn(cell)];
    for (const [at, { node, text, parent }] of texts.entries()) {
      const length = factLength(text, setAs(parent, cell));
      if (length === 0) continue;
      const last = at === texts.length - 1 && length >= text.trimEnd().length;
      const range = document.createRange();
      range.setStart(node, 0);
      range.setEnd(node, length);
      facts.push({ what: range, parent, cell, last });
    }
  }
  return facts;
};

/** Room for the "…" that text after a fact ends in. */
const DOTS = 14;

/** How many pixels of `fact` its cell hides: 0 when all of it shows. */
export const hiddenOf = ({ what, parent, cell, last }: Fact): number => {
  const { right, width } = what.getBoundingClientRect();
  if (width === 0) return 0;
  let most = 0;
  for (let el: Element | null = parent; el; el = el === cell ? null : el.parentElement) {
    const style = getComputedStyle(el);
    if (style.overflowX === "visible") continue;
    const more = !last && el.scrollWidth > el.clientWidth + 1 && style.textOverflow === "ellipsis";
    const edge =
      el.getBoundingClientRect().right -
      Number.parseFloat(style.borderRightWidth) -
      Number.parseFloat(style.paddingRight);
    most = Math.max(most, right - edge + (more ? DOTS : 0));
  }
  return most > 0.5 ? most : 0;
};
