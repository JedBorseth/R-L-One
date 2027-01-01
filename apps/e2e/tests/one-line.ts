import type { Page } from "@playwright/test";

/** Something wrong with a table on the screen: see `tableFaults`. */
export interface TableFault {
  /** "tall": a row over one line. "no sort": a heading that doesn't sort. "no tooltip": text cut short with nothing to read it by. */
  readonly fault: "tall" | "no sort" | "no tooltip";
  /** The table's name or first headings, and the column. */
  readonly where: string;
  /** How many rows, and the first one's text with a mark at each line's end. */
  readonly what: string;
}

/**
 * What breaks "one record, one line" (docs/ui.md) in the tables on the screen now: a body row
 * with a cell on more than one line of text, a heading of a list that doesn't sort it, and text
 * cut short with no tooltip. Let off: a sheet that is filled in or read like a page
 * (`data-many-lines`), a table whose order is the point, like a job's steps (`data-own-order`), and
 * a column of boxes to type in (`data-no-sort`).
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
        if (text === "" || !parent || parent.closest(".sr-only, option, svg")) continue;
        if (getComputedStyle(parent).visibility === "hidden") continue;
        range.selectNodeContents(node);
        for (const box of range.getClientRects()) {
          if (box.width < 1 || box.height < 1) continue;
          const middle = (box.top + box.bottom) / 2;
          const line = lines.find((l) => Math.abs(l.middle - middle) < 8);
          if (line) {
            if (!line.text.includes(text)) line.text += ` ${text}`;
          } else lines.push({ middle, text });
        }
      }
      return lines.sort((a, b) => a.middle - b.middle);
    };
    for (const table of document.querySelectorAll("table")) {
      if (!shown(table) || table.closest(".print-document, [data-many-lines]")) continue;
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
      for (const row of rows) {
        [...row.cells].forEach((cell, i) => {
          const heading = clean(heads[i]?.textContent) || `column ${i + 1}`;
          const lines = linesOf(cell);
          if (lines.length > 1) {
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
