import { describe, expect, it } from "vitest";
import { innerSleeveHasOwnSize, innerSleeveOf } from "../src/Lamination.ts";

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
    // Every score line falls where the outer's does.
    const lines = (parts: ReadonlyArray<number>) =>
      parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).reduce((a, b) => a + b, 0));
    expect(lines(sleeve?.crossScores16ths ?? [])).toEqual(lines(outer.crossScores16ths));
  });

  it("is as tall as the outer's body: the middle score, or the depth of a one-flap blank", () => {
    expect(innerSleeveOf(outer)?.blankWidth16ths).toBe(132);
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
