import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RlOneClient, writeTrackingForTests } from "../src/rpc-client.ts";

const { trackWrites, isStale } = writeTrackingForTests;

const STALE_MS = 30_000;

/** A result fetched a second ago (after any earlier test's write), so still fresh by age. */
const fetchedJustNow = () => {
  const cached = AsyncResult.success("cached", { timestamp: Date.now() });
  vi.advanceTimersByTime(1_000);
  return cached;
};

describe("the RPC cache's write tracking", () => {
  // Each test starts a minute after the last one ended, so none sees another's write.
  let clock = Date.now();
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    clock += 60_000;
    vi.setSystemTime(clock);
  });
  afterEach(() => {
    clock = Date.now();
    vi.useRealTimers();
  });

  it("leaves cached results fresh after a read run on demand", async () => {
    RlOneClient.lookup("listSpecs");
    const cached = fetchedJustNow();
    expect(isStale(cached, STALE_MS)).toBe(false);
    await Effect.runPromise(trackWrites("listSpecs", Effect.void));
    expect(isStale(cached, STALE_MS)).toBe(false);
  });

  it("marks cached results stale after a mutation", async () => {
    RlOneClient.mutation("createQuote");
    const cached = fetchedJustNow();
    expect(isStale(cached, STALE_MS)).toBe(false);
    await Effect.runPromise(trackWrites("createQuote", Effect.void));
    expect(isStale(cached, STALE_MS)).toBe(true);
  });

  it("marks them stale after a mutation that fails", async () => {
    RlOneClient.mutation("deleteQuote");
    const cached = fetchedJustNow();
    await Effect.runPromiseExit(trackWrites("deleteQuote", Effect.fail("NotFound")));
    expect(isStale(cached, STALE_MS)).toBe(true);
  });
});

/** Every file under `dir`, recursively. */
const sourceFiles = (dir: string): Array<string> =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? sourceFiles(join(dir, entry.name))
      : /\.tsx?$/.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );

describe("RlOneClient.mutation", () => {
  it("is not used for reads, which would mark every cached screen stale", () => {
    const readLike = /^(list|get|find|search|preview|summarize|lookup|floorJob\b)/;
    const misused = sourceFiles(join(import.meta.dirname, "../src")).flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(/\.mutation\(\s*"(\w+)"/g)]
        .map((m) => m[1] ?? "")
        .filter((tag) => readLike.test(tag) || tag.endsWith("Defaults"))
        .map((tag) => `${tag} in ${file}`),
    );
    expect(misused).toEqual([]);
  });
});
