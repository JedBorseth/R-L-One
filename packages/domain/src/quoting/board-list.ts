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
 * Putting a board on the board list for everyone (docs/quoting.md, "A board that isn't
 * listed"). Pure: the server's `BoardList` writes what these work out, and the quote's
 * dialog uses the same reading of "already listed".
 */

type BoardIdentity = Pick<AddBoardInput, "ect" | "wall" | "flute" | "liner">;

/** The plain board a quote picks for it: no upgrades, no typed price. */
export const boardSpecOf = (b: BoardIdentity, supplier = "auto"): BoardSpec => ({
  wall: b.wall,
  flute: b.flute.trim().toUpperCase(),
  grade: `ECT${b.ect}`,
  liner: b.liner,
  upgrades: {},
  supplier,
});

/** The ECT a grade key names ("ECT93" → 93); null for Mullen, non-test and other grades. */
export const ectOfGradeKey = (grade: string): number | null => {
  const m = /^ECT(\d{1,3})$/.exec(grade);
  const v = m ? Number(m[1]) : 0;
  return v >= 1 && v <= 200 ? v : null;
};

/** Its name on the board list, as OrderlineBOX names grades: "ECT 93 BC", "ECT 32 B White". */
export const boardMaterialName = (b: BoardIdentity): string =>
  [
    boardGradeName({ key: `ECT${b.ect}`, wall: b.wall, ect: b.ect, burstLbs: null }, b.flute),
    b.liner === "white" ? "White" : b.liner === "coated" ? "Coated" : "",
  ]
    .filter(Boolean)
    .join(" ");

/** Whether a grade on the board list is this very board: same test, flute and liner. */
export const isBoardMaterial = (
  b: BoardIdentity,
  grade: string,
  fluteCode: string | null,
): boolean => {
  const read = parseStockGrade(grade, fluteCode);
  return (
    read !== null &&
    read.grade === `ECT${b.ect}` &&
    read.flute === b.flute.trim().toUpperCase() &&
    read.liner === b.liner
  );
};

/** Whether a price book already gives this board a price. */
export const bookListsBoard = (book: PriceBook, b: BoardIdentity): boolean =>
  makeBoardPricer([book], DEFAULT_SETTINGS).resolve(boardSpecOf(b, book.code), 0).ok;

/** The book's row for a price the supplier quoted for this one board, at every order size. */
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
    flutes: [input.flute.trim().toUpperCase()],
    liner: input.liner,
    mediums: input.wall === "DW" ? 2 : 1,
    prices: body.tiers.map(() => input.perMSF),
    quoted: true,
    ...(input.goodUntil === undefined ? {} : { goodUntil: input.goodUntil }),
    ect: String(input.ect),
    note: "Added from a quote",
  };
};

/** The book with the board added. */
export const withQuotedBoard = (body: PriceBookBody, input: AddBoardInput): PriceBookBody => ({
  ...body,
  grades: [...body.grades, quotedGrade(body, input)],
});

/**
 * The book with a price the supplier gave for orders of `msf` of this board, and what the book
 * then charges for one. It goes on the board's own quoted row, never over the supplier's printed
 * list, and only for orders of that size: other tiers keep the price they had. A cheaper price on
 * the printed list still wins, as it does on a quote.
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
  const flute = input.flute.trim().toUpperCase();
  const row = book.body.grades.find(
    (g) =>
      g.quoted &&
      g.key === `ECT${input.ect}` &&
      g.wall === input.wall &&
      g.liner === input.liner &&
      (g.flutes ?? []).includes(flute),
  );
  const tier = tiers[at]!;
  if (row) {
    const prices = row.prices.map((price, i) => (i === at ? input.perMSF : price));
    return {
      tier,
      body: {
        ...book.body,
        // A new answer starts afresh: the day the old one ran out says nothing about it.
        grades: book.body.grades.map((g) => {
          if (g !== row) return g;
          const { goodUntil: _, ...kept } = g;
          return { ...kept, prices };
        }),
      },
    };
  }
  const pricer = makeBoardPricer([book], DEFAULT_SETTINGS);
  const listed = tiers.map((t) => {
    const now = pricer.resolve(boardSpecOf(input, book.code), t.minMsf);
    return now.ok ? now.perMSF : null;
  });
  const quoted = quotedGrade(book.body, input);
  return {
    tier,
    body: {
      ...book.body,
      grades: [
        ...book.body.grades,
        // Smaller orders stay at the list's price: this one was given for a bigger order.
        { ...quoted, prices: listed.map((p, i) => (i < at ? (p ?? input.perMSF) : input.perMSF)) },
      ],
    },
  };
};

/** A new book for a supplier that had none: one price, whatever the order size. */
export const emptyPriceBookBody = (): PriceBookBody => ({
  tiers: [{ key: "t1", label: "Any quantity", minMsf: 0 }],
  grades: [],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
});
