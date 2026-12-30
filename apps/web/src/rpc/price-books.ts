import type { PriceBookImpactInput } from "@rl-one/domain";
import { estimatingKey } from "@/rpc/estimating";
import { quotingSetupKey } from "@/rpc/quoting-setup";
import { RlOneClient } from "@/rpc-client";

/**
 * Board price books (Setup › Board prices). Every mutation passes `priceBookKeys(code)`:
 * the book list, that book's history and the quoting setup (the quote editor's price books).
 */
export const priceBooksKey = "priceBooks";
export const priceBookKey = (code: string) => `priceBook:${code}`;
export const priceBookKeys = (code: string) => [priceBooksKey, priceBookKey(code), quotingSetupKey];

/** Every book, active and inactive. */
export const priceBooksAtom = RlOneClient.query(
  "listPriceBooks",
  { includeInactive: true },
  { reactivityKeys: [priceBooksKey] },
);

/** A book's earlier versions, newest first. */
export const priceBookHistoryAtom = (code: string) =>
  RlOneClient.query("listPriceBookHistory", { code }, { reactivityKeys: [priceBookKey(code)] });

/** Prices of every book waiting for their day (`ScheduledPriceBook`). */
export const scheduledPriceBooksAtom = RlOneClient.query(
  "listScheduledPriceBooks",
  {},
  { reactivityKeys: [priceBooksKey] },
);
export const cancelScheduledPriceBookAtom = RlOneClient.mutation("cancelScheduledPriceBook");

/** The items and open quotes a price change leaves short on margin. */
export const priceBookImpactAtom = (input: PriceBookImpactInput) =>
  RlOneClient.query("priceBookImpact", input, {
    reactivityKeys: [priceBooksKey, priceBookKey(input.code)],
  });

export const upsertPriceBookAtom = RlOneClient.mutation("upsertPriceBook");

/**
 * Puts a board on the board list for everyone: its grade, the supplier's price and a row in
 * the supplier's price book. `addBoardKeys` refetches all three, and the quote editor's books.
 */
export const addBoardAtom = RlOneClient.mutation("addBoard");
export const addBoardKeys = [priceBooksKey, quotingSetupKey, estimatingKey];
export const restorePriceBookAtom = RlOneClient.mutation("restorePriceBook");
