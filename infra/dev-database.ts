/**
 * Local development databases.
 *
 * Every checkout and worktree on a machine shares one Postgres server on
 * localhost:5432 (`pnpm db:up`), but each gets its own database, named after the
 * checkout's directory. A branch's migrations then never leak into another
 * branch's database: Alchemy's runner refuses a database that holds migrations
 * the local files don't have. `pnpm db:migrate` creates the database.
 *
 * Pure string code, so it is safe to import from code that also runs in a worker.
 */

/** The shared dev server, connected to its maintenance database. */
export const DEV_SERVER_URL = "postgres://rlone:rlone@localhost:5432/postgres";

/** `rlone_<checkout dir>`, e.g. `rlone_t3_ba14393b_34d6760add16a61c`. */
export const devDatabaseName = (repoRoot: string): string => {
  const dir =
    repoRoot
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .pop() ?? "";
  const slug = dir
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
  return `rlone_${slug}`.slice(0, 63);
};

/** The connection URL of this checkout's database on the shared dev server. */
export const devDatabaseUrl = (repoRoot: string): string =>
  `postgres://rlone:rlone@localhost:5432/${devDatabaseName(repoRoot)}`;
