import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";

const entityNames: Record<string, string> = {
  WorksOrder: "job",
  JobOperation: "job step",
  SalesOrder: "order",
  SalesOrderLine: "order line",
  Despatch: "despatch note",
  CrmTask: "CRM task",
  SpecSample: "sample",
  ProductionBooking: "booking",
  ProductionTimer: "timer",
  ReferenceCode: "code",
  NumberSequence: "document number series",
  Material: "board grade",
};

/** A record type the server names in an error ("WorksOrder"), as staff call it ("job"). */
export function entityName(entity: unknown): string {
  const raw = String(entity ?? "record");
  return (
    entityNames[raw] ??
    raw
      .replace(/_/g, " ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
  );
}

/** `entityName` at the start of a sentence. */
export const EntityName = (entity: unknown): string => {
  const name = entityName(entity);
  return name.charAt(0).toUpperCase() + name.slice(1);
};

/**
 * A sentence for a failed RPC: the tagged errors of the contract (`packages/domain`), the
 * sign-in middleware's `Unauthorized` and `Forbidden`, and transport errors.
 */
export function describeError(error: unknown): string {
  if (typeof error !== "object" || error === null || !("_tag" in error)) {
    return "Something went wrong. Try again, and tell IT if it keeps happening.";
  }
  const e = error as Record<string, unknown> & { _tag: string };
  switch (e._tag) {
    case "NotFound":
      return `${EntityName(e.entity)} ${e.key} was not found.`;
    case "CustomerNotFound":
      return `Customer ${e.code} was not found.`;
    case "CustomerCodeTaken":
      return `Customer code ${e.code} is already taken.`;
    case "AlreadyExists":
      return `${EntityName(e.entity)} ${e.key} already exists.`;
    case "UnknownReference":
      return `"${e.value}" is not a known ${String(e.field)}.`;
    case "InvalidState":
    case "ValidationFailed":
      return String(e.message);
    case "OrderLineRefused":
      return `Line ${e.line}: ${e.message}`;
    case "BelowMinimumOrderValue":
      return "The line is below the minimum order value. Accept that to enter it anyway.";
    case "InsufficientStock":
      return `Not enough stock of ${e.partNo}: ${e.requested} requested, ${e.available} available.`;
    case "Unauthorized":
      return "Your session has ended. Sign in again.";
    case "Forbidden":
      return "Your roles don't allow this. Ask an admin if you need it.";
    case "RpcClientError":
      return "Couldn't reach the server. Check your connection and try again.";
    default:
      return "Something went wrong. Try again, and tell IT if it keeps happening.";
  }
}

/** The message for a failed mutation exit (`useAtomSet(..., { mode: "promiseExit" })`). */
export function describeExit(exit: Exit.Exit<unknown, unknown>): string | null {
  if (Exit.isSuccess(exit)) return null;
  return describeError(Cause.squash(exit.cause));
}
