import type { Page } from "@playwright/test";

/** Something wrong with a table on the screen: see `tableFaults`. */
export interface TableFault {
  /**
   * "tall": a row over one line. "no sort": a heading that doesn't sort. "no tooltip": text cut
   * short with nothing to read it by. "cut": a date, a number, an amount or a code cut short.
   */
  readonly fault: "tall" | "no sort" | "no tooltip" | "cut";
  /** The table's name or first headings, and the column. */
  readonly where: string;
  /** How many rows, and the first one's text with a mark at each line's end. */
  readonly what: string;
}

/**
 * What breaks "one record, one line" (docs/ui.md) in the tables on the screen now: a body row
 * with a cell on more than one line of text, a heading of a list that doesn't sort it, text cut short
 * with no tooltip, and a date, time, quantity, amount, percentage, code or document number cut short
 * at all, tooltip or not, in a cell or in a box to type in; nor may the words a column is for
 * (`readFor`), nor a name until nobody can tell whose it is. Nothing is let off that last one. Let
 * off the others: a sheet that is filled in or read like a page (`data-many-lines` on it; on a cell
 * it lets off only that cell's lines, as on Board to order), a table whose order is the point, like
 * a job's steps (`data-own-order`), a column of boxes to type in (`data-no-sort`), and every table
 * on a touch screen (`lib/touch-screen.ts`): its rows are big on purpose, to read at arm's length.
 */
export const tableFaults = (page: Page): Promise<ReadonlyArray<TableFault>> =>
  page.evaluate(() => {
    const faults = new Map<
      string,
      { fault: TableFault["fault"]; where: string; count: number; first: string }
    >();
    const add = (fault: TableFault["fault"], where: string, first: string) => {
      const key = `${fault} ${where}`;
      const known = faults.get(key);
      if (known) known.count += 1;
      else faults.set(key, { fault, where, count: 1, first });
    };
    const clean = (text: string | null | undefined) => (text ?? "").replace(/\s+/g, " ").trim();
    const shown = (el: Element) => {
      const box = el.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    /** The lines of text in `cell`, top to bottom: what is drawn on one is within half a line. */
    const linesOf = (cell: Element) => {
      const lines: Array<{ middle: number; text: string }> = [];
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const text = clean(node.textContent);
        const parent = node.parentElement;
        if (text === "" || !parent || parent.closest(".sr-only, option, svg, [aria-hidden=true]"))
          continue;
        if (getComputedStyle(parent).visibility === "hidden") continue;
        range.selectNodeContents(node);
        // What is past the last line a name or description may have isn't drawn.
        const end = parent.closest("[data-name], .truncate")?.getBoundingClientRect().bottom;
        for (const box of range.getClientRects()) {
          if (box.width < 1 || box.height < 1 || (end && box.top > end - 4)) continue;
          const middle = (box.top + box.bottom) / 2;
          const line = lines.find((l) => Math.abs(l.middle - middle) < 8);
          if (line) {
            if (!line.text.includes(text)) line.text += ` ${text}`;
          } else lines.push({ middle, text });
        }
      }
      return lines.sort((a, b) => a.middle - b.middle);
    };
    /**
     * How much of `text` may never be cut: all of a date, a number, an amount, a size or a code
     * (few letters beside its figures, or one word with figures in it), and the figure or date
     * that longer words start with. A reference of twenty characters or more is somebody's words,
     * and under a heading of words (`worded`) only a figure on its own is not part of them.
     */
    const factLength = (text: string, worded = false) => {
      const words = text.trim();
      if (!/\d/.test(words) || /@|:\/\/|\.[a-z]{2,4}$/i.test(words)) return 0;
      const letters = words.replace(/[^\p{L}]/gu, "").length;
      if (worded) return letters === 0 ? text.length : 0;
      if (letters < 8 || (!/\s/.test(words) && words.length < 20)) return text.length;
      const figure = /^[^\p{L}\d]*(?:(?:US|CA|C)\$\s?)?\d[\d,.:/]*%?/u.exec(words)?.[0].length ?? 0;
      return figure === 0 ? 0 : text.length - text.trimStart().length + figure;
    };
    /**
     * Columns read for the words in them, so those show whole too, on two lines if they must: what
     * a job waits for, which machine it is at, what was decided and why. `data-kept` is such words
     * in any other column: a town under a name.
     */
    const readFor =
      /^(where|flags|route|to do|decision|job sheet|waiting for|waits for|bookable|cleared)$/i;
    /** Whether something between `from` and `cell` hides the right of `box`. */
    const hides = (box: DOMRect, from: Element | null, cell: Element) => {
      for (let el = from; el; el = el === cell ? null : el.parentElement) {
        const style = getComputedStyle(el);
        if (style.overflowX === "visible") continue;
        const edge =
          el.getBoundingClientRect().right -
          Number.parseFloat(style.borderRightWidth) -
          Number.parseFloat(style.paddingRight);
        // The "…" takes the place of the letters before it.
        const dots =
          style.textOverflow === "ellipsis" && el.scrollWidth > el.clientWidth + 1 ? 8 : 0;
        if (box.right + dots > edge + 1) return true;
      }
      return false;
    };
    /** The dates, numbers, amounts and codes in `cell` that don't show whole. */
    const cutIn = (cell: Element, heading: string) => {
      const worded =
        /\b(descriptions?|notes?|comments?|address|reason|why|names?|title|products?|customer ref|deliver to|ships? to)\b/i.test(
          heading,
        );
      const cut: Array<string> = [];
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        const parent = node.parentElement;
        const kept = readFor.test(heading) || parent?.closest("[data-kept]");
        const length = kept
          ? (node.textContent ?? "").trimEnd().length
          : factLength(node.textContent ?? "", worded);
        if (length === 0 || !parent || parent.closest(".sr-only, option, svg")) continue;
        // A name is words, its code beside it is not.
        if (parent.matches("[data-name]")) continue;
        // A note goes as a whole, and a sentence's figures are part of its words.
        if (parent.closest("[data-aside=note], [data-words]")) continue;
        range.setStart(node, 0);
        range.setEnd(node, length);
        const fact = range.getBoundingClientRect();
        if (fact.width < 1) continue;
        if (hides(fact, parent, cell)) cut.push(clean(node.textContent));
      }
      for (const box of cell.querySelectorAll<HTMLInputElement>("input")) {
        if (box.clientWidth === 0 || factLength(box.value) < box.value.length) continue;
        if (
          box.scrollWidth > box.clientWidth + 1 ||
          hides(box.getBoundingClientRect(), box.parentElement, cell)
        )
          cut.push(box.value);
      }
      return cut;
    };
    /**
     * How many lines `cell` may have: one, but in a list with no more room, where a name and a
     * description have two (`data-fit-two`), or three before it would scroll, and a name's code
     * the one under them.
     */
    const mayHave = (cell: Element, heading: string) => {
      const box = cell.closest<HTMLElement>("[data-fit-two]");
      if (!box) return 1;
      const named = cell.querySelector("[data-name]") !== null;
      if (!named && !/^(description|title)$/i.test(heading)) return 1;
      if (box.dataset.fitTwo === "three") return 3;
      return cell.querySelector("[data-name] > .font-mono:last-child") ? 3 : 2;
    };
    /** Fewer letters of a name than this don't say whose it is. */
    const NAME = 16;
    /** The names in `cell` cut down to a few letters, as they show. */
    const namesCut = (cell: Element) => {
      const cut: Array<string> = [];
      if (innerWidth < 768) return cut;
      for (const name of cell.querySelectorAll("[data-name]")) {
        const box = name.getBoundingClientRect();
        const walk = document.createTreeWalker(name, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        let seen = "";
        let whole = "";
        for (let node = walk.nextNode(); node; node = walk.nextNode()) {
          const text = node.textContent ?? "";
          whole += text;
          for (let at = 0; at < text.length && whole.length - text.length + at < NAME; at++) {
            range.setStart(node, at);
            range.setEnd(node, at + 1);
            const letter = range.getBoundingClientRect();
            if (letter.top < box.bottom - 4 && !hides(letter, node.parentElement, cell))
              seen += text[at];
          }
        }
        if (box.width > 0 && seen.trim().length < Math.min(NAME, whole.trim().length) - 1)
          cut.push(`${clean(whole)} (${clean(seen)}…)`);
      }
      return cut;
    };
    for (const table of document.querySelectorAll("table")) {
      if (!shown(table) || table.closest(".print-document")) continue;
      const heads = [...(table.tHead?.rows[table.tHead.rows.length - 1]?.cells ?? [])];
      const title =
        clean(table.getAttribute("aria-label")) ||
        clean(table.closest("section, [role=dialog]")?.querySelector("h2, h3")?.textContent) ||
        heads
          .slice(0, 3)
          .map((h) => clean(h.textContent))
          .join("|");
      const rows = [...table.tBodies]
        .flatMap((body) => [...body.rows])
        .filter((row) => shown(row) && !row.hasAttribute("data-detail") && row.cells.length > 1);
      for (const row of [...rows, ...(table.tFoot?.rows ?? [])]) {
        [...row.cells].forEach((cell, i) => {
          const heading = clean(heads[i]?.textContent) || `column ${i + 1}`;
          for (const text of [...cutIn(cell, heading), ...namesCut(cell)])
            add("cut", `${title} › ${heading}`, text.slice(0, 60));
        });
      }
      if (table.closest("[data-many-lines]")) continue;
      if (document.documentElement.hasAttribute("data-touch-screen")) continue;
      for (const row of rows) {
        [...row.cells].forEach((cell, i) => {
          const heading = clean(heads[i]?.textContent) || `column ${i + 1}`;
          // A badge beside a name on two lines is level with neither.
          const name = cell.closest("[data-fit-two]") && cell.querySelector("[data-name]");
          const lines = linesOf(name || cell);
          if (lines.length > mayHave(cell, heading) && !cell.hasAttribute("data-many-lines")) {
            add(
              "tall",
              `${title} › ${heading}`,
              `${Math.round(row.getBoundingClientRect().height)}px: ${lines.map((l) => l.text.slice(0, 30)).join(" ⏎ ")}`,
            );
          }
          // The tooltip of what is cut short is made as the cell is pointed at (`fit.ts`).
          cell.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
          for (const el of [cell, ...cell.querySelectorAll("*")]) {
            if (el.scrollWidth <= el.clientWidth + 1 || el.clientWidth === 0) continue;
            const style = getComputedStyle(el);
            if (style.overflowX === "visible" || el.matches("input, textarea, select, .sr-only"))
              continue;
            if (el.closest("[title]") === null && el.querySelector("[title]") === null) {
              add("no tooltip", `${title} › ${heading}`, clean(el.textContent).slice(0, 60));
            }
          }
        });
      }
      if (rows.length < 2 || table.closest("[data-own-order]")) continue;
      for (const head of heads) {
        const name = clean(head.textContent);
        if (
          name === "" ||
          head.matches("[data-no-sort]") ||
          head.querySelector(".sr-only, input, [role=checkbox]")
        )
          continue;
        if (!head.hasAttribute("aria-sort") || !head.querySelector("button"))
          add("no sort", title, name);
      }
    }
    return [...faults.values()].map(({ fault, where, count, first }) => ({
      fault,
      where,
      what: `${count}× ${first}`,
    }));
  });

/** The words drawn on two lines, broken in the middle, in the tables on the screen now. */
export const brokenWords = (page: Page): Promise<ReadonlyArray<string>> =>
  page.evaluate(() => {
    const broken = new Set<string>();
    const range = document.createRange();
    for (const cell of document.querySelectorAll("main td")) {
      const walk = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      for (let node = walk.nextNode(); node; node = walk.nextNode()) {
        if (node.parentElement?.closest(".sr-only, option, svg")) continue;
        for (const word of (node.textContent ?? "").matchAll(/[\p{L}\d]+/gu)) {
          range.setStart(node, word.index);
          range.setEnd(node, word.index + word[0].length);
          const lines = [...range.getClientRects()].filter((box) => box.width > 0.5);
          if (new Set(lines.map((box) => Math.round(box.top))).size > 1) broken.add(word[0]);
        }
      }
    }
    return [...broken];
  });
