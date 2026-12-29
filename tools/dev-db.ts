/**
 * This checkout's own database on the shared dev server, without `psql`:
 *
 *   pnpm db:migrate          create it if it is missing, then apply the migrations
 *   pnpm db:reset            drop it and build it again
 *   pnpm db:sql "<SQL>"      run a statement against it and print the rows (or pipe SQL in)
 *
 * All three only ever touch `rlone_<checkout directory>`. The server itself is shared with
 * every other checkout and agent on the machine and is never stopped or restarted from here.
 *
 * Reach for `db:reset` when `pnpm db:migrate` refuses: after a rebase, or after a migration
 * was renamed, the database has applied a file the checkout no longer has, and the runner
 * will not go on (NonLinearMigrationHistoryError, or a hash that no longer matches).
 *
 * A new database is copied from a template instead of built by running every migration, which
 * takes minutes on a busy machine. Templates are databases named
 * `rlone_tpl_<count>_<hash of the first <count> migration files>`: a build of main's own
 * migrations that had none near it keeps one (the newest three are kept), and a checkout
 * whose first files match copies it and applies only what it has on top. With DATABASE_URL set (CI, or a database somewhere else) none of this
 * applies and the migrations simply run.
 */
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import * as NodePath from "node:path";
import { DEV_SERVER_URL, devDatabaseName, devDatabaseUrl } from "../infra/dev-database.ts";

interface QueryResult {
  command: string | null;
  rowCount: number | null;
  fields: Array<{ name: string }>;
  rows: Array<Record<string, unknown>>;
}

interface Client {
  connect: () => Promise<void>;
  query: (text: string) => Promise<QueryResult | Array<QueryResult>>;
  end: () => Promise<void>;
}

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";

const repoRoot = NodePath.resolve(import.meta.dirname, "..");
const serverDir = NodePath.join(repoRoot, "apps/server");
// The server package owns the Postgres driver; borrow it instead of adding a root dependency.
const pg = (() => {
  try {
    return createRequire(NodePath.join(serverDir, "package.json"))("pg") as {
      Client: new (config: { connectionString: string }) => Client;
    };
  } catch {
    console.error("Dependencies are not installed in this checkout: run `pnpm install` first.");
    process.exit(1);
  }
})();
const name = devDatabaseName(repoRoot);
const [command, ...rest] = process.argv.slice(2);

const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};

if (process.env.DATABASE_URL && command !== "migrate")
  fail(
    "DATABASE_URL is set, so this is not the checkout's dev database. `pnpm db:reset` and\n" +
      "`pnpm db:sql` only work on the local one: unset DATABASE_URL (and take it out of .env).",
  );
if (!/^rlone_[a-z0-9_]+$/.test(name)) fail(`Refusing to touch a database named "${name}".`);

const connect = async (url: string) => {
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch (cause) {
    fail(
      `Cannot reach the dev Postgres on localhost:5432 (${(cause as Error).message}).\n` +
        "Run `pnpm db:up` (it starts the shared server only if nothing is listening), then `pnpm db:migrate`.",
    );
  }
  return client;
};

/** How many templates to keep, and how far behind the checkout's files one may be. */
const KEEP = 3;
const REACH = 12;

/**
 * Template names this checkout could be copied from, nearest first: one per count of leading
 * migration files, named by a hash of those files' names and contents.
 */
const templateNames = (): Array<{ name: string; count: number }> => {
  const dir = NodePath.join(serverDir, "migrations");
  const files = readdirSync(dir)
    .filter((file) => file.endsWith(".sql"))
    .sort();
  const hash = createHash("sha256");
  const names: Array<{ name: string; count: number }> = [];
  files.forEach((file, index) => {
    hash
      .update(`${file}\0`)
      .update(readFileSync(NodePath.join(dir, file)))
      .update("\0");
    const count = index + 1;
    if (count > files.length - REACH)
      names.push({
        name: `rlone_tpl_${String(count).padStart(4, "0")}_${hash.copy().digest("hex").slice(0, 12)}`,
        count,
      });
  });
  return names.reverse();
};

/**
 * `CREATE DATABASE … TEMPLATE` copies the tables but not the options a migration set on the
 * database itself (`ALTER DATABASE … SET timezone`, `SET jit`), so copy those across too.
 * Without the time zone, every "today" in a copy is the UTC date.
 */
const copySettings = async (server: Client, from: string, to: string) => {
  const settings = (
    (await server.query(
      "SELECT unnest(s.setconfig) AS setting FROM pg_db_role_setting s " +
        `JOIN pg_database d ON d.oid = s.setdatabase WHERE s.setrole = 0 AND d.datname = '${from}'`,
    )) as QueryResult
  ).rows.map((row) => String(row.setting));
  for (const setting of settings) {
    const at = setting.indexOf("=");
    const option = setting.slice(0, at);
    if (!/^[A-Za-z_.]+$/.test(option)) continue;
    const value = setting.slice(at + 1).replaceAll("'", "''");
    await server.query(`ALTER DATABASE "${to}" SET ${option} TO '${value}'`);
  }
};

/** True when every migration file here is also on origin/main (as last fetched). */
const onlyMainsMigrations = (): boolean => {
  const listed = spawnSync(
    "git",
    ["ls-tree", "--name-only", "origin/main", "apps/server/migrations/"],
    { cwd: repoRoot, encoding: "utf8" },
  );
  if (listed.status !== 0) return false;
  const onMain = new Set(listed.stdout.split("\n").map((path) => NodePath.basename(path)));
  return readdirSync(NodePath.join(serverDir, "migrations"))
    .filter((file) => file.endsWith(".sql"))
    .every((file) => onMain.has(file));
};

const runMigrations = (): number =>
  spawnSync(process.execPath, ["src/migrate.ts"], { cwd: serverDir, stdio: "inherit" }).status ?? 1;

const migrate = async () => {
  if (process.env.DATABASE_URL) process.exit(runMigrations());
  const candidates = templateNames();
  const total = candidates[0]?.count ?? 0;
  const server = await connect(DEV_SERVER_URL);
  const exists = async (database: string) =>
    ((await server.query(`SELECT 1 FROM pg_database WHERE datname = '${database}'`)) as QueryResult)
      .rows.length > 0;
  let copied = -1;
  if (!(await exists(name))) {
    const templates = new Set(
      (
        (await server.query(
          "SELECT datname FROM pg_database WHERE datname LIKE 'rlone_tpl_%'",
        )) as QueryResult
      ).rows.map((row) => String(row.datname)),
    );
    const template = candidates.find((candidate) => templates.has(candidate.name));
    if (template) {
      try {
        await server.query(`CREATE DATABASE "${name}" TEMPLATE "${template.name}"`);
        await copySettings(server, template.name, name);
        copied = template.count;
        console.log(
          `Created ${name} from a template with ${template.count} of ${total} migrations applied.`,
        );
      } catch {
        // The template is in use or half made: build from scratch instead.
      }
    }
    if (copied === -1) {
      await server.query(`CREATE DATABASE "${name}"`);
      copied = 0;
      console.log(`Created ${name}.`);
    }
  }
  const status = runMigrations();
  // Keep a template when this build had none near it, so the next new database is a copy.
  // Only of main's own migrations: a branch's extra ones make a template nothing else can use.
  const newest = candidates[0];
  if (
    status === 0 &&
    newest &&
    copied !== -1 &&
    total - copied >= 3 &&
    !process.env.CI &&
    onlyMainsMigrations()
  ) {
    try {
      await server.query(`CREATE DATABASE "${newest.name}" TEMPLATE "${name}"`);
      await copySettings(server, name, newest.name);
      // A template whose comment starts "keep" is someone else's to drop (the agent eval pins
      // the one for its base commit that way).
      const all = (
        (await server.query(
          "SELECT datname FROM pg_database WHERE datname LIKE 'rlone_tpl_%' " +
            "AND coalesce(shobj_description(oid, 'pg_database'), '') NOT LIKE 'keep%' " +
            "ORDER BY datname DESC",
        )) as QueryResult
      ).rows.map((row) => String(row.datname));
      for (const old of all.slice(KEEP)) await server.query(`DROP DATABASE IF EXISTS "${old}"`);
    } catch {
      // Someone is connected to this database, or another checkout made the same template.
    }
  }
  await server.end();
  process.exit(status);
};

const reset = async () => {
  const server = await connect(DEV_SERVER_URL);
  // FORCE ends this database's own connections (a dev server left running in this checkout).
  await server.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
  await server.end();
  console.log(`Dropped ${name} (this checkout's database; no other was touched).`);
  console.log("The demo data went with it: `pnpm db:seed` puts it back if you need it.");
  await migrate();
};

const readStdin = async (): Promise<string> => {
  if (process.stdin.isTTY) return "";
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  return text;
};

const show = (value: unknown): string =>
  value === null || value === undefined
    ? ""
    : value instanceof Date
      ? value.toISOString()
      : typeof value === "object"
        ? JSON.stringify(value)
        : String(value);

const sql = async () => {
  const statement = rest.join(" ").trim() || (await readStdin()).trim();
  if (statement === "") fail('Usage: pnpm db:sql "SELECT ..."   (or pipe SQL in)');
  const client = await connect(devDatabaseUrl(repoRoot));
  try {
    const answer = await client.query(statement);
    const results = Array.isArray(answer) ? answer : [answer];
    for (const result of results) {
      if (result.fields.length === 0) {
        console.log(
          `${result.command ?? "OK"}${result.rowCount === null ? "" : ` ${result.rowCount}`}`,
        );
        continue;
      }
      const columns = result.fields.map((field) => field.name);
      const rows = result.rows.map((row) => columns.map((column) => show(row[column])));
      const widths = columns.map((column, i) =>
        Math.min(60, Math.max(column.length, ...rows.map((row) => (row[i] ?? "").length))),
      );
      const line = (cells: Array<string>) =>
        cells
          .map((cell, i) =>
            (cell.length > 60 ? `${cell.slice(0, 57)}...` : cell).padEnd(widths[i] ?? 0),
          )
          .join(" | ");
      console.log(line(columns));
      console.log(widths.map((width) => "-".repeat(width)).join("-+-"));
      for (const row of rows) console.log(line(row));
      console.log(`(${rows.length} row${rows.length === 1 ? "" : "s"}, database ${name})`);
    }
  } catch (cause) {
    const message = (cause as Error).message;
    console.error(`ERROR: ${message}`);
    if (/does not exist/.test(message) && /database/.test(message))
      console.error("This checkout's database has not been created yet: run `pnpm db:migrate`.");
    process.exitCode = 1;
  } finally {
    await client.end();
  }
};

if (command === "migrate") await migrate();
else if (command === "reset") await reset();
else if (command === "sql") await sql();
else if (command === "name") console.log(name);
else fail("Usage: dev-db.ts migrate | reset | sql <statement> | name");
