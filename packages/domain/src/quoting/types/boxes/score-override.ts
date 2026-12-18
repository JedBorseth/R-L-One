import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { inchesText } from "../../common.ts";
import type { Blank, ScoreLayout } from "./geometry.ts";

/** At most this many score parts a way, as an item keeps (Edit item's score editor). */
export const MAX_SCORE_PARTS = 12;

const ScoreParts = Schema.Array(Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)))).pipe(
  Schema.check(Schema.isMaxLength(MAX_SCORE_PARTS)),
);

/**
 * Scores the estimator set by hand on a box quote, in place of the ones worked out from the
 * sizes (`scoreLayout`): each part in inches, in order. The quote's mill scores line, its
 * sheet order and the item a won quote becomes all use them. Saved quotes from before have
 * none, and a size change keeps them (the quote warns when they no longer add up).
 */
export const BoxScoreOverride = Schema.Struct({
  /** Mill (corrugator) scores across the blank width. */
  mill: ScoreParts,
  /** Cross (slotter) scores along the blank length, glue tab end first. */
  cross: ScoreParts,
  /** Cross score lines scored from the other side, each counted from 1 (Edit item's reverse scores). */
  reverse: Schema.Array(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))).pipe(
    Schema.check(Schema.isMaxLength(MAX_SCORE_PARTS - 1)),
  ),
});
export type BoxScoreOverride = typeof BoxScoreOverride.Type;

const decodeOverride = Schema.decodeUnknownOption(BoxScoreOverride);

/** A saved override, or undefined for none or one that does not decode. */
export const readScoreOverride = (raw: unknown): BoxScoreOverride | undefined =>
  Option.getOrUndefined(decodeOverride(raw));

/**
 * The blank's size set by hand on a box quote (the score editor's Change sheet size), in place
 * of the one worked out from the sizes: inches, width across the flaps (the mill scores' way)
 * by length around the box. The quote's sheet order, board, costs, pallet and the item a won
 * quote becomes all use it. Absent when the blank follows the sizes (and on quotes saved
 * before RL One had it); only a box whose scores are worked out takes one.
 */
export const BoxBlankOverride = Schema.Struct({
  width: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
  length: Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0))),
});
export type BoxBlankOverride = typeof BoxBlankOverride.Type;

const decodeBlankOverride = Schema.decodeUnknownOption(BoxBlankOverride);

/** A saved blank size, or undefined for none or one that does not decode. */
export const readBlankOverride = (raw: unknown): BoxBlankOverride | undefined =>
  Option.getOrUndefined(decodeBlankOverride(raw));

/**
 * The blank in use: the size set by hand over the worked-out one, to the 1/16", marked
 * `manual` and keeping the worked-out size as `calculated`. Only a blank laid out from
 * allowances (one whose scores are worked out) takes it.
 */
export const withBlankOverride = (
  blank: Blank,
  override: BoxBlankOverride | undefined,
  takes: boolean,
): Blank => {
  if (!override || !takes) return blank;
  return {
    ...blank,
    w: Math.round(override.width * 16) / 16,
    l: Math.round(override.length * 16) / 16,
    manual: { w: blank.w, l: blank.l },
  };
};

/**
 * What a save did to a box quote's blank size set by hand, for its history: "Sheet size set
 * by hand: 23 × 44.25 in", "... (was 23.5 × 44.25)", "Sheet size reset to the calculated
 * one", or null when it is unchanged. Takes the saved inputs as stored (any quote type).
 */
export const blankOverrideChange = (before: unknown, after: unknown): string | null => {
  const read = (raw: unknown) =>
    raw !== null && typeof raw === "object" && "blankOverride" in raw
      ? readBlankOverride(raw.blankOverride)
      : undefined;
  const was = read(before);
  const now = read(after);
  const text = (b: BoxBlankOverride) => `${inchesText(b.width)} × ${inchesText(b.length)}`;
  if (!was && !now) return null;
  if (!now) return "Sheet size reset to the calculated one";
  if (was && text(was) === text(now)) return null;
  return `Sheet size set by hand: ${text(now)} in${was ? ` (was ${text(was)})` : ""}`;
};

const sixteenths = (inches: number) => Math.round(inches * 16);
const total16 = (parts: ReadonlyArray<number>) => parts.reduce((sum, p) => sum + sixteenths(p), 0);

/** The reverse lines the cross scores still have, in order and once each. */
export const reverseLinesIn = (
  lines: ReadonlyArray<number>,
  cross: ReadonlyArray<number>,
): Array<number> => {
  const count = Math.max(0, cross.length - 1);
  return [...new Set(lines)].filter((l) => l >= 1 && l <= count).sort((a, b) => a - b);
};

/**
 * The scores in use: the override over the worked-out layout (the blank's size stays the
 * layout's, so the override can be checked against it), or the layout as it is. Only a box
 * whose scores are worked out takes an override.
 */
export const withScoreOverride = (
  layout: ScoreLayout | null,
  override: BoxScoreOverride | undefined,
): ScoreLayout | null => {
  if (!layout || !override) return layout;
  return {
    ...layout,
    corrugator: override.mill,
    panels: override.cross,
    panelsAre: "cross scores, set on the quote",
    reverse: reverseLinesIn(override.reverse, override.cross),
    manual: true,
  };
};

/**
 * Whether scores set by hand still add up to the blank, to the 1/16": "add up to 22.5 × 44 in,
 * not the blank's 22.5625 × 44.25 in", or null when they do (or are worked out). A way with no
 * scores is not checked.
 */
export const scoreOverrideMismatch = (sl: ScoreLayout | null): string | null => {
  if (!sl) return null;
  if (sl.blankManual) return blankMismatch(sl);
  if (!sl.manual) return null;
  const millOff = sl.corrugator.length > 0 && total16(sl.corrugator) !== sixteenths(sl.width);
  const crossOff = sl.panels.length > 0 && total16(sl.panels) !== sixteenths(sl.length);
  if (!millOff && !crossOff) return null;
  const mill = sl.corrugator.length > 0 ? total16(sl.corrugator) / 16 : sl.width;
  const cross = sl.panels.length > 0 ? total16(sl.panels) / 16 : sl.length;
  return `The scores set by hand add up to ${inchesText(mill)} × ${inchesText(cross)} in, not the blank's ${inchesText(sl.width)} × ${inchesText(sl.length)} in: edit the scores, or go back to the worked-out ones.`;
};

/**
 * With the blank's size set by hand: each way whose scores no longer add up to it, "Mill
 * scores total 22.5625 in, blank is now 23 in", or null when both do. A way with no scores is
 * not checked.
 */
const blankMismatch = (sl: ScoreLayout): string | null => {
  const ways = [
    ["Mill scores", sl.corrugator, sl.width, "width"],
    ["Cross scores", sl.panels, sl.length, "length"],
  ] as const;
  const off = ways
    .filter(([, parts, size]) => parts.length > 0 && total16(parts) !== sixteenths(size))
    .map(
      ([what, parts, size, way]) =>
        `${what} total ${inchesText(total16(parts) / 16)} in, blank ${way} is now ${inchesText(size)} in`,
    );
  if (off.length === 0) return null;
  return `${off.join("; ")}: edit the scores, or reset the sheet size to the calculated one.`;
};
