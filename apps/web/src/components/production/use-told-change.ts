import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import type * as Atom from "effect/reactivity/Atom";
import { toast } from "sonner";
import { describeFailure } from "./status";

interface Call<Payload> {
  readonly payload: Payload;
  readonly reactivityKeys: ReadonlyArray<unknown>;
}

/** A change made at a press, with no form to show a refusal in: a toast says `done`, or `failed` and why. */
export function useToldChange<Payload, A, E>(
  atom: Atom.AtomResultFn<Call<Payload>, A, E>,
  keys: ReadonlyArray<unknown>,
  failed: string,
) {
  const set = useAtomSet(atom, { mode: "promiseExit" }) as (
    call: Call<Payload>,
  ) => Promise<Exit.Exit<A, E>>;
  return async (payload: Payload, done: string) => {
    const exit = await set({ payload, reactivityKeys: keys });
    if (Exit.isSuccess(exit)) toast.success(done);
    else toast.error(failed, { description: describeFailure(exit) });
  };
}
