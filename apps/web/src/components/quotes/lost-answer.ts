import type * as Exit from "effect/Exit";
import { describeExit } from "@/lib/errors";

/**
 * The save may have reached the server and only its answer been lost, so nobody is told it failed.
 * Pressing again gives the first press's answer (docs/saves-once.md).
 */
const LOST_ANSWER =
  "The connection dropped before RL One answered, so this may have gone through. Check the connection and press the button again: it won't make a second one.";

/** Why a convert or a rebuild did not finish, and whether that is only that no answer came. */
export function unfinishedSave(exit: Exit.Exit<unknown, unknown>): {
  readonly lost: boolean;
  readonly message: string;
} {
  const message = describeExit(exit, { RpcClientError: () => LOST_ANSWER }) ?? LOST_ANSWER;
  return { lost: message === LOST_ANSWER, message };
}
