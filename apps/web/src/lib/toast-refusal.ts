import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import type * as Atom from "effect/reactivity/Atom";
import { toast } from "sonner";
import { describeExit } from "@/lib/errors";

/** `useSave`'s `say` for a save whose refusal is a toast. */
export const toastRefusal = (exit: Exit.Exit<unknown, unknown>) => {
  toast.error(describeExit(exit));
  return null;
};

/** `toastRefusal` under a `title` that says what wasn't done. */
export const inToast =
  (title: string, options?: { readonly duration: number }) =>
  (exit: Exit.Exit<unknown, unknown>): null => {
    toast.error(title, { description: describeExit(exit), ...options });
    return null;
  };

interface Call<Payload> {
  readonly payload: Payload;
  readonly reactivityKeys?: ReadonlyArray<unknown> | undefined;
}

/** `useSave` for a button with nothing to show meanwhile: a refusal is a toast, and nothing is drawn again. */
export function useToldSave<Payload, A, E>(
  atom: Atom.AtomResultFn<Call<Payload>, A, E>,
  keys: ReadonlyArray<unknown>,
) {
  const set = useAtomSet(atom, { mode: "promiseExit" }) as (
    call: Call<Payload>,
  ) => Promise<Exit.Exit<A, E>>;
  return async (payload: Payload) => {
    const exit = await set({ payload, reactivityKeys: keys });
    if (Exit.isSuccess(exit)) return { value: exit.value };
    toastRefusal(exit);
  };
}
