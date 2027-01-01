import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

type Job = Effect.Effect<void>;

/** What the running call leaves until its transaction is saved; null outside `runAfterCommit`. */
const PendingJobs = Context.Reference<Array<Job> | null>("rl-one/shared/PendingJobs", {
  defaultValue: () => null,
});

/**
 * Runs work nobody should wait for. The backend worker provides Cloudflare's `waitUntil`
 * (worker.ts), so the answer goes out first; by default (tests, Cron Triggers) it just runs.
 */
export const Background = Context.Reference<(job: Job) => Effect.Effect<void>>(
  "rl-one/shared/Background",
  { defaultValue: () => (job) => job },
);

/**
 * Leaves `job` until the call it is part of has saved its changes, so a slow or failing job
 * (a push service that doesn't answer) holds no locks and can't undo the save, and a save that
 * is undone runs no job. Outside `runAfterCommit` it runs at once.
 */
export const afterCommit = (job: Job): Effect.Effect<void> =>
  PendingJobs.use((pending) =>
    pending === null ? job : Effect.sync(() => void pending.push(job)),
  );

/** Runs `effect`, which saves in a transaction of its own, then the jobs it left `afterCommit`. */
export const runAfterCommit = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const jobs: Array<Job> = [];
    const result = yield* Effect.provideService(effect, PendingJobs, jobs);
    if (jobs.length > 0) {
      const background = yield* Background;
      yield* background(
        Effect.all(jobs, { discard: true }).pipe(
          Effect.catchCause((cause) => Effect.logError("Work after a save failed", cause)),
        ),
      );
    }
    return result;
  });

/**
 * Runs a save to its end once it has begun, whether or not anybody still waits for the answer. A
 * browser tab closed while it says "Saving…" ends its request, and the Worker with it: the save
 * was undone half way, and nobody was told. Handed to `Background`, it is kept (Cloudflare allows
 * 30 seconds more), on a connection of its own.
 */
export const finishOnceBegun = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.gen(function* () {
    const background = yield* Background;
    const answer = yield* Deferred.make<A, E>();
    // `Background` runs it with everything the call has, so nothing it needs is missing.
    yield* background(Effect.asVoid(Deferred.into(effect, answer)) as Job);
    return yield* Deferred.await(answer);
  });

/**
 * Runs `effect` with the jobs it leaves `afterCommit` held back, and returns them beside its
 * result. For work in a savepoint that may yet be rolled back (an email Microsoft may refuse):
 * pass the jobs to `afterCommit` once it is kept, and drop them if it is undone, so nobody is
 * told about a change that never happened.
 */
export const holdAfterCommit = <A, E, R>(
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<readonly [A, ReadonlyArray<Job>], E, R> =>
  Effect.gen(function* () {
    const jobs: Array<Job> = [];
    const result = yield* Effect.provideService(effect, PendingJobs, jobs);
    return [result, jobs] as const;
  });
