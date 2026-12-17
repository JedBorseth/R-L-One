import { resolve } from "node:path";
import pg from "pg";
import { devDatabaseUrl } from "../../../infra/dev-database.ts";

/**
 * Seeding with SQL, for data no RPC writes (rows a one-off importer loads). Only against the
 * local stack (`pnpm e2e`, CI), whose database this machine can reach: the database the stack
 * uses, DATABASE_URL or this checkout's own (infra/database.ts). A test that seeds this way
 * skips itself against a deployed site:
 *
 * ```ts
 * test.skip(!canSeedSql, "seeds with SQL: local stack only");
 * ```
 */
export const canSeedSql = /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.BASE_URL ?? "");

const repoRoot = resolve(import.meta.dirname, "../../..");

/** Runs one statement against the stack's database and returns its rows. */
export async function sql<Row extends object = Record<string, unknown>>(
  text: string,
  values: ReadonlyArray<unknown> = [],
): Promise<Array<Row>> {
  const client = new pg.Client({
    connectionString: process.env.DATABASE_URL ?? devDatabaseUrl(repoRoot),
  });
  await client.connect();
  try {
    return (await client.query(text, [...values])).rows as Array<Row>;
  } finally {
    await client.end();
  }
}
