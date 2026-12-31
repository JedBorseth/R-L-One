import { RegistryContext } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import type * as Exit from "effect/Exit";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { useCallback, useContext } from "react";

/** The last save asked of each mutation; the next one waits for it. */
const last = new WeakMap<object, Promise<unknown>>();

/**
 * Runs a mutation after the saves already asked of it have ended, and answers with its own
 * result. A mutation atom runs one call at a time: a second press while the first is on its way
 * cancels the first and gives both the second's answer (`useAtomSet` in `@effect/atom-react`).
 * Use this where the same button is pressed for one record right after another.
 */
export const saveInTurn = <A, E, W>(
  registry: AtomRegistry.AtomRegistry,
  mutation: Atom.Writable<AsyncResult.AsyncResult<A, E>, W>,
  input: W,
): Promise<Exit.Exit<A, E>> => {
  const run = async () => {
    // Held here, not by the button: its menu may have closed before its turn comes.
    const release = registry.mount(mutation);
    try {
      registry.set(mutation, input);
      return await Effect.runPromiseExit(
        AtomRegistry.getResult(registry, mutation, { suspendOnWaiting: true }),
      );
    } finally {
      release();
    }
  };
  const mine = (last.get(mutation) ?? Promise.resolve()).then(run, run);
  last.set(mutation, mine);
  return mine;
};

/** `saveInTurn` for a component. */
export const useSaveInTurn = <A, E, W>(
  mutation: Atom.Writable<AsyncResult.AsyncResult<A, E>, W>,
) => {
  const registry = useContext(RegistryContext);
  return useCallback((input: W) => saveInTurn(registry, mutation, input), [registry, mutation]);
};
