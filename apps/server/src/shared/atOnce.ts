import * as Effect from "effect/Effect";

/**
 * Reads that don't depend on each other, asked for together: one trip to the database, not one
 * each, and in production the trip is the wait (docs/performance.md). Inside a transaction they
 * still go one after another.
 */
export const atOnce = <
  const Reads extends
    | ReadonlyArray<Effect.Effect<unknown, unknown, unknown>>
    | Record<string, Effect.Effect<unknown, unknown, unknown>>,
>(
  reads: Reads,
) => Effect.all(reads, { concurrency: "unbounded" });
