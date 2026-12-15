import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

const optional = <A>(config: Config.Config<A>) =>
  Config.option(config).pipe(Effect.map(Option.getOrUndefined));

/**
 * Neon Realtime for the website's live updates (docs/live-updates.md), read when Alchemy plans
 * a deploy. `.github/scripts/deploy.sh` looks all three up in Neon, so nobody stores the
 * secret. Without them (`alchemy dev`, CI, a stage where Realtime is off) browsers ask the
 * website every few seconds instead.
 */
export const RealtimeEnv = Effect.gen(function* () {
  const url = yield* optional(Config.String("NEON_REALTIME_URL"));
  const secret = yield* optional(Config.Redacted("NEON_REALTIME_SECRET"));
  const db = yield* optional(Config.String("NEON_REALTIME_DB"));
  const on = url !== undefined && secret !== undefined && db !== undefined;
  return (
    on ? { NEON_REALTIME_URL: url, NEON_REALTIME_SECRET: secret, NEON_REALTIME_DB: db } : {}
  ) as {
    readonly NEON_REALTIME_URL?: typeof url & string;
    readonly NEON_REALTIME_SECRET?: typeof secret & object;
    readonly NEON_REALTIME_DB?: typeof db & string;
  };
}).pipe(Effect.orDie);
