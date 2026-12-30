import {
  BOARD_DECISION_OFFICE,
  BoardDecision,
  BoardDecisionOptions,
  BoardDecisionRpcs,
  BoardProposal,
  BoardStockOption,
  BoardSupplierOption,
  CurrentUser,
  canCall,
  canSendForBoardDecision,
  Forbidden,
  permissionNeeded,
  StockBoardSheet,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { eachOf, withCosts } from "../stock/redact.ts";
import { StockRepo } from "../stock/StockRepo.ts";
import { BoardDecisions } from "./BoardDecisions.ts";
import { BoardPurchasing } from "./BoardPurchasing.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { blankOrder } from "./redact.ts";

/** An order decision's price is a cost. */
const blankDecision = (d: BoardDecision) => new BoardDecision({ ...d, pricePerMsf: null });

/** Supplier prices and stock costs are costs; so are the hints that quote money. */
const blankProposal = (p: BoardProposal) =>
  new BoardProposal({
    ...p,
    pricePerMsf: null,
    value: null,
    suppliers: p.suppliers.map(
      (s) => new BoardSupplierOption({ ...s, bands: [], pricePerMsf: null, value: null }),
    ),
    stockSheets: p.stockSheets.map((s) => new BoardStockOption({ ...s, unitCost: 0 })),
    hints: p.hints.filter((h) => h.kind === "tolerance"),
  });

const blankOptions = (o: BoardDecisionOptions) =>
  new BoardDecisionOptions({
    ...o,
    decision: blankDecision(o.decision),
    proposal: o.proposal === null ? null : blankProposal(o.proposal),
  });

const blankSheet = (s: StockBoardSheet) => new StockBoardSheet({ ...s, unitCost: 0 });

/** Sending, sending again and cancelling are the office's (`BOARD_DECISION_OFFICE`). */
const office = Effect.gen(function* () {
  const user = yield* CurrentUser;
  if (!canSendForBoardDecision(user.permissions)) {
    return yield* new Forbidden({ permission: BOARD_DECISION_OFFICE.join(" or ") });
  }
});

/** Issuing board as a decision is processed takes what issuing it from the job's page does. */
const mayIssue = Effect.gen(function* () {
  const user = yield* CurrentUser;
  if (!canCall(user.permissions, "issueMaterial")) {
    return yield* new Forbidden({ permission: permissionNeeded("issueMaterial") });
  }
});

export const BoardDecisionHandlers = BoardDecisionRpcs.toLayer(
  Effect.gen(function* () {
    const decisions = yield* BoardDecisions;
    return {
      listBoardDecisions: (input) => decisions.list(input).pipe(withCosts(eachOf(blankDecision))),
      sendForBoardDecision: (input) =>
        office.pipe(Effect.andThen(decisions.send(input)), withCosts(blankDecision)),
      getBoardDecisionOptions: ({ id }) => decisions.options(id).pipe(withCosts(blankOptions)),
      decideBoardSourcing: (input) => decisions.decide(input).pipe(withCosts(blankDecision)),
      listStockBoardSheets: (input) =>
        decisions.stockSheets(input.woNo).pipe(withCosts(eachOf(blankSheet))),
      useStockBoardForJob: (input) => decisions.useStock(input).pipe(withCosts(blankDecision)),
      returnBoardDecision: (input) => decisions.sendBack(input).pipe(withCosts(blankDecision)),
      processBoardDecision: (input) =>
        (input.issue === undefined ? Effect.void : mayIssue).pipe(
          Effect.andThen(decisions.process(input)),
          withCosts((r) => ({
            decision: blankDecision(r.decision),
            purchaseOrder: r.purchaseOrder === null ? null : blankOrder(r.purchaseOrder),
            otherOrders: r.otherOrders.map(blankOrder),
            issuedSheets: r.issuedSheets,
          })),
        ),
      cancelBoardDecision: (input) =>
        office.pipe(Effect.andThen(decisions.cancel(input)), withCosts(blankDecision)),
    };
  }),
).pipe(
  Layer.provide(BoardDecisions.layer),
  Layer.provide(
    BoardPurchasing.layer.pipe(Layer.provide(PurchasingRepo.layer), Layer.provide(StockRepo.layer)),
  ),
);
