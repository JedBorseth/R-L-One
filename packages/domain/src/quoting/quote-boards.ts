import type { BoardSpec, QuoteTypeId } from "../Quote.ts";
import { isHexBoard } from "./board.ts";
import { boardSpecForOrder, columnBoardOrder } from "./board-breaks.ts";
import { intText, num, unitPriceText } from "./common.ts";
import { boxesRatesOf } from "./types/boxes.ts";
import type { CustomInputs } from "./types/custom.ts";
import {
  type CustomLaminationInputs,
  customLaminationLayerLabel,
} from "./types/custom-lamination.ts";
import { LAMINATION_PIECES, type LaminationInputs } from "./types/lamination.ts";
import type {
  BaseInputs,
  CalcColumn,
  CalcResult,
  NearBreak,
  QuoteEngine,
  QuotingContext,
} from "./types.ts";

/**
 * The corrugated boards a quote buys from the price books: one on a box quote or a corrugated
 * partition, one a piece, layer or board line on the laminated and custom types. The supplier
 * price panel shows each, and `withBoardNearBreaks` offers the quantity that reaches the next
 * price of any of them (docs/quoting.md, "Near a price break").
 */
export interface QuoteBoard {
  /** Stable within the quote: "board", "outer", "layer0", "line1". */
  readonly key: string;
  /** "Outer piece", "Layer 2"; null when the quote has the one board. */
  readonly label: string | null;
  readonly board: BoardSpec;
  /** Priced at a figure typed on the quote, not from the books. */
  readonly ownPrice: boolean;
  /** The books take the sheet's short side as its width. */
  readonly shortSideFirst: boolean;
  /** A price column with this board's sheets only. */
  readonly columnOf: (col: CalcColumn) => CalcColumn;
  /** The quote's inputs with this board changed. */
  readonly withBoard: (board: BoardSpec) => BaseInputs;
}

const replaceAt = <T>(list: ReadonlyArray<T>, i: number, x: T): ReadonlyArray<T> =>
  list.map((was, j) => (j === i ? x : was));

const sheetsOf =
  (match: (key: string) => boolean, msfOf: (col: CalcColumn) => number | null) =>
  (col: CalcColumn): CalcColumn => ({
    ...col,
    orderSheets: col.orderSheets.filter((s) => match(s.key)),
    msf: msfOf(col),
  });

const boardsOf = (type: QuoteTypeId, inputs: BaseInputs): ReadonlyArray<QuoteBoard> => {
  switch (type) {
    case "sheeter":
    case "kitting":
      return [];
    case "lamination": {
      const I = inputs as LaminationInputs;
      return LAMINATION_PIECES.filter(({ key }) => !I[key].boardSupplied).map(({ key, label }) => ({
        key,
        label,
        board: I[key].board,
        ownPrice: num(I[key].msfOverride) > 0,
        shortSideFirst: false,
        columnOf: sheetsOf(
          (k) => k.startsWith(`${key}-`),
          (col) => num(col.values[`${key}Msf`]),
        ),
        withBoard: (board) => ({ ...I, [key]: { ...I[key], board } }),
      }));
    }
    case "custom_lamination": {
      const I = inputs as CustomLaminationInputs;
      return I.layers.flatMap((l, i) =>
        l.boardSupplied
          ? []
          : [
              {
                key: `layer${i}`,
                label: customLaminationLayerLabel(i),
                board: l.board,
                ownPrice: num(l.msfOverride) > 0,
                shortSideFirst: false,
                columnOf: sheetsOf(
                  (k) => k.startsWith(`layer${i}-`),
                  (col) => num(col.values[`layer${i}Msf`]),
                ),
                withBoard: (board: BoardSpec) => ({
                  ...I,
                  layers: replaceAt(I.layers, i, { ...l, board }),
                }),
              },
            ],
      );
    }
    case "custom": {
      const I = inputs as CustomInputs;
      return I.board.flatMap((ln, i) =>
        ln.board
          ? [
              {
                key: `line${i}`,
                label: ln.desc.trim() || `Board line ${i + 1}`,
                board: ln.board,
                ownPrice: num(ln.costPerSheet) > 0 || num(ln.msfOverride) > 0,
                shortSideFirst: true,
                columnOf: sheetsOf(
                  (k) => k === `line${i}`,
                  (col) => col.orderSheets.find((s) => s.key === `line${i}`)?.msf ?? 0,
                ),
                withBoard: (board: BoardSpec) => ({
                  ...I,
                  board: replaceAt(I.board, i, { ...ln, board }),
                }),
              },
            ]
          : [],
      );
    }
    default: {
      const I = inputs as BaseInputs & {
        readonly board?: BoardSpec;
        readonly material?: string;
        readonly msfOverride?: number | null;
        readonly boardSupplied?: true;
        readonly rollStock?: object;
      };
      if (
        !I.board ||
        I.boardSupplied ||
        I.rollStock ||
        (type === "partition" && I.material !== "board")
      )
        return [];
      return [
        {
          key: "board",
          label: null,
          board: I.board,
          ownPrice: num(I.msfOverride) > 0,
          shortSideFirst: type === "partition",
          columnOf: (col) => col,
          withBoard: (board) => ({ ...I, board }) as BaseInputs,
        },
      ];
    }
  }
};

/** Quotes whose stock is cut from a roll: a won one lists the rolls to buy (`rollNeeds`). */
export const cutsFromRoll = (type: QuoteTypeId, inputs: BaseInputs): boolean =>
  type === "partition" ||
  type === "sheeter" ||
  (type === "pad" && (inputs as { readonly rollStock?: object }).rollStock !== undefined);

/** The boards a quote prices from the books; none for chipboard, roll stock, hex and labour. */
export const quoteBoards = (type: QuoteTypeId, inputs: BaseInputs): ReadonlyArray<QuoteBoard> =>
  boardsOf(type, inputs).filter((b) => !isHexBoard(b.board));

/** The laminated types price a piece's board as a small run under this, at no tier's price. */
const smallRunMsf = (type: QuoteTypeId, ctx: QuotingContext) =>
  type === "custom" ? 0 : num(boxesRatesOf(ctx).smallSqft) / 1000;

/**
 * The quantity a little above a break's that takes one of the boards to its supplier's next
 * price, for each break within `settings.nearBreakPct` of it, as box quotes offer (rl-erp round
 * 9). `at` prices the quote at one quantity.
 */
const nearBreaksOf = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
  inputs: I,
  result: CalcResult,
  ctx: QuotingContext,
): ReadonlyArray<NearBreak> => {
  const pct = num(ctx.settings.nearBreakPct) || 15;
  const small = smallRunMsf(engine.id, ctx);
  const boards = quoteBoards(engine.id, inputs).filter((b) => !b.ownPrice && !b.board.custom);
  const taken = new Set(result.columns.map((c) => c.qty));
  const at = (qty: number) =>
    engine.calc({ ...inputs, columns: { mode: "qty", values: [qty] } }, ctx).columns[0];
  const out: Array<NearBreak> = [];
  for (const col of result.columns) {
    if (!(col.qty > 0) || col.unpriced !== undefined) continue;
    for (const b of boards) {
      const mine = b.columnOf(col);
      const msf = num(mine.msf);
      if (!(msf > small + 1e-9)) continue;
      const spec = boardSpecForOrder(b.board, columnBoardOrder(mine), b.shortSideFirst);
      const res = ctx.board.resolve(spec, msf);
      const next = res.ok ? res.nextTier : null;
      const min = num(next?.minMsf);
      if (!next || !(min > msf + 1e-9) || (min - msf) / min > pct / 100) continue;
      // The board grows with the quantity but for whole sheets, so a step or two reaches it.
      let qty = Math.ceil((col.qty * min) / msf - 1e-9);
      let there = at(qty);
      for (let i = 0; i < 5 && there && num(b.columnOf(there).msf) < min - 1e-9; i++) {
        qty = Math.max(qty + 1, Math.ceil((qty * min) / num(b.columnOf(there).msf) - 1e-9));
        there = at(qty);
      }
      if (!there || num(b.columnOf(there).msf) < min - 1e-9 || taken.has(qty)) continue;
      taken.add(qty);
      out.push({
        columnKey: col.key,
        qty,
        pricePerPc: there.pricePerPc,
        note: `${intText(col.qty)} ${engine.unit} is close to ${res.supplier ? `${res.supplier}'s` : "the"} ${next.label} break${b.label ? ` for ${b.label}` : ""}: ${intText(qty)} (+${intText(qty - col.qty)}) reach it at ${unitPriceText(there.pricePerPc)} each vs ${unitPriceText(col.pricePerPc)}.`,
      });
    }
  }
  return out;
};

/** A type of several boards with the near-break tips box quotes and partitions work out themselves. */
export const withBoardNearBreaks = <I extends BaseInputs>(
  engine: QuoteEngine<I>,
): QuoteEngine<I> => ({
  ...engine,
  calc: (inputs, ctx) => {
    const result = engine.calc(inputs, ctx);
    return { ...result, nearBreaks: nearBreaksOf(engine, inputs, result, ctx) };
  },
});
