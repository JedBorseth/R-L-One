import { useAtomRefresh } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { ListRows } from "@/components/data-table/export-context";
import { MoreRowsToCome, RowsComeInPages } from "@/components/data-table/growing";
import { DataTableLoadMore } from "@/components/data-table/infinite";
import { LoadFailed, LoadingRows } from "@/components/query-view";
import { describeError } from "@/lib/errors";
import {
  firstPageAtom,
  type InfiniteList,
  type PagedQuery,
  type PagedRow,
  type PagedTag,
  useInfiniteList,
} from "@/lib/paged-list";

/**
 * `QueryView` for a list the server pages, however long it is: a placeholder while the first
 * page loads, Try again if it fails, otherwise `children` with the rows loaded so far (usually
 * a `DataTable`) and, under them, how many there are. More load as the user scrolls.
 *
 * `children` get only the rows loaded so far. A total, an export or a print must come from
 * every row: use the list's `fetchAll`, an RPC that counts on the server, or `wholeListAtom`.
 */
export function PagedView<Tag extends PagedTag>(props: {
  /** From `pagedQuery`. */
  readonly query: PagedQuery<Tag>;
  /** What the rows are, plural ending in "s" ("orders"); one row drops the "s". */
  readonly noun: string;
  /** False where the page goes on under the list: more rows only with Load more. */
  readonly auto?: boolean;
  readonly children: (
    rows: ReadonlyArray<PagedRow<Tag>>,
    list: InfiniteList<PagedRow<Tag>, unknown>,
  ) => ReactNode;
}) {
  return (
    <ClientOnly fallback={<LoadingRows />}>
      <LoadedPages {...props} />
    </ClientOnly>
  );
}

function LoadedPages<Tag extends PagedTag>({
  query,
  noun,
  auto = true,
  children,
}: Parameters<typeof PagedView<Tag>>[0]) {
  const list = useInfiniteList(query.tag, query.payload, query.options);
  const retry = useAtomRefresh(firstPageAtom(query.tag, query.payload, query.options));
  const { result } = list;
  if (AsyncResult.isInitial(result)) return <LoadingRows />;
  if (AsyncResult.isFailure(result)) {
    return <LoadFailed message={describeError(Cause.squash(result.cause))} onRetry={retry} />;
  }
  const { rows } = result.value;
  return (
    <RowsComeInPages value={!list.whole}>
      <div className="space-y-2">
        <ListRows value={list}>
          <MoreRowsToCome value={list.hasMore}>{children(rows, list)}</MoreRowsToCome>
        </ListRows>
        {rows.length > 0 && <DataTableLoadMore list={list} noun={noun} auto={auto} />}
      </div>
    </RowsComeInPages>
  );
}
