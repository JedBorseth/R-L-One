import { describe, expect, it } from "vitest";
import { innerNumberOut, innerSleeveHasOwnSize, innerSleeveOf } from "../src/Lamination.ts";

// A made-up 12 × 10 × 8 RSC outer, in sixteenths: flap 5 1/8, depth 8 1/4, flap 5 1/8 across;
// glue tab 1 5/8 and panels 10 1/4, 12 1/4, 10 1/4, 12 1/8 around.
const outer = {
  depth16ths: 128,
  blankLength16ths: 26 + 164 + 196 + 164 + 194,
  millScores16ths: [82, 132, 82],
  crossScores16ths: [26, 164, 196, 164, 194],
};

describe("innerSleeveOf", () => {
  it("cuts the sleeve to the outer's blank length and cross scores, part for part", () => {
    const sleeve = innerSleeveOf(outer);
    expect(sleeve).toEqual({
      blankWidth16ths: 132,
      blankLength16ths: outer.blankLength16ths,
      crossScores16ths: outer.crossScores16ths,
    });
  });

  it("is as tall as the outer's body: the middle score, or the depth of a one-flap blank", () => {
    // HSC, depth then flap (as the quote lays it out), and flap then depth.
    expect(innerSleeveOf({ ...outer, millScores16ths: [132, 82] })?.blankWidth16ths).toBe(132);
    expect(innerSleeveOf({ ...outer, millScores16ths: [82, 132] })?.blankWidth16ths).toBe(132);
    // A sleeve outer: its only part.
    expect(innerSleeveOf({ ...outer, millScores16ths: [132] })?.blankWidth16ths).toBe(132);
  });

  it("gives no sleeve rather than one that does not line up", () => {
    // Cross scores that miss the blank length by a sixteenth.
    expect(innerSleeveOf({ ...outer, blankLength16ths: outer.blankLength16ths + 1 })).toBeNull();
    expect(innerSleeveOf({ ...outer, crossScores16ths: [] })).toBeNull();
    expect(innerSleeveOf({ ...outer, millScores16ths: [] })).toBeNull();
    expect(innerSleeveOf({ ...outer, millScores16ths: [82, 0, 82] })).toBeNull();
    expect(innerSleeveOf({ ...outer, millScores16ths: [40, 82, 132, 82] })).toBeNull();
  });
});

describe("a sleeve of its own size", () => {
  it("takes the item's own blank and scores rather than the outer's", () => {
    const own = {
      ...outer,
      innerBlankWidth16ths: 120,
      innerBlankLength16ths: 26 + 160 + 192 + 160 + 190,
      innerCrossScores16ths: [26, 160, 192, 160, 190],
    };
    expect(innerSleeveHasOwnSize(own)).toBe(true);
    expect(innerSleeveOf(own)).toEqual({
      blankWidth16ths: 120,
      blankLength16ths: 728,
      crossScores16ths: [26, 160, 192, 160, 190],
    });
    // Even with no outer scores to work one out from.
    expect(innerSleeveOf({ ...own, millScores16ths: [], crossScores16ths: [] })).toEqual(
      innerSleeveOf(own),
    );
  });

  it("drops scores that do not add up to its length, and is the outer's size at 0", () => {
    const own = { ...outer, innerBlankWidth16ths: 120, innerBlankLength16ths: 700 };
    expect(innerSleeveOf({ ...own, innerCrossScores16ths: [26, 160] })?.crossScores16ths).toEqual(
      [],
    );
    expect(innerSleeveOf(own)).toEqual({
      blankWidth16ths: 120,
      blankLength16ths: 700,
      crossScores16ths: [],
    });
    const following = { ...outer, innerBlankWidth16ths: 0, innerBlankLength16ths: 0 };
    expect(innerSleeveHasOwnSize(following)).toBe(false);
    expect(innerSleeveOf(following)).toEqual(innerSleeveOf(outer));
  });
});

describe("innerNumberOut", () => {
  // Laminated a 25 × 41 sheet at a time and die cut 2 × 2 out.
  const item = {
    dieCut: true,
    innerBlankWidth16ths: 400,
    innerBlankLength16ths: 656,
    sheetDeckle16ths: 400,
    sheetChop16ths: 656,
    numberOutDeckle: 2,
    numberOutChop: 2,
  };

  it("one inner sheet serves every piece the die cuts out of it", () => {
    expect(innerNumberOut(item)).toBe(4);
  });
  it("is one to a sleeve when the sleeve is not the sheet the die cuts", () => {
    expect(innerNumberOut({ ...item, dieCut: false })).toBe(1);
    expect(innerNumberOut({ ...item, innerBlankLength16ths: 640 })).toBe(1);
    expect(innerNumberOut({ ...item, innerBlankWidth16ths: 0, sheetDeckle16ths: 0 })).toBe(1);
  });
});
