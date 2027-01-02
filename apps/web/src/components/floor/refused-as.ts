import * as Cause from "effect/Cause";
import type * as Exit from "effect/Exit";
import * as Predicate from "effect/Predicate";

/** The server answered with one of these refusals; a lost answer is none of them. */
export const refusedAs = (exit: Exit.Failure<unknown, unknown>, ...tags: ReadonlyArray<string>) => {
  const failure = Cause.squash(exit.cause);
  return tags.some((tag) => Predicate.isTagged(failure, tag));
};
