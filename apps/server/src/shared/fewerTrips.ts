import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import type { Connection } from "effect/sql/SqlConnection";
import type { SqlError } from "effect/sql/SqlError";

/** A statement not sent yet; `answer` is missing from one whose result nobody reads. */
interface Waiting {
  readonly sql: string;
  readonly params: ReadonlyArray<unknown>;
  readonly answer?: Deferred.Deferred<ReadonlyArray<unknown>, SqlError>;
}

/** The connections `fewerTrips` made, so that one inside another changes nothing. */
const grouped = new WeakSet<Connection>();

/** A write that gives no rows back: its answer is always the empty list. */
const givesNothing = (sql: string) =>
  /^\s*(INSERT|UPDATE|DELETE)\b/i.test(sql) && !/\bRETURNING\b/i.test(sql);

const group = (connection: Connection, executeBatch: NonNullable<Connection["executeBatch"]>) => {
  let waiting: Array<Waiting> = [];
  let failed: SqlError | undefined;
  const wire = Semaphore.makeUnsafe(1);

  /** Sends what is waiting, in the order it was asked for. Call it holding `wire`. */
  const sendWaiting = Effect.suspend((): Effect.Effect<void, SqlError> => {
    if (failed !== undefined) return Effect.fail(failed);
    if (waiting.length === 0) return Effect.void;
    const sent = waiting;
    waiting = [];
    return executeBatch(sent.map(({ sql, params }) => [sql, params] as const)).pipe(
      Effect.flatMap((results) =>
        Effect.sync(() => {
          for (const [i, { answer }] of sent.entries()) {
            if (answer) Deferred.doneUnsafe(answer, Effect.succeed(results[i] ?? []));
          }
        }),
      ),
      Effect.tapError((error) =>
        Effect.sync(() => {
          failed = error;
          for (const { answer } of sent) {
            if (answer) Deferred.doneUnsafe(answer, Effect.fail(error));
          }
        }),
      ),
    );
  });
  const flush = Effect.uninterruptible(wire.withPermit(sendWaiting));

  const later = (sql: string, params: ReadonlyArray<unknown>) =>
    Effect.suspend((): Effect.Effect<ReadonlyArray<never>, SqlError> => {
      if (failed !== undefined) return Effect.fail(failed);
      waiting.push({ sql, params });
      return Effect.succeed([]);
    });

  const now = (sql: string, params: ReadonlyArray<unknown>) =>
    Effect.suspend(() => {
      const answer = Deferred.makeUnsafe<ReadonlyArray<unknown>, SqlError>();
      const entry: Waiting = { sql, params, answer };
      waiting.push(entry);
      // Statements asked for side by side (`Effect.all`) get on the same trip: let them.
      return Effect.yieldNow.pipe(
        Effect.andThen(
          Effect.suspend(() => (waiting.includes(entry) ? Effect.ignore(flush) : Effect.void)),
        ),
        Effect.andThen(Deferred.await(answer)),
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            waiting = waiting.filter((w) => w !== entry);
          }),
        ),
      );
    });

  /** What cannot share a trip goes alone, after everything asked for before it. */
  const alone = <A>(effect: Effect.Effect<A, SqlError>) =>
    wire.withPermit(Effect.andThen(Effect.uninterruptible(sendWaiting), effect));

  const rows = (
    sql: string,
    params: ReadonlyArray<unknown>,
    transform: Parameters<Connection["execute"]>[2],
  ): Effect.Effect<ReadonlyArray<unknown>, SqlError> => {
    if (givesNothing(sql) || /^(RELEASE )?SAVEPOINT\b/i.test(sql)) return later(sql, params);
    // A failed statement has ended the transaction, whose own ROLLBACK undoes everything. The
    // savepoint may never have been made, and saying so would hide what went wrong.
    if (/^ROLLBACK TO\b/i.test(sql)) {
      return Effect.suspend(() => (failed === undefined ? now(sql, params) : Effect.succeed([])));
    }
    const answer = now(sql, params);
    return transform
      ? Effect.map(answer, (found) => transform(found as ReadonlyArray<object>))
      : answer;
  };

  // The driver asks a connection for more than `Connection` says (whether it still works), so this
  // is the same connection with its statements sent another way.
  const conn: Connection = Object.assign(Object.create(connection) as Connection, {
    execute: rows,
    executeUnprepared: rows,
    executeRaw: (sql, params) => alone(connection.executeRaw(sql, params)),
    executeValues: (sql, params) => alone(connection.executeValues(sql, params)),
    executeValuesUnprepared: (sql, params) =>
      alone(connection.executeValuesUnprepared(sql, params)),
    executeStream: () => {
      throw new Error("A stream cannot run inside fewerTrips");
    },
    executeBatch: (statements) =>
      Effect.all(
        statements.map(([sql, params]) => now(sql, params)),
        { concurrency: "unbounded" },
      ) as Effect.Effect<ReadonlyArray<ReadonlyArray<unknown>>, SqlError>,
  } satisfies Connection);
  grouped.add(conn);
  return { conn, flush };
};

/**
 * Runs a save that is many statements in fewer trips to the database, each of which takes about
 * 60 ms from the worker (docs/performance.md, "Saves of many statements"). Every statement is still
 * sent, in the order the code asks for it, on the same connection and in the same transaction, so
 * locks are taken in the same order and a failure still undoes all of it. What changes is when:
 *
 * - a write that returns nothing, and a savepoint, goes with the next statement that is waited for;
 * - statements asked for side by side (`Effect.all(..., { concurrency: "unbounded" })`) go together.
 *
 * So a write that fails is reported by a later statement. Use it only where a failed statement ends
 * the whole save, never where code recovers from one. Does nothing outside a transaction.
 */
export const fewerTrips =
  (sql: SqlClient.SqlClient) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.contextWith((context: Context.Context<R>) => {
      const transaction = Context.getOption(context, sql.transactionService);
      if (transaction._tag === "None") return effect;
      // Changed in place, not given to `effect` as a new level. The worker's client
      // (`@alchemy.run/sql`) finds the transaction a nested `withTransaction` belongs to by this very
      // object, and for any other goes round it, to the plain connection: everything inside would
      // take a trip each again, and overtake what is waiting here.
      const level = transaction.value as [connection: Connection, depth: number];
      const [connection] = level;
      const executeBatch = connection.executeBatch?.bind(connection);
      if (executeBatch === undefined || grouped.has(connection)) return effect;
      const { conn, flush } = group(connection, executeBatch);
      return Effect.suspend(() => {
        level[0] = conn;
        return effect;
      }).pipe(
        Effect.onExit((exit) =>
          Exit.isSuccess(exit) ? Effect.orDie(flush) : Effect.ignore(flush),
        ),
        Effect.ensuring(
          Effect.sync(() => {
            level[0] = connection;
          }),
        ),
      );
    });
