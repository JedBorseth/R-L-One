/**
 * A laminated box's inner sleeve. The sleeve is glued to the back of the outer's body (the
 * depth between its flaps) and folded with it. Unless the item gives it a size of its own, it
 * is worked out from the outer box: cut to the outer's blank length with the outer's cross
 * scores (glue tab and the same four panels) and as tall as the outer's depth score, so the
 * two can never disagree.
 */
export interface InnerSleeveGeometry {
  /** The sleeve flat: height (the outer's depth score) × length (the outer's blank length). */
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  /** The outer's cross scores, part for part. */
  readonly crossScores16ths: ReadonlyArray<number>;
}

export interface OuterBlank {
  /** The box's inside depth, to tell the body from the flap on a one-flap (HSC) blank. */
  readonly depth16ths: number;
  readonly blankLength16ths: number;
  readonly millScores16ths: ReadonlyArray<number>;
  readonly crossScores16ths: ReadonlyArray<number>;
  /**
   * The sleeve's own blank (height × length) and cross scores, as the item keeps them; 0 (or
   * absent) when the sleeve is the outer's size and is worked out from it.
   */
  readonly innerBlankWidth16ths?: number;
  readonly innerBlankLength16ths?: number;
  readonly innerCrossScores16ths?: ReadonlyArray<number>;
}

/** The item gives its sleeve a size of its own, rather than the outer's. */
export const innerSleeveHasOwnSize = (outer: OuterBlank): boolean =>
  (outer.innerBlankWidth16ths ?? 0) > 0 && (outer.innerBlankLength16ths ?? 0) > 0;

/**
 * The outer's body, from its mill scores: the middle of flap, depth and flap; on a one-flap
 * blank the part nearer the box's inside depth (the first when they are as near, depth then
 * flap as the quote lays it out); a sleeve's only part. Null for anything else.
 */
const bodyOf = (mill: ReadonlyArray<number>, depth: number): number | null => {
  if (mill.some((p) => p <= 0)) return null;
  if (mill.length === 3) return mill[1] ?? null;
  if (mill.length === 1) return mill[0] ?? null;
  const [a, b] = mill;
  if (mill.length !== 2 || a === undefined || b === undefined) return null;
  return Math.abs(b - depth) < Math.abs(a - depth) ? b : a;
};

/**
 * The sleeve: its own size when the item gives it one (its cross scores kept only when they add
 * up to its length), else worked out from the outer blank, or null when the outer has no mill
 * scores to find its body in or no cross scores adding up to its blank length to cut it to.
 */
export const innerSleeveOf = (outer: OuterBlank): InnerSleeveGeometry | null => {
  if (innerSleeveHasOwnSize(outer)) {
    const length = outer.innerBlankLength16ths ?? 0;
    const own = outer.innerCrossScores16ths ?? [];
    const fits =
      own.length >= 2 && own.every((p) => p > 0) && own.reduce((a, b) => a + b, 0) === length;
    return {
      blankWidth16ths: outer.innerBlankWidth16ths ?? 0,
      blankLength16ths: length,
      crossScores16ths: fits ? [...own] : [],
    };
  }
  const height = bodyOf(outer.millScores16ths, outer.depth16ths);
  const cross = outer.crossScores16ths;
  if (height === null || height <= 0) return null;
  if (cross.length < 2 || cross.some((p) => p <= 0)) return null;
  if (cross.reduce((a, b) => a + b, 0) !== outer.blankLength16ths) return null;
  return {
    blankWidth16ths: height,
    blankLength16ths: outer.blankLength16ths,
    crossScores16ths: [...cross],
  };
};

/**
 * Pieces cut out of each inner sheet. A product laminated a sheet at a time and die cut after has
 * its inner bought at the outer's sheet size, so one inner sheet serves the die's whole number
 * out; any other sleeve is one to a sheet.
 */
export const innerNumberOut = (item: {
  readonly dieCut: boolean;
  readonly innerBlankWidth16ths: number;
  readonly innerBlankLength16ths: number;
  readonly sheetDeckle16ths: number;
  readonly sheetChop16ths: number;
  readonly numberOutDeckle: number;
  readonly numberOutChop: number;
}): number =>
  item.dieCut &&
  item.innerBlankWidth16ths > 0 &&
  item.innerBlankWidth16ths === item.sheetDeckle16ths &&
  item.innerBlankLength16ths === item.sheetChop16ths
    ? Math.max(1, item.numberOutDeckle * item.numberOutChop)
    : 1;
