import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Neon from "@alchemy.run/neon";
import * as Alchemy from "alchemy";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";

const MIGRATIONS = "./apps/server/migrations";

/** The Neon organization that owns the projects (not a secret). */
const NEON_ORG_ID = "org-lucky-mountain-97660665";

/**
 * Local Postgres from `docker compose up -d postgres`. `alchemy dev` points the
 * Hyperdrive binding straight at it; run `pnpm db:migrate` to apply migrations.
 */
const localOrigin = {
  scheme: "postgres",
  host: "localhost",
  port: 5432,
  database: "orderline",
  user: "orderline",
  password: Redacted.make("orderline"),
} as const;

/**
 * The Postgres database plus a Hyperdrive pool in front of it.
 *
 * - `alchemy deploy`: a Neon project + branch per stage. The branch applies
 *   `apps/server/migrations` before the workers go live.
 * - `alchemy dev`: no cloud database. Hyperdrive is emulated and connects to
 *   the local docker Postgres.
 */
export const Database = Effect.gen(function* () {
  // AlchemyContext only exists while planning (deploy/dev). Inside a running
  // worker it is absent: there the declaration below only has to yield a
  // `Hyperdrive` resource with the same logical id, so the binding resolves.
  // Its props are not used at runtime.
  const context = yield* Effect.serviceOption(Alchemy.AlchemyContext);
  const planningDeploy = Option.isSome(context) && !context.value.dev;

  if (!planningDeploy) {
    const hyperdrive = yield* Cloudflare.Hyperdrive.Connection("Hyperdrive", {
      // `origin` is unused while emulated; `dev` is what the worker connects to.
      origin: localOrigin,
      dev: { ...localOrigin, sslmode: "disable" },
    });
    return { hyperdrive, branchId: undefined };
  }

  const { stage } = yield* Alchemy.Stack;
  const project = stage.startsWith("pr-")
    ? yield* Neon.Project.ref("Database", { stage: "staging" })
    : yield* Neon.Project("Database", { region: "aws-us-east-2", orgId: NEON_ORG_ID });

  const branch = yield* Neon.Branch("Branch", { project, migrations: MIGRATIONS });

  const hyperdrive = yield* Cloudflare.Hyperdrive.Connection("Hyperdrive", {
    origin: branch.origin,
    // Writes must be visible immediately in an ERP; keep pooling, skip caching.
    caching: { disabled: true },
  });

  return { hyperdrive, branchId: branch.branchId };
});

/** The Hyperdrive connection the backend worker binds to. */
export const Hyperdrive = Database.pipe(Effect.map(({ hyperdrive }) => hyperdrive));
