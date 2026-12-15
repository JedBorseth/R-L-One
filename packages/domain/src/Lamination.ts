/**
 * A laminated box's inner sleeve, worked out from the outer box. The sleeve is glued to the
 * back of the outer's body (the depth between its flaps) and folded with it, so it must line
 * up exactly: it is cut to the outer's blank length with the outer's cross scores (glue tab
 * and the same four panels) and is as tall as the outer's depth score. Nothing about its size
 * is kept separately, so the two can never disagree.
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
}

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
 * The sleeve for an outer blank, or null when the outer has no mill scores to find its body
 * in or no cross scores adding up to its blank length to cut it to.
 */
export const innerSleeveOf = (outer: OuterBlank): InnerSleeveGeometry | null => {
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
