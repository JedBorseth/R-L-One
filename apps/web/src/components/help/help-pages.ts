import { useEffect, useState } from "react";

/**
 * Finding a page of the user guide (skills/rl-one/help): for a screen, or for what somebody typed.
 * The guide loads when it is first asked for (apps/web/help-pages.ts), never with the app.
 */

export interface HelpEntry {
  /** Under skills/rl-one/help: "sales/enter-a-sales-order.md". */
  readonly path: string;
  readonly title: string;
  readonly summary: string;
  /** The addresses it is about: "/orders", "/orders/$orderNo". */
  readonly screens: ReadonlyArray<string>;
  /** What staff call the task when it isn't in the title: "reorder", "where is my order". */
  readonly words: ReadonlyArray<string>;
  /** The page's own section headings, those every page has left out. */
  readonly headings: ReadonlyArray<string>;
}

/** The address a route file makes, as the pages name it: "/_staff/orders/$orderNo_/x" is "/orders/$orderNo/x". */
export const screenOfRoute = (routeId: string) =>
  routeId
    .replace(/^\/_staff/, "")
    .replace(/_(?=\/|$)/g, "")
    .replace(/\/$/, "") || "/";

/**
 * The pages about `screen`, the screen's own page first, then its tasks by name. A page nobody has
 * written about ("/orders/$orderNo/acknowledgement") gives those of the page above it.
 */
export const pagesForScreen = (
  pages: ReadonlyArray<HelpEntry>,
  screen: string,
  /** What the sidebar calls the screen: the page of that name is the screen's own. */
  screenTitle?: string,
): ReadonlyArray<HelpEntry> => {
  const about = pages.filter((p) => p.screens.includes(screen) && !p.path.endsWith("README.md"));
  if (about.length === 0) {
    const above = screen.slice(0, screen.lastIndexOf("/"));
    return above === "" ? [] : pagesForScreen(pages, above, screenTitle);
  }
  const rank = (p: HelpEntry) =>
    p.path.endsWith("-page.md") || p.path.endsWith("-record.md")
      ? 0
      : p.title === screenTitle
        ? 1
        : 2;
  return about.toSorted((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
};

/** Words of a question that name nothing: "how do I return goods to a supplier". */
const FILLER = new Set(
  "a an and any are at be by can do does for from get go help how i if in into is it me my of on or our please should so that the their there this to use want we what when where which who why will with you your".split(
    " ",
  ),
);

const wordsOf = (text: string): ReadonlyArray<string> =>
  text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** "returning" finds "return" and "ret" finds "returns"; short words must start the word. */
const meets = (word: string, typed: string) =>
  word.startsWith(typed) || (word.length >= 4 && typed.startsWith(word));

/** Words a question can lose without asking something else: "how do I reorder" is "reorder". */
const ASKING = new Set("a an the how do does can i we to please my".split(" "));

/** A question as the pages' own `words` are compared with it. */
const questionOf = (text: string) =>
  wordsOf(text)
    .filter((w) => !ASKING.has(w))
    .join(" ");

/**
 * The pages that answer `typed`, best first: every word that means something is in the title, the
 * page's other `words`, its headings or its summary, or, for a longer question, most of them. A
 * page that names the whole question, in its title or its `words`, comes before any other.
 */
export const searchHelp = (
  pages: ReadonlyArray<HelpEntry>,
  typed: string,
  limit: number,
): ReadonlyArray<HelpEntry> => {
  const asked = [...new Set(wordsOf(typed).filter((w) => !FILLER.has(w)))];
  if (asked.length === 0) return [];
  const question = questionOf(typed);
  const needed = asked.length <= 2 ? asked.length : Math.ceil(asked.length * 0.6);
  return pages
    .flatMap((page) => {
      const title = wordsOf(page.title);
      const words = page.words.flatMap(wordsOf);
      const headings = page.headings.flatMap(wordsOf);
      const summary = wordsOf(page.summary);
      let score = [page.title, ...page.words].some((text) => questionOf(text) === question)
        ? 100
        : 0;
      let found = 0;
      for (const word of asked) {
        const isIn = (text: ReadonlyArray<string>) => text.some((w) => meets(w, word));
        // "Stocktake" is "Run a stocktake" before anything about stock.
        const named = title.some((w) => w.startsWith(word));
        const worth = named
          ? 5.5
          : isIn(title)
            ? 5
            : isIn(words)
              ? 4
              : isIn(headings)
                ? 2
                : isIn(summary)
                  ? 1
                  : 0;
        if (worth === 0) continue;
        found += 1;
        score += worth;
      }
      if (found < needed) return [];
      // Of titles with the same words, the one that says little else.
      return [{ page, score: score - title.filter((w) => !FILLER.has(w)).length / 10 }];
    })
    .sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title))
    .slice(0, limit)
    .map(({ page }) => page);
};

/**
 * Whether `page` is about all of what was typed, by its title or its other `words`: "print a bol"
 * is "Print a BOL", not the companies with "print" in their names. One word alone never says so.
 */
export const answersInTitle = (page: HelpEntry, typed: string): boolean => {
  const asked = [...new Set(wordsOf(typed).filter((w) => !FILLER.has(w)))];
  return (
    asked.length > 1 &&
    [page.title, ...page.words].some((text) => {
      const words = wordsOf(text);
      return asked.every((typedWord) => words.some((w) => meets(w, typedWord)));
    })
  );
};

/** The page a link on page `from` leads to, or null when it leaves the guide. */
export const linkedPage = (from: string, href: string) => {
  if (/^[a-z]+:|^#/.test(href)) return null;
  const [file = "", anchor = ""] = href.split("#");
  if (!file.endsWith(".md")) return null;
  const parts = from.split("/").slice(0, -1);
  for (const part of file.split("/")) {
    if (part === "..") {
      if (parts.length === 0) return null;
      parts.pop();
    } else if (part !== ".") parts.push(part);
  }
  return { path: parts.join("/"), anchor };
};

/** A heading's anchor, as GitHub makes it: "Email several POs" is "email-several-pos". */
export const anchorOf = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");

const keep = <A>(load: () => Promise<A>) => {
  let loading: Promise<A> | undefined;
  return () => {
    loading ??= load().catch((error: unknown) => {
      // Let the next ask fetch it again (a dropped connection, a deploy in between).
      loading = undefined;
      throw error;
    });
    return loading;
  };
};

export const loadHelpIndex: () => Promise<ReadonlyArray<HelpEntry>> = keep(() =>
  import("virtual:help/index").then((m) => m.default),
);

const areas: Readonly<Record<string, () => Promise<Readonly<Record<string, string>>>>> = {
  general: keep(() => import("virtual:help/general").then((m) => m.default)),
  sales: keep(() => import("virtual:help/sales").then((m) => m.default)),
  estimating: keep(() => import("virtual:help/estimating").then((m) => m.default)),
  production: keep(() => import("virtual:help/production").then((m) => m.default)),
  "purchasing-stock": keep(() => import("virtual:help/purchasing-stock").then((m) => m.default)),
  "despatch-finance": keep(() => import("virtual:help/despatch-finance").then((m) => m.default)),
  root: keep(() => import("virtual:help/root").then((m) => m.default)),
};

/** The folders of the guide the panel can open: a test compares them with the guide's own. */
export const HELP_AREAS = Object.keys(areas);

/** A page's Markdown, without the front matter; null when there is no such page. */
export const loadHelpPage = async (path: string): Promise<string | null> => {
  const area = path.includes("/") ? path.slice(0, path.indexOf("/")) : "root";
  return (await areas[area]?.())?.[path] ?? null;
};

export type Loaded<A> = { readonly value: A } | "loading" | "failed";

/** The list of pages, once `wanted`. */
export const useHelpIndex = (wanted: boolean): Loaded<ReadonlyArray<HelpEntry>> => {
  const [index, setIndex] = useState<Loaded<ReadonlyArray<HelpEntry>>>("loading");
  useEffect(() => {
    if (!wanted) return;
    let current = true;
    loadHelpIndex().then(
      (value) => current && setIndex({ value }),
      () => current && setIndex("failed"),
    );
    return () => {
      current = false;
    };
  }, [wanted]);
  return index;
};
