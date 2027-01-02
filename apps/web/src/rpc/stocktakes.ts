import type { StocktakeStatus } from "@rl-one/domain";
import { stockKey } from "@/rpc/stock";
import { queriesOf, RlOneClient } from "@/rpc-client";

/** Posting a stocktake changes stock, so it refreshes the stock screens too. */
export const stocktakeKey = "stocktakes";
export const stocktakeAndStockKeys = [stocktakeKey, stockKey];

const query = queriesOf(stocktakeKey);

export const stocktakesAtom = (status: StocktakeStatus | undefined) =>
  query("listStocktakes", status ? { status } : {});

/** One stocktake and its count list. Counters elsewhere add counts, so it goes stale fast. */
export const stocktakeAtom = (id: number) =>
  query("getStocktake", { id }, { staleTime: "5 seconds" });

export const myCountsAtom = (stocktakeId: number) =>
  query("listStocktakeCounts", { stocktakeId, mine: true, limit: 15 });

export const stocktakeCountsAtom = (stocktakeId: number) =>
  query("listStocktakeCounts", { stocktakeId, limit: 50 });

export const lineCountsAtom = (stocktakeId: number, lineId: number) =>
  query("listStocktakeCounts", { stocktakeId, lineId, limit: 500 });

/**
 * One part's stocktakes. A stock movement changes an open one's variance, so it follows stock too.
 */
export const partStocktakesAtom = (partId: number, limit = 50) =>
  queriesOf(...stocktakeAndStockKeys)("listPartStocktakes", { partId, limit });

/** The pallets on a stocktake's lines, read when its count sheets are printed. */
export const stocktakePalletsAtom = RlOneClient.lookup("listStocktakePallets");

export const createStocktakeAtom = RlOneClient.mutation("createStocktake");
export const recordCountAtom = RlOneClient.mutation("recordStocktakeCount");
export const importCountsAtom = RlOneClient.mutation("importStocktakeCounts");
export const changeCountAtom = RlOneClient.mutation("changeStocktakeCount");
export const deleteCountAtom = RlOneClient.mutation("deleteStocktakeCount");
export const postStocktakeAtom = RlOneClient.mutation("postStocktake");
export const cancelStocktakeAtom = RlOneClient.mutation("cancelStocktake");
