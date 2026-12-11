import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Neon from "@alchemy.run/neon";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Backend from "./apps/server/src/worker.ts";
import { AuthEnv } from "./infra/auth.ts";
import { Database, Hyperdrive } from "./infra/database.ts";
import { resourceName } from "./infra/names.ts";

/**
 * The TanStack Start web app, deployed as a Worker + static assets. The
 * backend RPC worker is bound privately as `BACKEND`; the `/rpc` route
 * proxies the browser's AtomRpc calls to it.
 *
 * The website also runs Better Auth (`/api/auth/*`), so it binds the same
 * Hyperdrive connection for the `auth_*` tables, and its auth settings
 * (`infra/auth.ts`).
 */
export class Website extends Cloudflare.Website.Vite<Website>()(
  "Website",
  Effect.gen(function* () {
    return {
      name: yield* resourceName(),
      rootDir: "apps/web",
      compatibility: { flags: ["enable_request_signal"] },
      env: {
        BACKEND: Backend,
        HYPERDRIVE: yield* Hyperdrive,
        BETTER_AUTH_URL: Cloudflare.Workers.URL,
        ...(yield* AuthEnv),
      },
    };
  }),
) {}

/**
 * Deploys keep their state in the Cloudflare account (the shared
 * `alchemy-state-store` Worker), so CI and every machine see the same record.
 * `pnpm dev` and `pnpm e2e` set ALCHEMY_STATE=local: local development needs no
 * cloud credentials.
 */
const state =
  process.env.ALCHEMY_STATE === "local"
    ? Alchemy.localState()
    : Cloudflare.state({ accountId: "848af5794bf59b84498b8ff067b81388" });

export type WebsiteEnv = Cloudflare.InferEnv<typeof Website>;

export default Alchemy.Stack(
  // The app is RL One, but the stack keeps its original id: Alchemy tracks the deployed
  // resources under it, and changing it would orphan the live staging stack. Deployed
  // names come from `infra/names.ts` (`rl-one-…`), so this id appears nowhere users see.
  "Orderline",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Neon.providers()),
    state,
  },
  Effect.gen(function* () {
    const { hyperdrive, branchId } = yield* Database;
    const website = yield* Website;
    return {
      websiteUrl: website.url.as<string>(),
      hyperdriveId: hyperdrive.hyperdriveId,
      branchId,
    };
  }),
);
