import type { StockSheetQuery } from "@rl-one/domain";
import { stockKey } from "@/rpc/stock";
import { queriesOf } from "@/rpc-client";

/** Full stock sheets on hand for a quote's board (the editor's Stock sheets card). */
export const stockSheetsAtom = (board: StockSheetQuery) =>
  queriesOf(stockKey)("listStockSheets", board);
