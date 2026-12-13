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

export const upsertPriceBookAtom = RlOneClient.mutation("upsertPriceBook");
export const restorePriceBookAtom = RlOneClient.mutation("restorePriceBook");
