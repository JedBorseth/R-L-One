import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";

/** Stands in for a query the user may not call: it never reaches the server. */
const notAllowedAtom: Atom.Atom<AsyncResult.AsyncResult<null, never>> = Atom.make(
  AsyncResult.success(null),
);

/**
 * `query()` when the user may call its RPC (`allowed`, from `useAccess().canCall`), else an atom
 * that succeeds with `null`, so a screen leaves out the panel instead of showing `Forbidden`.
 */
export const queryIf = <A, E>(
  allowed: boolean,
  query: () => Atom.Atom<AsyncResult.AsyncResult<A, E>>,
): Atom.Atom<AsyncResult.AsyncResult<A | null, E>> => (allowed ? query() : notAllowedAtom);
