import type { SearchHit, SearchKind } from "@rl-one/domain";

/**
 * What the ⌘K menu makes of the text typed into it: which screens it names, in what order,
 * and what to ask the server for. Pure, so the rules are unit tested
 * (`apps/web/test/command-search.test.ts`).
 */

/**
 * Words that narrow the search when more text follows them ("inv 1042"). A one-letter one
 * only counts before a number, so "o ring" still looks for an O-ring.
 */
const kindPrefixes: ReadonlyMap<string, ReadonlyArray<SearchKind>> = new Map(
  (
    [
      [["o", "so", "order"], ["order"]],
      [["j", "wo", "job"], ["job"]],
      [["q", "quote"], ["quote"]],
      [["s", "spec", "item"], ["spec"]],
      [["po"], ["purchase_order"]],
      [["inv", "invoice"], ["invoice"]],
      [["d", "dn", "despatch", "bol"], ["despatch"]],
      [["grn"], ["goods_receipt"]],
      [["c", "customer"], ["customer"]],
      [["sup", "supplier"], ["supplier"]],
      [["part"], ["part"]],
      [["contact"], ["contact", "supplier_contact"]],
    ] satisfies ReadonlyArray<readonly [ReadonlyArray<string>, ReadonlyArray<SearchKind>]>
  ).flatMap(([prefixes, kinds]) => prefixes.map((prefix) => [prefix, kinds] as const)),
);

export interface ParsedSearch {
  /** Everything typed, tidied: what the screens are matched against. */
  readonly typed: string;
  /** What to look records up by: `typed` without its kind prefix. */
  readonly query: string;
  /** The kinds a prefix narrowed the search to; null looks for every kind. */
  readonly kinds: ReadonlyArray<SearchKind> | null;
}

/** Reads the typed text: single spaces, "#1042" as "1042", and a leading kind prefix. */
export const parseSearch = (text: string): ParsedSearch => {
  const typed = text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(^| )#(?=\d)/g, "$1");
  const space = typed.indexOf(" ");
  if (space > 0) {
    const prefix = typed.slice(0, space).toLowerCase();
    const rest = typed.slice(space + 1);
    const kinds = kindPrefixes.get(prefix);
    if (kinds && (prefix.length > 1 || /^\d/.test(rest))) return { typed, query: rest, kinds };
  }
  return { typed, query: typed, kinds: null };
};

/** Enough to look records up by: two characters, or a single digit. */
export const isSearchable = (query: string) => query.length >= 2 || /^\d$/.test(query);

const wordsOf = (text: string): ReadonlyArray<string> =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

interface Screen {
  readonly title: string;
  readonly keywords?: ReadonlyArray<string>;
  readonly aliases?: ReadonlyArray<string>;
}

/**
 * How well a screen matches: 0 its whole title or an alias, 1 its title starts with the text, 2 every
 * typed word starts a word of the title, 3 some needed its keywords; null when a typed word
 * starts no word of either. Only word starts count: matching inside words put nonsense
 * screens ("acme" in "machine...") above the customer being looked for.
 */
const rankOf = (typed: ReadonlyArray<string>, screen: Screen): number | null => {
  if (typed.length === 0) return null;
  const title = wordsOf(screen.title);
  const text = typed.join(" ");
  const titleText = title.join(" ");
  if (titleText === text || screen.aliases?.includes(text)) return 0;
  if (titleText.startsWith(text)) return 1;
  const startsOneOf = (words: ReadonlyArray<string>) => (word: string) =>
    words.some((w) => w.startsWith(word));
  if (typed.every(startsOneOf(title))) return 2;
  const all = [...title, ...(screen.keywords ?? []).flatMap(wordsOf)];
  return typed.every(startsOneOf(all)) ? 3 : null;
};

/** The screens `typed` names, best match first; equally good ones keep their given order. */
export const matchScreens = <S extends Screen>(
  typed: string,
  screens: ReadonlyArray<S>,
): ReadonlyArray<S> => {
  const words = wordsOf(typed);
  return screens
    .flatMap((screen) => {
      const rank = rankOf(words, screen);
      return rank === null ? [] : [{ screen, rank }];
    })
    .sort((a, b) => a.rank - b.rank)
    .map(({ screen }) => screen);
};

/** The hits under one heading per kind, both in the order the server sent them. */
export const groupByKind = (
  hits: ReadonlyArray<SearchHit>,
): ReadonlyArray<readonly [SearchKind, ReadonlyArray<SearchHit>]> => {
  const groups = new Map<SearchKind, Array<SearchHit>>();
  for (const hit of hits) {
    const group = groups.get(hit.kind);
    if (group) group.push(hit);
    else groups.set(hit.kind, [hit]);
  }
  return [...groups];
};
