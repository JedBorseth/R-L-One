import { RlOneClient } from "@/rpc-client";

/**
 * Queries and mutations behind the Despatch screen. A despatch takes stock off pallets and
 * raises an invoice, so creating one refetches the stock screen too (`stockKey`).
 */
export const despatchKey = "despatch";

const keys = { reactivityKeys: [despatchKey] };

/** Open order lines with stock that can ship against them. */
export const despatchableLinesAtom = RlOneClient.query(
  "listDespatchableLines",
  { limit: 500 },
  keys,
);

/** Open order lines, for the value of what is ready to ship (price per unit). */
export const outstandingOrderLinesAtom = RlOneClient.query(
  "listOrderLines",
  { outstandingOnly: true, limit: 500 },
  keys,
);

/** Despatch notes, newest first. */
export const despatchesAtom = RlOneClient.query("listDespatches", { limit: 500 }, keys);

/** One despatch note with its lines and delivery address. */
export const despatchAtom = (despatchNo: number) =>
  RlOneClient.query("getDespatch", { despatchNo }, keys);

export const createDespatchAtom = RlOneClient.mutation("createDespatch");
