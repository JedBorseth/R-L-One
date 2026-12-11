/**
 * Apply `apps/server/migrations` to the local database (DATABASE_URL).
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
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

const dir = NodePath.resolve(import.meta.dirname, "../migrations");

const program = Effect.gen(function* () {
  const url = yield* Config.Redacted("DATABASE_URL");
  yield* withPgExecutor({ connectionString: Redacted.value(url) }, (executor) =>
    applyMigrations({ resolved: { dir, table: ALCHEMY_DEFAULT_TABLE }, executor }),
  );
  yield* Effect.log(`Migrations in ${dir} are applied`);
});

program.pipe(Effect.provide(NodeServices.layer), NodeRuntime.runMain);
