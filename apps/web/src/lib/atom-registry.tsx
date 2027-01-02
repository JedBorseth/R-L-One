import { RegistryContext, RegistryProvider, scheduleTask } from "@effect/atom-react";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { type ReactNode, useEffect } from "react";
import { quietly } from "@/rpc-client";

/**
 * The atom registry every AtomRpc query resolves in.
 *
 * In the browser there is one, made here, so code outside React (a link's hover handler)
 * can start a query before its page renders. On the server it stays undefined and each
 * request renders its own `RegistryProvider`: a registry shared across requests would hand
 * one user's results to another's page.
 */
const browserRegistry: AtomRegistry.AtomRegistry | undefined =
  typeof window === "undefined" ? undefined : AtomRegistry.make({ scheduleTask });

/** Pending clear of the browser registry after the staff layout unmounts. */
let clearTimer: ReturnType<typeof setTimeout> | undefined;

/** Provides the registry to the staff screens (see {@link browserRegistry}). */
export function AppRegistryProvider({ children }: { readonly children: ReactNode }) {
  if (browserRegistry === undefined) return <RegistryProvider>{children}</RegistryProvider>;
  return <BrowserRegistry registry={browserRegistry}>{children}</BrowserRegistry>;
}

function BrowserRegistry({
  registry,
  children,
}: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly children: ReactNode;
}) {
  // Like `RegistryProvider`, drop every result shortly after the staff screens unmount
  // (leaving for sign-in), unless they mount again first.
  useEffect(() => {
    clearTimeout(clearTimer);
    return () => {
      clearTimer = setTimeout(() => registry.reset(), 500);
    };
  }, [registry]);
  return <RegistryContext.Provider value={registry}>{children}</RegistryContext.Provider>;
}

/** How long a prefetch keeps its query mounted; the query's own idle time keeps it after. */
const PREFETCH_MS = 5_000;
const prefetching = new Set<Atom.Atom<unknown>>();

/**
 * Starts loading a query a page is about to read (on hovering its link, or with `going`, on the
 * way there), so the page finds the result waiting or in flight. Does nothing on the server or
 * while the same query is already being prefetched. Nothing renders a failure, and the query is
 * let go at once so the page asks again. While only hovering, an `Unauthorized` does not
 * redirect (`quietly`).
 */
export function prefetch(
  atom: Atom.Atom<AsyncResult.AsyncResult<unknown, unknown>>,
  going = false,
): void {
  if (browserRegistry === undefined || prefetching.has(atom)) return;
  const registry = browserRegistry;
  prefetching.add(atom);
  const unquiet = going ? undefined : quietly(atom);
  let released = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let unsubscribe: () => void = () => {};
  const release = () => {
    if (released) return;
    released = true;
    clearTimeout(timer);
    unsubscribe();
    unquiet?.();
    prefetching.delete(atom);
  };
  unsubscribe = registry.subscribe(
    atom,
    (result) => {
      if (result._tag === "Failure" && !result.waiting) queueMicrotask(release);
    },
    { immediate: true },
  );
  timer = setTimeout(release, PREFETCH_MS);
}
