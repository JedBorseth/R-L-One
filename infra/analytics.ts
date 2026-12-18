import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/**
 * The PostHog project key the website sends usage to (docs/analytics.md), read when Alchemy
 * plans a deploy. Only the production deploy sets it (the `POSTHOG_KEY` GitHub variable, passed
 * by the Deploy workflow for prod alone), so staging, `alchemy dev` and the browser tests record
 * nothing. The key is a public project key, meant for browsers, not a secret.
 */
export const AnalyticsEnv = Effect.gen(function* () {
  const key = Option.getOrUndefined(yield* Config.option(Config.String("POSTHOG_KEY")))?.trim();
  return (key ? { POSTHOG_KEY: key } : {}) as { readonly POSTHOG_KEY?: string };
}).pipe(Effect.orDie);
