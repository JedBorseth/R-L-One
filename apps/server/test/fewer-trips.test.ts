import { expect, layer } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SqlClient from "effect/sql/SqlClient";
import { fewerTrips } from "../src/shared/fewerTrips.ts";
import { holdNumbers } from "../src/shared/Sequences.ts";
import { testLayer } from "./support.ts";

/** Each trip `effect` takes, as the statements in it, in a transaction that is rolled back. */
const tripsOf = <A, E, R>(make: (sql: SqlClient.SqlClient) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const trips: Array<ReadonlyArray<string>> = [];
    const exit = yield* Effect.gen(function* () {
      yield* sql`CREATE TEMP TABLE zz_trips (n int PRIMARY KEY) ON COMMIT DROP`;
      const [connection, depth] = Option.getOrThrow(
        yield* Effect.serviceOption(sql.transactionService),
      );
      const counting: typeof connection = Object.assign(Object.create(connection), {
        executeBatch: (statements: Parameters<NonNullable<typeof connection.executeBatch>>[0]) => {
          trips.push(statements.map(([text]) => text.trim()));
          return connection.executeBatch!(statements);
        },
      });
      return yield* fewerTrips(sql)(make(sql)).pipe(
        Effect.provideService(sql.transactionService, [counting, depth]),
      );
    }).pipe(sql.withTransaction, Effect.exit);
    return { trips, exit };
  });

const add = (sql: SqlClient.SqlClient, n: number) => sql`INSERT INTO zz_trips (n) VALUES (${n})`;
const all = (sql: SqlClient.SqlClient) =>
  sql<{ n: number }>`SELECT n FROM zz_trips ORDER BY n`.pipe(
    Effect.map((rows) => rows.map((r) => r.n)),
  );

layer(testLayer(Layer.empty))("fewer trips to the database", (it) => {
  it.effect("sends writes and savepoints with the next statement waited for, in order", () =>
    Effect.gen(function* () {
      const { trips, exit } = yield* tripsOf((sql) =>
        Effect.gen(function* () {
          yield* add(sql, 1);
          yield* sql.withTransaction(add(sql, 2));
          const before = yield* all(sql);
          yield* sql`DELETE FROM zz_trips WHERE n = 1`;
          return [before, yield* all(sql)];
        }),
      );
      expect(exit).toEqual(Exit.succeed([[1, 2], [2]]));
      expect(trips.map((t) => t.map((text) => text.split(" ")[0]))).toEqual([
        ["INSERT", "SAVEPOINT", "INSERT", "RELEASE", "SELECT"],
        ["DELETE", "SELECT"],
      ]);
    }),
  );

  it.effect("sends statements asked for side by side together, and what is left at the end", () =>
    Effect.gen(function* () {
      const { trips, exit } = yield* tripsOf((sql) =>
        Effect.gen(function* () {
          const read = Effect.all(
            [all(sql), Effect.all([all(sql), all(sql)], { concurrency: 2 })],
            {
              concurrency: "unbounded",
            },
          );
          const result = yield* read;
          yield* add(sql, 1);
          return result;
        }),
      );
      expect(exit).toEqual(Exit.succeed([[], [[], []]]));
      expect(trips.map((t) => t.length)).toEqual([3, 1]);
    }),
  );

  it.effect("undoes a nested save that is refused, and goes on", () =>
    Effect.gen(function* () {
      const { exit } = yield* tripsOf((sql) =>
        Effect.gen(function* () {
          yield* add(sql, 1);
          yield* add(sql, 2).pipe(
            Effect.andThen(Effect.fail("refused" as const)),
            sql.withTransaction,
            Effect.catch(() => Effect.void),
          );
          return yield* all(sql);
        }),
      );
      expect(exit).toEqual(Exit.succeed([1]));
    }),
  );

  it.effect("says what failed, even when the savepoint went with it, and saves nothing", () =>
    Effect.gen(function* () {
      const { exit } = yield* tripsOf((sql) =>
        Effect.gen(function* () {
          yield* add(sql, 1);
          yield* add(sql, 1);
          return yield* sql.withTransaction(all(sql));
        }),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect(JSON.stringify(exit)).toMatch(/duplicate key|UniqueViolation|23505/);

      // One left for the end is not lost either.
      const last = yield* tripsOf((sql) => Effect.andThen(add(sql, 1), add(sql, 1)));
      expect(Exit.isFailure(last.exit)).toBe(true);
    }),
  );

  it.effect("lets a read on the same trip as a lock see what was saved while the lock waited", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const held = yield* Deferred.make<void>();
      const code = `Z${Math.floor(Math.random() * 1e5)}`;
      const other = Effect.gen(function* () {
        yield* holdNumbers(sql, "trip");
        yield* Deferred.succeed(held, undefined);
        yield* sql`SELECT pg_sleep(0.3)`;
        yield* sql`INSERT INTO flutes (code, description) VALUES (${code}, 'ZZ')`;
      }).pipe(sql.withTransaction);
      const waiter = Effect.gen(function* () {
        yield* Deferred.await(held);
        return yield* Effect.all(
          [
            holdNumbers(sql, "trip"),
            sql<{ n: number }>`SELECT count(*)::int AS n FROM flutes WHERE code = ${code}`,
          ],
          { concurrency: "unbounded" },
        ).pipe(fewerTrips(sql), sql.withTransaction);
      });
      const [, [, [seen]]] = yield* Effect.all([other, waiter], { concurrency: "unbounded" });
      yield* sql`DELETE FROM flutes WHERE code = ${code}`;
      expect(seen?.n).toBe(1);
    }),
  );
});
