import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Neon from "@alchemy.run/neon";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import { devDatabaseUrl } from "./dev-database.ts";
import { resourceName } from "./names.ts";

const MIGRATIONS = "./apps/server/migrations";

/**
 * Where the Neon projects live: Ohio, a long way from the plant. docs/performance.md has what
 * that costs each click and the plan to move west.
 */
const NEON_REGION = "aws-us-east-2";

/**
 * Run a Worker in the cloud region next to the database instead of at the
 * Cloudflare location nearest the visitor. A request that runs several
 * queries one after another then pays the long trip once (visitor to Worker)
 * rather than once per query (Worker to Hyperdrive and Neon). Cloudflare
 * writes the region `provider:region`.
 */
export const DatabasePlacement = { region: "aws:us-east-2" } as const;

/**
 * The Postgres major version, everywhere: keep `docker-compose.yml`, `tools/db-up.sh` and
 * the CI service containers on the same one. Neon cannot upgrade a project in place, so
 * changing this makes a new, empty project; see docs/ci.md, "Changing the Postgres version".
 */
const PG_VERSION = 18;

/** How far back production can be rewound: 7 days, the most Neon's Launch plan allows. */
const PROD_HISTORY_SECONDS = 7 * 24 * 60 * 60;

/** The Neon organization that owns the projects (not a secret). */
const NEON_ORG_ID = "org-lucky-mountain-97660665";

/**
 * Local Postgres for `alchemy dev`: DATABASE_URL, or this checkout's own database
 * on the shared dev server (`pnpm db:up`, then `pnpm db:migrate` creates and
 * migrates it). Only called while planning, where Node's `process` exists.
 */
const localOrigin = () => {
  const url = new URL(process.env.DATABASE_URL ?? devDatabaseUrl(process.cwd()));
  return {
    scheme: "postgres",
    host: url.hostname,
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: Redacted.make(decodeURIComponent(url.password)),
  } as const;
};

/** Stands in for `localOrigin` inside a running worker, where the props are unused. */
const unusedOrigin = {
  scheme: "postgres",
  host: "localhost",
  port: 5432,
  database: "rlone",
  user: "rlone",
  password: Redacted.make("rlone"),
} as const;

/**
 * The Postgres database plus a Hyperdrive pool in front of it.
 *
 * - `alchemy deploy`: a Neon project + branch per stage. The branch applies
 *   `apps/server/migrations` before the workers go live.
 * - `alchemy dev`: no cloud database. Hyperdrive is emulated and connects to
 *   this checkout's database on the shared local Postgres.
 */
export const Database = Effect.gen(function* () {
  // AlchemyContext only exists while planning (deploy/dev). Inside a running
  // worker it is absent: there the declaration below only has to yield a
  // `Hyperdrive` resource with the same logical id, so the binding resolves.
  // Its props are not used at runtime.
  const context = yield* Effect.serviceOption(Alchemy.AlchemyContext);
  const planningDeploy = Option.isSome(context) && !context.value.dev;

  if (!planningDeploy) {
    const origin = Option.isSome(context) ? localOrigin() : unusedOrigin;
    const hyperdrive = yield* Cloudflare.Hyperdrive.Connection("Hyperdrive", {
      // `origin` is unused while emulated; `dev` is what the worker connects to.
      origin,
      dev: { ...origin, sslmode: "disable" },
    });
    return { hyperdrive, branchId: undefined };
  }

  const { stage } = yield* Alchemy.Stack;
  const preview = stage.startsWith("pr-");
  const prod = stage === "prod";
  // Retained, the branch as well as the project: when a change here replaces either, the
  // old one and its data stay in Neon until someone deletes them by hand. The name matters
  // too. Alchemy deletes a project before replacing it when both have the same name, so a
  // new Postgres version needs a new name here (the Postgres 17 projects were `rl-one`
  // and `rl-one-staging`).
  const project = preview
    ? yield* Neon.Project.ref("Database", { stage: "staging" })
    : yield* Neon.Project("Database", {
        name: yield* resourceName("db"),
        region: NEON_REGION,
        orgId: NEON_ORG_ID,
        pgVersion: PG_VERSION,
        ...(prod ? { historyRetentionSeconds: PROD_HISTORY_SECONDS } : {}),
      }).pipe(Alchemy.RemovalPolicy.retain());

  // Neon takes scheduled snapshots only of a top-level branch, and the one way to create a
  // second top-level branch is "schema-only" (from the project's empty default branch, so it
  // starts empty and the migrations fill it). Changing `initSource` on a live stage replaces
  // its branch with an EMPTY one: copy the data across (docs/ci.md, "Backups").
  const branch = yield* Neon.Branch("Branch", {
    project,
    migrations: MIGRATIONS,
    // Protected: Neon refuses to delete or reset production, and a branch made from it gets
    // passwords of its own instead of production's.
    ...(prod ? { initSource: "schema-only" as const, protected: true } : {}),
    // A ceiling on the bill: Neon's own default on a paid plan is 8.
    endpoints: [
      { type: "read_write", autoscalingLimitMinCu: 0.25, autoscalingLimitMaxCu: prod ? 2 : 1 },
    ],
  }).pipe(Alchemy.RemovalPolicy.retain(!preview));

  const hyperdrive = yield* Cloudflare.Hyperdrive.Connection("Hyperdrive", {
    name: yield* resourceName(),
    origin: branch.origin,
    // Writes must be visible immediately in an ERP; keep pooling, skip caching.
    caching: { disabled: true },
  });

  return { hyperdrive, branchId: branch.branchId };
});

/** The Hyperdrive connection the backend worker binds to. */
export const Hyperdrive = Database.pipe(Effect.map(({ hyperdrive }) => hyperdrive));
