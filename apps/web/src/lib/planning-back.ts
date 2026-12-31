import { useEffect } from "react";
import { safeRedirect } from "@/lib/safe-redirect";

/**
 * The planning view a print page goes back to (Trello cards 80 and 83): the trips day page or
 * the delivery schedule (table, board or trips), with its date and filters. Null for any other
 * address, so a crafted `back` can't send anyone elsewhere.
 */
export const planningBack = (back: string | undefined): string | null => {
  if (back === undefined) return null;
  const path = safeRedirect(back);
  return path === "/trips" || path.startsWith("/trips?") || path.startsWith("/trips/schedule")
    ? path
    : null;
};

/** What the way back is called: "Delivery board", "Delivery schedule" or "Trips". */
export const planningBackLabel = (path: string): string =>
  path.startsWith("/trips/schedule")
    ? /[?&]view=/.test(path)
      ? "Delivery board"
      : "Delivery schedule"
    : "Trips";

/** This page's address, for a print page to come back to. */
export const currentPlace = () => `${window.location.pathname}${window.location.search}`;

const SCROLL_KEY = "rl-one:delivery-board-scroll";
/**
 * The sideways-scrolling strip of the Board or the Trips tab: not its pinned scroll bars, which
 * carry the same name and follow the strip when it scrolls.
 */
const BOARD_STRIP =
  '[data-scroll-x="delivery-board"]:not([data-scroll-bar]), [data-scroll-x="delivery-trips"]:not([data-scroll-bar])';

/** The board's lanes that scroll on their own, each named by `data-scroll-y`. */
const lanes = () => [...document.querySelectorAll<HTMLElement>("[data-scroll-y]")];

/** Where the planning view was scrolled to, to put it back on return from a print page. */
export const rememberPlanningScroll = () => {
  const strip = document.querySelector<HTMLElement>(BOARD_STRIP);
  const down = Object.fromEntries(
    lanes().flatMap((el) => (el.scrollTop > 0 ? [[el.dataset.scrollY, el.scrollTop]] : [])),
  );
  sessionStorage.setItem(
    SCROLL_KEY,
    JSON.stringify({ x: strip?.scrollLeft ?? 0, y: window.scrollY, down, at: Date.now() }),
  );
};

/**
 * Back on a planning view from printing a BOL: scroll where it was (once, within ten minutes).
 * Call it where the view's rows have rendered, so the page is tall enough to scroll.
 */
export function useRestorePlanningScroll() {
  useEffect(() => {
    const saved = sessionStorage.getItem(SCROLL_KEY);
    if (!saved) return;
    sessionStorage.removeItem(SCROLL_KEY);
    try {
      const { x, y, down, at } = JSON.parse(saved) as {
        x: number;
        y: number;
        down?: Record<string, number>;
        at: number;
      };
      if (Date.now() - at > 10 * 60_000) return;
      requestAnimationFrame(() => {
        const strip = document.querySelector<HTMLElement>(BOARD_STRIP);
        if (strip) strip.scrollLeft = x;
        for (const el of lanes()) el.scrollTop = down?.[el.dataset.scrollY ?? ""] ?? 0;
        window.scrollTo({ top: y });
      });
    } catch {
      // A stale or hand-edited value: stay where the page opened.
    }
  }, []);
}

/**
 * The board opens with today at the left of its strip: late in the week, today and tomorrow are
 * past the screen's edge behind the days gone by. Those are a scroll to the left. Once each time
 * the board opens or shows another week; coming back from a print page, `useRestorePlanningScroll`
 * (called after this) has the last word.
 */
export function useOpenOnToday(days: ReadonlyArray<string>, today: string) {
  const first = days[0];
  const past = days.includes(today) && first !== undefined && first < today;
  useEffect(() => {
    if (!past) return;
    const strip = document.querySelector<HTMLElement>(BOARD_STRIP);
    const lane = strip?.querySelector<HTMLElement>(
      `[data-delivery-lane="${today}"], [data-trips-day="${today}"]`,
    );
    if (!strip || !lane) return;
    strip.scrollLeft += lane.getBoundingClientRect().left - strip.getBoundingClientRect().left;
  }, [past, today]);
}
