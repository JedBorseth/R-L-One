/**
 * What `tools/dev-db.ts` and `tools/test-database-setup.ts` share: the Postgres driver, and the
 * names and settings of the template databases new ones are copied from.
 */
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import * as NodePath from "node:path";

export interface QueryResult {
  command: string | null;
  rowCount: number | null;
  fields: Array<{ name: string }>;
  rows: Array<Record<string, unknown>>;
}

export interface Client {
  connect: () => Promise<void>;
  query: (text: string) => Promise<QueryResult | Array<QueryResult>>;
  end: () => Promise<void>;
}

export const repoRoot = NodePath.resolve(import.meta.dirname, "..");
export const serverDir = NodePath.join(repoRoot, "apps/server");

/** The server package owns the Postgres driver; borrow it instead of adding a root dependency. */
export const loadPg = (): { Client: new (config: { connectionString: string }) => Client } =>
  createRequire(NodePath.join(serverDir, "package.json"))("pg");

/** How far behind the checkout's migration files a template may be. */
const REACH = 12;

/**
 * Template names this checkout could be copied from, nearest first: one per count of leading
 * migration files, named by a hash of those files' names and contents.
 */
export const templateNames = (): Array<{ name: string; count: number }> => {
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
export const copySettings = async (server: Client, from: string, to: string) => {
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
