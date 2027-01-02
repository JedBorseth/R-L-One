import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";

/** What a query answered, or null until it has (and when it was refused). */
export const useLoaded = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>): A | null =>
  AsyncResult.getOrElse(useAtomValue(atom), () => null);
