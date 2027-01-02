import { useRouterState } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { cn } from "@/lib/utils";
import { useFitText } from "./fit";

/**
 * A list's tabs, search box and filters (`ListHead`) and its column headings (`TableFrame`) stay
 * under the top bar while the rows scroll. `styles.css` ("Frozen list headers") decides which: a
 * table after a `ListHead` in the same parent, so none in a dialog or a small one on a record. A
 * table that fits has a sticky `<thead>`. One that scrolls sideways can't, as its headings would
 * stick to its own box: `TableFrame` shows a copy of them over it.
 */

/** `--list-gap` in `styles.css`, less in compact view. */
const headGap = (head: Element) =>
  Number.parseFloat(getComputedStyle(head).getPropertyValue("--list-gap")) || 0;

const LIST_TABLE =
  '[data-slot="sidebar-inset"] [data-list-head] ~ [data-table-frame], [data-slot="sidebar-inset"] [data-list-head] ~ * [data-table-frame]';

const InListHead = createContext(false);

/**
 * What stays above a list. Wrap tabs and toolbar in one when there are both, and put it directly
 * before the table, or before what holds it.
 */
export function ListHead({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  const nested = useContext(InListHead);
  if (nested) return <div className={className}>{children}</div>;
  return (
    <InListHead.Provider value>
      <FrozenHead className={className}>{children}</FrozenHead>
    </InListHead.Provider>
  );
}

function FrozenHead({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // The headings sit under this, whose height changes as the filters wrap. One taller than half the
  // window (a phone on its side) leaves no room for rows: it scrolls away.
  useLayoutEffect(() => {
    const head = ref.current;
    const parent = head?.parentElement;
    if (!head || !parent) return;
    const measure = () => {
      const { height } = head.getBoundingClientRect();
      const tall = height > window.innerHeight / 2;
      head.toggleAttribute("data-tall", tall);
      parent.style.setProperty("--list-head", tall ? "0px" : `${height + 2 * headGap(head)}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(head);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      parent.style.removeProperty("--list-head");
    };
  }, []);

  // A filter used here starts the list from its first row. Opening a side panel from a row changes
  // the address too, and must not.
  const used = useRef(false);
  useEffect(() => {
    const elsewhere = () => {
      used.current = false;
    };
    // On the window, so it runs before React, which listens on the document.
    window.addEventListener("pointerdown", elsewhere, true);
    window.addEventListener("keydown", elsewhere, true);
    return () => {
      window.removeEventListener("pointerdown", elsewhere, true);
      window.removeEventListener("keydown", elsewhere, true);
    };
  }, []);
  const use = () => {
    used.current = true;
  };
  const searchStr = useRouterState({ select: (s) => s.location.searchStr });
  useEffect(() => {
    if (used.current && ref.current) scrollToStart(ref.current);
    used.current = false;
  }, [searchStr]);

  return (
    <div
      ref={ref}
      data-list-head=""
      className={className}
      // React sends these for the menus it opens too, wherever they are on the page.
      onPointerDownCapture={use}
      onKeyDownCapture={use}
    >
      {children}
    </div>
  );
}

const scrollToStart = (head: Element) => {
  const list = head.nextElementSibling;
  if (!list) return;
  const past =
    list.getBoundingClientRect().top - head.getBoundingClientRect().bottom - headGap(head);
  if (past < 0) window.scrollBy({ top: past, behavior: "instant" });
};

/** For a sort or a search the address does not carry. */
export const scrollToListStart = (table: Element | null) => {
  if (!table?.matches(LIST_TABLE)) return;
  for (let at: Element | null = table; at; at = at.parentElement) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      if (before.matches("[data-list-head]")) return scrollToStart(before);
    }
  }
};

/**
 * The box round a `<table>`, its only child: scrolls a wide one sideways and keeps its headings in
 * view.
 */
export function TableFrame({
  children,
  className,
  frameRef,
  scrollerRef,
  scrollX,
  footer,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly frameRef?: React.RefObject<HTMLDivElement | null>;
  readonly scrollerRef?: React.RefObject<HTMLDivElement | null>;
  /**
   * May scroll sideways on purpose: its name on the list in apps/e2e/tests/sideways.ts. Its first
   * column stays in view.
   */
  readonly scrollX?: string | undefined;
  readonly footer?: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const frame = frameRef ?? own;
  const pinned = useRef<HTMLDivElement>(null);
  const ownScroller = useRef<HTMLDivElement>(null);
  const scroller = scrollerRef ?? ownScroller;
  // A hand-made table: its long text and headings wrap.
  useFitText(scroller, scrollerRef === undefined && scrollX === undefined);
  useLayoutEffect(() => {
    if (!frame.current || !pinned.current || !scroller.current) return;
    if (!frame.current.matches(LIST_TABLE)) return;
    return keepHeadings(pinned.current, scroller.current);
  }, [frame, scroller]);
  return (
    <div ref={frame} data-table-frame="" className={cn("relative w-full min-w-0", className)}>
      <div ref={pinned} data-pinned-head="" aria-hidden="true" hidden />
      <div
        ref={scroller}
        data-slot="table-container"
        data-scroll-x={scrollX}
        className="relative w-full overflow-x-auto print:overflow-visible"
      >
        {children}
      </div>
      {footer}
    </div>
  );
}

/** Gives back what stops it. */
const keepHeadings = (pinned: HTMLElement, scroller: HTMLElement) => {
  const copy = document.createElement("div");
  copy.className = "w-full overflow-x-auto [scrollbar-width:none]";
  pinned.replaceChildren(copy);
  const table = () => scroller.querySelector("table");

  const redraw = () => {
    const real = table();
    const head = real?.tHead;
    if (!real || !head) return;
    const clone = real.cloneNode(false) as HTMLTableElement;
    clone.removeAttribute("id");
    clone.removeAttribute("aria-label");
    clone.style.tableLayout = "fixed";
    clone.style.width = `${real.getBoundingClientRect().width}px`;
    clone.appendChild(head.cloneNode(true));
    const widths = document.createElement("colgroup");
    // Hidden, not taken away: a press finds its heading by its place.
    const copied = clone.querySelectorAll<HTMLElement>("th");
    for (const [i, cell] of [...head.querySelectorAll("th")].entries()) {
      if (getComputedStyle(cell).display === "none")
        copied[i]?.style.setProperty("display", "none");
    }
    for (const cell of head.rows[head.rows.length - 1]?.cells ?? []) {
      if (getComputedStyle(cell).display === "none") continue;
      const col = document.createElement("col");
      col.style.width = `${cell.getBoundingClientRect().width}px`;
      widths.appendChild(col);
    }
    clone.insertBefore(widths, clone.firstChild);
    for (const el of clone.querySelectorAll<HTMLElement>("*")) {
      el.removeAttribute("id");
      if (el.matches("a, button, input")) el.tabIndex = -1;
    }
    for (const name of ["data-fit-tight", "data-fit-plain", "data-fit-asides"]) {
      const is = scroller.getAttribute(name);
      if (is === null) copy.removeAttribute(name);
      else copy.setAttribute(name, is);
    }
    copy.replaceChildren(clone);
    copy.scrollLeft = scroller.scrollLeft;
  };

  /** Shows the copy while the real headings are out of sight and rows are not. */
  const place = () => {
    if (scroller.hasAttribute("data-fits")) return;
    const head = table()?.tHead;
    // Only a copy that shows has a place.
    const was = pinned.hidden;
    pinned.hidden = false;
    const at = pinned.getBoundingClientRect().top;
    const box = scroller.getBoundingClientRect();
    const on = head != null && box.top < at - 0.5 && box.bottom > at + head.offsetHeight;
    pinned.hidden = !on;
    if (on && was) redraw();
  };

  const measure = () => {
    const real = table();
    const fits = !real || real.offsetWidth <= scroller.clientWidth;
    scroller.toggleAttribute("data-fits", fits);
    if (fits) {
      pinned.hidden = true;
      return;
    }
    place();
    if (!pinned.hidden) redraw();
  };

  // A press on a copied heading is one on the real one.
  const press = (event: MouseEvent) => {
    const target = (event.target as Element).closest("a, button, input");
    const head = table()?.tHead;
    if (!target || !head) return;
    event.preventDefault();
    const index = [...copy.querySelectorAll("thead *")].indexOf(target);
    (head.querySelectorAll("*")[index] as HTMLElement | undefined)?.click();
  };
  const keepFocus = (event: MouseEvent) => event.preventDefault();
  const followRows = () => {
    copy.scrollLeft = scroller.scrollLeft;
  };
  const followCopy = () => {
    if (!pinned.hidden) scroller.scrollLeft = copy.scrollLeft;
  };

  measure();
  const sizes = new ResizeObserver(measure);
  sizes.observe(scroller);
  const real = table();
  if (real) sizes.observe(real);
  const changes = new MutationObserver(() => {
    if (!pinned.hidden) redraw();
  });
  if (real?.tHead) {
    changes.observe(real.tHead, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    });
  }
  window.addEventListener("scroll", place, { passive: true });
  scroller.addEventListener("scroll", followRows, { passive: true });
  copy.addEventListener("scroll", followCopy, { passive: true });
  copy.addEventListener("click", press);
  copy.addEventListener("mousedown", keepFocus);
  return () => {
    sizes.disconnect();
    changes.disconnect();
    window.removeEventListener("scroll", place);
    scroller.removeEventListener("scroll", followRows);
    pinned.replaceChildren();
    pinned.hidden = true;
  };
};
