import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { PushRequest } from "./web-push.ts";

/**
 * What became of a push: the push service took it, the subscription is gone (the browser
 * unsubscribed or the app was removed: forget it), or it failed for now.
 */
export type PushOutcome = "delivered" | "gone" | "failed";

/** How long one push may take before it counts as failed. */
const TIMEOUT_MS = 8000;

/**
 * Hands pushes to the browsers' push services (docs/notifications.md). Where none is
 * provided (the backend worker) pushes go out with `fetch`; tests provide `memory`, which
 * keeps them in `sentPushes`.
 */
export class PushSender extends Context.Service<
  PushSender,
  { readonly send: (request: PushRequest) => Effect.Effect<PushOutcome> }
>()("rl-one/notifications/PushSender") {
  /** Sends over the network. Never fails: a refused or timed-out push is an outcome. */
  static readonly fetch: PushSender["Service"] = PushSender.of({
    send: (request) =>
      Effect.tryPromise(async (signal) => {
        const response = await fetch(request.url, {
          method: "POST",
          headers: request.headers,
          body: request.body,
          signal: AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]),
        });
        // Read the body so the connection is released.
        const text = await response.text().catch(() => "");
        if (response.ok) return "delivered" as const;
        if (response.status === 404 || response.status === 410) return "gone" as const;
        throw new Error(`Push service answered ${response.status}: ${text.slice(0, 200)}`);
      }).pipe(
        Effect.catch((error) =>
          Effect.logWarning("Push not delivered", error).pipe(Effect.as("failed" as const)),
        ),
        Effect.withSpan("PushSender.send"),
      ),
  });

  /**
   * Keeps pushes in `sentPushes` instead of sending them. An endpoint with `/gone/` in it
   * answers as unsubscribed, and one with `/fail/` as failing.
   */
  static readonly memory = Layer.succeed(
    PushSender,
    PushSender.of({
      send: (request) =>
        Effect.sync(() => {
          sentPushes.push(request);
          if (request.url.includes("/gone/")) return "gone";
          if (request.url.includes("/fail/")) return "failed";
          return "delivered";
        }),
    }),
  );
}

/** What `PushSender.memory` was given, in order. */
export const sentPushes: Array<PushRequest> = [];
