import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { ClientOnly, useCanGoBack, useRouter } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { ArrowLeftIcon, CircleAlertIcon, RotateCwIcon } from "lucide-react";
import { type ComponentProps, isValidElement, type ReactNode } from "react";
import { EmptyMessage, Panel, RecordNotFound } from "@/components/app/page";
import { DataTableSkeleton } from "@/components/data-table/data-table-skeleton";
import { ListRows } from "@/components/data-table/export-context";
import { Page, Section } from "@/components/page";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { wholeListFirstPage } from "@/lib/paged-list";
import { saysNothing } from "@/rpc-client";

/**
 * Renders an AtomRpc query: a placeholder while it loads, the error with a Try again button if
 * it fails, otherwise `children` with the data. Queries run in the browser only (the server
 * render has no /rpc origin to call), so the whole view sits in `ClientOnly`.
 *
 * When the view is a whole page (its `loading` is a `DetailPageSkeleton`), a failure keeps the
 * page's title and offers a way back.
 */
export function QueryView<A, E>({ loading = <LoadingRows />, ...view }: View<A, E>) {
  return (
    <ClientOnly fallback={loading}>
      <QueryResult loading={loading} {...view} />
    </ClientOnly>
  );
}

interface View<A, E> {
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>;
  /** `loadingMore`: for a `wholeListAtom`, later pages are still on their way. */
  children: (data: A, loadingMore: boolean) => ReactNode;
  /** Null for a small part of a page, which says a failure on one line. */
  loading?: ReactNode;
  /**
   * For a screen people type on where the connection comes and goes: when it is fetched again
   * and the server can't be reached, what it shows stays.
   */
  keepShown?: boolean;
  /** A record's page: what it is and the list it is in, for a number nobody has given out. */
  notFound?: ComponentProps<typeof RecordNotFound>;
}

function QueryResult<A, E>({ atom, children, loading, keepShown, notFound }: View<A, E>) {
  const result = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  switch (result._tag) {
    case "Initial":
      return loading;
    case "Failure": {
      if (keepShown && saysNothing(result.cause) && Option.isSome(result.previousSuccess)) {
        return children(result.previousSuccess.value.value, false);
      }
      const error = Cause.squash(result.cause);
      if (notFound && Predicate.isTagged(error, "NotFound"))
        return <RecordNotFound {...notFound} />;
      const message = describeError(error);
      if (loading === null) return <ErrorMessage message={message} onRetry={refresh} />;
      if (
        isValidElement<ComponentProps<typeof DetailPageSkeleton>>(loading) &&
        loading.type === DetailPageSkeleton
      ) {
        return (
          <Page title={loading.props.title}>
            <Panel>
              <LoadFailed message={message} onRetry={refresh} back />
            </Panel>
          </Page>
        );
      }
      return <LoadFailed message={message} onRetry={refresh} />;
    }
    case "Success":
      // Only a list that loads page after page can be part of itself; any other is all there.
      return wholeListFirstPage(atom) === undefined ? (
        children(result.value, result.waiting)
      ) : (
        <ListRows value={{ loading: result.waiting }}>
          {children(result.value, result.waiting)}
        </ListRows>
      );
  }
}

/** A failed load: what went wrong, Try again, and (for a whole page) Go back. */
export function LoadFailed({
  message,
  onRetry,
  back = false,
}: {
  message: string;
  onRetry: () => void;
  back?: boolean;
}) {
  const router = useRouter();
  const canGoBack = useCanGoBack();
  return (
    <div role="alert">
      <EmptyMessage
        icon={CircleAlertIcon}
        title="Couldn't load this"
        description={message}
        action={
          <div className="flex flex-wrap justify-center gap-2">
            <Button size="sm" variant="outline" onClick={onRetry}>
              <RotateCwIcon />
              Try again
            </Button>
            {back && canGoBack && (
              <Button size="sm" variant="ghost" onClick={() => router.history.back()}>
                <ArrowLeftIcon />
                Go back
              </Button>
            )}
          </div>
        }
      />
    </div>
  );
}

/** A one-line failure, for small places such as a filter's options. */
export function ErrorMessage({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <p role="alert" className="text-muted-foreground flex items-center gap-2 text-sm">
      <CircleAlertIcon className="text-critical size-4 shrink-0" aria-hidden />
      <span>{message}</span>
      {onRetry && (
        <Button size="sm" variant="link" className="h-auto p-0" onClick={onRetry}>
          Try again
        </Button>
      )}
    </p>
  );
}

export const LoadingRows = ({ rows = 6, ...size }: ComponentProps<typeof DataTableSkeleton>) => (
  <DataTableSkeleton rows={rows} {...size} />
);

/**
 * Structured page-level skeleton for detail screens that fetch their primary
 * record through `QueryView`. Renders inside `<Page>` so the heading and card
 * frame appear immediately on navigation.
 */
export function DetailPageSkeleton({ title, fields = 6 }: { title: ReactNode; fields?: number }) {
  return (
    <Page title={title}>
      <div className="space-y-6" role="status" aria-busy="true" aria-label="Loading">
        <Section title={<Skeleton className="h-4 w-28" />}>
          <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: fields }, (_, i) => (
              <div key={i} className="space-y-1.5">
                <Skeleton className="h-3 w-20" />
                <Skeleton className="h-4 w-36" />
              </div>
            ))}
          </div>
        </Section>
        <Section title={<Skeleton className="h-4 w-24" />}>
          <LoadingRows rows={4} />
        </Section>
      </div>
    </Page>
  );
}
