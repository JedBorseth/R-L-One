import type { JobSheet } from "@rl-one/domain";
import { formatInteger } from "@/lib/format";
import { inchText } from "@/lib/units";

/*
 * What the item or the job says two ways, for the job sheet and the job's page. What the item
 * has no record of at all is `ItemGap`, said by the drawing, the board and the route themselves.
 */

/** How far a die may be from whole blanks edge to edge and still be read as them, sixteenths. */
const DIE_SLACK = 4;

/** `size` as a whole number of `piece`s; null when it is not one. */
const times = (size: number, piece: number): number | null => {
  const n = Math.round(size / piece);
  return n >= 1 && Math.abs(size - n * piece) <= DIE_SLACK ? n : null;
};

/**
 * How many blanks the item's die is the size of, when that is a whole number of them side by
 * side and not what the item says it cuts. A nested die is no multiple of its blank, so is left.
 */
export const dieHolds = (sheet: JobSheet): number | null => {
  const { die, blankWidth16ths: w, blankLength16ths: l } = sheet;
  if (!sheet.dieCut || !die || w <= 0 || l <= 0) return null;
  const said = die.numberOutDeckle * die.numberOutChop;
  const ways = [
    [times(die.width16ths, w), times(die.length16ths, l)],
    [times(die.width16ths, l), times(die.length16ths, w)],
  ].flatMap(([a, b]) => (a != null && b != null ? [a * b] : []));
  return ways.length === 0 || ways.includes(said) ? null : (ways[0] ?? null);
};

/** "GUL", "GUL and GL1", "GUL, GL1 and SLI". */
const listed = (codes: ReadonlyArray<string>) =>
  codes.length < 2 ? codes.join() : `${codes.slice(0, -1).join(", ")} and ${codes.at(-1)}`;

/** What doesn't agree, a sentence each, then what to do; empty when it all does. */
export const sheetChecks = (sheet: JobSheet): ReadonlyArray<string> => {
  const check: Array<string> = [];
  if (sheet.operations.length > 0 && sheet.dieCut && sheet.dieCutStep === false) {
    const unknown = sheet.dieCutUnknown ?? [];
    check.push(
      unknown.length === 0
        ? "The item is die cut, but no step here is on a die cutter."
        : `The item is die cut, and nothing is filled in for what ${listed(unknown)} can do (Setup, Machines), so RL One can't tell whether ${unknown.length === 1 ? "it die cuts" : "one of them die cuts"}.`,
    );
  }
  const holds = dieHolds(sheet);
  if (holds !== null && sheet.die) {
    const said = sheet.die.numberOutDeckle * sheet.die.numberOutChop;
    check.push(
      `The die (${inchText(sheet.die.width16ths)}″ × ${inchText(sheet.die.length16ths)}″) is the size of ${holds} blanks, but the item says ${said} out${
        sheet.board
          ? `, so ${formatInteger(sheet.board.sheetsRequired)} sheets are counted for ${formatInteger(sheet.quantity)}`
          : ""
      }.`,
    );
  }
  return check.length === 0 ? check : [...check, "Ask the office before making it."];
};
