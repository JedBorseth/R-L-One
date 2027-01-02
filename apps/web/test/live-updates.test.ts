import type { RealtimeClient, SealedLiveQuery } from "@neon/realtime/client";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lastKnown } from "../src/components/floor/live.ts";
import { holdLiveQueries, noteLiveChange } from "../src/lib/live-queries.ts";
import { type LiveAnswer, markerOf, startLiveUpdates } from "../src/lib/live-updates.ts";
import { RlOneClient, revalidatingForTests, writeTrackingForTests } from "../src/rpc-client.ts";
import { stubBrowser } from "./support/rpc.ts";

const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Something changes in the database, and `ms` pass. */
const change = (ms: number) => {
  noteLiveChange();
  return pass(ms);
};

/** What a test left mounted or listening, closed when it ends. */
let closing: Array<() => void> = [];

type Result = AsyncResult.AsyncResult<unknown, unknown>;

// Each test starts a minute after the last one ended, so none sees another's write.
let clock = Date.now();
beforeEach(() => {
  clock += 60_000;
  vi.useFakeTimers({ now: clock });
});
afterEach(() => {
  for (const close of closing) close();
  closing = [];
  clock = Date.now();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * A mounted query whose server answers come from `answers` (the last one repeats), each taking
 * `takesMs`, and what a screen showing it was given.
 */
const mountQuery = (
  answers: ReadonlyArray<() => Result>,
  { takesMs = 50, staleMs = 30_000 } = {},
) => {
  let fetches = 0;
  const source = Atom.make((get): Result => {
    const previous = get.self<Result>();
    const answer = answers[Math.min(fetches, answers.length - 1)]!;
    fetches += 1;
    const timer = setTimeout(() => get.setSelf(answer()), takesMs);
    get.addFinalizer(() => clearTimeout(timer));
    return AsyncResult.waitingFrom(previous);
  }).pipe(Atom.setIdleTTL("5 minutes"));
  const registry = AtomRegistry.make();
  const shown: Array<Result> = [];
  const live = revalidatingForTests(source, staleMs);
  const unmount = registry.subscribe(live, (value) => shown.push(value), { immediate: true });
  closing.push(unmount);
  return {
    fetches: () => fetches,
    shown,
    last: () => shown.at(-1)!,
    source: () => registry.get(source),
    /** Fetches it again as a screen does when asked to: `useAtomRefresh`, a reactivity key. */
    refresh: () => registry.refresh(live),
    /** Mounts it once more after every reader has gone, and what it shows at once. */
    remount: () => {
      let first: Result | undefined;
      registry.subscribe(live, (value) => (first ??= value), { immediate: true })();
      return first!;
    },
    unmount,
  };
};

const ok = (value: unknown) => () => AsyncResult.success(value, { timestamp: Date.now() });

describe("a mounted query", () => {
  it("tells no reader when the answer is the same, and tells them once when it changed", async () => {
    const lines = () => ({ lines: [{ id: 1, due: new Date(0) }] });
    const query = mountQuery([ok(lines()), ok(lines()), ok({ lines: [{ id: 2 }] })]);
    await pass(5_000);
    const first = query.last();
    const before = query.shown.length;
    await change(5_000);
    expect(query.fetches()).toBe(2);
    expect(query.shown).toHaveLength(before);
    expect(query.last()).toBe(first);
    await change(5_000);
    expect(query.fetches()).toBe(3);
    expect(query.shown).toHaveLength(before + 1);
    expect(query.last()).toMatchObject({ waiting: false, value: { lines: [{ id: 2 }] } });
  });

  it("counts its age from the latest fetch, though the answer was the same", async () => {
    const query = mountQuery([ok({ qty: 1 }), ok({ qty: 1 })]);
    await pass(25_000);
    await change(10_000); // 35 s after the first fetch, 10 s after the second
    expect(query.fetches()).toBe(2);
    expect(writeTrackingForTests.isStale(query.source(), 30_000)).toBe(false);
    query.unmount();
    await pass(1_000);
    const again = query.remount();
    if (!AsyncResult.isSuccess(again)) throw new Error("failed");
    expect(Date.now() - again.timestamp).toBeLessThan(12_000);
    await pass(1_000);
    expect(query.fetches()).toBe(2);
  });

  it("shows a refetch that was asked for as loading, and clears it on the same answer", async () => {
    const query = mountQuery([ok({ qty: 1 }), ok({ qty: 1 })]);
    await pass(5_000);
    const first = query.last();
    const before = query.shown.length;
    query.refresh();
    await pass(1_000);
    expect(query.shown.slice(before).map((r) => r.waiting)).toEqual([true, false]);
    const last = query.last();
    if (!AsyncResult.isSuccess(first) || !AsyncResult.isSuccess(last)) throw new Error("failed");
    expect(last.value).toBe(first.value);
    expect(last.timestamp).toBeGreaterThan(first.timestamp);
  });

  it("clears an error when the same answer comes after it", async () => {
    const gone = () => AsyncResult.failure(Cause.fail({ _tag: "NotFound" })) as Result;
    const query = mountQuery([ok({ qty: 1 }), gone, ok({ qty: 1 })]);
    await pass(5_000);
    await change(5_000);
    expect(query.last()._tag).toBe("Failure");
    await change(5_000);
    expect(query.last()).toMatchObject({ _tag: "Success", waiting: false, value: { qty: 1 } });
  });

  // The shop floor locks its buttons after an action until what it shows was fetched since
  // (`locked` in floor-screen.tsx), also when the answer is the same as before.
  it.each([
    ["on its own", false],
    ["while a live refetch is running, which it joins", true],
  ])("unlocks the shop floor on an equal answer to a refetch %s", async (_, joins) => {
    RlOneClient.mutation("pauseTimer");
    const query = mountQuery([ok({ paused: true })], { takesMs: 1_000 });
    const fetchedAt = () => lastKnown(query.last())!.fetchedAt;
    await pass(5_000);
    if (joins) {
      await change(700);
    }
    expect(query.source().waiting).toBe(joins);
    await Effect.runPromise(writeTrackingForTests.trackWrites("pauseTimer", Effect.void));
    query.refresh();
    await pass(5);
    const changedAt = Date.now();
    expect(fetchedAt() < changedAt).toBe(true);
    await pass(10_000);
    expect(fetchedAt() < changedAt).toBe(false);
    // Once shown, later equal answers are quiet again.
    const shown = query.shown.length;
    const fetched = query.fetches();
    await change(10_000);
    expect(query.fetches()).toBe(fetched + 1);
    expect(query.shown).toHaveLength(shown);
  });

  it("is not fetched on every change of a burst, and catches up after it", async () => {
    const query = mountQuery([ok(1), ok(2), ok(3)]);
    await pass(5_000);
    for (let i = 0; i < 20; i++) {
      await change(100);
    }
    expect(query.fetches()).toBe(2);
    await pass(5_000);
    expect(query.fetches()).toBe(3);
  });

  it("is given a rest of four times what it took, when it is slow", async () => {
    const query = mountQuery([ok(1), ok(2), ok(3)], { takesMs: 5_000 });
    await pass(10_000);
    await change(6_000); // fetched and answered
    expect(query.fetches()).toBe(2);
    await change(15_000);
    expect(query.fetches()).toBe(2);
    await pass(10_000);
    expect(query.fetches()).toBe(3);
  });

  it("waits while a form holds it, then catches up", async () => {
    const query = mountQuery([ok(1), ok(2)]);
    await pass(5_000);
    const release = holdLiveQueries();
    await change(60_000);
    expect(query.fetches()).toBe(1);
    release();
    await pass(1_000);
    expect(query.fetches()).toBe(2);
  });

  it("changes nothing through an outage and the same answer after it, then catches up", async () => {
    const unreachable = () => AsyncResult.failure(Cause.fail({ _tag: "RpcClientError" })) as Result;
    const query = mountQuery([ok({ qty: 1 }), unreachable, ok({ qty: 1 }), ok({ qty: 2 })]);
    await pass(5_000);
    const before = query.shown.length;
    await change(25_000);
    expect(query.fetches()).toBe(3);
    expect(query.shown).toHaveLength(before);
    await change(5_000);
    expect(query.shown).toHaveLength(before + 1);
    expect(query.last()).toMatchObject({ _tag: "Success", waiting: false, value: { qty: 2 } });
  });

  it("is left alone once unmounted", async () => {
    const query = mountQuery([ok(1)]);
    await pass(5_000);
    query.unmount();
    await change(10_000);
    expect(query.fetches()).toBe(1);
  });
});

const sealed = {
  capability: "c",
  expiresAt: 1,
  queryFingerprint: "f",
} as unknown as SealedLiveQuery<{
  txid: string;
}>;

/** An answer that says where to follow the changes live. */
const withRealtime = (marker: string): LiveAnswer => ({
  marker,
  realtime: { url: "wss://zz", query: sealed, renewInMs: 50_000 },
});

/** A Realtime connection the test drives. */
const fakeRealtime = () => {
  const connections: Array<{
    emit: (status: string, txids?: ReadonlyArray<number>) => void;
    renewed: number;
    closed: boolean;
  }> = [];
  const connect = async () => {
    let state = { status: "connecting" };
    let listener: (snapshot: unknown) => void = () => {};
    const connection = {
      renewed: 0,
      closed: false,
      emit: (status: string, txids?: ReadonlyArray<number>) => {
        state = { status };
        listener({ status, data: txids?.map((txid) => ({ txid: String(txid) })) });
      },
    };
    connections.push(connection);
    return {
      subscribe: () => ({
        getState: () => state,
        onChange: (f: typeof listener) => {
          listener = f;
        },
        renew: async () => {
          connection.renewed += 1;
        },
      }),
      close: () => {
        connection.closed = true;
      },
    } as unknown as RealtimeClient;
  };
  return { connect, connections };
};

describe("following the change feed", () => {
  let browser: ReturnType<typeof stubBrowser>;
  beforeEach(() => {
    browser = stubBrowser();
  });

  /** Follows the changes until the test ends, or it stops. */
  const follow = (options: Omit<Parameters<typeof startLiveUpdates>[0], "onChange">) => {
    const onChange = vi.fn();
    const stop = startLiveUpdates({ onChange, ...options });
    closing.push(stop);
    return { onChange, stop };
  };

  it("asks every ten seconds without Realtime, and reports only what moved", async () => {
    let marker = "1:7";
    const ask = vi.fn(async (): Promise<LiveAnswer> => ({ marker }));
    const { onChange, stop } = follow({ ask });
    await pass(30_500);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(onChange).not.toHaveBeenCalled();
    marker = "2:15";
    await pass(10_000);
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    await pass(60_000);
    expect(ask).toHaveBeenCalledTimes(5);
  });

  it("hears changes over Realtime and renews the query before it lapses", async () => {
    const { connect, connections } = fakeRealtime();
    const ask = vi.fn(async () => withRealtime(markerOf([{ txid: "7" }])));
    const { onChange, stop } = follow({ ask, connect });
    await pass(0);
    connections[0]!.emit("live", [7]); // where the first answer already stood
    expect(onChange).not.toHaveBeenCalled();
    connections[0]!.emit("live", [7, 8]);
    expect(onChange).toHaveBeenCalledTimes(1);
    await pass(61_000);
    expect(connections).toHaveLength(1);
    expect(connections[0]!.renewed).toBe(2);
    // The polled marker, older than the live one, is not taken for a change.
    expect(onChange).toHaveBeenCalledTimes(1);
    stop();
    expect(connections[0]!.closed).toBe(true);
  });

  it("tells someone starting to edit from a change to the data", async () => {
    const answer = { marker: "1:7", editingMarker: "0:0" };
    const onEditing = vi.fn();
    const { onChange } = follow({ onEditing, ask: async () => ({ ...answer }) });
    await pass(500);
    answer.editingMarker = "1:8";
    await pass(10_000);
    expect([onChange.mock.calls.length, onEditing.mock.calls.length]).toEqual([0, 1]);
    answer.marker = "2:16";
    await pass(10_000);
    expect([onChange.mock.calls.length, onEditing.mock.calls.length]).toEqual([1, 1]);
  });

  it("connects again after an error, and catches up on what it missed", async () => {
    const { connect, connections } = fakeRealtime();
    let marker = markerOf([{ txid: "7" }]);
    const { onChange } = follow({ connect, ask: async () => withRealtime(marker) });
    await pass(0);
    connections[0]!.emit("live", [7]);
    marker = markerOf([{ txid: "7" }, { txid: "9" }]);
    connections[0]!.emit("error");
    await pass(2_500);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(connections).toHaveLength(2);
    expect(connections[0]!.closed).toBe(true);
  });

  it("asks nothing while the tab is hidden, and at once when it is shown", async () => {
    const ask = vi.fn(async (): Promise<LiveAnswer> => ({ marker: "0:0" }));
    follow({ ask });
    await pass(1_000);
    browser.show(false);
    await pass(120_000);
    expect(ask).toHaveBeenCalledTimes(1);
    browser.show(true);
    await pass(0);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("says once that asking fails or is refused, until it works again", async () => {
    const answers = ["ok", "down", "down", "signed out", "ok", "signed out", "signed out"];
    const ask = vi.fn(async (): Promise<LiveAnswer | null> => {
      const answer = answers.shift() ?? "ok";
      if (answer === "down") throw new Error("offline");
      return answer === "ok" ? { marker: "0:0" } : null;
    });
    const onTrouble = vi.fn();
    follow({ onTrouble, ask });
    await pass(9_000);
    expect(onTrouble).not.toHaveBeenCalled();
    await pass(80_000); // down, down, signed out
    expect(ask).toHaveBeenCalledTimes(4);
    expect(onTrouble).toHaveBeenCalledTimes(1);
    await pass(80_000); // ok, signed out
    expect(onTrouble).toHaveBeenCalledTimes(2);
    await pass(70_000); // signed out still
    expect(answers).toEqual([]);
    expect(onTrouble).toHaveBeenCalledTimes(2);
  });

  it("does not take Neon refusing the connection for the server being down", async () => {
    const connect = vi.fn(async () => {
      throw new Error("refused");
    });
    const onTrouble = vi.fn();
    follow({ onTrouble, connect, ask: async () => withRealtime("0:0") });
    await pass(30_500);
    expect(connect).toHaveBeenCalledTimes(4);
    expect(onTrouble).not.toHaveBeenCalled();
  });
});
