import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";

/**
 * A sentence for a failed RPC: the tagged errors of the contract (`packages/domain`), the
 * sign-in middleware's `Unauthorized`, and transport errors.
 */
export function describeError(error: unknown): string {
  if (typeof error !== "object" || error === null || !("_tag" in error)) {
    return "Something went wrong. Try again, and tell IT if it keeps happening.";
  }
  const e = error as Record<string, unknown> & { _tag: string };
  switch (e._tag) {
    case "NotFound":
      return `${e.entity} ${e.key} was not found.`;
    case "CustomerNotFound":
      return `Customer ${e.code} was not found.`;
    case "CustomerCodeTaken":
      return `Customer code ${e.code} is already taken.`;
    case "AlreadyExists":
      return `${e.entity} ${e.key} already exists.`;
    case "UnknownReference":
      return `"${e.value}" is not a known ${String(e.field)}.`;
    case "InvalidState":
    case "ValidationFailed":
      return String(e.message);
    case "InsufficientStock":
      return `Not enough stock of ${e.partNo}: ${e.requested} requested, ${e.available} available.`;
    case "Unauthorized":
      return "Your session has ended. Sign in again.";
    case "RpcClientError":
      return "Couldn't reach the server. Check your connection and try again.";
    default:
      return `Something went wrong (${e._tag}).`;
  }
}

/** The message for a failed mutation exit (`useAtomSet(..., { mode: "promiseExit" })`). */
export function describeExit(exit: Exit.Exit<unknown, unknown>): string | null {
  if (Exit.isSuccess(exit)) return null;
  return describeError(Cause.squash(exit.cause));
}
