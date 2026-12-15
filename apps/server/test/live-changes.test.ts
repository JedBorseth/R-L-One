import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { SqlLive, zz } from "./support.ts";

/** This connection's transaction, and whether the feed has it. */
const noted = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ n: number }>`
    SELECT count(*)::int AS n FROM live_changes WHERE txid = pg_current_xact_id()::text::bigint`;
  return rows[0]!.n;
});

layer(SqlLive)("the live change feed", (it) => {
  it.effect("hears about every table, apart from the ones it says it ignores", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const untracked = yield* sql<{ name: string }>`
        SELECT c.relname AS name FROM pg_class c
        WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
          AND NOT c.relispartition AND NOT live_changes_ignores(c.relname)
          AND NOT EXISTS (
            SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'live_change')
        ORDER BY 1`;
      expect(
        untracked.map((t) => t.name),
        "end the migration that creates these tables with SELECT track_live_changes();",
      ).toEqual([]);
    }),
  );

  it.effect("notes a transaction once, however much it writes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          const code = zz("L");
          expect(yield* noted).toBe(0);
          yield* sql`INSERT INTO customers (code, name) VALUES (${code}, 'ZZ Live')`;
          yield* sql`UPDATE customers SET name = 'ZZ Live 2' WHERE code = ${code}`;
          expect(yield* noted).toBe(1);
        }),
      );
    }),
  );

  it.effect("says nothing about search text or a transaction that only reads", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`SELECT count(*) FROM customers`;
          yield* sql`UPDATE search_documents SET kind = kind WHERE false`;
          expect(yield* noted).toBe(0);
        }),
      );
    }),
  );

  it.effect("clears rows older than five minutes, and keeps newer ones", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      // Far below any real transaction id, so they can't be mistaken for one.
      const old = -2 * Math.floor(Math.random() * 1e12) - 2;
      const recent = old - 1;
      // In one transaction, so no other test's write clears it first.
      const left = yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* sql`INSERT INTO live_changes (txid, at) VALUES (${old}, now() - interval '6 minutes'), (${recent}, now() - interval '4 minutes')`;
          yield* sql`SELECT prune_live_changes()`;
          const rows = yield* sql<{ txid: string }>`
            SELECT txid::text AS txid FROM live_changes WHERE txid IN (${old}, ${recent})`;
          yield* sql`DELETE FROM live_changes WHERE txid = ${recent}`;
          return rows.map((r) => r.txid);
        }),
      );
      expect(left).toEqual([String(recent)]);
    }),
  );
});
