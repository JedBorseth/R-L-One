import type { JobSheet } from "@rl-one/domain";

/** One side of a tray's blank: as scored when its three parts make the blank, else worked out. */
const sideOf = (scores: ReadonlyArray<number>, blank: number, floor: number): number => {
  const [side = 0, middle = 0, other = 0] = scores;
  return scores.length === 3 && side === other && side + middle + other === blank
    ? side
    : (blank - floor) / 2;
};

/**
 * How far in from its edges a tray's blank is folded, sixteenths: along its length and across its
 * width. The scores printed under the drawing say it; half of blank less floor leaves out what a
 * fold takes up, and read 1/8" more than they did.
 */
export const trayFolds = (
  sheet: Pick<
    JobSheet,
    | "blankLength16ths"
    | "blankWidth16ths"
    | "length16ths"
    | "width16ths"
    | "crossScores16ths"
    | "millScores16ths"
  >,
) => ({
  along: sideOf(sheet.crossScores16ths, sheet.blankLength16ths, sheet.length16ths),
  across: sideOf(sheet.millScores16ths, sheet.blankWidth16ths, sheet.width16ths),
});
