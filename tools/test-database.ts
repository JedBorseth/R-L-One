/**
 * The database a local `vitest` run uses: a new, empty copy for every run.
 *
 * Tests never clean up (every fixture gets a fresh `ZZ` code), so a database they share from
 * run to run only grows, and tests that read a whole list slow down until they pass the
 * five-second limit: after ten runs on one database, 120 of the server's tests timed out.
 * A run on its own copy starts as empty as CI does, and leaves the checkout's own database
 * (the one `pnpm dev` and `pnpm db:seed` use) alone.
 *
 * With DATABASE_URL set (CI, or to look at what a test left behind) the run uses that database
 * and nothing here applies.
 *
 * Pure string code: `test-database-setup.ts` does the work, in Vitest's main process.
 */
import * as NodePath from "node:path";
import { devDatabaseName } from "../infra/dev-database.ts";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");

/** The name of a test run's database, whichever checkout made it. Group 1 is when, in base 36. */
export const TEST_RUN_DATABASE = /^rlone_[a-z0-9_]+_testrun_([0-9a-z]{8})_[0-9a-z]{4}$/;

/** `rlone_<checkout dir>_testrun_<when>_<random>`, within Postgres's 63 characters. */
const testRunName = (): string => {
  const when = Date.now().toString(36).padStart(8, "0");
  const random = Math.random().toString(36).slice(2, 6).padEnd(4, "0");
  return `${devDatabaseName(repoRoot).slice(0, 40)}_testrun_${when}_${random}`;
};

/** What a package's Vitest config needs under `test` to run on its own database. */
export const testDatabase = (): { env: { DATABASE_URL: string }; globalSetup: Array<string> } => {
  const given = process.env.DATABASE_URL;
  if (given) return { env: { DATABASE_URL: given }, globalSetup: [] };
  return {
    env: { DATABASE_URL: `postgres://rlone:rlone@localhost:5432/${testRunName()}` },
    globalSetup: [NodePath.join(import.meta.dirname, "test-database-setup.ts")],
  };
};
