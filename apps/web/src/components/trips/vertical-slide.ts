import { type AutoScrollOptions, TraversalOrder } from "@dnd-kit/core";
import { useEffect } from "react";
import { boardAutoScroll } from "@/components/planning/sensors";

/** How near an edge a card is held before what is under it slides. */
const EDGE = 80;
/** The most it slides in a frame, at the edge itself or past it. */
const FASTEST = 18;
/** With less of a lane's list than this on screen, the page brings more of it in first. */
const LIST_IN_SIGHT = 160;
/** How far past a lane's side still counts as it (the gaps between lanes). */
const BESIDE = 12;

interface Scroller {
  readonly top: number;
  readonly bottom: number;
  readonly scrollTop: number;
  /** The furthest it scrolls. */
  readonly end: number;
}

const speedAt = (past: number) => Math.ceil(Math.min(Math.max(past / EDGE, 0), 1) * FASTEST);

/**
 * How far to slide the lane's list and the page for a card held at `y`. The edges that count are
 * the ones on screen: a list that runs on below the screen slides at the bottom of the screen, and
 * goes on while the card is held under it. The list goes first; at its end, the page.
 */
export const slideFor = (
  y: number,
  /** Which ways the card has been carried since it was picked up. */
  moved: { readonly up: boolean; readonly down: boolean },
  screen: Scroller,
  list: Scroller | null,
): { readonly list: number; readonly page: number } => {
  const near = { top: screen.top, bottom: screen.bottom };
  const shown = list && {
    top: Math.max(list.top, screen.top),
    bottom: Math.min(list.bottom, screen.bottom),
  };
  const slides = shown !== null && shown.bottom - shown.top >= LIST_IN_SIGHT;
  if (moved.down) {
    if (list && slides && list.scrollTop < list.end - 1) {
      const by = speedAt(y - (shown.bottom - EDGE));
      if (by > 0) return { list: by, page: 0 };
    }
    const by = screen.scrollTop < screen.end - 1 ? speedAt(y - (near.bottom - EDGE)) : 0;
    if (by > 0) return { list: 0, page: by };
  }
  if (moved.up) {
    if (list && slides && list.scrollTop > 0) {
      const by = speedAt(shown.top + EDGE - y);
      if (by > 0) return { list: -by, page: 0 };
    }
    const by = screen.scrollTop > 0 ? speedAt(near.top + EDGE - y) : 0;
    if (by > 0) return { list: 0, page: -by };
  }
  return { list: 0, page: 0 };
};

/** The list of the lane at `x`, whose own top is above `y`: the one a card there is held over. */
const listAt = (x: number, y: number): HTMLElement | null => {
  for (const el of document.querySelectorAll<HTMLElement>("[data-scroll-y]")) {
    const box = el.getBoundingClientRect();
    if (x < box.left - BESIDE || x > box.right + BESIDE || y < box.top) continue;
    // A lane scrolled out of the strip is still there, under the lane beside the strip.
    const strip = el.closest("[data-scroll-x]")?.getBoundingClientRect();
    if (strip && (x < strip.left || x > strip.right)) continue;
    return el;
  }
  return null;
};

/** dnd-kit slides the strip of lanes sideways; up and down is `useVerticalSlide`'s. */
export const sidewaysAutoScroll: AutoScrollOptions = {
  ...boardAutoScroll,
  order: TraversalOrder.ReversedTreeOrder,
  canScroll: (el) => el.hasAttribute("data-scroll-x"),
};

/**
 * Slides the lane under a card held near the top or bottom of the screen, then the page, while
 * `dragging`. dnd-kit's own scrolling measures from the lane's bottom edge, which is below the
 * screen until the page is scrolled, so a card held at the very bottom moved the page alone.
 */
export const useVerticalSlide = (dragging: boolean) => {
  useEffect(() => {
    if (!dragging) return;
    let at: { x: number; y: number } | null = null;
    let from = 0;
    const moved = { up: false, down: false };
    const follow = (event: MouseEvent | TouchEvent) => {
      const point = "touches" in event ? event.touches[0] : event;
      if (!point) return;
      if (at === null) from = point.clientY;
      at = { x: point.clientX, y: point.clientY };
      if (at.y < from - 3) moved.up = true;
      if (at.y > from + 3) moved.down = true;
    };
    const header =
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue("--app-header-h"),
      ) || 0;
    const top = header < 10 ? header * 16 : header;
    let frame = 0;
    const slide = () => {
      frame = requestAnimationFrame(slide);
      const page = document.scrollingElement;
      if (at === null || page === null) return;
      const el = listAt(at.x, at.y);
      const box = el?.getBoundingClientRect();
      const by = slideFor(
        at.y,
        moved,
        {
          top,
          bottom: window.innerHeight,
          scrollTop: page.scrollTop,
          end: page.scrollHeight - window.innerHeight,
        },
        el && box
          ? {
              top: box.top,
              bottom: box.bottom,
              scrollTop: el.scrollTop,
              end: el.scrollHeight - el.clientHeight,
            }
          : null,
      );
      if (by.list !== 0) el?.scrollBy(0, by.list);
      if (by.page !== 0) page.scrollBy(0, by.page);
    };
    frame = requestAnimationFrame(slide);
    window.addEventListener("mousemove", follow, { capture: true, passive: true });
    window.addEventListener("touchmove", follow, { capture: true, passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("mousemove", follow, { capture: true });
      window.removeEventListener("touchmove", follow, { capture: true });
    };
  }, [dragging]);
};
