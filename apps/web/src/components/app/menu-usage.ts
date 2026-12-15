import { useRouter } from "@tanstack/react-router";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useEffect } from "react";
import type { AppAction } from "./app-actions";
import type { CreateCommand } from "./create-commands";
import { allNavItems, type NavItem } from "./nav";

/**
 * How much someone uses each screen and action, so the ⌘K menu can put their own favourites
 * first. Kept in their browser, under their user id. A use counts for less as it ages, so the
 * order follows what they do now. Records aren't counted: `recent-records.ts` lists those.
 */

/** An entry's uses, each halved for every half-life since: `score` is the total at `at`. */
const Usage = Schema.Struct({ score: Schema.Finite, at: Schema.Finite });
/** By `screenId`, `createId` or `appActionId`. */
const MenuUsage = Schema.Record(Schema.String, Usage);
export type MenuUsage = typeof MenuUsage.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(MenuUsage));

const HALF_LIFE_MS = 14 * 24 * 60 * 60 * 1000;
/** Reached by a second use within four weeks of the first. Once is no habit. */
const HABIT_SCORE = 1.25;
/** Too long unused to keep: one use, ten weeks ago. */
const FORGOTTEN_SCORE = 1 / 32;
/** How many the open menu lists as most used. */
export const MAX_MOST_USED = 5;

/** What each entry is counted under. These are stored: changing one forgets its uses. */
export const screenId = ({ to }: Pick<NavItem, "to">) => `screen ${to}`;
export const createId = ({ title }: Pick<CreateCommand, "title">) => `create ${title}`;
export const appActionId = ({ title }: Pick<AppAction, "title">) => `app ${title}`;

const scoreAt = (now: number, { score, at }: typeof Usage.Type) =>
  // A clock set back must not make old uses grow.
  score * 0.5 ** (Math.max(0, now - at) / HALF_LIFE_MS);

/** `usage` with one more use of `id`, without what is long forgotten. */
export const withUse = (usage: MenuUsage, id: string, now: number): MenuUsage => {
  const kept = Object.entries(usage).filter(([, used]) => scoreAt(now, used) >= FORGOTTEN_SCORE);
  const before = usage[id];
  return {
    ...Object.fromEntries(kept),
    [id]: { score: (before ? scoreAt(now, before) : 0) + 1, at: now },
  };
};

/** The ids used often enough to be a habit, most used first. */
export const habitsIn = (usage: MenuUsage, now: number): ReadonlyArray<string> =>
  Object.entries(usage)
    .map(([id, used]) => ({ id, score: scoreAt(now, used) }))
    .filter(({ score }) => score >= HABIT_SCORE)
    .sort((a, b) => b.score - a.score)
    .map(({ id }) => id);

/** `entries` with the `habits` among them first, in that order; the rest keep theirs. */
export const habitsFirst = <E>(
  entries: ReadonlyArray<E>,
  habits: ReadonlyArray<string>,
  idOf: (entry: E) => string,
): ReadonlyArray<E> => {
  const place = (entry: E) => {
    const index = habits.indexOf(idOf(entry));
    return index === -1 ? habits.length : index;
  };
  return [...entries].sort((a, b) => place(a) - place(b));
};

/** The screen at `to`, when going there from `from` opens one: not a record, nor a new filter. */
export const screenOpened = (from: string, to: string): NavItem | undefined =>
  from === to ? undefined : allNavItems.find((item) => item.to === to);

const storageKey = (userId: string) => `rl-one:menu-usage:${userId}`;

export const readMenuUsage = (userId: string): MenuUsage => {
  // Storage can be blocked or full, so every access may throw.
  try {
    return Option.getOrElse(decode(localStorage.getItem(storageKey(userId))), () => ({}));
  } catch {
    return {};
  }
};

/** Counts a use of the screen or action `id`. */
export const recordUse = (userId: string, id: string): void => {
  const usage = withUse(readMenuUsage(userId), id, Date.now());
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(usage));
  } catch {
    // The menu works without usage.
  }
};

/**
 * Counts each screen someone goes to, from the menu, the sidebar or a link. Going back isn't
 * counted, or a list would gain a use for every record looked at from it. Nor is the page they
 * arrive on: a reload or a sign-in would put the dashboard first for everyone.
 */
export const useCountScreens = (userId: string): void => {
  const { history } = useRouter();
  useEffect(() => {
    let from = history.location.pathname;
    return history.subscribe(({ location, action }) => {
      const opened = screenOpened(from, location.pathname);
      from = location.pathname;
      if (opened && action.type === "PUSH") recordUse(userId, screenId(opened));
    });
  }, [history, userId]);
};
