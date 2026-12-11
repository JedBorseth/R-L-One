import { CurrentUser } from "@rl-one/domain";
import * as Effect from "effect/Effect";

/**
 * The signed-in member of staff, for `created_by` columns (their `auth_user` id). Handlers
 * run inside the `Authentication` middleware, which provides `CurrentUser`.
 */
export const actorId: Effect.Effect<string, never, CurrentUser> = Effect.gen(function* () {
  return (yield* CurrentUser).id;
});

/** The signed-in member of staff's work email, lower case (CRM assignees). */
export const actorEmail: Effect.Effect<string, never, CurrentUser> = Effect.gen(function* () {
  return (yield* CurrentUser).email.trim().toLowerCase();
});
