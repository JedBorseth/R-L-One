import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";

/**
 * The deployed name of a resource: `rl-one[-part]` on production and
 * `rl-one[-part]-<stage>` elsewhere, e.g. the staging website is
 * `rl-one-staging.<account>.workers.dev` (its domain is in `infra/domains.ts`).
 *
 * Set explicitly so names follow the app, not the Alchemy stack id (still
 * `Orderline`, see alchemy.run.ts), and carry no random suffix.
 */
export const resourceName = (part?: string) =>
  Effect.gen(function* () {
    const stage = yield* Alchemy.Stage;
    return nameFor(stage, part);
  });

const nameFor = (stage: string, part?: string) =>
  ["rl-one", part, stage === "prod" ? undefined : stage].filter(Boolean).join("-");

/**
 * {@link resourceName} for props that must be plain values when the module
 * loads, like the backend `RpcWorker`'s: Alchemy drops Effect-valued Worker
 * names. Reads ALCHEMY_STAGE, which `.github/scripts/deploy.sh` and `e2e.sh` set
 * (and the Alchemy CLI also reads). Without it (e.g. `pnpm dev`) the name is left
 * to Alchemy.
 */
export const staticResourceName = (part?: string): { readonly name?: string } => {
  const stage = globalThis.process?.env?.ALCHEMY_STAGE;
  return stage ? { name: nameFor(stage, part) } : {};
};
