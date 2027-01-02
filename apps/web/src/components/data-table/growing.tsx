import { useRouterState } from "@tanstack/react-router";
import { Loader2Icon, RotateCwIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { formatInteger } from "@/lib/format";
import type { InfiniteList } from "@/lib/paged-list";
import { cn } from "@/lib/utils";

/**
 * True inside `PagedView`, whose rows already come a page at a time as the user scrolls: a table
 * there draws every row it is given, and only the list's own foot loads more.
 */
export const RowsComeInPages = createContext(false);

/** True inside `PagedView` while the server has rows after those loaded: a sort would miss them. */
export const MoreRowsToCome = createContext(false);

/** How many rows a long table draws at first, and adds each time the user nears its end. */
const ROWS = 100;

/**
 * How many rows each long table last drew, by history entry and table: kept while the app is
 * open, so Back returns to as long a table as was left, scrolled where it was. By entry, not
 * address, so opening the screen afresh starts from its first rows.
 */
const rowsDrawn = new Map<string, number>();

/**
 * Draws a long table's first rows, and more as the user scrolls, for a table that is given
 * every row and is not a `useDataTable` (that has `DataTableScrollRows`). Draw the first `drawn`
 * of the `count` rows and put `foot` under the table. A table of 100 rows or fewer is drawn
 * whole, with no foot.
 *
 * Totals, exports and tick-all must work from all the rows, not the ones drawn. Printing and
 * the browser's find (Ctrl+F) need every row on the page, so both draw them all first.
 */
export function useGrowingRows(
  count: number,
  {
    id,
    auto = true,
    className,
  }: {
    /** Tells the table apart from others on its page. */
    readonly id: string;
    /** False where the page goes on under the table: more rows only with Load more. */
    readonly auto?: boolean;
    /** Space around the foot. */
    readonly className?: string;
  },
): { readonly drawn: number; readonly foot: ReactNode } {
  const entry = useRouterState({
    select: (s) => s.location.state.__TSR_key ?? s.location.state.key ?? "",
  });
  const place = `${entry} ${id}`;
  const paged = useContext(RowsComeInPages);
  const [grown, setDrawn] = useState(() => rowsDrawn.get(place) ?? ROWS);
  const drawn = paged ? Number.POSITIVE_INFINITY : grown;
  useEffect(() => {
    if (!paged && drawn > ROWS) rowsDrawn.set(place, drawn);
  }, [place, drawn, paged]);

  const hasMore = drawn < count;
  useEffect(() => {
    if (!hasMore) return;
    // At once: the browser prints, or searches the page, as soon as the event is over.
    const drawAll = () => flushSync(() => setDrawn(Number.POSITIVE_INFINITY));
    const onKeyDown = (e: KeyboardEvent) => {
      const find = (e.ctrlKey || e.metaKey) && !e.altKey && e.key?.toLowerCase() === "f";
      if (find || e.key === "F3") drawAll();
    };
    window.addEventListener("beforeprint", drawAll);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("beforeprint", drawAll);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [hasMore]);

  const loadMore = useCallback(() => setDrawn(drawn + ROWS), [drawn]);
  return {
    drawn,
    foot: !paged && count > ROWS && (
      <div className={cn("print:hidden", className)}>
        <ListFoot
          count={shownOf(drawn, count, "rows")}
          hasMore={hasMore}
          loadMore={loadMore}
          auto={auto}
        />
      </div>
    ),
  };
}

/** "1 order", "1,204 orders". */
export const counted = (count: number, noun: string) =>
  `${formatInteger(count)} ${count === 1 ? noun.replace(/s$/, "") : noun}`;

/** How much of a list is on screen: "First 50 of 1,204 orders", or "20 orders" for all of it. */
export const shownOf = (shown: number, count: number, noun: string) =>
  `${shown < count ? `First ${formatInteger(shown)} of ` : ""}${counted(count, noun)}`;

/** What the foot of a list shows, however its rows come. */
export function ListFoot({
  count,
  hasMore,
  loadingMore = false,
  failedMore = false,
  loadMore,
  auto = true,
}: Pick<InfiniteList<unknown, unknown>, "hasMore" | "loadMore"> & {
  readonly loadingMore?: boolean;
  readonly failedMore?: boolean;
  readonly count: string;
  readonly auto?: boolean;
}) {
  const foot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = foot.current;
    if (!auto || !element || !hasMore || loadingMore || failedMore) return;
    if (typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) loadMore();
      },
      { rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [auto, hasMore, loadingMore, failedMore, loadMore]);
  return (
    <div
      ref={foot}
      className="text-muted-foreground flex min-h-8 flex-wrap items-center justify-between gap-3 text-sm"
    >
      <span className="tabular" data-testid="list-count">
        {count}
      </span>
      {failedMore ? (
        <Button variant="outline" size="sm" className="h-8" onClick={loadMore}>
          <RotateCwIcon />
          Couldn't load more. Try again
        </Button>
      ) : loadingMore ? (
        <span className="inline-flex items-center gap-2" role="status">
          <Loader2Icon className="size-4 animate-spin" />
          Loading more…
        </span>
      ) : hasMore ? (
        <Button variant="outline" size="sm" className="h-8" onClick={loadMore}>
          Load more
        </Button>
      ) : null}
    </div>
  );
}
