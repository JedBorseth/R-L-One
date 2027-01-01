import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { RlOneRpcs } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import { useCallback, useContext, useRef, useState } from "react";
import { RlOneClient } from "@/rpc-client";

/**
 * Lists that page on the server (the `page*` RPCs), however long they grow.
 *
 * Each page is its own query atom (`RlOneClient.query`), so every page on screen stays live:
 * when the database changes each is fetched again, as any other query is. The next page asks
 * for the rows after the previous page's last one (its `next`), so a page that changes moves
 * the pages after it along with it. `pagedList` joins the pages loaded so far into one list.
 *
 * - `useInfiniteList` loads a page at a time as the user scrolls (`DataTableLoadMore`), with
 *   the search, filters and sort sent to the server.
 * - `wholeListAtom` loads every page, one after the other, for a screen that works over all
 *   the rows (a total, a client-side search). It succeeds with the first page and keeps
 *   `waiting` until the last has come.
 */

type Rpcs = RpcGroup.Rpcs<typeof RlOneRpcs>;

/** The RPCs that answer one page of a list. */
export type PagedTag = Extract<Rpc.Tag<Rpcs>, `page${string}`>;
type PagedRpc<Tag extends PagedTag> = Rpc.ExtractTag<Rpcs, Tag>;
/** One row of a paged list. */
export type PagedRow<Tag extends PagedTag> = Rpc.Success<PagedRpc<Tag>>["rows"][number];
/** What a paged RPC is asked, less the cursor, which the list keeps. */
export type PagedPayload<Tag extends PagedTag> = Omit<
  Rpc.PayloadConstructor<PagedRpc<Tag>>,
  "after" | "limit"
>;
/** Why a page failed: the RPC's own errors, or the call itself. */
type PagedError<Tag extends PagedTag> = Rpc.Error<PagedRpc<Tag>> | unknown;

interface Page<Row> {
  readonly rows: ReadonlyArray<Row>;
  readonly next: string | null;
}

/** The pages loaded so far, as one list. */
export interface PagedList<Row> {
  readonly rows: ReadonlyArray<Row>;
  /** The server has rows after these. */
  readonly hasMore: boolean;
  /** A later page is on its way. */
  readonly loadingMore: boolean;
  /** A later page failed: its atom, to refresh to try again. */
  readonly failedPage: Atom.Atom<unknown> | undefined;
}

export interface PagedListOptions<Row> {
  /** Rows a page holds: 100 by default; 500 at most. */
  readonly pageSize?: number;
  readonly reactivityKeys?: ReadonlyArray<string>;
  /**
   * A row's key. A row that moved from one page to the next while they were fetched (the list
   * changed in between) is listed once.
   */
  readonly rowKey?: (row: Row) => string | number;
}

const DEFAULT_PAGE_SIZE = 100;
/** Rows a page holds when every page is wanted: the most the server sends. */
const WHOLE_PAGE_SIZE = 500;

// biome-ignore lint/suspicious/noExplicitAny: the tag decides the payload; checked by callers.
const queryPage = (tag: PagedTag, payload: any, options: PagedListOptions<unknown>) =>
  (
    RlOneClient.query as (
      ...args: Array<unknown>
    ) => Atom.Atom<AsyncResult.AsyncResult<Page<unknown>, unknown>>
  )(tag, payload, options.reactivityKeys ? { reactivityKeys: options.reactivityKeys } : undefined);

/**
 * The pages of a list up to `pages` (all of them when infinite), joined. Initial until the
 * first page comes; a failure of the first page fails the list.
 */
const joinPages = (
  tag: PagedTag,
  payload: object,
  pages: Atom.Atom<number>,
  options: PagedListOptions<unknown>,
) =>
  Atom.make((get): AsyncResult.AsyncResult<PagedList<unknown>, unknown> => {
    const wanted = get(pages);
    const limit = options.pageSize ?? DEFAULT_PAGE_SIZE;
    const rows: Array<unknown> = [];
    const seen = new Set<string | number>();
    let after: string | null | undefined;
    let timestamp = 0;
    const previous = get
      .self<AsyncResult.AsyncResult<PagedList<unknown>, unknown>>()
      .pipe(Option.flatMap(AsyncResult.value));
    for (let i = 0; i < wanted; i++) {
      const atom = queryPage(tag, { ...payload, limit, ...(after ? { after } : {}) }, options);
      const page = get(atom);
      const value = AsyncResult.value(page);
      if (Option.isNone(value)) {
        if (i === 0) return page as AsyncResult.AsyncResult<never, unknown>;
        if (page._tag === "Failure") {
          return AsyncResult.success(
            { rows, hasMore: true, loadingMore: false, failedPage: atom },
            { timestamp },
          );
        }
        // Still coming. If it replaces a page already shown (the page before it changed, so
        // it starts elsewhere), keep showing what was there until it comes.
        const shown =
          Option.isSome(previous) && previous.value.rows.length > rows.length
            ? previous.value.rows
            : rows;
        return AsyncResult.success(
          { rows: shown, hasMore: true, loadingMore: true, failedPage: undefined },
          { timestamp, waiting: true },
        );
      }
      if (page._tag === "Success") timestamp = Math.max(timestamp, page.timestamp);
      for (const row of value.value.rows) {
        if (options.rowKey) {
          const key = options.rowKey(row);
          if (seen.has(key)) continue;
          seen.add(key);
        }
        rows.push(row);
      }
      after = value.value.next;
      if (after === null) break;
    }
    return AsyncResult.success(
      { rows, hasMore: after !== null, loadingMore: false, failedPage: undefined },
      { timestamp },
    );
  });

interface Entry {
  readonly list: Atom.Atom<AsyncResult.AsyncResult<PagedList<unknown>, unknown>>;
  readonly pages: Atom.Writable<number>;
}
const entries = new Map<string, Entry>();

const entryFor = (
  tag: PagedTag,
  payload: object,
  options: PagedListOptions<unknown>,
  whole: boolean,
): Entry => {
  const key = JSON.stringify([
    tag,
    payload,
    options.pageSize ?? DEFAULT_PAGE_SIZE,
    options.reactivityKeys ?? [],
    whole,
  ]);
  const existing = entries.get(key);
  if (existing) return existing;
  // How many pages the user has scrolled to: kept a while after the list is left, so Back
  // returns to them.
  const pages = Atom.make(whole ? Number.POSITIVE_INFINITY : 1).pipe(Atom.setIdleTTL("5 minutes"));
  const entry = { list: joinPages(tag, payload, pages, options), pages };
  entries.set(key, entry);
  return entry;
};

/**
 * The query of a paged list's first page, the same one `useInfiniteList` asks: for a hover
 * prefetch (`lib/prefetch-routes.ts`).
 */
export const firstPageAtom = <Tag extends PagedTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
  options: PagedListOptions<PagedRow<Tag>> = {},
) =>
  queryPage(
    tag,
    { ...payload, limit: options.pageSize ?? DEFAULT_PAGE_SIZE },
    options as PagedListOptions<unknown>,
  );

/** A paged list to show: its RPC, what it is asked, and how it pages. */
export interface PagedQuery<Tag extends PagedTag> {
  readonly tag: Tag;
  readonly payload: PagedPayload<Tag>;
  readonly options: PagedListOptions<PagedRow<Tag>>;
}

/** Names a paged list for `PagedView` (`components/paged-view.tsx`), which loads it. */
export const pagedQuery = <Tag extends PagedTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
  options: PagedListOptions<PagedRow<Tag>>,
): PagedQuery<Tag> => ({ tag, payload, options });

/** A paged list with every page loaded: see the top of this file. */
export const wholeListAtom = <Tag extends PagedTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
  options: PagedListOptions<PagedRow<Tag>> = {},
): Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<PagedRow<Tag>>, PagedError<Tag>>> => {
  const paging = { pageSize: WHOLE_PAGE_SIZE, ...options } as PagedListOptions<unknown>;
  const entry = entryFor(tag, payload, paging, true);
  const atom = wholeRows(entry.list);
  if (!firstPages.has(atom)) {
    firstPages.set(atom, queryPage(tag, { ...payload, limit: paging.pageSize }, paging));
  }
  return atom as Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<PagedRow<Tag>>, PagedError<Tag>>>;
};

const firstPages = new WeakMap<object, Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>>();

/** The query of a `wholeListAtom`'s first page, for a hover prefetch; undefined for others. */
export const wholeListFirstPage = (atom: object) => firstPages.get(atom);

/**
 * The rows of a `wholeListAtom` once every page has come, undefined before: what a total, a
 * print or an export works from, so none is ever made from part of the list.
 */
export const everyRow = <A, E>(result: AsyncResult.AsyncResult<A, E>): A | undefined =>
  AsyncResult.isSuccess(result) && !result.waiting ? result.value : undefined;

const rowsOnly = new WeakMap<object, Atom.Atom<unknown>>();
const wholeRows = (list: Entry["list"]) => {
  const existing = rowsOnly.get(list);
  if (existing) return existing;
  const atom = Atom.make((get) => {
    const result = get(list);
    // A later page failed: the list is not whole, so it fails instead of answering part of it.
    if (AsyncResult.isSuccess(result) && result.value.failedPage !== undefined) {
      const failed = get(result.value.failedPage) as AsyncResult.AsyncResult<never, unknown>;
      if (AsyncResult.isFailure(failed)) return failed;
    }
    return AsyncResult.map(result, (value) => value.rows);
  });
  rowsOnly.set(list, atom);
  return atom;
};

/**
 * Fetches every row that matches, a page at a time. A list that takes more than one page says
 * how many rows it has after each, so a button that waits on it can show it is still working;
 * a list that fits one page never calls `onProgress`.
 */
export type FetchAll<Row> = (
  onProgress?: (rowsSoFar: number) => void,
) => Promise<ReadonlyArray<Row>>;

export interface InfiniteList<Row, E> {
  /** Initial until the first page comes, a Failure when it fails. */
  readonly result: AsyncResult.AsyncResult<PagedList<Row>, E>;
  /** The rows loaded so far; undefined before the first page. */
  readonly rows: ReadonlyArray<Row> | undefined;
  readonly hasMore: boolean;
  readonly loadingMore: boolean;
  /** A later page failed. */
  readonly failedMore: boolean;
  /** Load the next page (nothing while one is loading or at the end); retries a failed one. */
  readonly loadMore: () => void;
  /** Every row that matches, fetched page by page: for an export or "Print all". */
  readonly fetchAll: FetchAll<Row>;
  /**
   * Loads every row that matches and keeps them all, live: for a heading the server can't sort by,
   * which the browser then sorts. Another search or filter starts from the first page again.
   */
  readonly loadAll: () => void;
  /** Every row is here, or on its way, because `loadAll` asked. */
  readonly whole: boolean;
}

/**
 * A list that loads a page at a time as the user scrolls: see the top of this file. A new
 * `payload` (another search, filter or sort) starts again from the first page.
 */
export function useInfiniteList<Tag extends PagedTag>(
  tag: Tag,
  payload: PagedPayload<Tag>,
  options: PagedListOptions<PagedRow<Tag>> = {},
): InfiniteList<PagedRow<Tag>, PagedError<Tag>> {
  const registry = useContext(RegistryContext);
  const asked = JSON.stringify(payload);
  /** What `loadAll` was pressed for: a list asked something else starts as a page again. */
  const [wholeOf, setWholeOf] = useState<string | null>(null);
  const whole = wholeOf === asked;
  const entry = entryFor(
    tag,
    payload,
    (whole ? { ...options, pageSize: WHOLE_PAGE_SIZE } : options) as PagedListOptions<unknown>,
    whole,
  );
  const current = useAtomValue(entry.list) as AsyncResult.AsyncResult<
    PagedList<PagedRow<Tag>>,
    PagedError<Tag>
  >;
  // While another search, filter or sort loads its first page, the rows already on screen
  // stay (marked waiting) rather than turning into a skeleton, so the table does not jump and
  // a row clicked as the search is written to the URL is still there to take the click.
  const shown = useRef<PagedList<PagedRow<Tag>> | undefined>(undefined);
  if (AsyncResult.isSuccess(current)) shown.current = current.value;
  const result: AsyncResult.AsyncResult<
    PagedList<PagedRow<Tag>>,
    PagedError<Tag>
  > = AsyncResult.isInitial(current) && shown.current
    ? AsyncResult.success(
        { ...shown.current, hasMore: whole, loadingMore: true, failedPage: undefined },
        { waiting: true },
      )
    : current;
  const value = AsyncResult.isSuccess(result) ? result.value : undefined;
  const loadMore = useCallback(() => {
    if (value?.failedPage) {
      registry.refresh(value.failedPage);
      return;
    }
    if (!value?.hasMore || value.loadingMore) return;
    registry.set(entry.pages, registry.get(entry.pages) + 1);
  }, [registry, entry, value]);
  const fetchPage = useAtomSet(
    lookupFor(tag) as unknown as Atom.Writable<AsyncResult.AsyncResult<unknown, unknown>, object>,
    { mode: "promiseExit" },
  ) as unknown as (call: {
    readonly payload: object;
  }) => Promise<Exit.Exit<Page<PagedRow<Tag>>, unknown>>;
  const fetchAll = useCallback<FetchAll<PagedRow<Tag>>>(
    async (onProgress) => {
      const rows: Array<PagedRow<Tag>> = [];
      // A row that moved to the next page while the pages were fetched is listed once, as on
      // screen.
      const seen = new Set<string | number>();
      let after: string | null = null;
      do {
        const exit = await fetchPage({
          payload: { ...payload, limit: 500, ...(after ? { after } : {}) },
        });
        if (Exit.isFailure(exit)) throw exit.cause;
        for (const row of exit.value.rows) {
          if (options.rowKey) {
            const key = options.rowKey(row);
            if (seen.has(key)) continue;
            seen.add(key);
          }
          rows.push(row);
        }
        after = exit.value.next;
        if (after !== null) onProgress?.(rows.length);
      } while (after !== null);
      return rows;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [fetchPage, JSON.stringify(payload), options.rowKey],
  );
  return {
    result,
    rows: value?.rows,
    hasMore: value?.hasMore ?? false,
    loadingMore: value?.loadingMore ?? false,
    failedMore: value?.failedPage !== undefined,
    loadMore,
    fetchAll,
    loadAll: useCallback(() => setWholeOf(asked), [asked]),
    whole,
  };
}

const lookups = new Map<string, unknown>();
const lookupFor = (tag: PagedTag) => {
  let atom = lookups.get(tag);
  if (!atom) {
    atom = RlOneClient.lookup(tag);
    lookups.set(tag, atom);
  }
  return atom as ReturnType<typeof RlOneClient.lookup>;
};
