import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import type * as Atom from "effect/reactivity/Atom";
import { useState } from "react";
import { toast } from "sonner";
import { describeExit, type ErrorOverrides } from "@/lib/errors";

/** What an RPC's mutation atom is called with (`RlOneClient.mutation`, `.lookup`). */
interface Call<Payload> {
  readonly payload: Payload;
  readonly reactivityKeys?: ReadonlyArray<unknown> | undefined;
}

/** A form's or button's save: how to run it, whether one is under way and why the last was refused. */
export interface Save<Payload, A> {
  /** Saves, and gives the answer wrapped, or undefined when it was refused (`error` says why). */
  readonly run: (payload: Payload) => Promise<{ readonly value: A } | undefined>;
  readonly busy: boolean;
  readonly error: string | null;
  /** Refuses before anything is sent: what the form itself finds wrong. Null clears it. */
  readonly refuse: (why: string | null) => void;
}

/** For `useSave`'s `say`, where there is no room for a `Refusal`: why not goes under `title` in a toast. */
export const inToast =
  (title: string, options?: { readonly duration: number }) =>
  (exit: Exit.Exit<unknown, unknown>): null => {
    toast.error(title, { description: describeExit(exit), ...options });
    return null;
  };

/**
 * The state every save needs, in one hook: `save.run(payload)` clears the last refusal, marks the
 * save busy and refetches the queries under `keys`. Show `save.error` in a `Refusal`.
 * `say` words some errors for this screen: overrides for `describeError`, or a function.
 */
export function useSave<Payload, A, E>(
  atom: Atom.AtomResultFn<Call<Payload>, A, E>,
  keys: ReadonlyArray<unknown>,
  say?: ErrorOverrides | ((exit: Exit.Exit<unknown, unknown>) => string | null),
): Save<Payload, A> {
  const set = useAtomSet(atom, { mode: "promiseExit" }) as (
    call: Call<Payload>,
  ) => Promise<Exit.Exit<A, E>>;
  const [busy, setBusy] = useState(false);
  const [error, refuse] = useState<string | null>(null);
  const run = async (payload: Payload) => {
    refuse(null);
    setBusy(true);
    const exit = await set({ payload, reactivityKeys: keys });
    setBusy(false);
    if (Exit.isSuccess(exit)) return { value: exit.value };
    refuse(typeof say === "function" ? say(exit) : describeExit(exit, say));
  };
  return { run, busy, error, refuse };
}
