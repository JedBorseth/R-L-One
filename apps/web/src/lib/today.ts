import { useSyncExternalStore } from "react";
import { todayIso } from "@/lib/format";
import { noteLiveChange } from "@/lib/live-queries";
import { servedDay } from "@/lib/served-day";

/** How often an open screen looks at the clock. A timer set for midnight misses it if the computer sleeps. */
const CHECK_MS = 15_000;
/**
 * How long after this computer's midnight to fetch once more: the server works out some of what
 * is on screen from its own day, which begins a little later where this clock is fast.
 */
const SERVER_GRACE_MS = 2 * 60_000;

const listeners = new Set<() => void>();
let shown = "";
let check: ReturnType<typeof setInterval> | undefined;
let again: ReturnType<typeof setTimeout> | undefined;

const look = () => {
  const now = todayIso();
  if (now === shown) return;
  shown = now;
  for (const listener of [...listeners]) listener();
  // Late, due today, this week: a new day changes what the server answers too.
  noteLiveChange();
  clearTimeout(again);
  again = setTimeout(noteLiveChange, SERVER_GRACE_MS);
};

/** Calls `listener` when the plant's date changes, until the returned function runs. */
export const onNewDay = (listener: () => void): (() => void) => {
  listeners.add(listener);
  if (check === undefined) {
    shown = todayIso();
    check = setInterval(look, CHECK_MS);
    document.addEventListener("visibilitychange", look);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    clearInterval(check);
    clearTimeout(again);
    check = undefined;
    document.removeEventListener("visibilitychange", look);
  };
};

/**
 * The plant's date, for a screen that shows today or works from it: at midnight the screen draws
 * itself again and every list on it is fetched again. `todayIso` reads the date once; use it for
 * what a dialog starts with, a file's name and the moment of a save, which must not change while
 * somebody is typing.
 */
export const useToday = (): string => useSyncExternalStore(onNewDay, todayIso, servedDay);

const never = () => () => {};

/**
 * `todayIso` for a page the server draws that must not change by itself at midnight, such as a
 * sheet somebody is filling in or a document open to print. `todayIso` itself, in text the server
 * draws, can differ from what the server wrote.
 */
export const useTodayOnce = (): string => useSyncExternalStore(never, todayIso, servedDay);
