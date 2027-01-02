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
 * Board sourcing decisions (docs/departures.md, "Board sourcing is decided, then processed"). Once
 * an order's job needs board, the office sends it to whoever decides where board comes from
 * (`purchasing.decide`); a job has at most one open decision. `awaiting_decision` waits for the
 * decider; `decided` for the office to process it; `returned` was sent back to the office with a
 * note; `processed`: the PO is raised, or the job sheet printed with the stock sheet; `cancelled`
 * also when the job was cancelled or completed.
 */
export const BoardDecisionStatus = Schema.Literals([
  "awaiting_decision",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);
export type BoardDecisionStatus = typeof BoardDecisionStatus.Type;

/**
 * Staff who take orders or raise purchase orders send a job for a decision, send it again and
 * cancel one.
 */
export const BOARD_DECISION_OFFICE: ReadonlyArray<Permission> = ["orders.edit", "purchasing.edit"];

export const canSendForBoardDecision = (permissions: ReadonlyArray<Permission>): boolean =>
  BOARD_DECISION_OFFICE.some((p) => permissions.includes(p));

/** `stock`: cut from stock sheets on hand; `order`: from a supplier. */
export const BoardDecisionChoice = Schema.Literals(["stock", "order"]);

export const BoardDecisionAction = Schema.Literals([
  "sent",
  "resent",
  "decided",
  "returned",
  "processed",
  "cancelled",
]);

export class BoardDecisionEvent extends Schema.Class<BoardDecisionEvent>("BoardDecisionEvent")({
  action: BoardDecisionAction,
  /** In words ("Stock sheets: ..."); empty for steps other than deciding. */
  summary: Schema.String,
  note: Schema.String,
  /** Null when RL One did it (the job was cancelled or completed). */
  byName: Schema.NullOr(Schema.String),
  at: Schema.Date,
}) {}

/** The decision's own fields stay null until one is made. */
export class BoardDecision extends Schema.Class<BoardDecision>("BoardDecision")({
  id: RowId,
  status: BoardDecisionStatus,
  woNo: Schema.Int,
  jobStatus: WorksOrderStatus,
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  /** The line's, or the order's; empty with neither. */
  customerPo: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: IsoDate,
  /** Null until it is, or when that copy is void. */
  jobSheetPrintedAt: Schema.NullOr(Schema.Date),
  /** `WorksOrder.jobSheetVoidNote`; empty when none is. */
  jobSheetVoidNote: Schema.String,
  /** The order line's, else the job's for a job with no order. */
  customerDueOn: IsoDate,
  /**
   * As Board to order works it out (`BoardProposal.requiredBy`): the board required date, else the
   * job's first planned step, else an estimate before the customer's due date
   * (`boardRequiredEstimated`).
   */
  boardRequiredOn: IsoDate,
  boardRequiredEstimated: Schema.Boolean,
  /** Of the job's item. */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** Sheets already covering the job. */
  boardOnOrder: Schema.Number,
  boardHeld: Schema.Number,
  boardIssued: Schema.Number,
  sendNote: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
  choice: Schema.NullOr(BoardDecisionChoice),
  stockPartId: Schema.NullOr(RowId),
  stockPartNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** To use or to order. */
  sheets: Schema.NullOr(Schema.Int),
  /** Blanks per sheet on the chosen sheet. */
  numberUp: Schema.NullOr(Schema.Int),
  sheetDeckle16ths: Schema.NullOr(Schema.Int),
  sheetChop16ths: Schema.NullOr(Schema.Int),
  /** Null for the supplier's band price, or without `costs.view`. */
  pricePerMsf: Schema.NullOr(Schema.Number),
  /** When an ordered board is wanted. */
  dueOn: Schema.NullOr(IsoDate),
  /**
   * Ordered with the item's mill scores (the default) or plain. Means nothing when the item has
   * none, or on a stock decision.
   */
  withMillScores: Schema.Boolean,
  /**
   * Processing it also orders what the job's other components are short of, as Board to order
   * proposes them.
   */
  withOtherComponents: Schema.Boolean,
  decisionNote: Schema.String,
  decidedAt: Schema.NullOr(Schema.Date),
  decidedByName: Schema.NullOr(Schema.String),
  returnNote: Schema.String,
  returnedAt: Schema.NullOr(Schema.Date),
  returnedByName: Schema.NullOr(Schema.String),
  /**
   * The latest board PO here to a decided order's supplier that has not been printed or sent:
   * processing can add to it (`addToPoNo`).
   */
  openPoNo: Schema.NullOr(PositiveInt),
  processedAt: Schema.NullOr(Schema.Date),
  processedByName: Schema.NullOr(Schema.String),
  poNo: Schema.NullOr(Schema.Int),
  cancelReason: Schema.String,
  cancelledAt: Schema.NullOr(Schema.Date),
  events: Schema.Array(BoardDecisionEvent),
}) {}

/**
 * A second component or an inner sleeve that is short of board. The decision's choice is for the
 * first component; these are ordered with it (`withOtherComponents`) or left on Board to order.
 */
export class BoardOtherComponent extends Schema.Class<BoardOtherComponent>("BoardOtherComponent")({
  component: BoardComponent,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  neededSheets: Schema.Int,
  /** Of its own size, held for the job instead of buying them. */
  freeSheets: Schema.Int,
  /** 0 when the free sheets cover it. */
  sheets: Schema.Int,
  /** Null when nobody sells it (`problem`). */
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  /** Why it can't be ordered with the decision. */
  problem: Schema.NullOr(Schema.String),
}) {}

/** "component 2", "inner sleeve". */
export const otherComponentName = (component: BoardComponent): string =>
  component === INNER_SLEEVE_COMPONENT ? "inner sleeve" : `component ${component}`;

/**
 * `proposal` is Board to order's for the job, worked out even when its board is already covered, so
 * the decider can see it is. Null when the job takes no mill board (its item names a stock sheet or
 * no board), with `problem` saying why.
 */
export class BoardDecisionOptions extends Schema.Class<BoardDecisionOptions>(
  "BoardDecisionOptions",
)({
  decision: BoardDecision,
  proposal: Schema.NullOr(BoardProposal),
  /** Still short of board; empty for a one-piece item. */
  others: Schema.Array(BoardOtherComponent),
  /** The job's quantity times the blanks a box takes. */
  blanks: Schema.Number,
  problem: Schema.NullOr(Schema.String),
}) {}

/**
 * Blanks of one size on a sheet (any one unit), as the stock-sheet hint and the quote's stock
 * sheets lay them out: `up` a sheet, turned when `rotate` allows it and that fits more; `across`
 * the deckle and `down` the chop are for the blank unturned. `usedPct` is the % of the sheet's area
 * the `up` blanks take (100 less the quote's trim %). Both are 0 when a blank does not fit, and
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
 * Every active stock board part with a sheet size and free stock, of any grade: any job may be cut
 * from it. `gradeKey`, `flute` and `liner` are read from the grade's text (`parseStockGrade`) for
 * the picker to filter on; null when it is special board RL One cannot read.
 */
export class StockBoardSheet extends Schema.Class<StockBoardSheet>("StockBoardSheet")({
  partId: RowId,
  partNo: Schema.String,
  description: Schema.String,
  /** As entered ("ECT 32 C"). */
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  /** "ECT32", "200#". */
  gradeKey: Schema.NullOr(Schema.String),
  flute: Schema.NullOr(Schema.String),
  liner: Schema.NullOr(Schema.String),
  /** Inches. */
  sheetW: Schema.Number,
  sheetL: Schema.Number,
  /** On pallets not held for any job, less those promised to other open jobs. */
  free: Schema.Number,
  /** To other open jobs: decided onto it, or their item is cut from it. */
  promised: Schema.Number,
  /** Pallet cost, else the part's sheet cost; 0 without `costs.view`. */
  unitCost: Schema.Number,
  /** Tracked trim (`moveToTrim`): free at $0, so it is offered first. */
  isTrim: Schema.Boolean,
}) {}

export interface BoardGradeText {
  readonly grade: string;
  readonly fluteCode: string | null;
}

/**
 * In words for the picker ("44 ECT, not 32 ECT", "B flute, not C", "white, not kraft"); empty when
 * it is the same board. A grade either side cannot read is compared as text.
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
 * From Board to order: sends the job for a board decision (or takes its open one) and decides stock
 * sheets in one step. The office processes it as any other stock decision; the job leaves Board to
 * order at once.
 */
export const UseStockBoardInput = Schema.Struct({
  woNo: PositiveInt,
  stockPartId: RowId,
  /** With no overs: issuing adds any overage. */
  sheets: PositiveInt.check(atMost("quantity")),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
});
export type UseStockBoardInput = typeof UseStockBoardInput.Type;

/** `stock` needs `stockPartId`; `order` needs `supplierCode`. */
export const DecideBoardSourcingInput = Schema.Struct({
  id: RowId,
  choice: BoardDecisionChoice,
  sheets: PositiveInt.check(atMost("quantity")),
  stockPartId: Schema.optionalKey(RowId),
  supplierCode: Schema.optionalKey(AccountCode),
  /** Defaults to the supplier's band price for the area when the PO is raised. */
  pricePerMsf: Schema.optionalKey(NonNegative.check(atMost("price"))),
  /** Defaults to the job's board required date. */
  dueOn: Schema.optionalKey(IsoDate),
  /** Defaults to true. */
  withMillScores: Schema.optionalKey(Schema.Boolean),
  withOtherComponents: Schema.optionalKey(Schema.Boolean),
  note: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(1000))),
  /**
   * The decision's `decidedAt` when the decider opened it: refused if somebody has decided it
   * since.
   */
  wasDecidedAt: Schema.optionalKey(Schema.NullOr(Schema.Date)),
});
export type DecideBoardSourcingInput = typeof DecideBoardSourcingInput.Type;

/** Under `IssueMaterialInput`'s own rules. */
export const IssueDecidedBoardInput = Schema.Struct({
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
  /** Percent, kept on the job (`WorksOrder.boardOveragePct`). */
  overagePct: Schema.optionalKey(BoardOveragePct),
});
export type IssueDecidedBoardInput = typeof IssueDecidedBoardInput.Type;

const Note = Schema.String.check(Schema.isMaxLength(1000));

export class BoardDecisionRpcs extends RpcGroup.make(
  /**
   * The open ones, newest sent first, unless `includeClosed` or `status`; every one of a job's,
   * oldest first, for its history.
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
   * Also sends a returned one again. Refuses a job that is not open, needs no mill board, or is
   * already waiting for a decision.
   */
  Rpc.make("sendForBoardDecision", {
    payload: { woNo: PositiveInt, note: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
  Rpc.make("getBoardDecisionOptions", {
    payload: { id: RowId },
    success: BoardDecisionOptions,
    error: NotFound,
  }),
  /**
   * Also changes a decision not processed yet. Stock sheets are refused past what is free and not
   * promised to another open job.
   */
  Rpc.make("decideBoardSourcing", {
    payload: DecideBoardSourcingInput,
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /**
   * With `woNo`, what that job itself is promised counts as free: it is picking its own sheets.
   * Costs are blanked without `costs.view`.
   */
  Rpc.make("listStockBoardSheets", {
    payload: { woNo: Schema.optionalKey(PositiveInt) },
    success: Schema.Array(StockBoardSheet),
  }),
  /** `UseStockBoardInput`. */
  Rpc.make("useStockBoardForJob", {
    payload: UseStockBoardInput,
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, UnknownReference, ValidationFailed]),
  }),
  /** To the office, with a question or a reason. */
  Rpc.make("returnBoardDecision", {
    payload: { id: RowId, note: Note.check(Schema.isMinLength(1)) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState, ValidationFailed]),
  }),
  /**
   * An order raises the job's board PO, as Board to order would; refused when its board is already
   * covered. Stock sheets mark it processed: the job sheet then prints the stock sheet. With
   * `issue`, a stock decision's sheets are also issued to the job in the same save, so its docket
   * prints what was issued: when they can't be (`InsufficientStock`), nothing is saved. That is
   * refused for an order decision, for one changed since the user saw it, and for a job that
   * already has board issued. Whoever sends it may also issue board (`issueMaterial`).
   */
  Rpc.make("processBoardDecision", {
    payload: {
      id: RowId,
      issue: Schema.optionalKey(IssueDecidedBoardInput),
      /**
       * Goes on this board PO of its supplier instead of a new one. Refused once that PO has been
       * printed or sent.
       */
      addToPoNo: Schema.optionalKey(PositiveInt),
    },
    success: Schema.Struct({
      decision: BoardDecision,
      /** The first component's; null for stock sheets. */
      purchaseOrder: Schema.NullOr(PurchaseOrder),
      /** For the job's other components. */
      otherOrders: Schema.Array(PurchaseOrder),
      /** 0 when it was not asked to. */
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
  Rpc.make("cancelBoardDecision", {
    payload: { id: RowId, reason: Schema.optionalKey(Note) },
    success: BoardDecision,
    error: Schema.Union([NotFound, InvalidState]),
  }),
).middleware(Authentication) {}

/** `up` blanks a sheet, of the `blanks` a job needs. */
export const stockShortfall = (
  sheets: number,
  up: number,
  blanks: number,
): {
  readonly made: number;
  readonly short: number;
  /** Within the receipt tolerance the rest does not stay on Board to order. */
  readonly toOrder: boolean;
} | null => {
  const made = sheets * up;
  const short = Math.ceil(blanks - made - 1e-6);
  return sheets > 0 && up > 0 && short > 0
    ? { made, short, toOrder: made < (blanks * (100 - RECEIPT_TOLERANCE_PCT)) / 100 }
    : null;
};
