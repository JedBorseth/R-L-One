/**
 * Vitest global setup: make this run's database before the first test, drop it after the last
 * (see `test-database.ts` for why).
 *
 * The database is a copy of a template, `rlone_testtpl_<count>_<hash of the migration files>`,
 * which takes about a second. The template is built the first time a set of migration files is
 * tested on this machine, by copying the nearest of `pnpm db:migrate`'s templates and applying
 * the rest, so a branch with a new migration pays for that once and not on every run.
 *
 * A run that is killed leaves its database behind. The setup holds one connection to its
 * database for as long as the run lasts, so a test-run database nobody is connected to is
 * dead, and the next run on the machine drops it. Only names this file made are ever dropped.
 */
import { spawnSync } from "node:child_process";
import { DEV_SERVER_URL } from "../infra/dev-database.ts";
import {
  type Client,
  copySettings,
  loadPg,
  type QueryResult,
  serverDir,
  templateNames,
} from "./dev-templates.ts";
import { TEST_RUN_DATABASE } from "./test-database.ts";

const TEMPLATE_PREFIX = "rlone_testtpl_";
/** A template being built: `<template>_b<when, base 36>`. */
const BUILDING = /^rlone_testtpl_\d{4}_[0-9a-f]{12}_b([0-9a-z]{8})$/;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

const connect = async (url: string): Promise<Client> => {
  const client = new (loadPg().Client)({ connectionString: url });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error(
      `Cannot reach the dev Postgres on localhost:5432 (${(cause as Error).message}).\n` +
        "Run `pnpm db:up` (it starts the shared server only if nothing is listening), then run the tests again.",
    );
  }
  return client;
};

const rows = async (server: Client, text: string): Promise<Array<Record<string, unknown>>> =>
  ((await server.query(text)) as QueryResult).rows;

const stamp = (): string => Date.now().toString(36).padStart(8, "0");
const age = (when: string): number => Date.now() - Number.parseInt(when, 36);

/**
 * Drop what dead runs left behind: test-run databases and half-built templates with nobody
 * connected, and templates no run has used for a week. Another run may drop the same one at
 * the same moment, so a failure here is not an error.
 */
const sweep = async (server: Client) => {
  const idle = await rows(
    server,
    "SELECT d.datname, coalesce(shobj_description(d.oid, 'pg_database'), '') AS note " +
      "FROM pg_database d WHERE (d.datname LIKE 'rlone_%_testrun_%' OR d.datname LIKE 'rlone_testtpl_%') " +
      "AND NOT EXISTS (SELECT 1 FROM pg_stat_activity a WHERE a.datname = d.datname)",
  );
  for (const row of idle) {
    const name = String(row.datname);
    const run = TEST_RUN_DATABASE.exec(name);
    const building = BUILDING.exec(name);
    const used = /^used (.+)$/.exec(String(row.note));
    const dead = run
      ? age(run[1] ?? "") > 2 * MINUTE
      : building
        ? age(building[1] ?? "") > 30 * MINUTE
        : name.startsWith(TEMPLATE_PREFIX) &&
          used !== null &&
          Date.now() - Date.parse(used[1] ?? "") > 7 * DAY;
    if (!dead) continue;
    try {
      await server.query(`DROP DATABASE IF EXISTS "${name}"`);
    } catch {
      // In use after all, or already gone.
    }
  }
};

const exists = async (server: Client, name: string): Promise<boolean> =>
  (await rows(server, `SELECT 1 FROM pg_database WHERE datname = '${name}'`)).length > 0;

const used = (server: Client, name: string) =>
  server.query(`COMMENT ON DATABASE "${name}" IS 'used ${new Date().toISOString()}'`);

/** The template for this checkout's migration files, built if this is their first run here. */
const ensureTemplate = async (server: Client): Promise<string> => {
  const candidates = templateNames();
  const newest = candidates[0];
  if (!newest) throw new Error("apps/server/migrations holds no migration files.");
  const name = TEMPLATE_PREFIX + newest.name.slice("rlone_tpl_".length);
  // One builder at a time for each template: a second run waits here, then finds it made.
  await server.query(`SELECT pg_advisory_lock(hashtext('${name}'))`);
  try {
    if (await exists(server, name)) return name;
    const building = `${name}_b${stamp()}`;
    const made = new Set(
      (await rows(server, "SELECT datname FROM pg_database WHERE datname LIKE 'rlone_tpl_%'")).map(
        (row) => String(row.datname),
      ),
    );
    const base = candidates.find((candidate) => made.has(candidate.name));
    let copied = false;
    if (base) {
      try {
        await server.query(`CREATE DATABASE "${building}" TEMPLATE "${base.name}"`);
        await copySettings(server, base.name, building);
        copied = true;
      } catch {
        // `pnpm db:migrate` is making or dropping that template: build from nothing instead.
        await server.query(`DROP DATABASE IF EXISTS "${building}"`);
      }
    }
    if (!copied) await server.query(`CREATE DATABASE "${building}"`);
    const migrated = spawnSync(process.execPath, ["src/migrate.ts"], {
      cwd: serverDir,
      env: {
        ...process.env,
        DATABASE_URL: `postgres://rlone:rlone@localhost:5432/${building}`,
      },
      encoding: "utf8",
    });
    if (migrated.status !== 0) {
      await server.query(`DROP DATABASE IF EXISTS "${building}" WITH (FORCE)`);
      throw new Error(
        "The migrations did not apply to a new test database, so no test was run:\n" +
          `${migrated.stdout ?? ""}${migrated.stderr ?? ""}`,
      );
    }
    await server.query(`ALTER DATABASE "${building}" RENAME TO "${name}"`);
    await used(server, name);
    return name;
  } finally {
    await server.query(`SELECT pg_advisory_unlock(hashtext('${name}'))`);
  }
};

export default async function setup(project: {
  config: { env: Record<string, unknown> };
}): Promise<(() => Promise<void>) | undefined> {
  const url = String(project.config.env.DATABASE_URL ?? "");
  const name = url.slice(url.lastIndexOf("/") + 1);
  // Any other database is the caller's own (CI's, or one named on purpose): leave it be.
  if (!TEST_RUN_DATABASE.test(name)) return undefined;
  const server = await connect(DEV_SERVER_URL);
  try {
    await sweep(server);
    const template = await ensureTemplate(server);
    await server.query(`CREATE DATABASE "${name}" TEMPLATE "${template}"`);
    await copySettings(server, template, name);
    await used(server, template);
  } finally {
    await server.end();
  }
  // Held until the run ends, so other runs can tell this database is in use.
  const lease = await connect(url);
  return async () => {
    await lease.end();
    const after = await connect(DEV_SERVER_URL);
    try {
      await after.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    } finally {
      await after.end();
    }
  };
}
