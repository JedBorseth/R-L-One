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

/** True inside `PagedView`, whose own foot loads more: a table there draws every row it has. */
export const RowsComeInPages = createContext(false);

/** The server has rows after those loaded: a sort would miss them. */
export const MoreRowsToCome = createContext(false);

const ROWS = 100;

/**
 * How many rows each long table last drew, so Back returns to one as long. By history entry, not
 * address: opening the screen afresh starts again.
 */
const rowsDrawn = new Map<string, number>();

/**
 * A long table's first rows, and more as the user scrolls, for one that isn't a `useDataTable`:
 * draw `drawn` of the `count` rows with `foot` under them. Totals, exports and tick-all must work
 * from every row. Printing and the browser's find need them all on the page, so both draw the rest
 * first.
 */
export function useGrowingRows(
  count: number,
  {
    id,
    auto = true,
    className,
  }: {
    /** Tells it apart from others on its page. */
    readonly id: string;
    /** False where the page goes on under it: more rows only with Load more. */
    readonly auto?: boolean;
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
    // At once: the browser prints, or searches, as soon as the event is over.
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
