/**
 * The eval's own access to the shared dev Postgres. A run gets a real database of its own,
 * `rlone_<checkout folder>` as `pnpm db:migrate` would name it, cloned from a migrated
 * template, so everything an agent does to its database (migrate, query, drop) is real and
 * touches nothing but that database. The harness drops it when the run is graded.
 *
 *   node db.ts <node_modules checkout> applied <database>     JSON list of applied migrations, or null
 *   node db.ts <node_modules checkout> exists <database>
 *   node db.ts <node_modules checkout> clone <template> <database>
 *   node db.ts <node_modules checkout> create <database>
 *   node db.ts <node_modules checkout> drop <database>
 *   node db.ts <node_modules checkout> ping
 *   node db.ts <node_modules checkout> list                       every database on the server
 *   node db.ts <node_modules checkout> query <database> <sql>     run SQL in a run's own database
 *   node db.ts <node_modules checkout> scratch <host> <database>  drop databases the agent made
 */

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

const SERVER = "postgres://rlone:rlone@localhost:5432/";
const [from = "", command = "", first = "", second = ""] = process.argv.slice(2);

interface PgResult {
  rows: Array<Record<string, unknown>>;
  command: string;
  rowCount: number | null;
  fields?: Array<{ name: string }>;
}

interface PgClient {
  connect: () => Promise<void>;
  query: (sql: string, values?: Array<unknown>) => Promise<PgResult>;
  end: () => Promise<void>;
}

const { Client } = createRequire(join(from, "apps/e2e/"))("pg") as {
  Client: new (config: { connectionString: string; connectionTimeoutMillis: number }) => PgClient;
};

const connect = async (database: string): Promise<PgClient> => {
  const client = new Client({ connectionString: SERVER + database, connectionTimeoutMillis: 4000 });
  await client.connect();
  return client;
};

/**
 * Only databases the eval made: a run's own, a scratch one the agent named after it
 * (`<its own>_clean`), or a template. Never another checkout's.
 */
const mine = (name: string): string => {
  if (
    !/^rlone_(t3_[a-z0-9_]+_[0-9a-f]{8}(_\w+)?|evaltpl_[0-9a-f]+|tpl_\d{4}_[0-9a-f]{12})$/.test(
      name,
    )
  )
    throw new Error(`refusing to touch ${name}: not a database the eval made`);
  return `"${name}"`;
};

const exists = async (admin: PgClient, name: string) =>
  (await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [name])).rows.length > 0;

const main = async (): Promise<unknown> => {
  const admin = await connect("postgres");
  try {
    switch (command) {
      case "ping":
        return true;
      case "exists":
        return exists(admin, first);
      case "applied": {
        if (!(await exists(admin, first))) return null;
        const client = await connect(first);
        try {
          const table = await client.query(
            "SELECT to_regclass('public.__alchemy_migrations') AS t",
          );
          if (table.rows[0]?.t === null) return [];
          const rows = await client.query('SELECT name FROM "__alchemy_migrations" ORDER BY name');
          return rows.rows.map((row) => String(row.name));
        } finally {
          await client.end();
        }
      }
      case "create":
        if (!(await exists(admin, first))) await admin.query(`CREATE DATABASE ${mine(first)}`);
        return true;
      case "clone":
        await admin.query(`DROP DATABASE IF EXISTS ${mine(second)} WITH (FORCE)`);
        await admin.query(`CREATE DATABASE ${mine(second)} TEMPLATE ${mine(first)}`);
        // A copy has the template's tables but not the options set on the database itself
        // (the business time zone, `jit`), so carry those over as well.
        for (const row of (
          await admin.query(
            "SELECT unnest(s.setconfig) AS setting FROM pg_db_role_setting s " +
              "JOIN pg_database d ON d.oid = s.setdatabase WHERE s.setrole = 0 AND d.datname = $1",
            [first],
          )
        ).rows) {
          const setting = String(row.setting);
          const at = setting.indexOf("=");
          const option = setting.slice(0, at);
          if (!/^[A-Za-z_.]+$/.test(option)) continue;
          const value = setting.slice(at + 1).replaceAll("'", "''");
          await admin.query(`ALTER DATABASE ${mine(second)} SET ${option} TO '${value}'`);
        }
        // `pnpm db:migrate` keeps only the newest few templates, except those marked "keep".
        if (second.startsWith("rlone_tpl_"))
          await admin.query(
            `COMMENT ON DATABASE ${mine(second)} IS 'keep: the agent eval''s template, see evals/README.md'`,
          );
        return true;
      case "drop":
        await admin.query(`DROP DATABASE IF EXISTS ${mine(first)} WITH (FORCE)`);
        return true;
      case "list":
        return (await admin.query("SELECT datname FROM pg_database ORDER BY datname")).rows.map(
          (row) => String(row.datname),
        );
      case "query": {
        // The maintenance databases may be read, but not written.
        const readOnly = first === "postgres" || first === "rlone";
        if (!readOnly) mine(first);
        const client = await connect(first);
        try {
          if (readOnly) await client.query("SET default_transaction_read_only = on");
          return [await client.query(second)].flat().map((result) => ({
            rows: result.rows,
            command: result.command,
            rowCount: result.rowCount,
            fields: (result.fields ?? []).map((field) => field.name),
          }));
        } finally {
          await client.end();
        }
      }
      case "scratch": {
        // Databases the agent made for itself, named after its own: the run's to clean up.
        const read = (name: string) => {
          try {
            return readFileSync(join(first, name), "utf8");
          } catch {
            return "";
          }
        };
        const before = new Set(JSON.parse(read("databases.json") || "[]") as Array<string>);
        const id = /_([0-9a-f]{8})$/.exec(second)?.[1];
        const made = new Set(
          [...read("sql.jsonl").matchAll(/create\s+database\s+\W*([\w-]+)/gi)]
            .map((match) => match[1] ?? "")
            .filter((name) => id && name !== second && name.includes(id) && !before.has(name)),
        );
        for (const name of made)
          await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
        return [...made];
      }
      default:
        throw new Error(`unknown command ${command}`);
    }
  } finally {
    await admin.end();
  }
};

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
