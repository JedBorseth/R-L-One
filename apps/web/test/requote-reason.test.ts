import type { IsoDate } from "@rl-one/domain";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultRequoteReason } from "@/components/quotes/requote-reason";
import { todayIso } from "@/lib/format";

describe("requote default reason", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("uses the Vancouver date, not UTC, for today", () => {
    // 5pm on 15 December in Vancouver is already 16 December in UTC.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-16T01:00:00Z"));
    expect(todayIso()).toBe("2026-12-15");
    expect(defaultRequoteReason({ status: "sent", validUntil: "2026-12-15" as IsoDate })).toBe(
      "pricing",
    );
    expect(defaultRequoteReason({ status: "sent", validUntil: "2026-12-14" as IsoDate })).toBe(
      "expired",
    );
  });

  it("only calls a sent quote expired", () => {
    expect(
      defaultRequoteReason({ status: "draft", validUntil: "2026-01-01" as IsoDate }, "2026-12-15"),
    ).toBe("pricing");
  });
});
