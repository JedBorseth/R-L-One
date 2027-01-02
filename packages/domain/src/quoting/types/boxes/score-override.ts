import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { dimsText, inchesText, round16 } from "../../common.ts";
import type { Blank, ScoreLayout } from "./geometry.ts";

/** At most this many score parts a way, as an item keeps (Edit item's score editor). */
export const MAX_SCORE_PARTS = 12;

const Inches = Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)));
const ScoreParts = Schema.Array(Inches).pipe(Schema.check(Schema.isMaxLength(MAX_SCORE_PARTS)));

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
  width: Inches,
  length: Inches,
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
    w: round16(override.width),
    l: round16(override.length),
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
  const text = (b: BoxBlankOverride) => dimsText(b.width, b.length);
  if (!was && !now) return null;
  if (!now) return "Sheet size reset to the calculated one";
  if (was && text(was) === text(now)) return null;
  return `Sheet size set by hand: ${text(now)} in${was ? ` (was ${text(was)})` : ""}`;
};

const sixteenths = (inches: number) => Math.round(inches * 16);
const total16 = (parts: ReadonlyArray<number>) => parts.reduce((sum, p) => sum + sixteenths(p), 0);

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
  const lines = Math.max(0, override.cross.length - 1);
  return {
    ...layout,
    corrugator: override.mill,
    panels: override.cross,
    panelsAre: "cross scores, set on the quote",
    // Only the lines the cross scores still have, in order and once each.
    reverse: [...new Set(override.reverse)].filter((l) => l <= lines).sort((a, b) => a - b),
    manual: true,
  };
};

/**
 * What to say of scores that don't add up to the blank, to the 1/16", when they or its size were
 * set by hand; null when they do. A way with no scores is not checked.
 */
export const scoreOverrideMismatch = (sl: ScoreLayout | null): string | null => {
  if (!sl || !(sl.manual || sl.blankManual)) return null;
  const way = (name: string, parts: ReadonlyArray<number>, size: number, side: string) => {
    const total = parts.length > 0 ? total16(parts) : sixteenths(size);
    return { name, side, size, total: total / 16, off: total !== sixteenths(size) };
  };
  const mill = way("Mill", sl.corrugator, sl.width, "width");
  const cross = way("Cross", sl.panels, sl.length, "length");
  const off = [mill, cross].filter((w) => w.off);
  if (off.length === 0) return null;
  if (!sl.blankManual) {
    return `The scores set by hand add up to ${dimsText(mill.total, cross.total)} in, not the blank's ${dimsText(sl.width, sl.length)} in: edit the scores, or go back to the worked-out ones.`;
  }
  const said = off.map(
    (w) =>
      `${w.name} scores total ${inchesText(w.total)} in, blank ${w.side} is now ${inchesText(w.size)} in`,
  );
  return `${said.join("; ")}: edit the scores, or reset the sheet size to the calculated one.`;
};
