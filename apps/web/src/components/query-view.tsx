import { useAtomValue } from "@effect/atom-react";
import { ClientOnly } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { describeError } from "@/lib/errors";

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

export function LoadingRows({ rows = 4 }: { rows?: number }) {
  return (
    <div className="space-y-2" role="status" aria-busy="true" aria-label="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-8 w-full" />
      ))}
    </div>
  );
}
