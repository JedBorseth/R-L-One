import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

/** One thing a member of staff did, for usage analytics (docs/analytics.md). */
export interface UsageEvent {
  /** The staff user id: the same person the browser identifies. */
  readonly distinctId: string;
  readonly event: string;
  readonly properties: Readonly<Record<string, unknown>>;
}

export interface AnalyticsService {
  readonly capture: (event: UsageEvent) => Effect.Effect<void>;
}

/**
 * Where usage events go. A reference that records nothing by default (tests, `alchemy dev`,
 * staging): the backend worker provides PostHog where it was deployed with a key, which is
 * production alone.
 */
export const Analytics = Context.Reference<AnalyticsService>("rl-one/shared/Analytics", {
  defaultValue: () => ({ capture: () => Effect.void }),
});

/** PostHog's US cloud capture endpoint, where the project lives. */
const CAPTURE_URL = "https://us.i.posthog.com/i/v0/e/";

/**
 * Sends each event to PostHog with project `key`. Never fails: an event that can't be sent is
 * logged and dropped, as analytics must never get in the way of the work.
 */
export const postHogAnalytics = (key: string): AnalyticsService => ({
  capture: ({ distinctId, event, properties }) =>
    Effect.tryPromise(() =>
      fetch(CAPTURE_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          api_key: key,
          event,
          distinct_id: distinctId,
          properties: { ...properties, $lib: "rl-one-backend" },
          timestamp: new Date().toISOString(),
        }),
      }),
    ).pipe(
      Effect.flatMap((response) =>
        response.ok
          ? Effect.void
          : Effect.logWarning(`PostHog refused a usage event: HTTP ${response.status}`),
      ),
      Effect.catchCause((cause) => Effect.logWarning("Usage event not sent", cause)),
    ),
});

/**
 * Reads `POSTHOG_KEY`. Read in the backend's init, so a deploy binds it to the worker; only the
 * production deploy sets it.
 */
export const analyticsFromConfig = Effect.gen(function* () {
  const key = Option.getOrUndefined(yield* Config.option(Config.String("POSTHOG_KEY")))?.trim();
  return key ? postHogAnalytics(key) : null;
}).pipe(Effect.orDie);
