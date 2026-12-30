import { type AddressInfo, connect, createServer } from "node:net";
import { PgClient } from "@effect/sql-pg";
import { expect, it } from "@effect/vitest";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";
import * as SqlClient from "effect/sql/SqlClient";
import { HYPERDRIVE_CLIENT } from "../src/databaseClient.ts";

const CLOSE = "C".charCodeAt(0);
/** Sent before the startup message to ask for TLS; answered "N", for none. */
const SSL_REQUEST = 80_877_103;

/** Postgres behind a proxy that drops the connection at a `Close` message, as Hyperdrive refuses it. */
const withoutClose = (target: URL) =>
  Effect.acquireRelease(
    Effect.callback<ReturnType<typeof createServer>>((resume) => {
      const server = createServer({ noDelay: true }, (client) => {
        const database = connect({
          port: Number(target.port || 5432),
          host: target.hostname,
          noDelay: true,
        });
        let pending = Buffer.alloc(0);
        let started = false;
        client.on("data", (chunk) => {
          pending = Buffer.concat([pending, chunk]);
          for (;;) {
            // The startup message has no type byte before its length; every later one does.
            const at = started ? 1 : 0;
            if (pending.length < at + 4) return;
            const size = at + pending.readInt32BE(at);
            if (pending.length < size) return;
            if (started && pending[0] === CLOSE) {
              client.destroy();
              return;
            }
            const message = pending.subarray(0, size);
            pending = pending.subarray(size);
            if (!started && message.readInt32BE(4) === SSL_REQUEST) {
              client.write("N");
              continue;
            }
            database.write(message);
            started = true;
          }
        });
        database.on("data", (chunk) => client.write(chunk));
        client.on("close", () => database.destroy());
        database.on("close", () => client.destroy());
        client.on("error", () => {});
        database.on("error", () => {});
      });
      server.listen(0, "127.0.0.1", () => resume(Effect.succeed(server)));
    }),
    (server) => Effect.sync(() => server.close()),
  );

it.live("a save can run more different statements than the driver keeps prepared", () =>
  Effect.gen(function* () {
    const url = new URL(Redacted.value(yield* Config.Redacted("DATABASE_URL")));
    const server = yield* withoutClose(new URL(url));
    url.hostname = "127.0.0.1";
    url.port = String((server.address() as AddressInfo).port);
    const total = yield* Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      let sum = 0;
      for (let i = 1; i <= 150; i++) {
        const [row] = yield* sql.unsafe<{ n: number }>(`SELECT ${i}::int AS n`);
        sum += row!.n;
      }
      return sum;
    }).pipe(
      (statements) => Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(statements)),
      Effect.provide(PgClient.layer({ url: Redacted.make(url.href), ...HYPERDRIVE_CLIENT })),
    );
    expect(total).toBe(11_325);
  }).pipe(Effect.scoped),
);
