import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { todayIso } from "../src/lib/format.ts";
import { registerLiveQuery } from "../src/lib/live-queries.ts";
import { onNewDay } from "../src/lib/today.ts";

/** Half a minute before midnight at the plant, where the clocks stay seven hours behind UTC. */
const BEFORE = new Date("2026-12-31T23:59:30-07:00");
const MINUTE = 60_000;

describe("a screen left open over midnight", () => {
  let page: EventTarget & { visibilityState: string };
  let days: Array<string>;
  let fetches: number;
  let close: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(BEFORE);
    page = Object.assign(new EventTarget(), { visibilityState: "visible" });
    vi.stubGlobal("document", page);
    days = [];
    fetches = 0;
    const stopListening = onNewDay(() => days.push(todayIso()));
    const stopFetching = registerLiveQuery({
      due: false,
      readyAt: () => 0,
      refresh: () => {
        fetches += 1;
      },
    });
    close = () => {
      stopListening();
      stopFetching();
    };
  });
  afterEach(() => {
    close();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("goes to the new day at the plant's midnight, once, and fetches its lists again", async () => {
    expect(todayIso()).toBe("2026-12-31");
    await vi.advanceTimersByTimeAsync(25_000);
    expect(days).toEqual([]);
    expect(fetches).toBe(0);
    await vi.advanceTimersByTimeAsync(25_000);
    expect(days).toEqual(["2027-01-01"]);
    expect(fetches).toBe(1);
    // Once more when a server a little behind this clock has the new day too, and no more.
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(fetches).toBe(2);
    await vi.advanceTimersByTimeAsync(60 * MINUTE);
    expect(days).toHaveLength(1);
    expect(fetches).toBe(2);
  });

  it("catches up when the computer slept through midnight", () => {
    vi.setSystemTime(new Date("2027-01-01T07:05:00-07:00"));
    page.dispatchEvent(new Event("visibilitychange"));
    expect(days).toEqual(["2027-01-01"]);
  });

  it("stops looking once no screen shows today", async () => {
    close();
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(days).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
