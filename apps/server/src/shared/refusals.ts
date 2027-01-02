import {
  CurrentUser,
  Forbidden,
  InvalidState,
  NotFound,
  type Permission,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";

type Key = string | number | null | undefined;

/** The contract's refusals, to `yield*`: `return yield* notFound("Customer", code)`. */
export const notFound = (entity: string, key: Key) => new NotFound({ entity, key: String(key) });
export const invalidState = (entity: string, key: Key, message: string) =>
  new InvalidState({ entity, key: String(key), message });
export const invalid = (message: string) => new ValidationFailed({ message });

/** Refuses a caller without `permission`. */
export const needs = (permission: Permission) =>
  CurrentUser.use((user) =>
    user.can(permission) ? Effect.void : Effect.fail(new Forbidden({ permission })),
  );
