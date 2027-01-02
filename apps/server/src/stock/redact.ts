import {
  CurrentUser,
  Ink,
  InkOrderLine,
  InkOrderProposal,
  RetainedPallet,
  StockMovement,
  StockPallet,
  StockPart,
  StockPartDetail,
  StockTransferResult,
  Stocktake,
  StocktakeCountResult,
  StocktakeDetail,
  StocktakeLine,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";

/**
 * Costs are for staff with `costs.view`. Repos always return them; handlers pass results
 * through {@link withCosts}, which blanks them to `null` for everyone else.
 */
export const withCosts =
  <A>(blank: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | CurrentUser> =>
    Effect.gen(function* () {
      const user = yield* CurrentUser;
      const value = yield* effect;
      return user.can("costs.view") ? value : blank(value);
    });

/** `withCosts` for prices, which are for staff with `prices.view`. */
export const withPrices =
  <A>(blank: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | CurrentUser> =>
    CurrentUser.use((user) => (user.can("prices.view") ? effect : Effect.map(effect, blank)));

/** Blanks every item of a list with `blank`. */
export const eachOf =
  <A>(blank: (value: A) => A) =>
  (values: ReadonlyArray<A>): ReadonlyArray<A> =>
    values.map(blank);

/** Blanks every row of one page of a paged list (`ListPage`) with `blank`. */
export const eachRowOf =
  <A>(blank: (value: A) => A) =>
  <P extends { readonly rows: ReadonlyArray<A> }>(page: P): P => ({
    ...page,
    rows: page.rows.map(blank),
  });

export const blankPart = (part: StockPart) => new StockPart({ ...part, sheetCost: null });

export const blankPallet = (pallet: StockPallet) => new StockPallet({ ...pallet, unitCost: null });

export const blankPartDetail = (part: StockPartDetail) =>
  new StockPartDetail({ ...part, sheetCost: null, pallets: part.pallets.map(blankPallet) });

export const blankMovement = (movement: StockMovement) =>
  new StockMovement({ ...movement, unitCost: null });

export const blankTransfer = (result: StockTransferResult) =>
  new StockTransferResult({ from: blankPallet(result.from), to: blankPallet(result.to) });

/*
 * Stocktake values and the retention report's values are not nullable: zero stands for
 * "not shown" for staff without `costs.view`, and the screens leave them out.
 */
export const blankStocktake = (take: Stocktake) =>
  new Stocktake({ ...take, varianceValue: 0, bookValue: 0, countedValue: 0 });

export const blankStocktakeLine = (line: StocktakeLine) =>
  new StocktakeLine({
    ...line,
    unitCost: 0,
    countedValue: line.countedValue === null ? null : 0,
    varianceValue: line.varianceValue === null ? null : 0,
  });

export const blankStocktakeDetail = (take: StocktakeDetail) =>
  new StocktakeDetail({
    ...take,
    varianceValue: 0,
    bookValue: 0,
    countedValue: 0,
    lines: take.lines.map(blankStocktakeLine),
  });

export const blankCountResult = (result: StocktakeCountResult) =>
  new StocktakeCountResult({ ...result, line: blankStocktakeLine(result.line) });

export const blankRetainedPallet = (pallet: RetainedPallet) =>
  new RetainedPallet({ ...pallet, unitCost: 0, value: 0 });

export const blankInk = (ink: Ink) => new Ink({ ...ink, price: null });

export const blankInkOrder = (order: InkOrderProposal) =>
  new InkOrderProposal({
    ...order,
    lines: order.lines.map((line) => new InkOrderLine({ ...line, price: null })),
  });
