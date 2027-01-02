import { type ReactNode, useRef, useState } from "react";
import { keepWhereItWent } from "@/lib/settle-focus";
import { isTouchScreen } from "@/lib/touch-screen";

/**
 * Gives the focus back to what opened a window once it closes, for every dialog, sheet and question.
 * Radix does it only for one opened by its own `DialogTrigger`; most here are opened by a button that
 * sets a state, or from a menu, and left the focus at the top of the page.
 */

/** Where something stood, and the way up from it, for when it is gone by the time it is wanted. */
interface Place {
  readonly at: Element;
  readonly up: ReadonlyArray<readonly [parent: Element, index: number]>;
  /** The row it was in, and which of the row's buttons and boxes it was. */
  readonly row: Element | null;
  readonly nth: number;
  /** The window or menu it was in, and what had opened that. */
  readonly window: Element | null;
  readonly under: Place | null;
  readonly page: string;
}

const WINDOW = '[role="dialog"], [role="alertdialog"], [role="menu"]';
const STOPS = 'a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** What the Tab key stops at in `root`, itself included. */
const stopsIn = (root: Element) =>
  [...(root.matches(STOPS) ? [root] : []), ...root.querySelectorAll(STOPS)].filter(
    (el): el is HTMLElement =>
      el instanceof HTMLElement &&
      el.tabIndex >= 0 &&
      !el.matches(":disabled") &&
      el.checkVisibility(),
  );

const openedFrom = new WeakMap<Element, Place | null>();

/** The button a menu or a list hangs from. */
const buttonOf = (window: Element) =>
  document.querySelector(`[aria-controls="${CSS.escape(window.id)}"]`) ??
  (window.getAttribute("role") === "menu"
    ? document.getElementById(window.getAttribute("aria-labelledby") ?? "")
    : null);

const placeOf = (at: Element): Place => {
  const window = at.closest(WINDOW);
  const up: Array<readonly [Element, number]> = [];
  for (let el = at; el !== window && el.parentElement && el !== document.body; ) {
    up.push([el.parentElement, [...el.parentElement.children].indexOf(el)]);
    el = el.parentElement;
  }
  const row = at.closest('tr, li, [role="row"]');
  const opener = window === null || openedFrom.has(window) ? null : buttonOf(window);
  return {
    at,
    up,
    row,
    nth: row === null ? 0 : Math.max(0, stopsIn(row).indexOf(at as HTMLElement)),
    window,
    under:
      (window === null ? null : openedFrom.get(window)) ??
      (opener === null ? null : placeOf(opener)),
    page: location.pathname,
  };
};

/**
 * What was pressed last. A click on a row puts the focus nowhere, and a menu may be gone by the time
 * the window it opens is drawn, so a menu's place is noted while it is there.
 */
let pressed: { readonly at: Element; readonly place: Place | null; readonly when: number } | null =
  null;
const PRESSED_MS = 1_000;
if (typeof document !== "undefined") {
  for (const kind of ["pointerdown", "keydown"]) {
    document.addEventListener(
      kind,
      ({ target }) => {
        if (!(target instanceof Element)) return;
        const place = target.closest('[role="menu"]') === null ? null : placeOf(target);
        pressed = { at: target, place, when: Date.now() };
      },
      true,
    );
  }
}

const opener = (): Place | null => {
  const at = document.activeElement;
  if (at !== null && at !== document.body) return placeOf(at);
  if (pressed === null || Date.now() - pressed.when > PRESSED_MS) return null;
  return pressed.place ?? (pressed.at.isConnected ? placeOf(pressed.at) : null);
};

const take = (el: Element | undefined) => {
  if (!(el instanceof HTMLElement) || !el.isConnected) return false;
  el.focus({ preventScroll: el === document.querySelector("main") });
  return document.activeElement === el;
};

/** The nearest thing to what has gone: in its own row, then in the row that took its place, and out. */
const takeNearest = ({ at, up, row, nth, window }: Place): boolean => {
  let gone: Element = at;
  const from = at.isConnected ? stopsIn(at) : [];
  if (from.some(take)) return true;
  for (const [parent, index] of up) {
    if (parent === document.body) break;
    if (parent.isConnected) {
      const around = [...parent.children];
      const still = around.indexOf(gone);
      const middle = still < 0 ? index : still;
      const wasRow = row !== null && (gone === row || gone.contains(row));
      for (let off = 0; off < around.length + 1; off += 1) {
        for (const i of off === 0 ? [middle] : [middle - off, middle + off]) {
          const beside = around[i];
          if (beside === undefined || beside === gone) continue;
          // Never at one that takes something away: an Enter too many would press it.
          const stops = stopsIn(beside).filter((el) => el.dataset.variant !== "destructive");
          if (take((wasRow ? stops[nth] : undefined) ?? (i < middle ? stops.at(-1) : stops[0]))) {
            return true;
          }
        }
      }
    }
    if (parent === window || parent.tagName === "MAIN") break;
    gone = parent;
  }
  const last = window ?? document.querySelector("main");
  if (last instanceof HTMLElement && !last.hasAttribute("tabindex")) last.tabIndex = -1;
  return take(last ?? undefined);
};

const isOpen = (window: Element) =>
  window.isConnected && window.getAttribute("data-state") !== "closed";

/** Puts the focus at `place`; says whether it is somewhere now. */
const goBack = (place: Place | null): boolean => {
  if (place === null) return false;
  if (place.window !== null && !isOpen(place.window)) return goBack(place.under);
  if (take(place.at)) {
    stayBy(placeOf(place.at));
    return true;
  }
  // On a touch screen nothing is pressed by a key, and a box would bring the keyboard up.
  return !isTouchScreen() && place.page === location.pathname && takeNearest(place);
};

/** How long after a save the list may still lose the row that was deleted. */
const STAY_MS = 8_000;
/** The browser lets go of a button that is greyed out once it has drawn it. */
const DRAWN_MS = 50;
let stop: (() => void) | null = null;
/**
 * A deleted row is still there as the window closes, and goes once the list has been fetched again.
 * The focus went with it, so until something else is done it goes to the nearest thing then.
 */
const stayBy = (place: Place) => {
  stop?.();
  if (isTouchScreen()) return;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    soon = undefined;
    const at = document.activeElement;
    if (at === place.at) return;
    end();
    if (at === document.body && place.page === location.pathname) takeNearest(place);
  };
  const gone = new MutationObserver(() => {
    if (soon === undefined && (!place.at.isConnected || place.at.matches(":disabled"))) {
      soon = setTimeout(look, DRAWN_MS);
    }
  });
  const end = () => {
    gone.disconnect();
    clearTimeout(soon);
    clearTimeout(over);
    for (const kind of ["pointerdown", "keydown"]) removeEventListener(kind, end, true);
    if (stop === end) stop = null;
  };
  const over = setTimeout(end, STAY_MS);
  for (const kind of ["pointerdown", "keydown"]) addEventListener(kind, end, true);
  gone.observe(document.body, {
    childList: true,
    subtree: true,
    attributeFilter: ["disabled"],
  });
  stop = end;
};

/** Drawn with the window's content, so first drawn as it opens: before a box in it takes the focus. */
function NoteOpener({ note }: { readonly note: (place: Place | null) => void }) {
  const [place] = useState(opener);
  return (
    <span
      hidden
      ref={(el) => {
        const window = el?.closest(WINDOW);
        if (!window) return;
        openedFrom.set(window, place);
        note(place);
      }}
    />
  );
}

/**
 * For a dialog, sheet or question: `mark` goes inside its content, `onCloseAutoFocus` on it. Whoever
 * has gone on by the time it has faded out is left alone (`keepWhereItWent`). A question asks for
 * `returnTo`, where the focus goes when that isn't what opened it, and for `onTouch`: on a touch
 * screen a dialog leaves the focus nowhere, for the next scan.
 */
export function useGiveBack(
  own?: (event: Event) => void,
  {
    returnTo,
    onTouch = false,
  }: {
    readonly returnTo?: (() => HTMLElement | null) | undefined;
    readonly onTouch?: boolean;
  } = {},
): { readonly mark: ReactNode; readonly onCloseAutoFocus: (event: Event) => void } {
  const place = useRef<Place | null>(null);
  return {
    mark: (
      <NoteOpener
        note={(from) => {
          place.current = from;
        }}
      />
    ),
    onCloseAutoFocus: keepWhereItWent((event) => {
      own?.(event);
      if (event.defaultPrevented) return;
      if (isTouchScreen() && !onTouch) return;
      if (take(returnTo?.() ?? undefined) || goBack(place.current)) event.preventDefault();
    }),
  };
}
