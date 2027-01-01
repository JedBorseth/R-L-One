import type { BoardSpec, Wall } from "@rl-one/domain";
import { type BoardPricer, DEFAULT_BOARD_GRADE, gradeLabel } from "@rl-one/domain/quoting";

/**
 * Picking a flute in another wall. The grade stays when that wall sells it, or goes to the
 * wall's usual one; the board it replaced is remembered, so going back to its wall gives it back
 * as it was (docs/quoting.md, "Changing the flute").
 */

/** The board a change of wall replaced, and what it became. */
export interface WallChange<S extends BoardSpec = BoardSpec> {
  readonly before: S;
  readonly after: S;
}

/** A board apart from its flute, to tell whether anything else was changed on it. */
const butFlute = ({ flute: _flute, ...rest }: BoardSpec) =>
  JSON.stringify(Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)));

export const withFlute = <S extends BoardSpec>(
  board: BoardPricer,
  s: S,
  flute: string,
  wall: Wall,
  last: WallChange<S> | null,
): { readonly spec: S; readonly gradeWas: string | null } => {
  if (wall === s.wall) return { spec: { ...s, flute }, gradeWas: null };
  const back = last !== null && last.before.wall === wall && last.after.wall === s.wall;
  // Nothing else touched since: the whole board comes back, upgrades and all.
  if (back && butFlute(last.after) === butFlute(s))
    return { spec: { ...last.before, flute }, gradeWas: null };
  const sold = board.grades(wall);
  const wanted = [
    // The grade it had in this wall, unless another was picked since.
    ...(back && last.after.grade === s.grade ? [last.before.grade] : []),
    s.grade,
    DEFAULT_BOARD_GRADE[wall],
  ];
  const grade = wanted.find((g) => sold.some((x) => x.key === g)) ?? sold[0]?.key ?? "";
  return { spec: { ...s, wall, grade, flute }, gradeWas: grade === s.grade ? null : s.grade };
};

/**
 * "Grade changed from 32 ECT to 48 ECT, and the board from $78.00 to $98.00 per MSF." for a
 * change of wall that changed the grade.
 */
export const gradeChangeText = (
  board: BoardPricer,
  before: BoardSpec,
  after: BoardSpec,
  msf: number,
  money: (cad: number) => string,
): string => {
  const [was, now] = [board.resolve(before, msf), board.resolve(after, msf)];
  const cost =
    was.ok && now.ok && was.perMSFCAD !== now.perMSFCAD
      ? `, and the board from ${money(was.perMSFCAD)} to ${money(now.perMSFCAD)} per MSF`
      : "";
  return `Grade changed from ${gradeLabel(before.grade)} to ${gradeLabel(after.grade)}${cost}.`;
};
