import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";

/** The rows of a list, such as a box's choices: none until they come, or for one not asked for. */
export const useListed = <T, E>(
  atom: Atom.Atom<AsyncResult.AsyncResult<ReadonlyArray<T> | null, E>>,
): ReadonlyArray<T> => AsyncResult.getOrElse(useAtomValue(atom), () => null) ?? [];
