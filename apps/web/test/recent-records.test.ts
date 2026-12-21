import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeRecents,
  forgetRecord,
  openableRecents,
  RECENT_QUOTES,
  type RecentRecord,
  readRecents,
  rememberRecord,
  withRecent,
} from "../src/components/app/recent-records.ts";

const order = (key: string): RecentRecord => ({
  kind: "order",
  key,
  number: key,
  title: "ZZ Cartons",
  subtitle: "ZZPO-1",
  accountCode: "ZZA",
});

/** A stand-in for the browser's storage. */
const fakeStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial));
  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
  };
};

afterEach(() => vi.unstubAllGlobals());

describe("recent records", () => {
  it("lists the last opened first, once, six at most", () => {
    const keys = ["1", "2", "3", "4", "5", "6", "7", "3"];
    const records = keys.reduce<ReadonlyArray<RecentRecord>>(
      (all, key) => withRecent(all, order(key)),
      [],
    );
    expect(records.map((r) => r.key)).toEqual(["3", "7", "6", "5", "4", "2"]);
  });

  it("stores only what lists and opens a record", () => {
    const hit = { ...order("1"), status: "open", isOpen: true, date: "2026-12-01" };
    expect(withRecent([], hit)).toEqual([order("1")]);
  });

  it("keeps each user's to themselves and clears another's", () => {
    const storage = fakeStorage();
    vi.stubGlobal("localStorage", storage);
    rememberRecord("user-a", order("1"));
    expect(readRecents("user-a")).toEqual([order("1")]);
    expect(readRecents("user-b")).toEqual([]);
    expect(storage.values.size).toBe(0);
  });

  it("reads junk as none", () => {
    for (const junk of [
      "",
      "{",
      "null",
      "[]",
      '{"user":"user-a","records":[{"kind":"spaceship"}]}',
      '{"user":"user-a"}',
    ]) {
      expect(decodeRecents(junk, "user-a")).toBeUndefined();
      vi.stubGlobal("localStorage", fakeStorage({ "rl-one:recent-records": junk }));
      expect(readRecents("user-a")).toEqual([]);
    }
    expect(decodeRecents(null, "user-a")).toBeUndefined();
  });

  it("keeps recent quotes apart from the menu's, and forgets a deleted one", () => {
    vi.stubGlobal("localStorage", fakeStorage());
    const quote = (key: string): RecentRecord => ({ ...order(key), kind: "quote" });
    rememberRecord("user-a", order("1"));
    rememberRecord("user-a", quote("1"), RECENT_QUOTES);
    rememberRecord("user-a", quote("2"), RECENT_QUOTES);
    expect(readRecents("user-a", RECENT_QUOTES)).toEqual([quote("2"), quote("1")]);
    forgetRecord("user-a", quote("2"), RECENT_QUOTES);
    expect(readRecents("user-a", RECENT_QUOTES)).toEqual([quote("1")]);
    expect(readRecents("user-a")).toEqual([order("1")]);
  });

  it("does without storage", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked, removeItem: blocked });
    expect(readRecents("user-a")).toEqual([]);
    expect(() => rememberRecord("user-a", order("1"))).not.toThrow();
  });

  it("leaves out kinds the user can no longer open", () => {
    const invoice: RecentRecord = { ...order("9"), kind: "invoice" };
    expect(openableRecents([order("1"), invoice], ["orders.view"])).toEqual([order("1")]);
  });
});
