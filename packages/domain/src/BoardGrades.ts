import * as Schema from "effect/Schema";

/**
 * How strong a grade of corrugated board is rated: by its edge crush test (ECT, pounds per inch:
 * "32 ECT") or, on older and heavier grades, its Mullen burst test (pounds per square inch:
 * "200#"). `materials.ect` and `materials.burst_lbs` hold what a grade's name usually says, for
 * grades whose name does not.
 */

type BoardTestWall = "SW" | "DW";

interface BoardTest {
  /** "ECT32", "200#", "NT". */
  readonly key: string;
  readonly wall: BoardTestWall;
  /** lb/in; null for burst-tested and non-test board. */
  readonly ect: number | null;
  /** lb/in²; null for ECT and non-test board. */
  readonly burstLbs: number | null;
}

const ect = (wall: BoardTestWall, value: number): BoardTest => ({
  key: `ECT${value}`,
  wall,
  ect: value,
  burstLbs: null,
});
const burst = (wall: BoardTestWall, value: number): BoardTest => ({
  key: `${value}#`,
  wall,
  ect: null,
  burstLbs: value,
});

/** Every grade RL quotes from, weakest first in each wall. */
export const BOARD_TESTS: ReadonlyArray<BoardTest> = [
  ...[20, 23, 26, 29, 32, 36, 40, 42, 44, 48, 51, 52, 55, 62].map((v) => ect("SW", v)),
  ...[125, 150, 175, 200, 275].map((v) => burst("SW", v)),
  ...[42, 44, 48, 51, 61, 71, 81, 82].map((v) => ect("DW", v)),
  ...[200, 275, 350, 400].map((v) => burst("DW", v)),
  { key: "NT", wall: "DW", ect: null, burstLbs: null },
];

/** Two flutes (BC, EB) are double wall. */
export const wallOfFlute = (flute: string | null | undefined): BoardTestWall | null =>
  !flute ? null : flute.trim().length >= 2 ? "DW" : "SW";

/** The style's is null when it is not corrugated. */
export const ItemFlutes = Schema.Struct({
  style: Schema.NullOr(Schema.String),
  board: Schema.NullOr(Schema.String),
});
export type ItemFlutes = typeof ItemFlutes.Type;

/**
 * In letter order: "BE" for EB. Null for a code that is no flute ("A" is 10pt board on file, "Q" a
 * hex core).
 */
const corrugations = (code: string | null): string | null => {
  const letters = [...(code ?? "").trim().toUpperCase()].sort().join("");
  return /^[BCEF]{1,2}$/.test(letters) ? letters : null;
};

/**
 * One of the two was picked by mistake, and the blank is worked out from the style's flute. null
 * when they agree or either is not known. The style flute "D" is any double wall.
 */
export const fluteMismatch = ({ style, board }: ItemFlutes): string | null => {
  const runs = corrugations(board);
  if (runs === null) return null;
  if (style?.trim().toUpperCase() === "D") {
    return runs.length === 2
      ? null
      : `The style is for double wall and the board is ${runs} flute.`;
  }
  const made = corrugations(style);
  return made === null || made === runs
    ? null
    : `The style is for ${style?.trim().toUpperCase()} flute and the board is ${board?.trim().toUpperCase()} flute.`;
};

/** In points ("40pt chipboard"); null when it names none. */
export const pointsOf = (text: string | null | undefined): number | null => {
  const m = /\b(\d{1,3})\s?pt\b/i.exec(text ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * "0901 Pad 10pt Flute" is "0901 Pad", and so is "0901 Pad 24pt P2S Flute": P2S (paper on two
 * sides) is the solid board's too.
 */
export const withoutPoints = (style: string): string =>
  style
    .replace(/\s*\b\d{1,3}\s?pt\b(\s+(P\dS|flutes?)\b)*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * For the job sheet. The one pad style that is not corrugated names 10pt board, so a pad of
 * anything else would say it is made of that: a thickness that `made` (the item's board) does not
 * name is left off.
 */
export const styleNameFor = (style: string, made: ReadonlyArray<string>): string => {
  const points = pointsOf(style);
  return points === null ||
    made.some((text) => pointsOf(text) === points) ||
    !made.some((text) => pointsOf(text) !== null || /\bhex\b|\bHEX\d|\bflute\b|\bECT\b/i.test(text))
    ? style
    : withoutPoints(style);
};

/** Every test when the flute is not known. */
export const boardTestsFor = (flute: string | null | undefined): ReadonlyArray<BoardTest> => {
  const wall = wallOfFlute(flute);
  return wall === null ? BOARD_TESTS : BOARD_TESTS.filter((t) => t.wall === wall);
};

/** "32 ECT", "200# test", "32 ECT · 200# test"; null with none. */
export const boardTestLabel = (grade: {
  readonly ect: number | null;
  readonly burstLbs: number | null;
}): string | null => {
  const ect = grade.ect === null ? "" : `${grade.ect} ECT`;
  const burstTest = grade.burstLbs === null ? "" : `${grade.burstLbs}# test`;
  return [ect, burstTest].filter(Boolean).join(" · ") || null;
};

/** "32 ECT", "200# test", "Non-test". */
export const boardTestOptionLabel = (test: BoardTest): string =>
  boardTestLabel(test) ?? (test.key === "NT" ? "Non-test" : test.key);

/** As part numbers and POs carry it: "ECT 32 C", "200# BC", "NT C". */
export const boardGradeName = (test: BoardTest, flute: string | null | undefined): string => {
  const head =
    test.ect !== null ? `ECT ${test.ect}` : test.burstLbs !== null ? `${test.burstLbs}#` : "NT";
  const f = flute?.trim().toUpperCase();
  return f ? `${head} ${f}` : head;
};

/**
 * The grade with its flute, once: most grades already end in it or name it before the liner ("ECT
 * 48 BC", "ECT 32 B White").
 */
export const boardName = (grade: string, flute: string | null | undefined): string => {
  const name = grade.trim();
  const f = flute?.trim() ?? "";
  const words = name.toUpperCase().split(/\s+/);
  return f === "" || words.includes(f.toUpperCase()) ? name : `${name} ${f}`.trim();
};

/** As the migration that added the columns read them. */
export const boardTestOfName = (
  grade: string,
): { readonly ect: number | null; readonly burstLbs: number | null } => {
  const s = grade.trim().toUpperCase();
  const upTo = (most: number, m: RegExpExecArray | null) => {
    const v = Number(m?.[1]);
    return v >= 1 && v <= most ? v : null;
  };
  const ect = upTo(200, /^ECT\s*(\d{1,3})(?:\D|$)/.exec(s) ?? /^(\d{1,3})\s*ECT/.exec(s));
  return { ect, burstLbs: ect === null ? upTo(2000, /^(\d{2,4})\s*(?:#|LBS?\b)/.exec(s)) : null };
};

/**
 * Its name, test and description, leaving out a description that only repeats the test: "ZZ KRAFT ·
 * 29 ECT · Kraft liner".
 */
export const materialOptionLabel = (m: {
  readonly grade: string;
  readonly description: string;
  readonly ect: number | null;
  readonly burstLbs: number | null;
}): string => {
  const test = boardTestLabel(m);
  const description = m.description.trim();
  return [m.grade, test, description && description !== test ? description : null]
    .filter((p): p is string => Boolean(p))
    .join(" · ");
};
