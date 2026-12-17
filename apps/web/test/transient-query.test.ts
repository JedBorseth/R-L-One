import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteLiveChange } from "../src/lib/live-queries.ts";
import { globalSearchAtom } from "../src/rpc/search.ts";

/** A call to `/rpc` the test answers or leaves hanging. */
interface Call {
  readonly query: string;
  readonly signal: AbortSignal;
  readonly answer: () => void;
}

/** Stands in for `fetch`: every RPC call waits until the test answers it. */
const stubFetch = () => {
  const calls: Array<Call> = [];
  vi.stubGlobal("location", new URL("http://localhost/"));
  vi.stubGlobal(
    "fetch",
    (_url: unknown, init: RequestInit) =>
      new Promise<Response>((resolve, reject) => {
        const request = JSON.parse(String(init.body)) as {
          readonly id: string;
          readonly payload: { readonly query: string };
        };
        const signal = init.signal as AbortSignal;
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        calls.push({
          query: request.payload.query,
          signal,
          answer: () =>
            resolve(
              Response.json([
                {
                  _tag: "Exit",
                  requestId: request.id,
                  exit: { _tag: "Success", value: { hits: [], approximate: false } },
                },
              ]),
            ),
        });
      }),
  );
  return calls;
};

/** Lets the registry and the RPC client run what they have scheduled, and `ms` pass. */
const settle = (ms = 20) => vi.advanceTimersByTimeAsync(ms);

describe("the ⌘K search query", () => {
  let calls: Array<Call>;
  beforeEach(() => {
    vi.useFakeTimers();
    calls = stubFetch();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("aborts a search nobody reads any more", async () => {
    const registry = AtomRegistry.make();
    const stopAc = registry.subscribe(globalSearchAtom({ query: "ZZac" }), () => {});
    await settle();
    expect(calls.map((call) => call.query)).toEqual(["ZZac"]);

    // Newer text settled: the menu reads the new search and lets the old one go.
    const stopAcme = registry.subscribe(globalSearchAtom({ query: "ZZacme" }), () => {});
    stopAc();
    await settle();
    expect(calls.map((call) => [call.query, call.signal.aborted])).toEqual([
      ["ZZac", true],
      ["ZZacme", false],
    ]);

    // The menu closed.
    stopAcme();
    await settle();
    expect(calls[1]!.signal.aborted).toBe(true);
    registry.dispose();
  });

  it("is not kept once unread, nor fetched again when the database changes", async () => {
    const registry = AtomRegistry.make();
    const atom = globalSearchAtom({ query: "ZZacme" });
    const stop = registry.subscribe(atom, () => {});
    await settle();
    calls[0]!.answer();
    await settle();
    expect(AsyncResult.isSuccess(registry.get(atom))).toBe(true);

    // A live query would be fetched again within a few seconds.
    noteLiveChange();
    await settle(60_000);
    expect(calls).toHaveLength(1);

    stop();
    await settle();
    // Read again, it asks the server again rather than showing a kept result.
    const again = registry.subscribe(globalSearchAtom({ query: "ZZacme" }), () => {});
    await settle();
    expect(calls).toHaveLength(2);
    again();
    registry.dispose();
  });
});
