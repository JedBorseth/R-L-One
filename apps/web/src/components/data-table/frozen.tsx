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
import { ONE_LINE, useFitText } from "./fit";

/**
 * The frozen part of a staff list: the view tabs, search box and filters (`ListHead`), and the
 * column headings of the table under them (`TableFrame`), stay under the top bar while the
 * rows scroll. `DataTableToolbar` and `FilterBar` are each a `ListHead`, and both `DataTable`s
 * and `ReportTable` a `TableFrame`, so a list gets this by putting one after the other.
 *
 * Which tables freeze comes from where they are, in `styles.css` ("Frozen list headers"): a
 * table after a `ListHead` in the same parent. So a small table on a record page stays as it
 * is, and so does anything in a dialog, which is outside the page's `<main>`.
 *
 * A table that fits its width has a plain sticky `<thead>`. One that scrolls sideways can't:
 * its scroll box would be what the headings stick to. `TableFrame` then shows a copy of the
 * headings over it once the real ones have scrolled away, at the same widths and scrolled
 * sideways with the rows.
 */

/** The space kept above and below a frozen head: `--list-gap` in `styles.css`, less in compact view. */
const headGap = (head: Element) =>
  Number.parseFloat(getComputedStyle(head).getPropertyValue("--list-gap")) || 0;

const LIST_TABLE =
  '[data-slot="sidebar-inset"] [data-list-head] ~ [data-table-frame], [data-slot="sidebar-inset"] [data-list-head] ~ * [data-table-frame]';

const InListHead = createContext(false);

/**
 * What stays above a list as its rows scroll. Wrap the view tabs and the toolbar in one when a
 * list has both; inside it, a toolbar or filter bar is plain. Put it directly before the
 * table, or before whatever holds the table, in the same parent.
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

  // The headings sit under this, so their place depends on its height, which changes as the
  // filters wrap. One taller than half the window (a phone on its side) would leave no room
  // for rows: it scrolls away, and the headings alone stay.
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

  // A filter or tab used here that changes what the address lists starts the list again from
  // its first row. Opening a side panel from a row changes the address too, and must not.
  const used = useRef(false);
  useEffect(() => {
    const elsewhere = () => {
      used.current = false;
    };
    // On the window, so it runs before React hears the event below: React listens on the document.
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchStr]);

  return (
    <div
      ref={ref}
      data-list-head=""
      className={className}
      // React sends these for the menus the head opens too, though they sit elsewhere in the page.
      onPointerDownCapture={use}
      onKeyDownCapture={use}
    >
      {children}
    </div>
  );
}

/** Bring a list's first row back under its frozen head, if it has scrolled away. */
const scrollToStart = (head: Element) => {
  const list = head.nextElementSibling;
  if (!list) return;
  const past =
    list.getBoundingClientRect().top - head.getBoundingClientRect().bottom - headGap(head);
  if (past < 0) window.scrollBy({ top: past, behavior: "instant" });
};

/** The same, from the list's table: for a sort or a search the address does not carry. */
export const scrollToListStart = (table: Element | null) => {
  if (!table?.matches(LIST_TABLE)) return;
  for (let at: Element | null = table; at; at = at.parentElement) {
    for (let before = at.previousElementSibling; before; before = before.previousElementSibling) {
      if (before.matches("[data-list-head]")) return scrollToStart(before);
    }
  }
};

/**
 * The box around a list's `<table>` (its only child): scrolls sideways when the table is wider
 * than the page, and keeps its headings in view in a list (see the top of this file).
 */
export function TableFrame({
  children,
  className,
  frameRef,
  scrollerRef,
  scrollX,
  oneLine = false,
  footer,
}: {
  readonly children: ReactNode;
  readonly className?: string | undefined;
  readonly frameRef?: React.RefObject<HTMLDivElement | null>;
  /** The box that scrolls sideways when the table is too wide. */
  readonly scrollerRef?: React.RefObject<HTMLDivElement | null>;
  /**
   * The table may scroll sideways on purpose (a wide report): its name on the list of such
   * tables in apps/e2e/tests/sideways.ts. Its first column stays in view.
   */
  readonly scrollX?: string | undefined;
  /** Every row stays one line: what there is no room for is cut, not wrapped (`fit.ts`). */
  readonly oneLine?: boolean | undefined;
  /** Under the table, outside the part that scrolls. */
  readonly footer?: ReactNode;
}) {
  const own = useRef<HTMLDivElement>(null);
  const frame = frameRef ?? own;
  const pinned = useRef<HTMLDivElement>(null);
  const ownScroller = useRef<HTMLDivElement>(null);
  const scroller = scrollerRef ?? ownScroller;
  // A table no list component fits (a hand-made one): its long text and headings wrap.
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
        {...(oneLine ? { [ONE_LINE]: "" } : {})}
        className="relative w-full overflow-x-auto print:overflow-visible"
      >
        {children}
      </div>
      {footer}
    </div>
  );
}

/** Keeps a table's headings in view; returns what stops it. */
const keepHeadings = (pinned: HTMLElement, scroller: HTMLElement) => {
  const copy = document.createElement("div");
  copy.className = "w-full overflow-x-auto [scrollbar-width:none]";
  pinned.replaceChildren(copy);
  const table = () => scroller.querySelector("table");

  /** The headings again, as wide as the real ones are now. */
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
    // A column left out to fit (`fit.ts`) has no place among the others. Hidden, not taken away:
    // a press finds its heading by its place.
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
    // Headings on two lines in the list are on two in the copy.
    for (const name of ["data-fit-tight", "data-fit-plain", "data-fit-asides"]) {
      const is = scroller.getAttribute(name);
      if (is === null) copy.removeAttribute(name);
      else copy.setAttribute(name, is);
    }
    copy.replaceChildren(clone);
    copy.scrollLeft = scroller.scrollLeft;
  };

  /** Show the copy while the real headings are scrolled away and rows are still on screen. */
  const place = () => {
    if (scroller.hasAttribute("data-fits")) return;
    const head = table()?.tHead;
    // A hidden copy has no place of its own: show it to see where it sticks.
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

  // A press on a copied heading is a press on the real one (a sort, a tick-all box).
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
