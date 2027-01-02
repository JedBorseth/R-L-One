import { boardGradeName } from "../BoardGrades.ts";
import type {
  AddBoardInput,
  BoardSpec,
  PriceBook,
  PriceBookBody,
  PriceGrade,
  PriceTier,
} from "../Quote.ts";
import { makeBoardPricer } from "./board.ts";
import { DEFAULT_SETTINGS } from "./common.ts";
import { parseStockGrade } from "./stock-grades.ts";

/**
 * Putting a board on the board list for everyone (docs/quoting.md, "A board that isn't listed").
 */

type BoardIdentity = Pick<AddBoardInput, "ect" | "wall" | "flute" | "liner">;

const fluteOf = (b: BoardIdentity) => b.flute.trim().toUpperCase();

export const boardSpecOf = (b: BoardIdentity, supplier = "auto"): BoardSpec => ({
  wall: b.wall,
  flute: fluteOf(b),
  grade: `ECT${b.ect}`,
  liner: b.liner,
  upgrades: {},
  supplier,
});

/** "ECT93" → 93; null for Mullen, non-test and other grades. */
export const ectOfGradeKey = (grade: string): number | null => {
  const m = /^ECT(\d{1,3})$/.exec(grade);
  const v = m ? Number(m[1]) : 0;
  return v >= 1 && v <= 200 ? v : null;
};

/** "ECT 93 BC", "ECT 32 B White". */
export const boardMaterialName = (b: BoardIdentity): string =>
  [
    boardGradeName({ key: `ECT${b.ect}`, wall: b.wall, ect: b.ect, burstLbs: null }, b.flute),
    b.liner === "white" ? "White" : b.liner === "coated" ? "Coated" : "",
  ]
    .filter(Boolean)
    .join(" ");

export const isBoardMaterial = (
  b: BoardIdentity,
  grade: string,
  fluteCode: string | null,
): boolean => {
  const read = parseStockGrade(grade, fluteCode);
  return (
    read !== null &&
    read.grade === `ECT${b.ect}` &&
    read.flute === fluteOf(b) &&
    read.liner === b.liner
  );
};

export const bookListsBoard = (book: PriceBook, b: BoardIdentity): boolean =>
  makeBoardPricer([book], DEFAULT_SETTINGS).resolve(boardSpecOf(b, book.code), 0).ok;

/** The row for a price quoted for this one board, at every order size. */
const quotedGrade = (body: PriceBookBody, input: AddBoardInput): PriceGrade => {
  const key = `ECT${input.ect}`;
  const base = `q_${key}_${input.flute.trim()}_${input.liner}`.toLowerCase();
  let id = base;
  for (let i = 2; body.grades.some((g) => g.id === id); i++) id = `${base}_${i}`;
  return {
    id,
    key,
    label: boardMaterialName(input),
    wall: input.wall,
    flutes: [fluteOf(input)],
    liner: input.liner,
    mediums: input.wall === "DW" ? 2 : 1,
    prices: body.tiers.map(() => input.perMSF),
    quoted: true,
    ...(input.goodUntil === undefined ? {} : { goodUntil: input.goodUntil }),
    ect: String(input.ect),
    note: "Added from a quote",
  };
};

export const withQuotedBoard = (body: PriceBookBody, input: AddBoardInput): PriceBookBody => ({
  ...body,
  grades: [...body.grades, quotedGrade(body, input)],
});

/**
 * The book with a price the supplier gave for orders of `msf` of this board, and what it then
 * charges for one. It goes on the board's own quoted row, and only for orders of that size. A
 * cheaper price on the printed list still wins, as it does on a quote.
 */
export const withAnsweredPrice = (
  book: PriceBook,
  input: AddBoardInput,
  msf: number,
): { readonly body: PriceBookBody; readonly tier: PriceTier } => {
  const tiers = book.body.tiers;
  const at = Math.max(
    tiers.findLastIndex((t) => t.minMsf <= msf),
    0,
  );
  const row = book.body.grades.find(
    (g) =>
      g.quoted &&
      g.key === `ECT${input.ect}` &&
      g.wall === input.wall &&
      g.liner === input.liner &&
      (g.flutes ?? []).includes(fluteOf(input)),
  );
  const withGrades = (grades: PriceBookBody["grades"]) => ({
    tier: tiers[at]!,
    body: { ...book.body, grades },
  });
  if (row) {
    // The day the old answer ran out says nothing about the new one.
    const { goodUntil: _, ...kept } = row;
    const prices = row.prices.map((price, i) => (i === at ? input.perMSF : price));
    return withGrades(book.body.grades.map((g) => (g === row ? { ...kept, prices } : g)));
  }
  const pricer = makeBoardPricer([book], DEFAULT_SETTINGS);
  const listed = tiers.map((t) => {
    const now = pricer.resolve(boardSpecOf(input, book.code), t.minMsf);
    return now.ok ? now.perMSF : null;
  });
  // Smaller orders stay at the list's price: this one was given for a bigger order.
  const prices = listed.map((p, i) => (i < at ? (p ?? input.perMSF) : input.perMSF));
  return withGrades([...book.body.grades, { ...quotedGrade(book.body, input), prices }]);
};

export const emptyPriceBookBody = (): PriceBookBody => ({
  tiers: [{ key: "t1", label: "Any quantity", minMsf: 0 }],
  grades: [],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
});
