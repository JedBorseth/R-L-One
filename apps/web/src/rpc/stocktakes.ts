import type { StocktakeStatus } from "@rl-one/domain";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the stocktake screens. Counts refresh the stocktake;
 * posting also changes stock, so it refreshes the stock screens too.
 */
export const stocktakeKey = "stocktakes";

const keys = { reactivityKeys: [stocktakeKey] };
const stocktakeAndStock = { reactivityKeys: [stocktakeKey, stockKey] };

/** Stocktakes, newest first. */
export const stocktakesAtom = (status: StocktakeStatus | undefined) =>
  RlOneClient.query("listStocktakes", status ? { status } : {}, keys);

/** One stocktake and its count list. Counters elsewhere add counts, so it goes stale fast. */
export const stocktakeAtom = (id: number) =>
  RlOneClient.query("getStocktake", { id }, { ...keys, staleTime: "5 seconds" });

/** The signed-in user's latest counts on a stocktake. */
export const myCountsAtom = (stocktakeId: number) =>
  RlOneClient.query("listStocktakeCounts", { stocktakeId, mine: true, limit: 15 }, keys);

/** Everyone's latest counts, for the supervisor. */
export const stocktakeCountsAtom = (stocktakeId: number) =>
  RlOneClient.query("listStocktakeCounts", { stocktakeId, limit: 50 }, keys);

/** Every count on one line, whoever made it. */
export const lineCountsAtom = (stocktakeId: number, lineId: number) =>
  RlOneClient.query("listStocktakeCounts", { stocktakeId, lineId, limit: 500 }, keys);

/**
 * The stocktakes one part was counted on, newest first, for the part's page. A stock movement
 * changes an open stocktake's variance, so it follows the stock key too.
 */
export const partStocktakesAtom = (partId: number, limit = 50) =>
  RlOneClient.query("listPartStocktakes", { partId, limit }, stocktakeAndStock);

/** The pallets on a stocktake's lines, read when its count sheets are printed. */
export const stocktakePalletsAtom = RlOneClient.lookup("listStocktakePallets");

export const createStocktakeAtom = RlOneClient.mutation("createStocktake");
export const recordCountAtom = RlOneClient.mutation("recordStocktakeCount");
export const importCountsAtom = RlOneClient.mutation("importStocktakeCounts");
export const changeCountAtom = RlOneClient.mutation("changeStocktakeCount");
export const deleteCountAtom = RlOneClient.mutation("deleteStocktakeCount");
export const postStocktakeAtom = RlOneClient.mutation("postStocktake");
export const cancelStocktakeAtom = RlOneClient.mutation("cancelStocktake");

/** Reactivity keys for a write that changes stock. */
export const stocktakeAndStockKeys = [stocktakeKey, stockKey];
