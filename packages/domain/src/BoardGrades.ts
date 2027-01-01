import * as Schema from "effect/Schema";

/**
 * Board grade tests: how strong a grade of corrugated board is rated. North American board is
 * sold by its edge crush test (ECT, pounds per inch: "32 ECT") or, on older and heavier grades,
 * its Mullen burst test (pounds per square inch: "200#"). A material's grade name usually
 * carries it ("ECT 32 C"); `materials.ect` and `materials.burst_lbs` hold it apart so every
 * grade picker can show it and staff can set it on grades whose name does not.
 *
 * `BOARD_TESTS` is the list RL quotes from: every grade key in rl-erp's board price books
 * (`legacy/data/pricebooks.json`, grade `key` and `also`), by wall. It is reference data, not
 * prices: the books' prices load through `pnpm import:rl-erp`.
 */

export type BoardTestWall = "SW" | "DW";

export interface BoardTest {
  /** rl-erp's grade key: "ECT32", "200#", "NT". */
  readonly key: string;
  readonly wall: BoardTestWall;
  /** Edge crush test, lb/in; null for burst-tested and non-test board. */
  readonly ect: number | null;
  /** Mullen burst test, lb/in²; null for ECT and non-test board. */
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

/** Every grade rl-erp's price books list, single wall then double wall, weakest first. */
export const BOARD_TESTS: ReadonlyArray<BoardTest> = [
  ...[20, 23, 26, 29, 32, 36, 40, 42, 44, 48, 51, 52, 55, 62].map((v) => ect("SW", v)),
  ...[125, 150, 175, 200, 275].map((v) => burst("SW", v)),
  ...[42, 44, 48, 51, 61, 71, 81, 82].map((v) => ect("DW", v)),
  ...[200, 275, 350, 400].map((v) => burst("DW", v)),
  { key: "NT", wall: "DW", ect: null, burstLbs: null },
];

/** The wall a flute makes: two flutes (BC, EB) are double wall. */
export const wallOfFlute = (flute: string | null | undefined): BoardTestWall | null =>
  !flute ? null : flute.trim().length >= 2 ? "DW" : "SW";

/** An item's flutes: its style's, null for one that is not corrugated, and its board's. */
export const ItemFlutes = Schema.Struct({
  style: Schema.NullOr(Schema.String),
  board: Schema.NullOr(Schema.String),
});
export type ItemFlutes = typeof ItemFlutes.Type;

/**
 * What a flute code is corrugated with, in letter order: "BE" for EB. Null for a code that is
 * not one ("A" is 10pt board on file, "Q" a hex core): those can't be compared.
 */
const corrugations = (code: string | null): string | null => {
  const letters = [...(code ?? "").trim().toUpperCase()].sort().join("");
  return /^[BCEF]{1,2}$/.test(letters) ? letters : null;
};

/**
 * An item whose style is one flute and whose board is another, in words; null when they agree
 * or either is not known. One of the two was picked by mistake, and the blank is worked out
 * from the style's flute. The style flute "D" is any double wall.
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

/** The thickness solid board is named by, in points ("40pt chipboard"); null when it names none. */
export const pointsOf = (text: string | null | undefined): number | null => {
  const m = /\b(\d{1,3})\s?pt\b/i.exec(text ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * A style's name without the thickness in it: "0901 Pad 10pt Flute" is "0901 Pad", and so is
 * "0901 Pad 24pt P2S Flute", whose P2S (paper on two sides) is the solid board's too.
 */
export const withoutPoints = (style: string): string =>
  style
    .replace(/\s*\b\d{1,3}\s?pt\b(\s+(P\dS|flutes?)\b)*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();

/**
 * A style's name as the job sheet prints it. The old system has one pad style that is not
 * corrugated and it names 10pt board, so a pad of anything else would say it is made of that:
 * `made` is what the item says its board is, and a thickness none of it names is left off.
 */
export const styleNameFor = (style: string, made: ReadonlyArray<string>): string => {
  const points = pointsOf(style);
  return points === null ||
    made.some((text) => pointsOf(text) === points) ||
    !made.some((text) => pointsOf(text) !== null || /\bhex\b|\bHEX\d|\bflute\b|\bECT\b/i.test(text))
    ? style
    : withoutPoints(style);
};

/** The tests a grade of this flute can have; every test when the flute is not known. */
export const boardTestsFor = (flute: string | null | undefined): ReadonlyArray<BoardTest> => {
  const wall = wallOfFlute(flute);
  return wall === null ? BOARD_TESTS : BOARD_TESTS.filter((t) => t.wall === wall);
};

/** How staff read a grade's test: "32 ECT", "200# test", "32 ECT · 200# test"; null with none. */
export const boardTestLabel = (grade: {
  readonly ect: number | null;
  readonly burstLbs: number | null;
}): string | null => {
  const parts = [
    ...(grade.ect !== null ? [`${grade.ect} ECT`] : []),
    ...(grade.burstLbs !== null ? [`${grade.burstLbs}# test`] : []),
  ];
  return parts.length === 0 ? null : parts.join(" · ");
};

/** A test's label in a list of tests: "32 ECT", "200# test", "Non-test". */
export const boardTestOptionLabel = (test: BoardTest): string =>
  boardTestLabel(test) ?? (test.key === "NT" ? "Non-test" : test.key);

/**
 * The name OrderlineBOX gives a grade of this test and flute, which part numbers and POs
 * carry: "ECT 32 C", "200# BC", "NT C".
 */
export const boardGradeName = (test: BoardTest, flute: string | null | undefined): string => {
  const head =
    test.ect !== null ? `ECT ${test.ect}` : test.burstLbs !== null ? `${test.burstLbs}#` : "NT";
  const f = flute?.trim().toUpperCase();
  return f ? `${head} ${f}` : head;
};

/**
 * A board as staff say it: its grade with its flute, once. Most grades already end in it or name
 * it before the liner ("ECT 48 BC", "ECT 32 B White"); one that doesn't gets it added ("ECT32", C).
 */
export const boardName = (grade: string, flute: string | null | undefined): string => {
  const name = grade.trim();
  const f = flute?.trim() ?? "";
  const words = name.toUpperCase().split(/\s+/);
  return f === "" || words.includes(f.toUpperCase()) ? name : `${name} ${f}`.trim();
};

/** A grade's test read from its name, as the migration that added the columns read them. */
export const boardTestOfName = (
  grade: string,
): { readonly ect: number | null; readonly burstLbs: number | null } => {
  const s = grade.trim().toUpperCase();
  const e = /^ECT\s*(\d{1,3})(?:\D|$)/.exec(s) ?? /^(\d{1,3})\s*ECT/.exec(s);
  if (e?.[1]) {
    const v = Number(e[1]);
    if (v >= 1 && v <= 200) return { ect: v, burstLbs: null };
  }
  const b = /^(\d{2,4})\s*(?:#|LBS?\b)/.exec(s);
  if (b?.[1]) {
    const v = Number(b[1]);
    if (v >= 1 && v <= 2000) return { ect: null, burstLbs: v };
  }
  return { ect: null, burstLbs: null };
};

/**
 * A grade in a picker: its name, its test and its description, leaving out a description that
 * only repeats the test: "ECT 32 C · 32 ECT", "ZZ KRAFT · 29 ECT · Kraft liner".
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
