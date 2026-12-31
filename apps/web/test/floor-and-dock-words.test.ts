import { describe, expect, it } from "vitest";
import { sheetsText, sinceText } from "@/components/forklift/model";
import { floorAlertGaps } from "@/components/setup/floor-alerts-notice";
import { palletNumber } from "@/components/stock/move-pallet-dialog";
import { tripWeightText, unweighedText } from "@/components/trips/trip-rows";
import { stockReference } from "@/lib/format";
import { countWord } from "@/lib/units";

describe("a trip's weight", () => {
  const trip = {
    weightLb: 1840,
    weightEstimated: false,
    stopsWithoutWeight: 0,
    linesWithoutWeight: 0,
  };
  it("is only the least it can be while some of the load has none", () => {
    expect(unweighedText(trip)).toBeNull();
    expect(tripWeightText(trip)).toBe("1,840 lb");
    expect(tripWeightText({ ...trip, stopsWithoutWeight: 2, linesWithoutWeight: 1 })).toBe(
      "at least 1,840 lb, weight unknown for 2 stops and 1 line",
    );
  });
});

describe("the shop floor's alerts", () => {
  const nobody = [{ people: [], roles: [] }];
  it("names what is off, and that nobody is set", () => {
    const off = floorAlertGaps([{ on: false }], { machines: [{ on: false }], recipients: nobody });
    expect(off).toHaveLength(3);
    expect(off[0]).toMatch(/^Sheet requests are off/);
    expect(off[1]).toMatch(/^Problem reports are off/);
    expect(off[2]).toMatch(/^No one is set to be alerted/);
  });
  it("is quiet once they are on and someone is set", () => {
    expect(
      floorAlertGaps([{ on: false }, { on: true }], {
        machines: [{ on: true }],
        recipients: [...nobody, { people: [], roles: ["manager"] }],
      }),
    ).toEqual([]);
  });
});

describe("words on the floor and the forklift", () => {
  it("counts and dates in plain words", () => {
    const now = Date.parse("2026-12-31T12:00:00Z");
    expect(sinceText(new Date(now - 5_000), now)).toBe("just now");
    expect(sinceText(new Date(now - 12 * 60_000), now)).toBe("12 min ago");
    expect(sheetsText(1)).toBe("1 sheet");
    expect(sheetsText(1250)).toBe("1,250 sheets");
    expect([countWord("EAC", 1), countWord("EAC", 85), countWord("LB", 2)]).toEqual([
      "pc",
      "pcs",
      "lb",
    ]);
    expect(stockReference("WO 10079 receipt 4")).toBe("Job 10079 receipt 4");
    expect(stockReference("TWO 10")).toBe("TWO 10");
  });
  it("takes a pallet number as its load tag's barcode gives it", () => {
    expect(palletNumber(" #1204 ")).toBe(1204);
    expect(palletNumber("WO 12")).toBeNull();
    expect(palletNumber("0")).toBeNull();
  });
});
