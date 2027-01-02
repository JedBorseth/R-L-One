import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { dimsText, inchesText, round16 } from "../../common.ts";
import type { Blank, ScoreLayout } from "./geometry.ts";

/** As an item keeps (Edit item's score editor). */
export const MAX_SCORE_PARTS = 12;

const Inches = Schema.Finite.pipe(Schema.check(Schema.isGreaterThan(0)));
const ScoreParts = Schema.Array(Inches).pipe(Schema.check(Schema.isMaxLength(MAX_SCORE_PARTS)));

/**
 * Scores set by hand in place of the worked-out ones, each part in inches, for the sheet order and
 * the item. A size change keeps them (the quote warns when they no longer add up).
 */
export const BoxScoreOverride = Schema.Struct({
  /** Corrugator scores, across the blank width. */
  mill: ScoreParts,
  /** Slotter scores, glue tab end first. */
  cross: ScoreParts,
  /** Cross score lines scored from the other side, counted from 1. */
  reverse: Schema.Array(Schema.Int.pipe(Schema.check(Schema.isGreaterThan(0)))).pipe(
    Schema.check(Schema.isMaxLength(MAX_SCORE_PARTS - 1)),
  ),
});
export type BoxScoreOverride = typeof BoxScoreOverride.Type;

const decodeOverride = Schema.decodeUnknownOption(BoxScoreOverride);

export const readScoreOverride = (raw: unknown): BoxScoreOverride | undefined =>
  Option.getOrUndefined(decodeOverride(raw));

/**
 * The blank's size set by hand (Change sheet size), inches, in place of the worked-out one. Only a
 * box whose scores are worked out takes one.
 */
export const BoxBlankOverride = Schema.Struct({
  width: Inches,
  length: Inches,
});
export type BoxBlankOverride = typeof BoxBlankOverride.Type;

const decodeBlankOverride = Schema.decodeUnknownOption(BoxBlankOverride);

export const readBlankOverride = (raw: unknown): BoxBlankOverride | undefined =>
  Option.getOrUndefined(decodeBlankOverride(raw));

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
 * For the quote's history: "Sheet size set by hand: 23 × 44.25 in (was 23.5 × 44.25)", or null when
 * unchanged. Takes any quote type's inputs as stored.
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
 * The override over the worked-out layout, whose size stays so the override can be checked against
 * it.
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
 * When they or the blank's size were set by hand and don't add up, to the 1/16". A way with no
 * scores is not checked.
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
