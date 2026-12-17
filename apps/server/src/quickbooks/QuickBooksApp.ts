import type { QuickBooksEnvironment } from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";

/** The Intuit developer app RL One connects as (docs/quickbooks.md, "Keys"). */
export interface QuickBooksAppKeys {
  readonly clientId: string;
  readonly clientSecret: Redacted.Redacted<string>;
  /** Development keys reach only the sandbox company; production keys the real books. */
  readonly environment: QuickBooksEnvironment;
}

/**
 * The app's keys on this deploy, or null when they are not set (the browser tests, a
 * checkout without them). A reference, so everything runs without them: the worker provides
 * the keys it was deployed with, and QuickBooks says it isn't set up until then.
 */
export const QuickBooksApp = Context.Reference<{ readonly keys: QuickBooksAppKeys | null }>(
  "rl-one/quickbooks/QuickBooksApp",
  { defaultValue: () => ({ keys: null }) },
);

/**
 * Reads the keys from `QUICKBOOKS_CLIENT_ID`, `QUICKBOOKS_CLIENT_SECRET` and
 * `QUICKBOOKS_ENVIRONMENT` (`sandbox` unless it says `production`). Read in the backend's
 * init, so a deploy binds them to the worker (GitHub variables and secret in CI).
 */
export const quickBooksAppFromConfig = Effect.gen(function* () {
  const clientId = yield* Config.option(Config.String("QUICKBOOKS_CLIENT_ID"));
  const clientSecret = yield* Config.option(Config.Redacted("QUICKBOOKS_CLIENT_SECRET"));
  const environment = yield* Config.option(Config.String("QUICKBOOKS_ENVIRONMENT"));
  if (Option.isNone(clientId) || Option.isNone(clientSecret) || clientId.value.trim() === "") {
    return { keys: null };
  }
  const keys: QuickBooksAppKeys = {
    clientId: clientId.value.trim(),
    clientSecret: clientSecret.value,
    environment:
      Option.getOrUndefined(environment)?.trim() === "production" ? "production" : "sandbox",
  };
  return { keys };
}).pipe(Effect.orDie);
