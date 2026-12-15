import type * as Cause from "effect/Cause";
import { describeCause, EntityName } from "@/lib/errors";

/** A sentence a person can act on, from a failed Stock or Despatch mutation's cause. */
export const mutationErrorMessage = (cause: Cause.Cause<unknown>): string =>
  describeCause(cause, {
    InvalidState: (e) => `${EntityName(e.entity)} ${e.key}: ${e.message}`,
    NotFound: (e) => `${EntityName(e.entity)} ${e.key} no longer exists. Refresh and try again.`,
  });
