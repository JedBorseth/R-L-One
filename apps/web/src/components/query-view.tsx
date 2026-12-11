import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Page, Section } from "@/components/page";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";
import { cn } from "@/lib/utils";

/**
 * Renders an AtomRpc query: a placeholder while it loads, the error if it fails, otherwise
 * `children` with the data. Queries run in the browser only (the server render has no /rpc
 * origin to call), so the whole view sits in `ClientOnly`.
 */
export function QueryView<A, E>({
  atom,
  children,
  loading,
}: {
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>;
  children: (data: A) => ReactNode;
  loading?: ReactNode;
}) {
  const fallback = loading ?? <LoadingRows />;
  return (
    <ClientOnly fallback={fallback}>
      <QueryResult atom={atom} fallback={fallback}>
        {children}
      </QueryResult>
    </ClientOnly>
  );
}

function QueryResult<A, E>({
  atom,
  children,
  fallback,
}: {
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>;
  children: (data: A) => ReactNode;
  fallback: ReactNode;
}) {
  const result = useAtomValue(atom);
  switch (result._tag) {
    case "Initial":
      return fallback;
    case "Failure":
      return <ErrorMessage message={describeError(Cause.squash(result.cause))} />;
    case "Success":
      return children(result.value);
  }
}

export function ErrorMessage({ message }: { message: string }) {
  return (
    <p role="alert" className="text-destructive text-sm">
      {message}
    </p>
  );
}

export function LoadingRows({ rows = 6, columns = 5 }: { rows?: number; columns?: number }) {
  return (
    <div className="w-full" role="status" aria-busy="true" aria-label="Loading">
      <div className="bg-muted/40 flex h-9 items-center gap-6 rounded-md border px-4">
        {Array.from({ length: columns }, (_, i) => (
          <Skeleton key={i} className="h-3 flex-1" />
        ))}
      </div>
      {Array.from({ length: rows }, (_, r) => (
        <div key={r} className="flex h-11 items-center gap-6 border-b px-4">
          {Array.from({ length: columns }, (_, c) => (
            <Skeleton
              key={c}
              className={cn(
                "h-3.5 flex-1",
                c === 0 && "max-w-24",
                (r + c) % 3 === 0 && "opacity-60",
              )}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

/**
 * Structured page-level skeleton for detail screens that fetch their primary
 * record through `QueryView`. Renders inside `<Page>` so the heading and card
 * frame appear immediately on navigation.
 */
export function DetailPageSkeleton({
  title,
  description,
  fields = 6,
  rows = 4,
}: {
  title: ReactNode;
  description?: ReactNode;
  fields?: number;
  rows?: number;
}) {
  return (
    <Page title={title} description={description}>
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
          <LoadingRows rows={rows} columns={5} />
        </Section>
      </div>
    </Page>
  );
}
