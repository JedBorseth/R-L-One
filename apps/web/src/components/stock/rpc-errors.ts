import type * as Cause from "effect/Cause";
import { describeCause, EntityName, type ErrorOverrides } from "@/lib/errors";

/** How Stock and Despatch word a refusal: what it is about, then why. */
export const stockErrors: ErrorOverrides = {
  InvalidState: (e) => `${EntityName(e.entity)} ${e.key}: ${e.message}`,
  NotFound: (e) => `${EntityName(e.entity)} ${e.key} no longer exists. Refresh and try again.`,
};

/** A sentence a person can act on, from a failed Stock or Despatch mutation's cause. */
export const mutationErrorMessage = (cause: Cause.Cause<unknown>): string =>
  describeCause(cause, stockErrors);
