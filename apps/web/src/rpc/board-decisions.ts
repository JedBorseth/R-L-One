import type { BoardDecisionStatus } from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { queriesOf, RlOneClient } from "@/rpc-client";

/**
 * Board sourcing decisions (domain BoardDecision.ts). One moves a job's board, its job sheet and
 * Board to order, so mutations refresh those too (`boardDecisionKeys`).
 */
export const boardDecisionsKey = "board-decisions";

export const boardDecisionKeys = [boardDecisionsKey, purchasingKey, productionKey];

const query = queriesOf(...boardDecisionKeys);

export const openBoardDecisionsAtom = query("listBoardDecisions", {});

export const boardDecisionsAtom = (status: BoardDecisionStatus | "recent") =>
  query("listBoardDecisions", status === "recent" ? { includeClosed: true } : { status });

export const jobBoardDecisionsAtom = (woNo: number) => query("listBoardDecisions", { woNo });

export const boardDecisionOptionsAtom = (id: number) => query("getBoardDecisionOptions", { id });

export const sendForBoardDecisionAtom = RlOneClient.mutation("sendForBoardDecision");
export const decideBoardSourcingAtom = RlOneClient.mutation("decideBoardSourcing");
export const returnBoardDecisionAtom = RlOneClient.mutation("returnBoardDecision");
export const processBoardDecisionAtom = RlOneClient.mutation("processBoardDecision");
export const cancelBoardDecisionAtom = RlOneClient.mutation("cancelBoardDecision");

/** Stock sheets with free stock, of any grade; those promised to job `woNo` count as free. */
export const stockBoardSheetsAtom = (woNo: number | null) =>
  queriesOf(...boardDecisionKeys, stockKey)("listStockBoardSheets", woNo === null ? {} : { woNo });

export const stockBoardForJobAtom = RlOneClient.mutation("useStockBoardForJob");
