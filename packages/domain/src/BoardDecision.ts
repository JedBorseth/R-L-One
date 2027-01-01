import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication } from "./Auth.ts";
import {
  AccountCode,
  atMost,
  InsufficientStock,
  InvalidState,
  IsoDate,
  NonNegative,
  NotFound,
  Positive,
  PositiveInt,
  RowId,
  UnknownReference,
  ValidationFailed,
} from "./Common.ts";
import { BoardOveragePct } from "./Company.ts";
import { ItemNo } from "./ItemNumber.ts";
import type { Permission } from "./Permissions.ts";
import { WorksOrderStatus } from "./Production.ts";
import {
  BoardComponent,
  BoardProposal,
  INNER_SLEEVE_COMPONENT,
  PurchaseOrder,
  RECEIPT_TOLERANCE_PCT,
} from "./Purchasing.ts";
import { gradeLabel } from "./quoting/board.ts";
import { parseStockGrade, stockGradeKey } from "./quoting/stock-grades.ts";
import { stockSheetFit } from "./quoting/stock-sheets.ts";

/**
 * Board sourcing decisions (docs/departures.md, "Board sourcing is decided, then
 * processed"). Once an order's job needs board, the office sends it to whoever decides where
 * board comes from (`purchasing.decide`). They choose stock sheets on hand or an order from a
 * supplier, or send it back to the office with a question. The office then processes the
 * decision: an order raises the job's board PO through Board to order's own path, and stock
 * sheets put the stock sheet on the job sheet so production can start.
 *
 * - `awaiting_decision`: sent, waiting for the decider.
 * - `decided`: decided, waiting for the office to process it.
 * - `returned`: sent back to the office with a note; sending it again waits for a decision.
 * - `processed`: the PO is raised, or the job sheet printed with the stock sheet.
 * - `cancelled`: no longer wanted, or the job was cancelled or completed.
 */
export const BoardDecisionStatus = Schema.Literals([
  "awaiting_decision",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);
export type BoardDecisionStatus = typeof BoardDecisionStatus.Type;

/** Waiting on someone: the decider, or the office. A job has at most one open decision. */
export const OPEN_BOARD_DECISION_STATUSES: ReadonlyArray<BoardDecisionStatus> = [
  "awaiting_decision",
  "decided",
  "returned",
];

/**
 * Sending a job for a decision, sending it again and cancelling one are the office's: staff
 * who take orders (`orders.edit`) or raise purchase orders (`purchasing.edit`) may.
 */
export const BOARD_DECISION_OFFICE: ReadonlyArray<Permission> = ["orders.edit", "purchasing.edit"];

/** True when `permissions` let someone send, send again or cancel a board decision. */
export const canSendForBoardDecision = (permissions: ReadonlyArray<Permission>): boolean =>
  BOARD_DECISION_OFFICE.some((p) => permissions.includes(p));

/** `stock`: cut from stock sheets on hand; `order`: board ordered from a supplier. */
export const BoardDecisionChoice = Schema.Literals(["stock", "order"]);
export type BoardDecisionChoice = typeof BoardDecisionChoice.Type;

export const BoardDecisionAction = Schema.Literals([
  "sent",
  "resent",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);
export type BoardDecisionAction = typeof BoardDecisionAction.Type;

/** One step in a decision's history: who did what and when. */
export class BoardDecisionEvent extends Schema.Class<BoardDecisionEvent>("BoardDecisionEvent")({
  action: BoardDecisionAction,
  /** What was decided, in words ("Stock sheets: ..."); empty for other steps. */
  summary: Schema.String,
  note: Schema.String,
  /** Null when RL One did it (the job was cancelled or completed). */
  byName: Schema.NullOr(Schema.String),
  at: Schema.Date,
}) {}

/** A job sent for a board decision, with the decision once made. */
export class BoardDecision extends Schema.Class<BoardDecision>("BoardDecision")({
  id: RowId,
  status: BoardDecisionStatus,
  woNo: Schema.Int,
  jobStatus: WorksOrderStatus,
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The line's customer PO, or the order's; empty with neither. */
  customerPo: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: IsoDate,
  /** When the job's sheet (docket) was printed; null until it is, or when that copy is void. */
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /** Why the copy printed before is void (`WorksOrder.jobSheetVoidNote`); empty when none is. */
  jobSheetVoidNote: Schema.String,
  /** The customer's due date: the order line's, else the job's for a job with no order. */
  customerDueOn: IsoDate,
  /**
   * When the board is needed ("Board needed by"), as Board to order works it out
   * (`BoardProposal.requiredBy`): the board required date, else the job's first planned step,
   * else an estimate before the customer's due date (`boardRequiredEstimated`).
   */
  boardRequiredOn: IsoDate,
  /** `boardRequiredOn` is the estimate: no board required date, and nothing planned. */
  boardRequiredEstimated: Schema.Boolean,
  /** The board on the job's item. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Board already covering the job, in sheets: on order, held for it, issued to it. */
  boardOnOrder: Schema.Number,
  boardHeld: Schema.Number,
  boardIssued: Schema.Number,
  sendNote: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(BoardDecisionChoice),
  /** Stock sheets: the stock board part. */
  stockPartId: Schema.NullOr(RowId),
  stockPartNo: Schema.NullOr(Schema.String),
  /** Order: the supplier. */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Sheets to use or to order. */
  sheets: Schema.NullOr(Schema.Int),
  /** Blanks per sheet on the chosen sheet. */
  numberUp: Schema.NullOr(Schema.Int),
  /** The chosen sheet's size, sixteenths. */
  sheetDeckle16ths: Schema.NullOr(Schema.Int),
  sheetChop16ths: Schema.NullOr(Schema.Int),
  /** Order: price per MSF; null for the supplier's band price, or without `costs.view`. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  /** Order: when the board is wanted. */
  dueOn: Schema.NullOr(IsoDate),
  /**
   * Order: the sheets are ordered with the item's mill scores (the default) or plain. Means
   * nothing when the item has none, or on a stock decision.
   */
  withMillScores: Schema.Boolean,
  /**
   * Processing it also orders what the job's other components are short of (a second component,
   * a laminated item's inner sleeve), as Board to order proposes them.
   */
  withOtherComponents: Schema.Boolean,
  decisionNote: Schema.String,
  decidedAt: Schema.NullOr(Schema.Date),
  decidedByName: Schema.NullOr(Schema.String),
  /** The latest note sent back to the office. */
  returnNote: Schema.String,
  returnedAt: Schema.NullOr(Schema.Date),
  returnedByName: Schema.NullOr(Schema.String),
  /**
   * A decided order's supplier already has a board PO here that has not been printed or sent
   * (the latest one): processing the decision can add to it (`addToPoNo`). Null otherwise.
   */
  openPoNo: Schema.NullOr(PositiveInt),
  processedAt: Schema.NullOr(Schema.Date),
  processedByName: Schema.NullOr(Schema.String),
  /** The board PO raised from an order decision. */
  poNo: Schema.NullOr(Schema.Int),
  cancelReason: Schema.String,
  cancelledAt: Schema.NullOr(Schema.Date),
  /** Oldest first. */
  events: Schema.Array(BoardDecisionEvent),
}) {}

/**
 * Another component of a job sent for a decision that is short of board: a second component or
 * an inner sleeve. The decision's choice is for the first component; these are ordered with it
 * (`withOtherComponents`) or left on Board to order.
 */
export class BoardOtherComponent extends Schema.Class<BoardOtherComponent>("BoardOtherComponent")({
  component: BoardComponent,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  neededSheets: Schema.Int,
  /** Free sheets of its own size that are held for the job instead of buying them. */
  freeSheets: Schema.Int,
  /** Sheets left to order; 0 when the free sheets cover it. */
  sheets: Schema.Int,
  /** Who it is ordered from; null when nobody sells it (`problem`). */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Why it can't be ordered with the decision; null when it can. */
  problem: Schema.NullOr(Schema.String),
}) {}

/** A board component other than the first, in words: "component 2", "inner sleeve". */
export const otherComponentName = (component: BoardComponent): string =>
  component === INNER_SLEEVE_COMPONENT ? "inner sleeve" : `component ${component}`;

/**
 * What the decider chooses from for one decision: Board to order's proposal for the job (its
 * sheet size, the sheets still needed, each supplier that sells the grade with its price,
 * free stock sheets of the grade and the hints), worked out even when the job's board is
 * already covered, so they can see it is. Null when the job takes no mill board (its item
 * names a stock sheet or no board), with `problem` saying why.
 */
export class BoardDecisionOptions extends Schema.Class<BoardDecisionOptions>(
  "BoardDecisionOptions",
)({
  decision: BoardDecision,
  proposal: Schema.NullOr(BoardProposal),
  /** The job's other components still short of board; empty for a one-piece item. */
  others: Schema.Array(BoardOtherComponent),
  /** Blanks the job takes: its quantity times the blanks a box takes. */
  blanks: Schema.Number,
  problem: Schema.NullOr(Schema.String),
}) {}

/**
 * Blanks of `blankW` x `blankL` on a sheet of `sheetW` x `sheetL` (any one unit), as the
 * stock-sheet hint and the quote's stock sheets lay them out: `up` blanks a sheet, turned when
 * `rotate` allows it and that fits more, and the rows across the deckle and down the chop when
 * they are laid out unturned. Zero `up` when a blank does not fit.
 *
 * `usedPct` is the % of the sheet used: the area of the `up` blanks cut from it over the
 * sheet's area (100 less the quote's trim %), 0 when a blank does not fit. Number up and % used
 * come from the one layout, so they always agree.
 */
export const blanksOnSheet = (
  blankW: number,
  blankL: number,
  sheetW: number,
  sheetL: number,
  rotate: boolean,
): {
  readonly up: number;
  readonly across: number;
  readonly down: number;
  readonly turned: boolean;
  readonly usedPct: number;
} => {
  const fit = stockSheetFit(sheetW, sheetL, [{ w: blankW, l: blankL }], rotate);
  const up = fit.up ?? 0;
  const across = blankW > 0 ? Math.floor(sheetW / blankW + 1e-9) : 0;
  const down = blankL > 0 ? Math.floor(sheetL / blankL + 1e-9) : 0;
  return {
    up,
    across,
    down,
    turned: up > across * down,
    usedPct: up > 0 ? Math.min(100, Math.max(0, 100 - fit.trimPct)) : 0,
  };
};

/**
 * A stock board sheet any job may be cut from (`listStockBoardSheets`): every active stock
 * board part with a sheet size and free stock, of any grade. `gradeKey`, `flute` and `liner`
 * are read from the grade's text (`parseStockGrade`) so the picker can filter on them; null
 * when the text is special board it cannot read.
 */
export class StockBoardSheet extends Schema.Class<StockBoardSheet>("StockBoardSheet")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** The board's grade as entered ("ECT 32 C"), and its material's flute code. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** "ECT32", "200#"; null when the grade is not one RL One can read. */
  gradeKey: Schema.NullOr(Schema.String),
  flute: Schema.NullOr(Schema.String),
  liner: Schema.NullOr(Schema.String),
  /** Deckle and chop, inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  /** Sheets on pallets not held for any job, less those promised to other open jobs. */
  free: Schema.Number,
  /** Free sheets promised to other open jobs: decided onto it, or their item is cut from it. */
  promised: Schema.Number,
  /** What a free sheet cost (pallet cost, else the part's sheet cost); 0 without `costs.view`. */
  unitCost: Schema.Number,
  /** Tracked trim (`moveToTrim`): free at $0, so it is offered first. */
  isTrim: Schema.Boolean,
}) {}

/** A board's grade text and flute code, as an item or a stock sheet names it. */
export interface BoardGradeText {
  readonly grade: string;
  readonly fluteCode: string | null;
}

/**
 * How a stock sheet's board differs from the board the item names, in words for the picker
 * ("44 ECT, not 32 ECT", "B flute, not C", "white, not kraft"); empty when it is the same
 * board. A grade either side cannot read is compared as text.
 */
export const boardDifferences = (item: BoardGradeText, sheet: BoardGradeText): Array<string> => {
  const a = parseStockGrade(item.grade, item.fluteCode);
  const b = parseStockGrade(sheet.grade, sheet.fluteCode);
  if (a === null || b === null) {
    const norm = (g: BoardGradeText) =>
      `${stockGradeKey(g.grade)}|${(g.fluteCode ?? "").trim().toUpperCase()}`;
    return norm(item) === norm(sheet) ? [] : [`${sheet.grade.trim()}, not ${item.grade.trim()}`];
  }
  const out: Array<string> = [];
  if (a.grade !== b.grade) out.push(`${gradeLabel(b.grade)}, not ${gradeLabel(a.grade)}`);
  if (a.flute !== null && b.flute !== null && a.flute !== b.flute) {
    out.push(`${b.flute} flute, not ${a.flute}`);
  } else if (a.flute !== null && b.flute === null) {
    out.push(`flute not known, item is ${a.flute}`);
  }
  if (a.liner !== b.liner) out.push(`${b.liner}, not ${a.liner}`);
  return out;
};

/**
 * Putting a job on stock board straight from Board to order: sends it for a board decision
 * (or takes its open one) and decides stock sheets in one step. The office then processes it
 * as any other stock decision, and the job leaves Board to order at once.
 */
export const UseStockBoardInput = Schema.Struct({
  woNo: PositiveInt,
  stockPartId: RowId,
  /** Sheets the job takes from stock, with no overs (issuing adds any overage). */
  sheets: PositiveInt.check(atMost("quantity")),
  note: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)))),
});
export type UseStockBoardInput = typeof UseStockBoardInput.Type;

/** The decider's choice. `stock` needs `stockPartId`; `order` needs `supplierCode`. */
export const DecideBoardSourcingInput = Schema.Struct({
  id: RowId,
  choice: BoardDecisionChoice,
  /** Sheets to use from stock, or to order. */
  sheets: PositiveInt.check(atMost("quantity")),
  stockPartId: Schema.optionalKey(RowId),
  supplierCode: Schema.optionalKey(AccountCode),
  /** Order: defaults to the supplier's band price for the area when the PO is raised. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Order: defaults to the job's board required date. */
  dueOn: Schema.optionalKey(IsoDate),
  /** Order, when the item has mill scores: order the sheets with them (the default) or plain. */
  withMillScores: Schema.optionalKey(Schema.Boolean),
  /** Also order what the job's other components are short of when it is processed. */
  withOtherComponents: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)))),
  /**
   * The decision's `decidedAt` when the decider opened it, null if it had none: refused if
   * somebody has decided it since.
   */
  wasDecidedAt: Schema.optionalKey(Schema.NullOr(Schema.Date)),
});
export type DecideBoardSourcingInput = typeof DecideBoardSourcingInput.Type;

/** The stock sheets to issue as a decision is processed: `IssueMaterialInput`'s own rules. */
export const IssueDecidedBoardInput = Schema.Struct({
  /** Sheets issued to the job. */
  quantity: Positive.check(atMost("quantity")),
  /**
   * The decision's `decidedAt` when the user opened it: refused if it was decided again since, on
   * other sheets than the ones they saw.
   */
  wasDecidedAt: Schema.NullOr(Schema.Date),
  /**
   * The PO lot they come from, as on the load tag (null = the PO unknown lot). Omit to take the
   * job's held sheets, then free sheets oldest PO first.
   */
  fromPoRef: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** The extra sheets chosen, percent, kept on the job (`WorksOrder.boardOveragePct`). */
  overagePct: Schema.optionalKey(BoardOveragePct),
});
export type IssueDecidedBoardInput = typeof IssueDecidedBoardInput.Type;

const Note = Schema.String.pipe(Schema.check(Schema.isMaxLength(1000)));

export class BoardDecisionRpcs extends RpcGroup.make(
  /**
   * Decisions, newest sent first: the open ones (or every one with `includeClosed`), those in
   * `status`, or a job's (every one, oldest first, for its history).
   */
  Rpc.make("listBoardDecisions", {
    payload: {
      status: Schema.optionalKey(BoardDecisionStatus),
      woNo: Schema.optionalKey(PositiveInt),
      includeClosed: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.Array(BoardDecision),
  }),
  /**
   * Sends a job for a board decision, or sends a returned one again. Refuses a job that is
   * not open, needs no mill board, or is already waiting for a decision.
   */
  Rpc.make("sendForBoardDecision", {
    payload: { woNo: PositiveInt, note: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  /** What the decider chooses from: the job's proposal, stock sheets and suppliers. */
  Rpc.make("getBoardDecisionOptions", {
    payload: { id: RowId },
    success: BoardDecisionOptions,
    error: NotFound,
  }),
  /**
   * Decides, or changes a decision the office has not processed yet. Stock sheets are refused
   * past what is free and not promised to another open job.
   */
  Rpc.make("decideBoardSourcing", {
    payload: DecideBoardSourcingInput,
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * Every stock board sheet with free stock, of any grade, for the stock board picker on
   * Board decisions and Board to order. With `woNo`, what that job itself is promised counts as
   * free: it is picking its own sheets. Costs are blanked without `costs.view`.
   */
  Rpc.make("listStockBoardSheets", {
    payload: { woNo: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(StockBoardSheet),
  }),
  /**
   * Board to order's "Use stock board": puts a job on stock sheets, as deciding stock sheets on
   * Board decisions does (sending it for a decision first when it has none open).
   */
  Rpc.make("useStockBoardForJob", {
    payload: UseStockBoardInput,
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** Sends a decision back to the office with a question or a reason. */
  Rpc.make("returnBoardDecision", {
    payload: { id: RowId, note: Note.pipe(Schema.check(Schema.isMinLength(1))) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * Processes a decision. An order raises the job's board PO from it, as Board to order
   * would, and links it; refused when the job's board is already covered. Stock sheets mark
   * it processed: the job sheet then prints the stock sheet. When the decision says so, what the
   * job's other components are short of is ordered too, on the same PO when one supplier has both.
   *
   * With `issue`, a stock decision's sheets are also issued to the job, in the same save, so its
   * docket prints what was issued: when they can't be (`InsufficientStock`), nothing is saved and
   * the decision still waits. Refused for an order decision, whose sheets are not here yet, for a
   * decision changed since the user saw it, and for a job that already has board issued. Whoever sends it may also issue board (`issueMaterial`).
   */
  Rpc.make("processBoardDecision", {
    payload: {
      id: RowId,
      issue: Schema.optionalKey(IssueDecidedBoardInput),
      /**
       * An order goes on this board PO of its supplier instead of a new one. Refused once that PO
       * has been printed or sent.
       */
      addToPoNo: Schema.optionalKey(PositiveInt),
    },
    success: Schema.Struct({
      decision: BoardDecision,
      /** The first component's board PO; null for stock sheets. */
      purchaseOrder: Schema.NullOr(PurchaseOrder),
      /** Other POs raised for the job's other components. */
      otherOrders: Schema.Array(PurchaseOrder),
      /** The stock sheets this issued to the job; 0 when it was not asked to. */
      issuedSheets: Schema.Number,
    }),
    error: Schema.Union([
      NotFound,
      InvalidState,
      UnknownReference,
      ValidationFailed,
      InsufficientStock,
    ]),
  }),
  /** Withdraws an open decision (the job got its board another way, or is not wanted). */
  Rpc.make("cancelBoardDecision", {
    payload: { id: RowId, reason: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}

/** What `sheets` stock sheets, `up` blanks each, leave of the `blanks` a job needs. */
export const stockShortfall = (
  sheets: number,
  up: number,
  blanks: number,
): {
  readonly made: number;
  readonly short: number;
  /** The rest stays on Board to order; within the receipt tolerance it does not. */
  readonly toOrder: boolean;
} | null => {
  const made = sheets * up;
  const short = Math.ceil(blanks - made - 1e-6);
  return sheets > 0 && up > 0 && short > 0
    ? { made, short, toOrder: made < (blanks * (100 - RECEIPT_TOLERANCE_PCT)) / 100 }
    : null;
};
