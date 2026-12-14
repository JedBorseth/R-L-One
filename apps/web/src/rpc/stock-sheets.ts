import type { StockSheetQuery } from "@rl-one/domain";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Full stock sheets on hand for a quote's board (the editor's Stock sheets card). Built in
 * render: equal boards share one atom. Refetches with the stock screens (`stockKey`).
 */
export const stockSheetsAtom = (board: StockSheetQuery) =>
  RlOneClient.query("listStockSheets", board, { reactivityKeys: [stockKey] });
