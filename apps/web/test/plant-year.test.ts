import { describe, expect, it } from "vitest";
import { closedDaysWords, plantClosedDays } from "../src/components/setup/plant-year.ts";

const machines = ["ZZA", "ZZB", "ZZC"].map((code) => ({ code, active: true }));
const old = { code: "ZZOLD", active: false };
const on = (day: string, machineCode: string | null, hours = 0) =>
  ({ day, machineCode, hours }) as Parameters<typeof plantClosedDays>[0][number];

describe("the plant's closed days of a year", () => {
  it("are its own, and those most machines in use are closed on", () => {
    expect(
      plantClosedDays(
        [
          on("2033-12-26", null),
          on("2033-07-01", "ZZA"),
          on("2033-07-01", "ZZB"),
          // One machine down, one in use and one that is not, and a short day: not closures.
          on("2033-08-02", "ZZA"),
          on("2033-08-03", "ZZA"),
          on("2033-08-03", "ZZOLD"),
          on("2033-12-24", "ZZA", 4),
          on("2033-12-24", "ZZB", 4),
          // The plant's own day wins over its machines'.
          on("2033-09-30", "ZZA"),
          on("2033-09-30", "ZZB"),
          on("2033-09-30", null, 8),
        ],
        [...machines, old],
      ),
    ).toEqual(["2033-07-01", "2033-12-26"]);
  });

  it("are said with the year, or that there are none yet", () => {
    expect(closedDaysWords(2033, ["2033-01-01", "2033-07-01"])).toBe(
      "2033 has 2 closed days (01/01/33, 07/01/33): add the rest if any are missing.",
    );
    expect(closedDaysWords(2034, [])).toBe("2034 has no closed days: add its holidays.");
  });
});
