import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Neon from "@alchemy.run/neon";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Backend from "./apps/server/src/worker.ts";
import { Database } from "./infra/database.ts";

/**
 * The TanStack Start web app, deployed as a Worker + static assets. The
 * backend RPC worker is bound privately as `BACKEND`; the `/rpc` route
 * proxies the browser's AtomRpc calls to it.
 */
export class Website extends Cloudflare.Website.Vite<Website>()("Website", {
  rootDir: "apps/web",
  compatibility: { flags: ["enable_request_signal"] },
  env: { BACKEND: Backend },
}) {}

export type WebsiteEnv = Cloudflare.InferEnv<typeof Website>;

export default Alchemy.Stack(
  // The app is RL One, but the stack keeps its original id: Alchemy names and tracks the
  // deployed resources by it, and changing it would orphan the live staging stack.
  "Orderline",
  {
    providers: Layer.mergeAll(Cloudflare.providers(), Neon.providers()),
    state: Alchemy.localState(),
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
