import { describe, expect, it } from "vitest";
import { historyText } from "../src/components/history/history-sheet";
import { dateTime } from "../src/lib/format";

describe("a value in History", () => {
  it("shows days and times as everywhere else, and leaves other text alone", () => {
    expect(historyText("2026-11-02")).toBe("11/02/26");
    const at = "2026-11-02T17:30:05.123456+00:00";
    expect(historyText(at)).toBe(dateTime(new Date(at)));
    for (const text of ["2026", "12.5", "ZZ-2026-11-02", "back_to_back", ""]) {
      expect(historyText(text)).toBe(text);
    }
  });
});
