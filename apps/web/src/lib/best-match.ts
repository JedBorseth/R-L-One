/** As it is compared: no capitals, one space between words, and a size as 48x96 however it is typed. */
const tidy = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("×", "x")
    .replace(/(\d)\s*x\s*(?=\d|$)/g, "$1x")
    .replace(/\s+/g, " ")
    .trim();

const wordsOf = (tidied: string) =>
  tidied
    .replace(/(\d)x(?=\d|$)/g, "$1 ")
    .split(/[\s·,]+/)
    .filter((word) => word !== "");

/** One or two letters are a flute (C, BC), not the start of "Canada": only the whole word is that. */
const holdsWord = (words: ReadonlyArray<string>, typed: string) =>
  words.some((word) => (/^[a-z]{1,2}$/.test(typed) ? word === typed : word.startsWith(typed)));

/** In the middle of a word or a number: the 44 of 1440, the 28 of 28.75. */
const INSIDE = /[\p{L}\p{N}.]/u;

/** How well one text holds what was typed as it stands, 0 the best; null when it doesn't. */
const phraseIn = (text: string, typed: string): number | null => {
  if (text === typed) return 0;
  let best: number | null = null;
  for (let at = text.indexOf(typed); at !== -1; at = text.indexOf(typed, at + 1)) {
    const starts = !INSIDE.test(text.charAt(at - 1));
    const ends = !INSIDE.test(text.charAt(at + typed.length));
    const rank = starts ? (ends ? 1 : 2) : 3;
    if (best === null || rank < best) best = rank;
  }
  if (best !== null) return best;
  // "44C" for "44 C", "ZZ1010" for "ZZ-1010".
  const [closed, typedClosed] = [text, typed].map((t) => t.replace(/[\s-]/g, ""));
  return typedClosed && closed?.includes(typedClosed) ? 4 : null;
};

const rankOf = (texts: ReadonlyArray<string>, typed: string): number | null => {
  const phrases = texts.map((t) => phraseIn(t, typed)).filter((rank) => rank !== null);
  if (phrases.length > 0) return Math.min(...phrases);
  const words = wordsOf(typed);
  if (words.length === 0) return null;
  const each = texts.map(wordsOf);
  // All in the grade comes before one in the grade and one in the sheet's size.
  if (each.some((text) => words.every((word) => holdsWord(text, word)))) return 5;
  const all = each.flat();
  return words.every((word) => holdsWord(all, word)) ? 6 : null;
};

/**
 * The rows of a search-and-pick for what is typed, the best match first whichever group it is in:
 * those that hold it as it stands, then those that hold every word of it in any order. No others, and
 * equal ones in the order they came. For a list of several groups, with `shouldFilter={false}` and its
 * groups shown only while nothing is typed: cmdk's own matching takes the letters from anywhere ("44"
 * from a sheet 174 long with a 4 in its part number) and leaves the first group first, so Enter took a
 * loose match there over an exact one below (docs/ui.md, "A search over several groups").
 *
 * `textsOf` gives what a row is looked for by, one text for each thing: its grade, its supplier.
 */
export const bestFirst = <Row>(
  rows: ReadonlyArray<Row>,
  typed: string,
  textsOf: (row: Row) => ReadonlyArray<string | null>,
): ReadonlyArray<Row> => {
  const wanted = tidy(typed);
  if (wanted === "") return rows;
  return rows
    .flatMap((row) => {
      const texts = textsOf(row).flatMap((text) => (text === null ? [] : [tidy(text)]));
      const rank = rankOf(texts, wanted);
      return rank === null ? [] : [{ row, rank }];
    })
    .toSorted((a, b) => a.rank - b.rank)
    .map(({ row }) => row);
};
