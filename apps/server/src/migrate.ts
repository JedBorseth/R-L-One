/**
 * Apply `apps/server/migrations` to the local database: DATABASE_URL, or this
 * checkout's own database on the shared dev server (created if missing).
 *
 * Uses Alchemy's migration runner and bookkeeping table, so local databases
 * and the Neon branches that `alchemy deploy` migrates share one history.
 */

import * as NodePath from "node:path";
import {
  ALCHEMY_DEFAULT_TABLE,
  applyMigrations,
  withPgExecutor,
} from "@alchemy.run/sql/Migrations";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { PgClient } from "@effect/sql-pg";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { DEV_SERVER_URL, devDatabaseName, devDatabaseUrl } from "../../../infra/dev-database.ts";

// The runner refuses a database whose history differs from the files (after a rebase or a
// renamed migration). Say what to do about it, since the refusal itself does not.
process.on("exit", (code) => {
  if (code !== 0 && !process.env.DATABASE_URL)
    console.error(
      "\nIf this checkout's database holds a history the migration files no longer match (after a\n" +
        "rebase, or a renamed or restamped migration), rebuild it with `pnpm db:reset`. That drops and\n" +
        "re-creates only this checkout's own database. Do not drop databases by hand, do not run\n" +
        "`pnpm db:down`, and do not start another Postgres: the server is shared.",
    );
});

const dir = NodePath.resolve(import.meta.dirname, "../migrations");
const repoRoot = NodePath.resolve(import.meta.dirname, "../../..");

/** Create this checkout's database on the shared dev server if it does not exist. */
const ensureDevDatabase = Effect.fn("migrate.ensureDevDatabase")(function* (name: string) {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql`SELECT 1 FROM pg_database WHERE datname = ${name}`;
  if (rows.length === 0) {
    yield* sql`CREATE DATABASE ${sql(name)}`;
    yield* Effect.log(`Created database ${name}`);
  }
});

const program = Effect.gen(function* () {
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  const url = Option.isSome(configured)
    ? Redacted.value(configured.value)
    : devDatabaseUrl(repoRoot);
  if (Option.isNone(configured)) {
    yield* ensureDevDatabase(devDatabaseName(repoRoot)).pipe(
      Effect.provide(PgClient.layer({ url: Redacted.make(DEV_SERVER_URL) })),
    );
  }
  yield* withPgExecutor({ connectionString: url }, (executor) =>
    applyMigrations({ resolved: { dir, table: ALCHEMY_DEFAULT_TABLE }, executor }),
  );
  yield* Effect.log(`Migrations in ${dir} are applied to ${new URL(url).pathname.slice(1)}`);
});

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
