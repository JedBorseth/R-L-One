import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { type PagedPayload, type PagedRow, type PagedTag, useInfiniteList } from "@/lib/paged-list";
import { customerListPaging } from "@/rpc/customers";
import { orderBookPaging } from "@/rpc/orders";
import { quoteListPaging } from "@/rpc/quotes";
import { specCataloguePaging } from "@/rpc/specs";

/**
 * Previous and next on a record's page, through the list the user last had open: its search,
 * filters and sort. The list keeps what it asked the server (`useRememberRecordList`), and the
 * record's page asks the same (`useRecordNeighbours`), so the rows are the ones already loaded.
 * Kept in the tab's session storage, so a reload finds it and another tab has its own.
 */

/** The lists records are stepped through, by the RPC that pages them. */
const paging = {
  pageQuotes: quoteListPaging,
  pageSalesOrders: orderBookPaging,
  pageSpecs: specCataloguePaging,
  pageCustomers: customerListPaging,
} as const;
export type RecordListTag = keyof typeof paging & PagedTag;

const storageKey = (tag: RecordListTag) => `rl-one:list:${tag}`;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const read = (tag: RecordListTag): string | null => {
  // Storage can be blocked, so every access may throw.
  try {
    return window.sessionStorage.getItem(storageKey(tag));
  } catch {
    return null;
  }
};

/** Keeps what a list shows, for its records' pages to step through. */
export function useRememberRecordList<Tag extends RecordListTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
) {
  const stored = JSON.stringify(payload);
  useEffect(() => {
    try {
      window.sessionStorage.setItem(storageKey(tag), stored);
    } catch {
      return;
    }
    for (const listener of listeners) listener();
  }, [tag, stored]);
}

/** What the last list asked the server; undefined when none was open in this tab. */
export function useRecordList<Tag extends RecordListTag>(tag: Tag): PagedPayload<Tag> | undefined {
  const stored = useSyncExternalStore(
    subscribe,
    () => read(tag),
    () => null,
  );
  if (stored === null) return undefined;
  try {
    const payload: unknown = JSON.parse(stored);
    return payload !== null && typeof payload === "object"
      ? (payload as PagedPayload<Tag>)
      : undefined;
  } catch {
    return undefined;
  }
}

export interface Neighbours {
  readonly previous: string | undefined;
  readonly next: string | undefined;
  /** 1 for the first of the list. */
  readonly position: number;
  /** How many rows are loaded, and whether the server has more. */
  readonly loaded: number;
  readonly hasMore: boolean;
}

/** The records either side of `current` in `keys`; undefined when it is not among them. */
export const neighboursOf = (
  keys: ReadonlyArray<string>,
  current: string,
  hasMore: boolean,
): Neighbours | undefined => {
  const at = keys.indexOf(current);
  if (at < 0) return undefined;
  return {
    previous: keys[at - 1],
    next: keys[at + 1],
    position: at + 1,
    loaded: keys.length,
    hasMore,
  };
};

/**
 * The records before and after `current` in the list. A record that leaves the list while it is
 * open (a draft that was just sent, on the Drafts tab) keeps the neighbours it had.
 */
export function useRecordNeighbours<Tag extends RecordListTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
  current: string,
): Neighbours | undefined {
  const options = paging[tag] as unknown as {
    readonly reactivityKeys: ReadonlyArray<string>;
    readonly rowKey: (row: PagedRow<Tag>) => string | number;
  };
  const list = useInfiniteList(tag, payload, options);
  const keys = (list.rows ?? []).map((row) => String(options.rowKey(row)));
  const found = AsyncResult.isSuccess(list.result)
    ? neighboursOf(keys, current, list.hasMore)
    : undefined;
  const last = useRef<{ readonly of: string; readonly was: Neighbours } | undefined>(undefined);
  if (found) last.current = { of: current, was: found };
  // The last row loaded: fetch the page after it, for its Next.
  const atEnd = found !== undefined && found.next === undefined && found.hasMore;
  const { loadMore, failedMore } = list;
  useEffect(() => {
    if (atEnd && !failedMore) loadMore();
  }, [atEnd, failedMore, loadMore]);
  return found ?? (last.current?.of === current ? last.current.was : undefined);
}
