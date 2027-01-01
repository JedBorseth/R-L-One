import { businessDate } from "@rl-one/domain";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { onLiveTrouble } from "@/lib/live-queries";
import { saysNothing } from "@/rpc-client";

/** How long after a failed fetch to try again. */
const RETRY_MS = 15_000;
/** How often to look at the clock for a new day. Nothing is asked of the server. */
const DAY_CHECK_MS = 60_000;
/**
 * How far past midnight the plant's day counts as over. The server works out what day it is,
 * so a tablet whose clock is a little fast must not ask before the server's midnight.
 */
const DAY_GRACE_MS = 2 * 60_000;
/** After this long without a touch or a key, the next one fetches again. */
const IDLE_MS = 10 * 60_000;

export interface CatchUpOptions<A> {
  /**
   * Whether the last good answer can still go out of date; once it can't, the query is left
   * alone. Give a function that keeps its identity between renders.
   */
  readonly while?: ((value: A) => boolean) | undefined;
  /**
   * For a screen that keeps what it has and says the server can't be reached: fetch as the
   * connection drops too, and when live updates find the server down or this browser signed
   * out, so it says so then rather than at the next touch.
   */
  readonly tellOffline?: boolean | undefined;
}

/**
 * Fetches a query again when the change feed can't know it should be, until the returned
 * function runs: 15 seconds after a failure (until one succeeds), when the plant's date
 * changes, when the tab is shown, when the browser comes online, and at the first touch or key
 * after ten idle minutes. A hidden tab asks nothing. Screens use `useCatchUp`
 * (`components/floor/live.ts`).
 */
export function keepCaughtUp<A, E>(
  registry: AtomRegistry.AtomRegistry,
  atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
  { while: canChange = () => true, tellOffline = false }: CatchUpOptions<A> = {},
): () => void {
  const plantDay = () => businessDate(new Date(Date.now() - DAY_GRACE_MS));
  const hidden = () => document.visibilityState === "hidden";
  let day = plantDay();
  let activeAt = Date.now();
  let failing = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const mayChange = { onNone: () => true, onSome: canChange };

  const planRetry = () => {
    clearTimeout(retry);
    retry = failing ? setTimeout(refetch, RETRY_MS) : undefined;
  };
  // While hidden a retry lapses; showing the tab fetches and plans the next.
  const refetch = () => {
    if (hidden() || !Option.match(AsyncResult.value(registry.get(atom)), mayChange)) return;
    day = plantDay();
    activeAt = Date.now();
    registry.refresh(atom);
    planRetry();
  };

  // An error the RPC declares (no such record) is an answer: only a change in the database
  // can alter it, and the change feed brings that.
  const unsubscribe = registry.subscribe(
    atom,
    (result) => {
      const failed = AsyncResult.isFailure(result) && saysNothing(result.cause);
      if (failed === failing) return;
      failing = failed;
      planRetry();
    },
    { immediate: true },
  );
  const dayCheck = setInterval(() => {
    if (!hidden() && plantDay() !== day) refetch();
  }, DAY_CHECK_MS);
  const onActivity = () => {
    const idleMs = Date.now() - activeAt;
    activeAt = Date.now();
    if (idleMs >= IDLE_MS) refetch();
  };

  // On the way down to the page, so a scan `lib/scans.ts` swallows still counts as a touch.
  const early = { capture: true, passive: true };
  document.addEventListener("visibilitychange", refetch);
  window.addEventListener("online", refetch);
  if (tellOffline) window.addEventListener("offline", refetch);
  const stopHearing = tellOffline ? onLiveTrouble(refetch) : undefined;
  window.addEventListener("pointerdown", onActivity, early);
  window.addEventListener("keydown", onActivity, early);
  return () => {
    unsubscribe();
    stopHearing?.();
    clearTimeout(retry);
    clearInterval(dayCheck);
    document.removeEventListener("visibilitychange", refetch);
    window.removeEventListener("online", refetch);
    window.removeEventListener("offline", refetch);
    window.removeEventListener("pointerdown", onActivity, early);
    window.removeEventListener("keydown", onActivity, early);
  };
}
