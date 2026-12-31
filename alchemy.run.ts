import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Neon from "@alchemy.run/neon";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import Backend from "./apps/server/src/worker.ts";
import { AnalyticsEnv } from "./infra/analytics.ts";
import { AuthEnv } from "./infra/auth.ts";
import { Database, DatabasePlacement, Hyperdrive } from "./infra/database.ts";
import { WebsiteDomain } from "./infra/domains.ts";
import { resourceName } from "./infra/names.ts";
import { RealtimeEnv } from "./infra/realtime.ts";

/**
 * Rules for the static assets (Cloudflare's `_headers` format). Vite puts a
 * content hash in every file name under `/assets/`, so a file there never
 * changes and browsers may keep it for a year without asking again. Pages
 * are rendered by the Worker, which these rules don't touch, so a deploy still
 * reaches everyone on their next page load.
 */
const ASSET_HEADERS = `/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;

/** What the website Worker is given however its code is built. */
const websiteProps = Effect.gen(function* () {
  const { stage } = yield* Alchemy.Stack;
  return {
    name: yield* resourceName(),
    compatibility: { flags: ["enable_request_signal" as const] },
    placement: DatabasePlacement,
    ...(yield* WebsiteDomain),
    env: {
      BACKEND: Backend,
      STAGE: stage,
      HYPERDRIVE: yield* Hyperdrive,
      BETTER_AUTH_URL: Cloudflare.Workers.URL,
      ...(yield* AuthEnv),
      ...(yield* RealtimeEnv),
      ...(yield* AnalyticsEnv),
    },
  };
});

/**
 * The TanStack Start web app, deployed as a Worker + static assets. The
 * backend RPC worker is bound privately as `BACKEND`; the `/rpc` route
 * proxies the browser's AtomRpc calls to it.
 *
 * The website also runs Better Auth (`/api/auth/*`), so it binds the same
 * Hyperdrive connection for the `auth_*` tables, and its auth settings
 * (`infra/auth.ts`).
 *
 * It runs next to the database, like the backend: every `/rpc` call and every
 * page it renders first looks up the session in Postgres, then calls the
 * backend, so at the edge each of those would cross the continent. Static
 * assets are served before the Worker runs, so they still come from the
 * nearest Cloudflare location.
 *
 * Production and staging are served at their own domains (`infra/domains.ts`).
 */
export class Website extends Cloudflare.Website.Vite<Website>()(
  "Website",
  Effect.gen(function* () {
    return {
      ...(yield* websiteProps),
      rootDir: "apps/web",
      // The Help panel is built from the user guide, so a change to a page alone deploys too.
      memo: {
        include: ["**/*", "../../skills/rl-one/help/**/*.md", "../../tools/skill.ts"],
        lockfile: true,
      },
      assets: { headers: ASSET_HEADERS },
    };
  }),
) {}

/**
 * The same website from a production build that is already on disk (`tools/vite.e2e.config.ts`),
 * for the browser tests: `.github/scripts/e2e.sh` builds it and sets E2E_BUILT_SITE. `alchemy dev` otherwise serves the app from Vite's dev server, one request
 * per source file, and every browser test starts with an empty cache, so each one downloaded the
 * whole app again: most of the suite's time (docs/ci.md). Never deployed.
 */
const BuiltWebsite = Cloudflare.Worker(
  "Website",
  Effect.gen(function* () {
    return {
      ...(yield* websiteProps),
      main: "apps/web/dist/server/server.js",
      bundle: false,
      assets: { directory: "apps/web/dist/client", headers: ASSET_HEADERS },
    };
  }),
);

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
    // Both get their HttpClient from the stack, not from each other, so building them side by
    // side is right.
    // @effect-diagnostics-next-line layerMergeAllWithDependencies:off
    providers: Layer.mergeAll(Cloudflare.providers(), Neon.providers()),
    state,
  },
  Effect.gen(function* () {
    const { hyperdrive, branchId } = yield* Database;
    const context = yield* Alchemy.AlchemyContext;
    const website = yield* context.dev && process.env.E2E_BUILT_SITE ? BuiltWebsite : Website;
    return {
      websiteUrl: website.url.as<string>(),
      hyperdriveId: hyperdrive.hyperdriveId,
      branchId,
    };
  }),
);
