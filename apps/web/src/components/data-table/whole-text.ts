/**
 * How much room the words in a table's columns need to be read whole, on one line or on a few, and
 * which column gets how many: the sums behind `fit.ts`, without the page.
 */

/** What one cell says: the widths of its words in pixels, and what else is on the line with them. */
export interface Said {
  readonly words: ReadonlyArray<number>;
  /** Room in the cell besides its words: around them, and for what stands beside them. */
  readonly beside: number;
}

/** The most lines a text gets before it ends in "…". */
export const LINES = 3;
/** A text that needs more than this for its lines is cut: one long note doesn't take the table. */
const MOST = 420;
/** The room between two words, and what a width worked out from the words may be off by. */
const SPACE = 4;
const SLACK = 3;

/** How many lines `words` take in `width`. */
export const linesIn = (words: ReadonlyArray<number>, width: number) => {
  let lines = 1;
  let at = 0;
  for (const word of words) {
    if (at > 0 && at + SPACE + word > width) {
      lines += 1;
      at = word;
    } else at += (at > 0 ? SPACE : 0) + word;
  }
  return lines;
};

/** The least width the words of a cell need to be on `lines`, no word broken. */
const widthOn = ({ words, beside }: Said, lines: number) => {
  const longest = Math.max(0, ...words);
  const all = words.reduce((sum, word) => sum + word + SPACE, 0);
  let low = Math.max(longest, all / lines - SPACE);
  let high = Math.max(longest, all);
  if (lines > 1) {
    while (high - low > 2) {
      const middle = (low + high) / 2;
      if (linesIn(words, middle) <= lines) high = middle;
      else low = middle;
    }
  }
  return Math.ceil(high + beside + SLACK);
};

/** What nineteen in twenty of `widths` are no wider than. */
const nearlyAll = (widths: ReadonlyArray<number>) =>
  widths.toSorted((a, b) => a - b)[Math.ceil(widths.length * 0.95) - 1] ?? 0;

/**
 * What a column needs: with nearly every cell on one line, on two, and so on up to `LINES`. Each
 * is enough for all of its cells, but those with a very long text, on `LINES`.
 */
export const needsOf = (cells: ReadonlyArray<Said>): ReadonlyArray<number> => {
  const on = (lines: number) => cells.map((cell) => Math.min(widthOn(cell, lines), MOST));
  const least = Math.max(0, ...on(LINES));
  return Array.from({ length: LINES }, (_, at) => Math.max(nearlyAll(on(at + 1)), least));
};

/**
 * How wide each column is in `room`, from what each needs (`needsOf`): all on as few lines as there
 * is room for, and then one after another, the cheapest first, on fewer. Null when they don't fit
 * on `LINES`.
 */
export const shareRoom = (
  needs: ReadonlyArray<ReadonlyArray<number>>,
  room: number,
): ReadonlyArray<number> | null => {
  const at = needs.map(() => LINES - 1);
  const width = (column: number, level: number) => needs[column]?.[level] ?? 0;
  const sum = () => at.reduce((all, level, column) => all + width(column, level), 0);
  let left = room - sum();
  if (left < 0) return null;
  for (let level = LINES - 2; level >= 0; level--) {
    const more = needs
      .map((_, column) => ({ column, costs: width(column, level) - width(column, level + 1) }))
      .toSorted((a, b) => a.costs - b.costs);
    for (const { column, costs } of more) {
      if (at[column] !== level + 1 || costs > left) continue;
      at[column] = level;
      left -= costs;
    }
  }
  return at.map((level, column) => width(column, level));
};
