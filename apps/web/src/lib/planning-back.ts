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

/** Where the planning view was scrolled to, to put it back on return from a print page. */
export const rememberPlanningScroll = () => {
  const strip = document.querySelector<HTMLElement>(BOARD_STRIP);
  sessionStorage.setItem(
    SCROLL_KEY,
    JSON.stringify({ x: strip?.scrollLeft ?? 0, y: window.scrollY, at: Date.now() }),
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
      const { x, y, at } = JSON.parse(saved) as { x: number; y: number; at: number };
      if (Date.now() - at > 10 * 60_000) return;
      requestAnimationFrame(() => {
        const strip = document.querySelector<HTMLElement>(BOARD_STRIP);
        if (strip) strip.scrollLeft = x;
        window.scrollTo({ top: y });
      });
    } catch {
      // A stale or hand-edited value: stay where the page opened.
    }
  }, []);
}
