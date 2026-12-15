import { afterEach, describe, expect, it, vi } from "vitest";
import { matchScreens } from "../src/components/app/command-search.ts";
import {
  habitsFirst,
  habitsIn,
  type MenuUsage,
  readMenuUsage,
  recordUse,
  screenOpened,
  withUse,
} from "../src/components/app/menu-usage.ts";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 15);

/** The usage after each `[id, days ago]`, oldest first. */
const after = (...uses: ReadonlyArray<readonly [string, number]>) =>
  uses.reduce<MenuUsage>((usage, [id, days]) => withUse(usage, id, NOW - days * DAY), {});

const fakeStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
};

afterEach(() => vi.unstubAllGlobals());

describe("habits", () => {
  it("are listed most used first, and take more than one use", () => {
    const usage = after(
      ["once", 0],
      ["two", 0],
      ["three", 0],
      ["two", 0],
      ["three", 0],
      ["three", 0],
    );
    expect(habitsIn(usage, NOW)).toEqual(["three", "two"]);
  });

  it("need their second use within four weeks, and fade without more", () => {
    expect(habitsIn(after(["a", 27], ["a", 0]), NOW)).toEqual(["a"]);
    expect(habitsIn(after(["a", 29], ["a", 0]), NOW)).toEqual([]);
    expect(habitsIn(after(["a", 9], ["a", 9]), NOW)).toEqual(["a"]);
    expect(habitsIn(after(["a", 10], ["a", 10]), NOW)).toEqual([]);
  });

  it("follow what is used now over what was used more, long ago", () => {
    const old = Array.from({ length: 6 }, () => ["old", 42] as const);
    expect(habitsIn(after(...old), NOW - 42 * DAY)).toEqual(["old"]);
    expect(habitsIn(after(...old, ["new", 1], ["new", 0]), NOW)).toEqual(["new"]);
  });

  it("don't grow when the clock goes back", () => {
    expect(habitsIn(after(["once", 0]), NOW - 365 * DAY)).toEqual([]);
  });

  it("are forgotten once long unused", () => {
    expect(Object.keys(after(["gone", 71], ["kept", 69], ["new", 0]))).toEqual(["kept", "new"]);
  });

  it("order equally good matches, never above a better one", () => {
    const screens = [
      { title: "Stock" },
      { title: "Stock board" },
      { title: "Stock jobs" },
      { title: "Low stock" },
    ];
    const sorted = habitsFirst(screens, ["Low stock", "Stock jobs"], (s) => s.title);
    expect(matchScreens("stock", sorted).map((s) => s.title)).toEqual([
      "Stock",
      "Stock jobs",
      "Stock board",
      "Low stock",
    ]);
  });
});

describe("screenOpened", () => {
  it("is the screen gone to from another", () => {
    expect(screenOpened("/", "/orders")?.to).toBe("/orders");
    expect(screenOpened("/orders/12", "/orders")?.to).toBe("/orders");
  });

  it("is nothing for the same page or a record", () => {
    expect(screenOpened("/orders", "/orders")).toBeUndefined();
    expect(screenOpened("/", "/orders/12")).toBeUndefined();
    expect(screenOpened("/", "/nowhere")).toBeUndefined();
  });
});

describe("stored usage", () => {
  it("is kept for each user of a shared computer", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    recordUse("user-a", "screen /orders");
    recordUse("user-b", "screen /stock");
    recordUse("user-a", "screen /orders");
    expect(habitsIn(readMenuUsage("user-a"), Date.now())).toEqual(["screen /orders"]);
    expect(Object.keys(readMenuUsage("user-b"))).toEqual(["screen /stock"]);
  });

  it("reads junk as none", () => {
    for (const junk of ["", "{", "null", "[]", '{"screen /":3}', '{"screen /":{"score":"9"}}']) {
      vi.stubGlobal("localStorage", fakeStorage({ "rl-one:menu-usage:user-a": junk }));
      expect(readMenuUsage("user-a")).toEqual({});
    }
  });

  it("does without storage", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    expect(readMenuUsage("user-a")).toEqual({});
    expect(() => recordUse("user-a", "screen /orders")).not.toThrow();
  });
});
