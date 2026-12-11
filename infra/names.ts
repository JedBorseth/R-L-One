import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

/**
 * The deployed name of a resource: `rl-one[-part]` on production and
 * `rl-one[-part]-<stage>` elsewhere, e.g. the staging website is
 * `rl-one-staging.<account>.workers.dev`.
 *
 * Set explicitly so names follow the app, not the Alchemy stack id (still
 * `Orderline`, see alchemy.run.ts), and carry no random suffix.
 */
export const resourceName = (part?: string) =>
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return ["rl-one", part, stage === "prod" ? undefined : stage].filter(Boolean).join("-");
  });
