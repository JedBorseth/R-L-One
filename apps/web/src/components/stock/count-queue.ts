import { RegistryContext } from "@effect/atom-react";
import {
  AlreadyCounted,
  type Code,
  PalletElsewhere,
  SAVE_KEY_HEADER,
  type StocktakeCountResult,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import { useContext, useSyncExternalStore } from "react";
import { useAccess } from "@/lib/access";
import { describeCause } from "@/lib/errors";
import { sendsAgain } from "@/lib/sends-again";
import { recordCountAtom, stocktakeKey } from "@/rpc/stocktakes";

/**
 * The counts typed on the count screen, saved one at a time in the order they were typed, so the
 * next one can be entered while the last is still saving. Each keeps what it was typed for. A
 * count leaves the queue only once it is saved or somebody says to drop it: the screen shows
 * every other one.
 *
 * It belongs to the browser, not the screen: leaving the count screen doesn't stop it, and what
 * isn't saved is kept in the browser's storage, so a reload carries on with it. Each count is
 * sent under its own key (docs/saves-once.md), however often it takes to get an answer, so one
 * that reached the server without us hearing back is not saved twice.
 */

/** One count as typed. */
const CountEntry = Schema.Struct({
  code: Schema.String,
  /** Picked from the list; `null` when the code was scanned or typed. */
  lineId: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  locationCode: Schema.optionalKey(Schema.String),
  foundHere: Schema.optionalKey(Schema.Boolean),
  ifCounted: Schema.optionalKey(Schema.Literals(["replace", "add"])),
  countsSeen: Schema.optionalKey(Schema.Array(Schema.Int)),
  /** A pallet's number: where it was counted, and what to do if the books have it elsewhere. */
  elsewhere: Schema.optionalKey(
    Schema.Struct({ at: Schema.String, act: Schema.Literals(["ask", "move", "leave"]) }),
  ),
  /** The location chosen on the screen when it was typed; `null` with none chosen. */
  here: Schema.NullOr(Schema.String),
});
export type CountEntry = typeof CountEntry.Type;

/** What became of sending a count. */
export type SendResult =
  | { readonly tag: "saved"; readonly result: StocktakeCountResult }
  | { readonly tag: "asking"; readonly earlier: AlreadyCounted }
  /** The books have the pallet in another location. */
  | { readonly tag: "elsewhere"; readonly pallet: PalletElsewhere }
  | { readonly tag: "refused"; readonly why: string }
  /** No answer: it may be saved or not. */
  | { readonly tag: "lost" };

export type CountState =
  /** Before it is sent: where was it counted? */
  | { readonly tag: "where" }
  | { readonly tag: "waiting" }
  | { readonly tag: "sending" }
  | Exclude<SendResult, { tag: "saved" }>
  /** `late`: the first answer never came, so the screen had said it didn't know. */
  | { readonly tag: "saved"; readonly result: StocktakeCountResult; readonly late: boolean };

export interface QueuedCount {
  /** Its key for saving once. */
  readonly id: string;
  readonly entry: CountEntry;
  readonly state: CountState;
  /** It has been sent without an answer coming back. */
  readonly unsure: boolean;
}

const Stored = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      entry: CountEntry,
      unsure: Schema.Boolean,
      where: Schema.Boolean,
      why: Schema.optionalKey(Schema.String),
    }),
  ),
);
const decodeStored = Schema.decodeUnknownOption(Stored);
const encodeStored = Schema.encodeSync(Stored);

/** Where a queue keeps what isn't saved yet. */
export interface CountStore {
  readonly read: () => string | null;
  readonly write: (text: string | null) => void;
}

/** How long after no answer to send again, when the browser doesn't say it is back online. */
const RETRY_MS = 5_000;
/** The saved counts kept to show. */
const SAVED_SHOWN = 3;

export class CountQueue {
  private counts: ReadonlyArray<QueuedCount>;
  private readonly listeners = new Set<() => void>();
  private running = false;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly send: (entry: CountEntry, id: string) => Promise<SendResult>,
    private readonly store: CountStore,
  ) {
    this.counts = Option.getOrElse(decodeStored(store.read()), () => []).map(
      ({ id, entry, unsure, where, why }) => ({
        id,
        entry,
        unsure,
        state: where
          ? { tag: "where" }
          : why !== undefined
            ? { tag: "refused", why }
            : unsure
              ? { tag: "lost" }
              : { tag: "waiting" },
      }),
    );
  }

  readonly snapshot = (): ReadonlyArray<QueuedCount> => this.counts;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Takes a count to save, or to ask first where it was counted. */
  readonly add = (entry: CountEntry, tag: "waiting" | "where" = "waiting"): void => {
    this.set([...this.counts, { id: crypto.randomUUID(), entry, state: { tag }, unsure: false }]);
    void this.run();
  };

  /** Answers a count's question, and saves it. */
  readonly answer = (id: string, answer: Partial<CountEntry>): void => {
    this.set(
      this.counts.map((c) =>
        c.id === id ? { ...c, entry: { ...c.entry, ...answer }, state: { tag: "waiting" } } : c,
      ),
    );
    void this.run();
  };

  /** Forgets a count that was refused or asked about, because somebody said so. */
  readonly drop = (id: string): void => this.set(this.counts.filter((c) => c.id !== id));

  /** Sends what has had no answer: the connection may be back. */
  readonly run = async (): Promise<void> => {
    if (this.running) return;
    this.running = true;
    clearTimeout(this.retry);
    try {
      for (;;) {
        const next = this.counts.find((c) => c.state.tag === "waiting" || c.state.tag === "lost");
        if (!next) return;
        this.patch(next.id, { state: { tag: "sending" } });
        const answer = await this.send(next.entry, next.id).catch(
          (): SendResult => ({ tag: "lost" }),
        );
        if (answer.tag === "lost") {
          this.patch(next.id, { state: answer, unsure: true });
          // The ones after it wait behind it, in their order.
          this.retry = setTimeout(() => void this.run(), RETRY_MS);
          return;
        }
        this.patch(next.id, {
          state: answer.tag === "saved" ? { ...answer, late: next.unsure } : answer,
          unsure: false,
        });
      }
    } finally {
      this.running = false;
    }
  };

  private patch(id: string, change: Partial<QueuedCount>) {
    this.set(this.counts.map((c) => (c.id === id ? { ...c, ...change } : c)));
  }

  private set(counts: ReadonlyArray<QueuedCount>) {
    const saved = counts.filter((c) => c.state.tag === "saved");
    const old = new Set(saved.slice(0, -SAVED_SHOWN));
    this.counts = counts.filter((c) => !old.has(c));
    const unsaved = this.counts.filter((c) => c.state.tag !== "saved");
    this.store.write(
      unsaved.length === 0
        ? null
        : encodeStored(
            unsaved.map(({ id, entry, state, unsure }) => ({
              id,
              entry,
              // Read back after a reload in the middle of it, nobody knows whether it saved.
              unsure: unsure || state.tag === "sending",
              where: state.tag === "where",
              ...(state.tag === "refused" ? { why: state.why } : {}),
            })),
          ),
    );
    for (const listener of this.listeners) listener();
  }
}

/** The counts not saved yet, those with a question or a refusal included. */
export const unsavedCounts = (counts: ReadonlyArray<QueuedCount>) =>
  counts.filter((c) => c.state.tag !== "saved");

const isAlreadyCounted = Schema.is(AlreadyCounted);
const isPalletElsewhere = Schema.is(PalletElsewhere);

/** After this long without an answer the call is given up, and sent again under the same key. */
const ANSWER_MS = 30_000;

const sendCount =
  (registry: AtomRegistry.AtomRegistry, stocktakeId: number) =>
  async (entry: CountEntry, id: string): Promise<SendResult> => {
    // Held here, not by the screen, which may be left before the answer comes.
    const release = registry.mount(recordCountAtom);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      registry.set(recordCountAtom, {
        payload: sendsAgain({
          stocktakeId,
          quantity: entry.quantity,
          ...(entry.lineId !== null ? { lineId: entry.lineId } : { code: entry.code }),
          ...(entry.locationCode ? { locationCode: entry.locationCode as typeof Code.Type } : {}),
          ...(entry.foundHere ? { foundHere: true } : {}),
          ...(entry.ifCounted ? { ifCounted: entry.ifCounted } : {}),
          ...(entry.countsSeen ? { countsSeen: entry.countsSeen } : {}),
          ...(entry.elsewhere ? { elsewhere: entry.elsewhere } : {}),
        }),
        headers: { [SAVE_KEY_HEADER]: id },
        reactivityKeys: [stocktakeKey],
      });
      const exit = await Promise.race([
        Effect.runPromiseExit(
          AtomRegistry.getResult(registry, recordCountAtom, { suspendOnWaiting: true }),
        ),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => resolve(null), ANSWER_MS);
        }),
      ]);
      if (exit === null) return { tag: "lost" };
      if (Exit.isSuccess(exit)) return { tag: "saved", result: exit.value };
      const error = Option.getOrUndefined(Cause.findErrorOption(exit.cause));
      if (isAlreadyCounted(error)) return { tag: "asking", earlier: error };
      if (isPalletElsewhere(error)) return { tag: "elsewhere", pallet: error };
      // Not an answer about the count: the server wasn't reached, or the session has ended
      // (it is sent once they have signed in again), or the page is being left.
      if (
        error?._tag === "RpcClientError" ||
        error?._tag === "Unauthorized" ||
        Cause.hasInterruptsOnly(exit.cause)
      ) {
        return { tag: "lost" };
      }
      return {
        tag: "refused",
        why: describeCause(exit.cause, {
          NotFound: (e) =>
            e.entity === "Part or pallet"
              ? `There is no part or pallet ${e.key}. Check the number.`
              : "The count list has changed. Refresh and try again.",
        }),
      };
    } finally {
      clearTimeout(timer);
      release();
    }
  };

/** Storage can be blocked or full: the queue then lasts as long as the page. */
const browserStore = (key: string): CountStore => ({
  read: () => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  write: (text) => {
    try {
      if (text === null) localStorage.removeItem(key);
      else localStorage.setItem(key, text);
    } catch {
      // Kept in memory.
    }
  },
});

/** One queue per person and stocktake, for as long as the page is open. */
const queues = new Map<string, CountQueue>();

const queueFor = (registry: AtomRegistry.AtomRegistry, userId: string, stocktakeId: number) => {
  const key = `rl-one:counts:${userId}:${stocktakeId}`;
  let queue = queues.get(key);
  if (queue === undefined) {
    const made = new CountQueue(sendCount(registry, stocktakeId), browserStore(key));
    queues.set(key, made);
    window.addEventListener("online", () => void made.run());
    // Not while the screen asking for it is being drawn.
    queueMicrotask(() => void made.run());
    queue = made;
  }
  return queue;
};

const NONE: ReadonlyArray<QueuedCount> = [];
const noCounts = () => NONE;
const never = () => () => {};

/**
 * The signed-in user's queue for a stocktake, and what is in it. The server renders none: the
 * queue is the browser's.
 */
export function useCountQueue(stocktakeId: number): {
  readonly queue: CountQueue | null;
  readonly counts: ReadonlyArray<QueuedCount>;
} {
  const registry = useContext(RegistryContext);
  const { user } = useAccess();
  const queue = typeof window === "undefined" ? null : queueFor(registry, user.id, stocktakeId);
  const counts = useSyncExternalStore(
    queue?.subscribe ?? never,
    queue?.snapshot ?? noCounts,
    noCounts,
  );
  return { queue, counts };
}
