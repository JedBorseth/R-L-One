import type { BoardDecisionStatus } from "@rl-one/domain";
import { productionKey } from "@/rpc/production";
import { purchasingKey } from "@/rpc/purchasing";
import { stockKey } from "@/rpc/stock";
import { RlOneClient } from "@/rpc-client";

/**
 * Board sourcing decisions (domain BoardDecision.ts): the office sends a job, the decider
 * chooses stock sheets or an order, and the office processes it. A decision moves a job's
 * board, its job sheet and Board to order, so mutations refresh those too.
 */
export const boardDecisionsKey = "board-decisions";

/** What a board decision's mutations refresh. */
export const boardDecisionKeys = [boardDecisionsKey, purchasingKey, productionKey];

/** The open decisions (waiting, decided, sent back), newest first. */
export const openBoardDecisionsAtom = RlOneClient.query(
  "listBoardDecisions",
  {},
  { reactivityKeys: boardDecisionKeys },
);

export const boardDecisionsAtom = (status: BoardDecisionStatus | "recent") =>
  RlOneClient.query(
    "listBoardDecisions",
    status === "recent" ? { includeClosed: true } : { status },
    { reactivityKeys: boardDecisionKeys },
  );

/** Every decision for a job, oldest first: its history. */
export const jobBoardDecisionsAtom = (woNo: number) =>
  RlOneClient.query("listBoardDecisions", { woNo }, { reactivityKeys: boardDecisionKeys });

export const boardDecisionOptionsAtom = (id: number) =>
  RlOneClient.query("getBoardDecisionOptions", { id }, { reactivityKeys: boardDecisionKeys });

export const sendForBoardDecisionAtom = RlOneClient.mutation("sendForBoardDecision");
export const decideBoardSourcingAtom = RlOneClient.mutation("decideBoardSourcing");
export const returnBoardDecisionAtom = RlOneClient.mutation("returnBoardDecision");
export const processBoardDecisionAtom = RlOneClient.mutation("processBoardDecision");
export const cancelBoardDecisionAtom = RlOneClient.mutation("cancelBoardDecision");

/**
 * Every stock board sheet with free stock, of any grade: the stock board picker's list for job
 * `woNo`, whose own promised sheets count as free; null for no job (an item's production sheet).
 */
export const stockBoardSheetsAtom = (woNo: number | null) =>
  RlOneClient.query("listStockBoardSheets", woNo === null ? {} : { woNo }, {
    reactivityKeys: [...boardDecisionKeys, stockKey],
  });

/** Board to order's "Use stock board": decides stock sheets for a job in one step. */
export const stockBoardForJobAtom = RlOneClient.mutation("useStockBoardForJob");
