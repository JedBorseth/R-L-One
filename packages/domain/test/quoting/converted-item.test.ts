import { describe, expect, it } from "vitest";
import { convertedDescription, freightEach, shopFloorNotes } from "../../src/quoting/index.ts";

describe("what an item made from a quote is called", () => {
  const box = { title: "SW RSC 12 × 9 × 13 ID", dims: { length: 12, width: 9, depth: 13 } };
  const worked = "SW RSC 12 × 9 × 13 ID · 32 ECT C kraft";

  it("keeps the title somebody typed, with the size when the title leaves it out", () => {
    expect(convertedDescription(" ZZ tray for lids ", worked, box)).toBe(
      "ZZ tray for lids, SW RSC 12 × 9 × 13 ID",
    );
    expect(convertedDescription("ZZ lid 12x9x13", worked, box)).toBe("ZZ lid 12x9x13");
    expect(convertedDescription("", worked, box)).toBe(worked);
  });

  it("knows a size the title rounds", () => {
    const pad = { title: "Pad 38.625 × 12", dims: { length: 38.625, width: 12 } };
    expect(convertedDescription("ZZ pad 12 x 38.63", "", pad)).toBe("ZZ pad 12 x 38.63");
  });
});

describe("job notes on shop paper", () => {
  it("leaves out money typed in outside work and extras, and nothing else", () => {
    expect(
      shopFloorNotes(
        [
          "Extras: ZZ insert at 500/h, $156.50/h, ZZ tape ($0.12 each)",
          "Outside work: ZZ foil at US$1,200 per lot",
          "Collect $40 deposit on pallets",
        ].join("\n"),
      ),
    ).toBe(
      [
        "Extras: ZZ insert at 500/h, ZZ tape",
        "Outside work: ZZ foil",
        "Collect $40 deposit on pallets",
      ].join("\n"),
    );
  });
});

describe("the truck freight beside a price", () => {
  it("is the break's own, and none when the quote works none out", () => {
    const result = { columns: [{ values: { freightPc: 0.25 } }, { values: { freightPc: 0 } }, {}] };
    expect([1, 2, 3, 4].map((seq) => freightEach(result, seq))).toEqual([0.25, null, null, null]);
  });
});
