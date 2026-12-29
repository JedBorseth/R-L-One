import type { BoardSpec, QuoteTypeId } from "@rl-one/domain";
import {
  defaultBoardSpec,
  defaultCutting,
  newCustomBoardLine,
  parseStockGrade,
  partitionRates,
  type QuotingContext,
  r4,
  sentPriceOverrides,
} from "@rl-one/domain/quoting";

/**
 * An old quote as an RL One quote: which quote type it is, and the inputs that say what its
 * letter and docket say (docs/quote-import.md, "What becomes of an old quote"). Pure.
 *
 * It never makes a value up. A box, pad, die cut or partition quote always has a size and a
 * board, so an old quote whose size or board was not read whole becomes a Custom quote, which
 * can leave them blank, with a note for the person checking it saying what is missing.
 */

/** What was read of the item. Sizes in inches, 0 when not read. */
export interface OldItem {
  /** FEFCO style number ("201"), null when none was read. */
  readonly styleNo: string | null;
  readonly description: string;
  readonly length: number;
  readonly width: number;
  readonly depth: number;
  readonly dieCut: boolean;
  readonly dieRef: string;
  readonly printed: boolean;
  readonly printRef: string;
  /** The board in words, "ECT 32 C Kraft" or "40pt Chipboard"; null when none was read. */
  readonly board: string | null;
  /** The docket's cell layout, "12 Cell (3 x 4)". */
  readonly cellLayout: string | null;
  /** The letter's current price per quantity, in `priceUnitCode`. Canadian dollars. */
  readonly breaks: ReadonlyArray<{ readonly quantity: number; readonly price: number }>;
  readonly priceUnitCode: string;
}

export interface OldQuoteShape {
  readonly quoteType: QuoteTypeId;
  /** For the engine to normalize: what is left out takes the type's default. */
  readonly inputs: Readonly<Record<string, unknown>>;
  /** The letter's prices, each, as manual prices. */
  readonly priceOverrides: Readonly<Record<string, number>>;
  readonly priceUnit: "each" | "per_m";
  /** For the item, when the quote is converted: what a quote has no field for. */
  readonly internalNotes: string;
  /** For the person checking it: what is missing, and what was worked out. */
  readonly notes: ReadonlyArray<string>;
}

/** Style numbers by the slotted box's flaps. */
const FLAPS: Readonly<Record<string, "RSC" | "HSC" | "FOL" | "SLEEVE">> = {
  "201": "RSC",
  "200": "HSC",
  "203": "FOL",
  "503": "SLEEVE",
};

/** The Custom quote's word for a style number. */
const CUSTOM_STYLE: Readonly<Record<string, string>> = {
  "201": "RSC",
  "200": "HSC",
  "203": "FOL",
  "300": "Tray",
  "901": "Pad",
  "933": "Partition",
  "101": "Die-cut",
};

/** The board as a quote picks it; null when it is not corrugated board with a flute. */
export const boardOf = (text: string | null): BoardSpec | null => {
  const g = text === null ? null : parseStockGrade(text);
  return g === null || g.wall === null || g.flute === null
    ? null
    : { ...defaultBoardSpec(g.wall), flute: g.flute, grade: g.grade, liner: g.liner };
};

/** The points of a chipboard ("40pt Chipboard" → 40); null for anything else. */
const chipPoints = (text: string | null | undefined): number | null => {
  const m = /^\s*(\d{1,3})\s*pt\b.*chip/i.exec(text ?? "");
  return m ? Number(m[1]) : null;
};

/**
 * The rate table's cell layout the text names, "12 Cell (3 x 4)" or "12 cell"; null when it
 * names none, or a count that two layouts have (24 cells are 3 x 8 or 4 x 6) without saying which.
 */
export const cellTypeOf = (
  layout: string | null,
  description: string,
  ctx: QuotingContext,
): string | null => {
  const text = `${layout ?? ""} ${description}`;
  // Extra empty cells round the edge: not a plain layout.
  if (/\bair\b/i.test(text) && !/\bno air\b/i.test(text)) return null;
  const count = Number(/(\d{1,3})\s*-?\s*cell/i.exec(text)?.[1] ?? 0);
  if (!(count > 0)) return null;
  // Only the layout's own "(3 x 4)" is cells; the description's "a x b" is a size.
  const grid = /\(\s*(\d{1,2})\s*x\s*(\d{1,2})\s*\)/i.exec(layout ?? "");
  const sides = grid ? [Number(grid[1]), Number(grid[2])].sort((a, b) => a - b).join("x") : null;
  const found = partitionRates(ctx).cells.filter((c) => {
    const cells = [c.long + 1, c.short + 1].sort((a, b) => a - b);
    return (
      !c.pad &&
      (cells[0] ?? 0) * (cells[1] ?? 0) === count &&
      (sides === null || cells.join("x") === sides)
    );
  });
  return found.length === 1 ? (found[0]?.name ?? null) : null;
};

/** No box or partition RL makes is this big in inches: the file gave millimetres. */
const looksMetric = (item: OldItem) => {
  const sizes = [item.length, item.width, item.depth].filter((v) => v > 0);
  return item.styleNo === "933"
    ? sizes.length > 0 && Math.max(...sizes) >= 100
    : sizes.filter((v) => v > 200).length >= 2;
};

const inches = (mm: number) => r4(mm / 25.4);

const PER: Readonly<Record<string, { readonly pieces: number; readonly unit: "each" | "per_m" }>> =
  { EAC: { pieces: 1, unit: "each" }, THO: { pieces: 1000, unit: "per_m" } };

export const oldQuoteShape = (read: OldItem, ctx: QuotingContext): OldQuoteShape => {
  const notes: Array<string> = [];
  const metric = looksMetric(read);
  const item = metric
    ? {
        ...read,
        length: inches(read.length),
        width: inches(read.width),
        depth: inches(read.depth),
      }
    : read;
  if (metric) {
    const mm = [read.length, read.width, read.depth].filter((v) => v > 0).join(" x ");
    notes.push(`Check: the size was taken as millimetres (${mm}) and turned into inches`);
  }
  const { styleNo, length: L, width: W, depth: D } = item;

  // Prices, each. The price stands for its quantity whatever the engine works out.
  const per = PER[item.priceUnitCode];
  const sorted = [...item.breaks]
    .filter((b) => b.quantity > 0 && b.price > 0)
    .sort((a, b) => a.quantity - b.quantity);
  const priced = sorted.filter((b, i) => sorted[i - 1]?.quantity !== b.quantity);
  const priceOverrides =
    per === undefined
      ? {}
      : sentPriceOverrides(
          priced.map((b) => {
            const unitPrice = r4(b.price / per.pieces);
            return {
              quantity: b.quantity,
              unitPrice,
              total: Math.round(unitPrice * b.quantity * 100) / 100,
            };
          }),
        );
  if (Object.keys(priceOverrides).length === 0) {
    notes.push(
      "Check: no price could be used from the letter, so the prices shown are RL One's own " +
        "calculation, not what the customer was quoted",
    );
  }
  const columns =
    priced.length === 0 ? {} : { columns: { mode: "qty", values: priced.map((b) => b.quantity) } };

  const board = boardOf(item.board);
  const chip = chipPoints(item.board);
  const print = { print: { colours: 1, coverage: 25, plateCost: 0 } };
  const flat = L > 0 && W > 0;
  const sized = flat && D > 0;
  const dieCut = item.dieCut || styleNo === "101";

  const made = (
    quoteType: QuoteTypeId,
    inputs: Readonly<Record<string, unknown>>,
    kept: { readonly die?: boolean } = {},
  ): OldQuoteShape => ({
    quoteType,
    inputs: { ...columns, ...inputs },
    priceOverrides,
    priceUnit: per?.unit ?? "each",
    internalNotes: [
      item.dieRef && !kept.die ? `Cutting die: ${item.dieRef}` : "",
      item.printRef ? `Print plate: ${item.printRef}` : "",
    ]
      .filter(Boolean)
      .join("\n"),
    notes,
  });

  if (styleNo === "933") {
    const cellType = cellTypeOf(item.cellLayout, item.description, ctx);
    const rates = partitionRates(ctx);
    // The rates price one chipboard: another thickness is not it.
    const chipPriced = chip !== null && chip === chipPoints(rates.chip.label);
    if (sized && cellType !== null && (board !== null || chipPriced)) {
      const method = item.dieCut || board === null ? "diecut" : "slotted";
      return made("partition", {
        cellType,
        L,
        W,
        H: D,
        ...(board === null
          ? { material: "chip" }
          : { material: "board", board, slotter: method === "slotted", diecut: item.dieCut }),
        cutting: defaultCutting(method, rates),
        assembly: !/knocked down|\bKD\b|unassembled/i.test(item.description),
      });
    }
  } else if (board !== null) {
    if (dieCut && flat && D === 0) {
      return made(
        "diecut",
        {
          L,
          W,
          D: 0,
          board,
          dcShape: "flat",
          dcPrinted: item.printed,
          die: { cost: 0, existingId: item.dieRef },
          ...print,
        },
        { die: true },
      );
    }
    if (!dieCut && styleNo === "901" && flat) {
      return made("pad", {
        L,
        W,
        D: 0,
        board,
        machines: { guillotine: true, jumboprint: item.printed },
        ...print,
      });
    }
    const flaps = styleNo === null ? undefined : FLAPS[styleNo];
    if (!dieCut && flaps !== undefined && sized) {
      return made("slotted", {
        flaps,
        L,
        W,
        D,
        board,
        machines: { gluing: true, jumboprint: item.printed },
        ...print,
      });
    }
    // A telescopic box is a lid and a base, which a tray quote does not price.
    const tray =
      styleNo === "300" && /\btray\b/i.test(item.description) && !/\btele/i.test(item.description);
    if (!dieCut && sized && (tray || styleNo === "409")) {
      return made(tray ? "tray" : "wrap", {
        L,
        W,
        D,
        board,
        machines: { aopack: true, jumboprint: item.printed },
        ...print,
      });
    }
  }

  const missing = [
    ...(styleNo === null ? ["the style"] : []),
    ...(flat ? [] : ["the size"]),
    ...(flat && D === 0 && !["901", "101"].includes(styleNo ?? "") ? ["the depth"] : []),
    ...(item.board === null ? ["the board"] : board === null && chip === null ? ["the flute"] : []),
    ...(styleNo === "933" && cellTypeOf(item.cellLayout, item.description, ctx) === null
      ? ["the cells"]
      : []),
  ];
  notes.push(
    missing.length > 0
      ? `Made a Custom quote because ${missing.join(", ")} could not be read`
      : "Made a Custom quote: no other quote type fits what was read",
  );
  return made("custom", {
    style: dieCut ? "Die-cut" : ((styleNo && CUSTOM_STYLE[styleNo]) ?? "Custom"),
    dims: { L, W, D },
    board: [{ ...newCustomBoardLine(item.board ?? ""), board }],
  });
};
