import * as Schema from "effect/Schema";

/**
 * What the mill makes a board from: one row per ply, outside liner first, liners and mediums taking
 * turns. A board grade (Setup › Board grades) carries one for every item on it; an item's own, for
 * a special board, wins over its grade's.
 */

export const boardCombinationWalls = ["single", "double", "triple"] as const;
export const BoardCombinationWall = Schema.Literals(boardCombinationWalls);
export type BoardCombinationWall = typeof BoardCombinationWall.Type;

export const boardCombinationWallLabels: Record<BoardCombinationWall, string> = {
  single: "Single wall",
  double: "Double wall",
  triple: "Triple wall",
};

const pliesOfWall = (wall: BoardCombinationWall): number =>
  wall === "single" ? 3 : wall === "double" ? 5 : 7;

export const boardPapers = [
  "kraft",
  "white",
  "mottled",
  "coated",
  "wet_strength",
  "recycled",
  "semi_chem",
  "other",
] as const;
export const BoardPaper = Schema.Literals(boardPapers);
export type BoardPaper = typeof BoardPaper.Type;

export const boardPaperLabels: Record<BoardPaper, string> = {
  kraft: "Kraft",
  white: "White",
  mottled: "Mottled white",
  coated: "Coated white",
  wet_strength: "Wet-strength",
  recycled: "Recycled",
  semi_chem: "Semi-chem",
  other: "Other",
};

/** Every field may be left blank. */
export const BoardPly = Schema.Struct({
  /** lb per 1000 ft². */
  weightLbs: Schema.NullOr(
    Schema.Number.pipe(Schema.check(Schema.isBetween({ minimum: 1, maximum: 999 }))),
  ),
  paper: Schema.NullOr(BoardPaper),
  /** Mediums only: always null on a liner. */
  flute: Schema.NullOr(Schema.String.pipe(Schema.check(Schema.isMaxLength(4)))),
});
export type BoardPly = typeof BoardPly.Type;

export const BoardCombination = Schema.Struct({
  wall: BoardCombinationWall,
  /** Outside liner first: 3 plies for single wall, 5 double, 7 triple. */
  plies: Schema.Array(BoardPly),
  /** Anything the plies can't say, or the whole make-up. */
  note: Schema.String.pipe(Schema.check(Schema.isMaxLength(500))),
}).check(
  Schema.makeFilter((c) =>
    c.plies.length !== pliesOfWall(c.wall)
      ? { path: ["plies"], issue: `${c.wall} wall board has ${pliesOfWall(c.wall)} plies` }
      : c.plies.some((p, i) => i % 2 === 0 && p.flute !== null)
        ? { path: ["plies"], issue: "only a medium has a flute" }
        : undefined,
  ),
);
export type BoardCombination = typeof BoardCombination.Type;

/** The outside liner is 0. */
export const isMedium = (index: number): boolean => index % 2 === 1;

/** "Outside liner", "Medium 1", "Centre liner", "Inside liner". */
export const plyLabel = (wall: BoardCombinationWall, index: number): string => {
  const last = pliesOfWall(wall) - 1;
  if (index === 0) return "Outside liner";
  if (index === last) return "Inside liner";
  if (isMedium(index)) return wall === "single" ? "Medium" : `Medium ${(index + 1) / 2}`;
  return wall === "double" ? "Centre liner" : `Liner ${index / 2 + 1}`;
};

export const emptyBoardCombination = (wall: BoardCombinationWall = "single"): BoardCombination => ({
  wall,
  plies: Array.from({ length: pliesOfWall(wall) }, () => ({
    weightLbs: null,
    paper: null,
    flute: null,
  })),
  note: "",
});

/** Plies are kept from the outside in, and the inside liner stays inside. */
export const withWall = (c: BoardCombination, wall: BoardCombinationWall): BoardCombination => {
  if (wall === c.wall) return c;
  const n = pliesOfWall(wall);
  const blank = emptyBoardCombination(wall).plies;
  const inside = c.plies[c.plies.length - 1]!;
  const plies = blank.map((b, i) =>
    i === n - 1 ? inside : i < c.plies.length - 1 ? c.plies[i]! : b,
  );
  return { ...c, wall, plies };
};

/** Saved as no combination. */
const isBlankCombination = (c: BoardCombination): boolean =>
  c.note.trim() === "" &&
  c.plies.every((p) => p.weightLbs === null && p.paper === null && !p.flute?.trim());

/** As stored: null when blank. */
export const cleanCombination = (c: BoardCombination | null): BoardCombination | null => {
  if (c === null || isBlankCombination(c)) return null;
  return {
    wall: c.wall,
    plies: c.plies.map((p, i) => ({
      weightLbs: p.weightLbs,
      paper: p.paper,
      flute: isMedium(i) && p.flute?.trim() ? p.flute.trim().toUpperCase() : null,
    })),
    note: c.note.trim(),
  };
};

const weight = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(1)} lb`;

/** "56 lb kraft", "26 lb medium, C flute". */
const plyText = (ply: BoardPly, index: number): string => {
  const medium = isMedium(index);
  const words = [
    ply.weightLbs !== null ? weight(ply.weightLbs) : null,
    ply.paper !== null ? boardPaperLabels[ply.paper].toLowerCase() : null,
    medium ? "medium" : ply.weightLbs === null && ply.paper === null ? "liner" : null,
  ].filter(Boolean);
  const flute = medium && ply.flute ? `, ${ply.flute} flute` : "";
  return `${words.join(" ")}${flute}`;
};

/**
 * As purchase orders and the job sheet print it: "56 lb kraft / 26 lb medium, C flute / 56 lb white
 * · wax both sides".
 */
export const combinationText = (c: BoardCombination): string => {
  const pliesFilled = c.plies.some(
    (p) => p.weightLbs !== null || p.paper !== null || Boolean(p.flute),
  );
  const plies = pliesFilled ? c.plies.map(plyText).join(" / ") : "";
  return [plies, c.note.trim()].filter(Boolean).join(" · ");
};

/** Once cleaned. */
export const sameCombination = (
  a: BoardCombination | null,
  b: BoardCombination | null,
): boolean => {
  const x = cleanCombination(a);
  const y = cleanCombination(b);
  if (x === null || y === null) return x === y;
  return (
    x.wall === y.wall &&
    x.note === y.note &&
    x.plies.every((p, i) => {
      const q = y.plies[i];
      return (
        q !== undefined && p.weightLbs === q.weightLbs && p.paper === q.paper && p.flute === q.flute
      );
    })
  );
};
