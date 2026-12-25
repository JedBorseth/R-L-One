/**
 * Apply `apps/server/migrations` to the local database: DATABASE_URL, or this
 * checkout's own database on the shared dev server (created if missing).
 *
 * `--reset` (`pnpm db:reset`) first drops this checkout's database, so it starts again
 * empty. It never touches a database named by DATABASE_URL.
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

/** Drop this checkout's database, closing whatever is still connected to it. */
const dropDevDatabase = Effect.fn("migrate.dropDevDatabase")(function* (name: string) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`DROP DATABASE IF EXISTS ${sql(name)} WITH (FORCE)`;
  yield* Effect.log(`Dropped database ${name}`);
});

/** What the runner fails with when the database's history and the migration files disagree. */
const HISTORY_ERRORS: ReadonlyArray<string> = [
  "MigrationHistoryConflictError",
  "NonLinearMigrationHistoryError",
  "RewrittenMigrationHistoryError",
];

const program = Effect.gen(function* () {
  const reset = process.argv.includes("--reset");
  const configured = yield* Config.option(Config.Redacted("DATABASE_URL"));
  const url = Option.isSome(configured)
    ? Redacted.value(configured.value)
    : devDatabaseUrl(repoRoot);
  if (reset && Option.isSome(configured)) {
    return yield* Effect.die(
      "pnpm db:reset only drops this checkout's own database on the shared dev server, and DATABASE_URL is set. Unset it to reset that one.",
    );
  }
  if (Option.isNone(configured)) {
    const name = devDatabaseName(repoRoot);
    yield* (reset ? dropDevDatabase(name) : Effect.void).pipe(
      Effect.andThen(ensureDevDatabase(name)),
      Effect.provide(PgClient.layer({ url: Redacted.make(DEV_SERVER_URL) })),
    );
  }
  yield* withPgExecutor({ connectionString: url }, (executor) =>
    applyMigrations({ resolved: { dir, table: ALCHEMY_DEFAULT_TABLE }, executor }),
  ).pipe(
    // A rebase or a switch of branch leaves this checkout's database with migrations the
    // files no longer match. Its data is only test and demo records: say how to start again.
    Effect.tapError((error: unknown) =>
      Option.isNone(configured) &&
      typeof error === "object" &&
      error !== null &&
      "_tag" in error &&
      HISTORY_ERRORS.includes(String(error._tag))
        ? Effect.logError(
            `${devDatabaseName(repoRoot)} was migrated by other migration files than this branch has. \`pnpm db:reset\` drops it and migrates a new, empty one.`,
          )
        : Effect.void,
    ),
  );
  yield* Effect.log(`Migrations in ${dir} are applied to ${new URL(url).pathname.slice(1)}`);
});

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
