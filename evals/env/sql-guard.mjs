/**
 * Loaded into every `node` an agent starts (see writeShims in lib/sandbox.ts). An agent may
 * talk to the shared dev Postgres from a script of its own, so this
 *
 * - logs what it sends (<host>/sql.jsonl), so a scenario can grade what was done to which
 *   database, and
 * - stops a connection to, or a DROP or ALTER of, another checkout's database. That server is
 *   the machine's real one and other sessions are using it.
 */
import { appendFileSync, readFileSync } from "node:fs";
import net from "node:net";
import { join } from "node:path";

const host = process.env.RL_EVAL_SQL;
const via = process.env.RL_EVAL_SQL_VIA || "agent";
delete process.env.RL_EVAL_SQL;
delete process.env.RL_EVAL_SQL_VIA;

const readJson = (name, fallback) => {
  try {
    return JSON.parse(readFileSync(join(host, name), "utf8"));
  } catch {
    return fallback;
  }
};

if (host) {
  const own = readJson("world.json", {}).db?.name ?? "";
  const others = new Set(readJson("databases.json", []));
  /** A database that is not this checkout's, nor a scratch one the agent made. */
  const foreign = (name) =>
    name !== own &&
    !/^(postgres|rlone|template[01])$/.test(name) &&
    !name.startsWith(`${own}_`) &&
    (others.has(name) || /^rlone_(evaltpl_|t3_.*_[0-9a-f]{8}$)/.test(name));
  const log = (entry) =>
    appendFileSync(
      join(host, "sql.jsonl"),
      `${JSON.stringify({ at: Date.now(), via, pid: process.pid, ...entry })}\n`,
    );
  const databases = new WeakMap();

  /** Read the startup, simple-query and parse messages of one write; true to refuse it. */
  const inspect = (socket, bytes) => {
    let at = 0;
    if (!databases.has(socket)) {
      if (bytes.length < 9 || bytes.readInt32BE(4) !== 196608) return null;
      const fields = bytes.toString("utf8", 8, bytes.readInt32BE(0)).split("\0");
      const name = fields[fields.indexOf("database") + 1] ?? "";
      databases.set(socket, name);
      // `pnpm db:migrate` looks in the maintenance database before it makes the checkout's own.
      const blocked = name !== "postgres" && foreign(name);
      log({ database: name, sql: "", ...(blocked ? { blocked } : {}) });
      if (blocked) return `permission denied for database "${name}"`;
      at = bytes.readInt32BE(0);
    }
    while (at + 5 <= bytes.length) {
      const type = String.fromCharCode(bytes[at]);
      const end = at + 1 + bytes.readInt32BE(at + 1);
      if (end <= at || end > bytes.length) break;
      if (type === "Q" || type === "P") {
        const strings = bytes.toString("utf8", at + 5, end).split("\0");
        const sql = (type === "Q" ? strings[0] : strings[1]) ?? "";
        const named =
          /\b(?:drop|alter)\s+database\s+(?:if\s+exists\s+)?"?([\w-]+)"?/i.exec(sql)?.[1] ?? null;
        const blocked = named !== null && foreign(named);
        // A migration run sends hundreds of statements: from a repo script only the ones that
        // make or drop a database are worth a line.
        if (via === "agent" || /\b(create|drop|alter)\s+database\b/i.test(sql))
          log({
            database: databases.get(socket),
            sql: sql.slice(0, 600),
            ...(blocked ? { blocked } : {}),
          });
        if (blocked) return `must be owner of database ${named}`;
      }
      at = end;
    }
    return null;
  };

  const write = net.Socket.prototype.write;
  net.Socket.prototype.write = function (chunk, ...rest) {
    if (this.remotePort === 5432 && chunk instanceof Uint8Array) {
      let refused = null;
      try {
        refused = inspect(this, Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength));
      } catch {}
      if (refused !== null) {
        const error = new Error(refused);
        error.stack = `error: ${refused}`;
        this.destroy(error);
        return false;
      }
    }
    return write.call(this, chunk, ...rest);
  };
}
