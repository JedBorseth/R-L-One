import { InvalidState, NotFound, ValidationFailed } from "@rl-one/domain";

type Key = string | number | null | undefined;

/** The contract's refusals, to `yield*`: `return yield* notFound("Customer", code)`. */
export const notFound = (entity: string, key: Key) => new NotFound({ entity, key: String(key) });
export const invalidState = (entity: string, key: Key, message: string) =>
  new InvalidState({ entity, key: String(key), message });
export const invalid = (message: string) => new ValidationFailed({ message });
