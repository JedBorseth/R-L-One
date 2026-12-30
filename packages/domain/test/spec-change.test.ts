import { describe, expect, it } from "vitest";
import { SpecDesignPatch } from "../src/Spec.ts";
import { changedDesign, groupedDesignFields, listChanges, specChanges } from "../src/SpecChange.ts";

describe("specChanges", () => {
  // A design field nobody grouped would change without a reason, a void job sheet or a notice.
  it("knows what every design field means, once", () => {
    expect([...groupedDesignFields].sort()).toEqual(Object.keys(SpecDesignPatch.fields).sort());
  });

  it("asks why only for what is made and the price unit", () => {
    const before = { length16ths: 192, palletQty: 200, straps: 1, priceUnitCode: "M" };
    const plain = specChanges(before, { palletQty: 250, straps: 2, length16ths: 192 });
    expect(plain).toMatchObject({ all: ["pallet", "packing"], asks: [], made: [], costing: [] });
    const made = specChanges(before, { ...before, length16ths: 200, priceUnitCode: "EA" });
    expect(made).toMatchObject({
      asks: ["size", "price unit"],
      made: ["size"],
      costing: ["size"],
      route: [],
    });
  });

  it("compares lists by what they hold, and ignores what is left out", () => {
    const before = { colours: ["Black"], millScores16ths: [82, 132, 82], dieRef: "ZZ-1" };
    expect(changedDesign(before, { colours: ["Black"], millScores16ths: [82, 132, 83] })).toEqual({
      millScores16ths: [82, 132, 83],
    });
  });

  it("lists changes as a sentence", () => {
    expect([["size"], ["size", "die"], ["size", "board", "die"]].map(listChanges)).toEqual([
      "size",
      "size and die",
      "size, board and die",
    ]);
  });
});
