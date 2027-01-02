import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRef } from "react";

/**
 * The plan and the drawer are two lists loaded apart, and a step moves from one to the other as it
 * is planned. With the new drawer and the old plan it is in neither, and its card, with any menu
 * open on it, would leave the board until the plan came in too.
 */

type Loaded = AsyncResult.AsyncResult<unknown, unknown>;
type Pair<P extends Loaded, D extends Loaded> = readonly [plan: P, drawer: D];

const changed = (was: Loaded, now: Loaded) =>
  AsyncResult.isSuccess(was) && AsyncResult.isSuccess(now) && was.value !== now.value;

/** `shown` until both of the pair are new, or the one that isn't has nothing more coming. */
export const together = <P extends Loaded, D extends Loaded>(
  shown: Pair<P, D>,
  now: Pair<P, D>,
): Pair<P, D> => {
  const halfIn = changed(shown[0], now[0]) !== changed(shown[1], now[1]);
  return halfIn && now.every(AsyncResult.isSuccess) && now.some((r) => r.waiting) ? shown : now;
};

/** Both lists as one board shows them. `query` says which days: other days are never held back. */
export const useTogether = <P extends Loaded, D extends Loaded>(
  query: string,
  plan: P,
  drawer: D,
): Pair<P, D> => {
  const held = useRef<{ readonly query: string; readonly pair: Pair<P, D> } | null>(null);
  const now: Pair<P, D> = [plan, drawer];
  const pair = held.current?.query === query ? together(held.current.pair, now) : now;
  held.current = { query, pair };
  return pair;
};
