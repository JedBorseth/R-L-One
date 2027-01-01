import {
  AlreadyExists,
  type BoardComponent,
  BoardPriceBandRow,
  BoardProposal,
  BoardProposalHint,
  BoardStockOption,
  BoardSupplierOption,
  boardMsf,
  boardOrderHints,
  boardQuote,
  type ConfirmedBoardLine,
  type CurrentUser,
  cheapestInCad,
  INNER_SLEEVE_COMPONENT,
  InvalidState,
  type IsoDate,
  ItemNo,
  innerNumberOut,
  innerSleeveOf,
  isShortBeyondTolerance,
  JobWithoutBoard,
  NO_PIECES_TEXT,
  NotFound,
  orderSheetOf,
  orderSheetsNeeded,
  type PurchaseOrder,
  preferredBoardSupplier,
  pressSheetsPerOrderSheet,
  RECEIPT_TOLERANCE_PCT,
  SpecPartition,
  sheetFt2Of,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { parseStockGrade } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { promisedToOthers, type StockPromise, stockPromises } from "../production/boardPromises.ts";
import {
  PARTITION_WITHOUT_PIECES,
  PIECES_PER_BOX,
  PIECES2_PER_BOX,
  SECOND_SHEET_CHOP,
  SECOND_SHEET_DECKLE,
  secondSheetOf,
} from "../production/pieces.ts";
import {
  BOARD_OVERAGE_PCT,
  DECIDED_REST_SHEETS,
  DECIDED_STOCK_SHEETS,
  DECIDED_STOCK_UP,
  ORDER_SHIPPED,
  RACK_TRIM,
} from "../production/rows.ts";
import {
  BOARD_NEEDED_BY,
  BOARD_NEEDED_ESTIMATED,
  BOUGHT_WHOLE,
  CUSTOMER_DUE_ON,
  DECIDED_STOCK_PART,
  JOB_RUNS_ON,
  ROLL_FOR_JOB,
} from "../queues/boardSql.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { newBoardPartNo, StockRepo } from "../stock/StockRepo.ts";
import { boardSupplierRules } from "./BoardSupplierRules.ts";
import { bandsIn, buyingRates } from "./buyingRate.ts";
import { type PurchaseOrderLineToRaise, PurchasingRepo } from "./PurchasingRepo.ts";
import { PRICE_BOOK_CODE, priceBookBands } from "./priceBookBands.ts";
import { UNSENT_BOARD_PO } from "./sendState.ts";

/** Jobs due in a range: either end may be left open. */
export interface DueRange {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}

export interface RaiseJobBoardInput {
  readonly lines: ReadonlyArray<ConfirmedBoardLine>;
  readonly notes?: string;
  /**
   * Put the lines for its supplier on this board PO, one that has not gone to the supplier yet,
   * instead of raising another.
   */
  readonly addToPoNo?: number;
}

const decodePaid = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      materialId: Schema.Int,
      supplierCode: Schema.String,
      pricePerMsf: Schema.Number,
      poNo: Schema.Int,
      on: Schema.String,
    }),
  ),
);
const decodeSupplying = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ woNo: Schema.Int, materialId: Schema.Int, supplierCode: Schema.String }),
  ),
);
const decodeUnsent = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ poNo: Schema.Int, supplierCode: Schema.String, unsent: Schema.Boolean }),
  ),
);

const JobRow = Schema.Struct({
  worksOrderNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: ItemNo,
  versionNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: Schema.String,
  requiredBy: Schema.String,
  requiredByEstimated: Schema.Boolean,
  runsOn: Schema.NullOr(Schema.String),
  customerDueOn: Schema.String,
  /** The outer's board is mill board to propose: the item names its grade, not a stock sheet. */
  outerOnMill: Schema.Boolean,
  /** A board decision cuts the first component from stock sheets: only the rest is bought. */
  firstOnStock: Schema.Boolean,
  materialId: Schema.NullOr(Schema.Int),
  grade: Schema.NullOr(Schema.String),
  fluteCode: Schema.NullOr(Schema.String),
  preferredSupplierCode: Schema.NullOr(Schema.String),
  /** A laminated item's inner sleeve bought for the job: its grade and supplier, else null. */
  innerMaterialId: Schema.NullOr(Schema.Int),
  innerGrade: Schema.NullOr(Schema.String),
  innerFluteCode: Schema.NullOr(Schema.String),
  innerSupplierCode: Schema.NullOr(Schema.String),
  depth16ths: Schema.Int,
  millScores16ths: Schema.Array(Schema.Int),
  crossScores16ths: Schema.Array(Schema.Int),
  /** The second component's mill scores; empty when it has none. */
  component2MillScores16ths: Schema.Array(Schema.Int),
  /** The sleeve's own blank and cross scores; 0 and empty when it is the outer's size. */
  innerBlankWidth16ths: Schema.Int,
  innerBlankLength16ths: Schema.Int,
  innerCrossScores16ths: Schema.Array(Schema.Int),
  innerPieces: Schema.Int,
  /** The job's board by grade and size, for a sleeve bought for it (else empty). */
  boardCover: Schema.Array(
    Schema.Struct({
      materialId: Schema.NullOr(Schema.Int),
      deckle16ths: Schema.NullOr(Schema.Int),
      chop16ths: Schema.NullOr(Schema.Int),
      ordered: Schema.Number,
      held: Schema.Number,
      issued: Schema.Number,
    }),
  ),
  /** A partition with no pieces on file: its sheets can't be worked out. */
  piecesUnknown: Schema.Boolean,
  blankWidth16ths: Schema.Int,
  blankLength16ths: Schema.Int,
  numberOutDeckle: Schema.Int,
  numberOutChop: Schema.Int,
  piecesPerBox: Schema.Int,
  trimDeckle16ths: Schema.Int,
  trimChop16ths: Schema.Int,
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  orderAcross: Schema.Int,
  orderAlong: Schema.Int,
  orderTrimWidth16ths: Schema.Int,
  orderTrimLength16ths: Schema.Int,
  dieCut: Schema.Boolean,
  partition: Schema.NullOr(SpecPartition),
  /** The stock sheets decided for it, and its own sheets still needed for what they leave. */
  decidedPartNo: Schema.NullOr(Schema.String),
  decidedSheets: Schema.NullOr(Schema.Number),
  decidedUp: Schema.NullOr(Schema.Number),
  decidedRest: Schema.Number,
  /** Held for it or issued to it of that stock sheet, past those decided and their overage. */
  decidedExtra: Schema.Number,
  /** Sheets that came for it but are not what was ordered, by the board that was. */
  setAside: Schema.Array(
    Schema.Struct({
      materialId: Schema.NullOr(Schema.Int),
      deckle16ths: Schema.NullOr(Schema.Int),
      chop16ths: Schema.NullOr(Schema.Int),
      sheets: Schema.Number,
      note: Schema.String,
    }),
  ),
  blank2Width16ths: Schema.Int,
  blank2Length16ths: Schema.Int,
  numberOutDeckle2: Schema.Int,
  numberOutChop2: Schema.Int,
  pieces2PerBox: Schema.Int,
  sheet2Deckle16ths: Schema.Int,
  sheet2Chop16ths: Schema.Int,
  orderedSheets: Schema.Number,
  heldSheets: Schema.Number,
  issuedSheets: Schema.Number,
  orderedSheets2: Schema.Number,
  heldSheets2: Schema.Number,
  issuedSheets2: Schema.Number,
});
type JobRow = typeof JobRow.Type;
const NoBoardRow = Schema.Struct({
  worksOrderNo: Schema.Int,
  salesOrderNo: Schema.NullOr(Schema.Int),
  lineNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: ItemNo,
  versionNo: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  jobQuantity: Schema.Number,
  jobDueOn: Schema.String,
});
const SupplierRow = Schema.Struct({
  materialId: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierRef: Schema.String,
  currencyCode: Schema.String,
  /** The currency its prices for the grade are kept in, usually its own. */
  priceCurrencyCode: Schema.String,
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  bands: Schema.Array(BoardPriceBandRow),
  /** The active price book linked to the supplier: it prices a grade with no bands of its own. */
  priceBookCode: Schema.NullOr(Schema.String),
});
const BoardPartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  materialId: Schema.Int,
  deckle16ths: Schema.Int,
  chop16ths: Schema.Int,
});
const StockRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  materialId: Schema.Int,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  deckle16ths: Schema.Int,
  chop16ths: Schema.Int,
  onHand: Schema.Number,
  unitCost: Schema.Number,
  isTrim: Schema.Boolean,
});
/** Free sheets of a job board size (not a stock sheet nor trim): what a job left over. */
const OwnSizeRow = Schema.Struct({
  partId: Schema.Int,
  materialId: Schema.Int,
  deckle16ths: Schema.Int,
  chop16ths: Schema.Int,
  free: Schema.Number,
});
const FreeLotRow = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  poRef: Schema.NullOr(Schema.String),
});
const decodeOwnSize = Schema.decodeUnknownEffect(Schema.Array(OwnSizeRow));
const decodeFreeLots = Schema.decodeUnknownEffect(Schema.Array(FreeLotRow));
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));
const decodeNoBoard = Schema.decodeUnknownEffect(Schema.Array(NoBoardRow));
const decodeSuppliers = Schema.decodeUnknownEffect(Schema.Array(SupplierRow));
const decodeBoardParts = Schema.decodeUnknownEffect(Schema.Array(BoardPartRow));
const decodeStock = Schema.decodeUnknownEffect(Schema.Array(StockRow));

/** Sheets covering a component: still to come on PO lines, held for the job, issued to it. */
interface Cover {
  readonly ordered: number;
  readonly held: number;
  readonly issued: number;
}
const coverTotal = (c: Cover) => c.ordered + c.held + c.issued;
const coverLess = (a: Cover, b: Cover): Cover => ({
  ordered: Math.max(a.ordered - b.ordered, 0),
  held: Math.max(a.held - b.held, 0),
  issued: Math.max(a.issued - b.issued, 0),
});
/** Up to `sheets` of the cover, issued first, then held, then on order. */
const coverUpTo = (c: Cover, sheets: number): Cover => {
  const issued = Math.min(c.issued, sheets);
  const held = Math.min(c.held, sheets - issued);
  return { issued, held, ordered: Math.min(c.ordered, sheets - issued - held) };
};

const coverPlus = (a: Cover, b: Cover): Cover => ({
  ordered: a.ordered + b.ordered,
  held: a.held + b.held,
  issued: a.issued + b.issued,
});
const NO_COVER: Cover = { ordered: 0, held: 0, issued: 0 };

/**
 * One component of a job's spec to propose board for: its board, blank, number out and cover,
 * and why its sheet cannot be worked out when its blank has no size.
 */
interface ComponentNeed {
  readonly component: 1 | 2 | typeof INNER_SLEEVE_COMPONENT;
  readonly materialId: number;
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly preferredSupplierCode: string;
  readonly rotate: boolean;
  readonly noSize: string;
  /** The sheets can't be worked out (a partition with no pieces on file): `noSize` says why. */
  readonly unknown: boolean;
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  readonly numberOutDeckle: number;
  readonly numberOutChop: number;
  readonly piecesPerBox: number;
  readonly deckle16ths: number;
  readonly chop16ths: number;
  readonly neededSheets: number;
  readonly cover: Cover;
  /** The mill scores the sheet can be ordered with; empty for none (an inner sleeve). */
  readonly millScores16ths: ReadonlyArray<number>;
}

/**
 * The components a job needs board for. The first is the spec's blank on the spec's sheet (the
 * one ordered for the job, else the blank times the number out plus trim, as the job sheet
 * works it out). A spec with a second component's blank adds a second, on a sheet of that blank
 * times its number out. A one-component job is covered by its board of any size; with a second
 * component, board of the second's sheet size covers the second and the rest the first, and
 * when both sheets are one size the first takes what it needs and the second the rest. The
 * outer's components are left out when its board is not mill board to propose (a stock sheet);
 * a board decision that cuts the first from stock sheets leaves out only the first, or keeps
 * it for the blanks those sheets do not make.
 *
 * A laminated job whose sleeve is bought for it adds the sleeve (`sleeveOf`); board of the
 * sleeve's grade and sheet size covers the sleeve and not the outer.
 */
const componentsOf = (job: JobRow): ReadonlyArray<ComponentNeed> => {
  const sleeve = sleeveOf(job);
  const outer = outerOf(job, sleeve).filter(
    (c) => c.component !== 1 || !job.firstOnStock || c.neededSheets > 0,
  );
  return sleeve === null ? outer : [...outer, sleeve.need];
};

/**
 * A laminated job's inner sleeve, when the item names the sleeve's grade and supplier: one
 * sheet a box (or one for the die's number out, `innerNumberOut`), the sleeve's own blank when
 * the item gives it one, else as tall as the outer's depth score and as long as its blank
 * (`innerSleeveOf`), as the job sheet and the job's board count it. Its cover is board of its grade at its sheet
 * size; when that is also the outer's first sheet (grade and size), the outer takes what it
 * needs first. `bySize` is the sleeve's cover at a sheet size, to take from the outer's.
 */
const sleeveOf = (job: JobRow) => {
  if (job.innerMaterialId === null || job.innerGrade === null || job.innerSupplierCode === null) {
    return null;
  }
  const geometry = innerSleeveOf(job);
  const deckle = geometry?.blankWidth16ths ?? 0;
  const chop = geometry?.blankLength16ths ?? 0;
  const neededSheets = Math.ceil((job.jobQuantity * job.innerPieces) / innerNumberOut(job));
  const matching = job.boardCover.filter(
    (r) =>
      geometry !== null &&
      r.materialId === job.innerMaterialId &&
      r.deckle16ths === deckle &&
      r.chop16ths === chop,
  );
  const board = matching.reduce<Cover>(coverPlus, NO_COVER);
  const first = outerOf(job, null)[0];
  const sharesFirst =
    first !== undefined &&
    first.materialId === job.innerMaterialId &&
    first.deckle16ths === deckle &&
    first.chop16ths === chop;
  const cover = sharesFirst ? coverLess(board, coverUpTo(board, first.neededSheets)) : board;
  const need: ComponentNeed = {
    component: INNER_SLEEVE_COMPONENT,
    materialId: job.innerMaterialId,
    grade: job.innerGrade,
    fluteCode: job.innerFluteCode,
    preferredSupplierCode: job.innerSupplierCode,
    rotate: false,
    noSize: `Item ${job.specNo}'s inner sleeve has no size: give it its own size on the item's Lamination panel, or set the outer's mill and cross scores to work out the sleeve's sheet.`,
    unknown: false,
    blankWidth16ths: deckle,
    blankLength16ths: chop,
    numberOutDeckle: 1,
    numberOutChop: 1,
    piecesPerBox: job.innerPieces,
    deckle16ths: deckle,
    chop16ths: chop,
    neededSheets,
    cover,
    millScores16ths: [],
  };
  return {
    need,
    /** The sleeve's cover at a sheet size: none unless it is the sleeve's own. */
    bySize: (d: number, c: number) => (d === deckle && c === chop ? cover : NO_COVER),
  };
};

/** The outer's components (`componentsOf`), less the sleeve's cover when there is a sleeve. */
const outerOf = (
  job: JobRow,
  sleeve: { readonly need: ComponentNeed; readonly bySize: (d: number, c: number) => Cover } | null,
): ReadonlyArray<ComponentNeed> => {
  if (
    !job.outerOnMill ||
    job.materialId === null ||
    job.grade === null ||
    job.preferredSupplierCode === null
  ) {
    return [];
  }
  const board = {
    materialId: job.materialId,
    grade: job.grade,
    fluteCode: job.fluteCode,
    preferredSupplierCode: job.preferredSupplierCode,
    rotate: job.dieCut,
    noSize: job.piecesUnknown
      ? `${NO_PIECES_TEXT}, so its sheets can't be worked out: put them on item ${job.specNo}, or have stock sheets chosen for the job.`
      : `Item ${job.specNo} has no blank size: set it on the item to work out the sheet.`,
    unknown: job.piecesUnknown,
  };
  const hasBlank = job.blankWidth16ths > 0 && job.blankLength16ths > 0;
  const recorded = job.sheetDeckle16ths > 0 && job.sheetChop16ths > 0;
  // The press sheet: the one recorded, else the blank times the number out plus trim.
  const pressDeckle = recorded
    ? job.sheetDeckle16ths
    : hasBlank
      ? job.blankWidth16ths * job.numberOutDeckle + job.trimDeckle16ths
      : 0;
  const pressChop = recorded
    ? job.sheetChop16ths
    : hasBlank
      ? job.blankLength16ths * job.numberOutChop + job.trimChop16ths
      : 0;
  // The order sheet bought (Trello card 101): press sheets across and along, plus extra trim.
  const layout = {
    across: Math.max(1, job.orderAcross),
    along: Math.max(1, job.orderAlong),
    trimWidth16ths: job.orderTrimWidth16ths,
    trimLength16ths: job.orderTrimLength16ths,
  };
  const order =
    pressDeckle > 0 && pressChop > 0
      ? orderSheetOf({ width16ths: pressDeckle, length16ths: pressChop }, layout)
      : { width16ths: 0, length16ths: 0 };
  const deckle = order.width16ths;
  const chop = order.length16ths;
  const perOrderSheet = pressSheetsPerOrderSheet(layout);
  // Blanks the boxes take (two a box for a two-piece box) over the number up and the press
  // sheets on each order sheet, no overs.
  const wholeJob = orderSheetsNeeded(
    job.jobQuantity * Math.max(1, job.piecesPerBox),
    job.numberOutDeckle * job.numberOutChop,
    perOrderSheet,
  );
  // On stock sheets that make too few: its own sheets for the rest, less what more of the stock
  // sheet than was decided makes.
  const perSheet = Math.max(1, job.numberOutDeckle * job.numberOutChop) * perOrderSheet;
  const neededSheets = job.piecesUnknown
    ? 0
    : job.firstOnStock
      ? Math.max(
          0,
          job.decidedRest - Math.floor((job.decidedExtra * (job.decidedUp ?? 0)) / perSheet + 1e-9),
        )
      : wholeJob;
  // The item's mill scores are across one press sheet: an order sheet of more than one across,
  // or with extra width trim, is ordered plain.
  const scoresFit = layout.across === 1 && layout.trimWidth16ths === 0;
  const all = coverLess(
    { ordered: job.orderedSheets, held: job.heldSheets, issued: job.issuedSheets },
    sleeve?.need.cover ?? NO_COVER,
  );
  const first = {
    ...board,
    component: 1 as const,
    // A partition's blank on file is no piece of it: nothing is laid out on a sheet from it.
    blankWidth16ths: job.piecesUnknown ? 0 : job.blankWidth16ths,
    blankLength16ths: job.piecesUnknown ? 0 : job.blankLength16ths,
    // Blanks across and along the order sheet.
    numberOutDeckle: job.numberOutDeckle * layout.across,
    numberOutChop: job.numberOutChop * layout.along,
    piecesPerBox: job.piecesPerBox,
    deckle16ths: deckle,
    chop16ths: chop,
    neededSheets,
    millScores16ths: scoresFit ? job.millScores16ths : [],
  };
  if (!(job.blank2Width16ths > 0 && job.blank2Length16ths > 0)) {
    return [{ ...first, cover: all }];
  }
  const numberUp2 = Math.max(1, job.numberOutDeckle2 * job.numberOutChop2);
  // Its own sheet when the item has one (a partition's short pieces, Trello card 121).
  const { deckle16ths: deckle2, chop16ths: chop2 } = secondSheetOf(job);
  const sameSheet = deckle2 === deckle && chop2 === chop;
  const cover2 = coverLess(
    { ordered: job.orderedSheets2, held: job.heldSheets2, issued: job.issuedSheets2 },
    sleeve?.bySize(deckle2, chop2) ?? NO_COVER,
  );
  // Cut from stock sheets, the first component takes none of the second's.
  const shared = sameSheet && neededSheets > 0;
  const firstCover = shared ? coverUpTo(all, neededSheets) : coverLess(all, cover2);
  return [
    { ...first, cover: firstCover },
    {
      ...board,
      component: 2,
      blankWidth16ths: job.blank2Width16ths,
      blankLength16ths: job.blank2Length16ths,
      numberOutDeckle: job.numberOutDeckle2,
      numberOutChop: job.numberOutChop2,
      piecesPerBox: job.pieces2PerBox,
      deckle16ths: deckle2,
      chop16ths: chop2,
      neededSheets: Math.ceil((job.jobQuantity * Math.max(1, job.pieces2PerBox)) / numberUp2),
      cover: shared ? coverLess(all, firstCover) : cover2,
      millScores16ths: job.component2MillScores16ths,
    },
  ];
};

/** Sheets a component is short of before its free sheets of the same size are counted. */
const shortOf = (p: BoardProposal) =>
  Math.max(Math.ceil(p.neededSheets - p.orderedSheets - p.heldSheets - p.issuedSheets - 1e-6), 0);

/** A proposal's key: its job and component. */
const proposalKey = (worksOrderNo: number, component: number) => `${worksOrderNo}/${component}`;

const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r4 = (v: number) => Math.round(v * 10000) / 10000;

/** Two grades are the same board: one material, or texts that read as the same grade. */
const sameBoard = (
  a: { readonly materialId: number; readonly grade: string; readonly fluteCode: string | null },
  b: { readonly materialId: number; readonly grade: string; readonly fluteCode: string | null },
) => {
  if (a.materialId === b.materialId) return true;
  const ga = parseStockGrade(a.grade, a.fluteCode);
  const gb = parseStockGrade(b.grade, b.fluteCode);
  return (
    ga !== null &&
    gb !== null &&
    ga.grade === gb.grade &&
    ga.flute === gb.flute &&
    ga.liner === gb.liner
  );
};

/**
 * Job board purchasing (go-live questionnaire U1 and U2, 2026-12-14): RL One proposes a board
 * PO line for every job that needs corrugated sheets and is short of them, and a buyer confirms
 * the lines to raise. A job with nothing on order, held or issued is proposed in full; a job
 * that has some is proposed for the rest (a top-up) once it is short by more than the
 * supplier's tolerance, so a delivery a few sheets short does not keep it on the list. A proposal orders exactly the sheets the job needs at
 * the spec's sheet size from the spec's board supplier (else the cheapest that sells the grade),
 * priced from that supplier's area bands; `boardOrderHints` tells the buyer when the supplier's
 * minimum, a price break, another supplier or a stock sheet would change that. Nothing is
 * ordered until the buyer confirms. A spec with a second component's blank gets a second
 * proposal for that component's sheet, on the same grade and supplier, with its own cover; a
 * laminated job's inner sleeve bought for it gets one for the sleeve's sheets, on the sleeve's
 * grade and supplier (`sleeveOf`).
 *
 * Sheets of a component's own grade and size left over from another job are free stock nobody
 * else would use, so they count as cover: the proposal orders only what they leave short, and
 * raising it holds them for the job. A job they cover whole stays on the list, with nothing to
 * order, until they are held for it (`holdFree`), so they cannot go to another job unnoticed.
 */
export class BoardPurchasing extends Context.Service<
  BoardPurchasing,
  {
    readonly proposals: (range?: DueRange) => Effect.Effect<ReadonlyArray<BoardProposal>>;
    /** How many jobs `proposals` lists: the dashboard's "Jobs needing board" and the Board tab. */
    readonly countToOrder: () => Effect.Effect<number>;
    /** The proposals for the given jobs: none for a job that is not short of mill board. */
    readonly forJobs: (woNos: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<BoardProposal>>;
    /**
     * The proposal for an open job on mill board even when its board is covered (then for 0
     * sheets), for a board decision; null for a job on no mill board.
     */
    readonly forDecision: (woNo: number) => Effect.Effect<BoardProposal | null>;
    /** The proposals for a job's components a board decision does not choose for: all but the first. */
    readonly othersFor: (woNo: number) => Effect.Effect<ReadonlyArray<BoardProposal>>;
    /** Holds the free sheets of a component's own size its proposal counts for the job. */
    readonly holdFree: (input: {
      readonly woNo: number;
      readonly component?: BoardComponent;
    }) => Effect.Effect<{ readonly sheets: number }, NotFound | InvalidState, CurrentUser>;
    /** Open jobs on mill board whose spec names no board, so none can be proposed. */
    readonly withoutBoard: (range?: DueRange) => Effect.Effect<ReadonlyArray<JobWithoutBoard>>;
    readonly raise: (
      input: RaiseJobBoardInput,
    ) => Effect.Effect<
      ReadonlyArray<PurchaseOrder>,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/BoardPurchasing") {
  static readonly layer = Layer.effect(
    BoardPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* StockRepo;
      const purchasing = yield* PurchasingRepo;
      const quotingSetup = yield* QuotingSetupRepo;
      const ledger = yield* StockLedger;

      // What already covers a job `w`'s board, in sheets: still to come on its board PO lines,
      // on pallets held for it, and issued to it net of returns. Board of any size, or (`2`)
      // only board of its spec `v`'s second component's sheet size, not the stock sheet a board
      // decision chose for the first.
      // `ownOnly` leaves the decided stock sheet out of the first too: it covers what it was
      // decided for, and the rest is counted without it.
      const coverOf = (suffix: "" | "2", ownOnly = false) => {
        const board =
          suffix === ""
            ? ownOnly
              ? sql`bp.kind = 'board' AND bp.id IS DISTINCT FROM ${sql.literal(DECIDED_STOCK_PART)}`
              : sql`bp.kind = 'board'`
            : sql`bp.kind = 'board' AND bp.deckle_16ths = ${sql.literal(SECOND_SHEET_DECKLE)}
                  AND bp.chop_16ths = ${sql.literal(SECOND_SHEET_CHOP)}
                  AND bp.id IS DISTINCT FROM ${sql.literal(DECIDED_STOCK_PART)}`;
        return sql`
          coalesce((SELECT sum(greatest(pol.quantity - pol.received_qty, 0))
                    FROM purchase_order_lines pol JOIN parts bp ON bp.id = pol.part_id
                    WHERE pol.works_order_no = w.wo_no AND pol.job_operation_id IS NULL
                      AND pol.status IN ('open', 'part_received') AND ${board}), 0)::float8
            AS ${sql.literal(`"orderedSheets${suffix}"`)},
          coalesce((SELECT sum(pl.quantity) FROM pallets pl JOIN parts bp ON bp.id = pl.part_id
                    WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
                      AND pl.not_as_ordered IS NULL AND ${board}), 0)::float8 AS ${sql.literal(`"heldSheets${suffix}"`)},
          coalesce((SELECT sum(i.quantity) FROM material_issues i
                    JOIN parts bp ON bp.id = i.part_id
                    WHERE i.wo_no = w.wo_no AND ${board}), 0)::float8
            AS ${sql.literal(`"issuedSheets${suffix}"`)}
        `;
      };
      const coverColumns = coverOf("");
      // The decided stock sheet held for job `w` or issued to it, net of returns.
      const decidedCover = sql`(
          coalesce((SELECT sum(pl.quantity) FROM pallets pl
                    WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
                      AND pl.not_as_ordered IS NULL
                      AND pl.part_id = ${sql.literal(DECIDED_STOCK_PART)}), 0)
          + coalesce((SELECT sum(i.quantity) FROM material_issues i
                      WHERE i.wo_no = w.wo_no
                        AND i.part_id = ${sql.literal(DECIDED_STOCK_PART)}), 0))`;
      // Job `w`'s board by part, as `coverOf` counts it, with each part's grade and size.
      const boardCover = sql`coalesce((
          SELECT json_agg(json_build_object(
                   'materialId', bp.material_id, 'deckle16ths', bp.deckle_16ths,
                   'chop16ths', bp.chop_16ths, 'ordered', x.ordered::float8,
                   'held', x.held::float8, 'issued', x.issued::float8))
          FROM (
            SELECT pol.part_id, greatest(pol.quantity - pol.received_qty, 0) AS ordered,
                   0 AS held, 0 AS issued
            FROM purchase_order_lines pol
            WHERE pol.works_order_no = w.wo_no AND pol.job_operation_id IS NULL
              AND pol.status IN ('open', 'part_received')
            UNION ALL
            SELECT pl.part_id, 0, pl.quantity, 0 FROM pallets pl
            WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
              AND pl.not_as_ordered IS NULL
            UNION ALL
            SELECT i.part_id, 0, 0, i.quantity FROM material_issues i WHERE i.wo_no = w.wo_no
          ) x JOIN parts bp ON bp.id = x.part_id
          WHERE bp.kind = 'board'), '[]'::json)`;
      // A job whose order line is bought in whole (back-to-back) needs no board.
      const notBoughtWhole = sql`NOT ${sql.literal(BOUGHT_WHOLE)}`;

      // Free sheets `pl` of a job board size `p`: held for no job, here, not a stock sheet or trim.
      const freeOwnSize = sql`p.kind = 'board' AND NOT p.is_trim AND NOT p.is_stock_board
        AND pl.quantity > 0 AND pl.works_order_no IS NULL AND pl.not_as_ordered IS NULL
        AND NOT ${atCustomerLocation(sql, "pl")}`;

      /** Holds up to `want` free sheets of the proposal's own size for its job, oldest first. */
      const holdOwnSize = Effect.fn("BoardPurchasing.holdOwnSize")(function* (
        proposal: BoardProposal,
        want: number,
      ) {
        if (want <= 0) return 0;
        const woNo = proposal.worksOrderNo;
        const lots = yield* sql`
          SELECT pl.id, pl.part_id AS "partId", pl.quantity::float8 AS quantity,
                 pl.unit_cost::float8 AS "unitCost", pl.location_code AS "locationCode",
                 pl.warehouse_code AS "warehouseCode", pl.pallet_type_code AS "palletTypeCode",
                 pl.po_ref AS "poRef"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          WHERE ${freeOwnSize} AND p.material_id = ${proposal.materialId}
            AND p.deckle_16ths = ${proposal.sheetDeckle16ths}
            AND p.chop_16ths = ${proposal.sheetChop16ths}
          ORDER BY pl.created_at, pl.id
          FOR UPDATE OF pl
        `.pipe(Effect.flatMap(decodeFreeLots), Effect.orDie);
        let held = 0;
        for (const lot of lots) {
          const quantity = Math.min(want - held, lot.quantity);
          if (quantity <= 0) break;
          if (quantity === lot.quantity) {
            yield* ledger
              .allocate(lot.id, woNo, `Allocated to job ${woNo}`)
              .pipe(Effect.catchTag("NotFound", Effect.die));
          } else {
            // Part of a lot: the rest stays free, and both keep the PO they came in on.
            yield* ledger
              .take({
                type: "transfer_out",
                palletId: lot.id,
                quantity,
                reference: `Allocated to job ${woNo}`,
              })
              .pipe(Effect.orDie);
            yield* ledger.receive({
              type: "transfer_in",
              partId: lot.partId,
              quantity,
              unitCost: lot.unitCost,
              locationCode: lot.locationCode,
              warehouseCode: lot.warehouseCode,
              palletTypeCode: lot.palletTypeCode,
              worksOrderNo: woNo,
              poRef: lot.poRef,
              reference: `Allocated to job ${woNo}`,
            });
          }
          held += quantity;
        }
        return held;
      });

      /** Jobs `w` due in the range. */
      const dueIn = (range: DueRange | undefined) => [
        ...(range?.dueFrom ? [sql`w.due_on >= ${range.dueFrom}::date`] : []),
        ...(range?.dueTo ? [sql`w.due_on <= ${range.dueTo}::date`] : []),
      ];
      const andDueIn = (range: DueRange | undefined) =>
        dueIn(range).length === 0 ? sql`` : sql`AND ${sql.and(dueIn(range))}`;

      /**
       * Proposals for open jobs short of board, or for the given jobs only. A job a board
       * decision put on stock sheets is not short of mill board for its first component, unless
       * those sheets make too few of it: then the rest is; a second component's is still bought. `includeCovered` proposes for
       * the given jobs whatever covers their board, and whatever was decided.
       */
      const build = Effect.fn("BoardPurchasing.build")(function* (
        woNos?: ReadonlyArray<number>,
        range?: DueRange,
        includeCovered = false,
      ) {
        // The outer's board is mill board to propose: its item names a grade and no stock
        // sheet. A laminated job's sleeve bought for it is proposed either way.
        const outerOnMill = sql`(sm.id IS NOT NULL AND v.stock_board_part_id IS NULL)`;
        const firstOnStock = includeCovered
          ? sql`false`
          : sql`(${sql.literal(DECIDED_STOCK_PART)} IS NOT NULL)`;
        const jobs = yield* sql`
          SELECT w.wo_no AS "worksOrderNo", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName",
                 s.item_no AS "specNo", v.version_no AS "versionNo", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description)
                   AS description,
                 w.quantity::float8 AS "jobQuantity", w.due_on::text AS "jobDueOn",
                 ${sql.literal(BOARD_NEEDED_BY)}::text AS "requiredBy",
                 ${sql.literal(BOARD_NEEDED_ESTIMATED)} AS "requiredByEstimated",
                 ${sql.literal(JOB_RUNS_ON)}::text AS "runsOn",
                 ${sql.literal(CUSTOMER_DUE_ON)}::text AS "customerDueOn",
                 ${outerOnMill} AS "outerOnMill", ${firstOnStock} AS "firstOnStock",
                 m.id AS "materialId", m.grade, m.flute_code AS "fluteCode",
                 sm.supplier_code AS "preferredSupplierCode",
                 im.id AS "innerMaterialId", im.grade AS "innerGrade",
                 im.flute_code AS "innerFluteCode", ism.supplier_code AS "innerSupplierCode",
                 coalesce(v.depth_16ths, 0) AS "depth16ths",
                 coalesce(v.mill_scores_16ths, '{}') AS "millScores16ths",
                 coalesce(v.cross_scores_16ths, '{}') AS "crossScores16ths",
                 coalesce(v.component2_mill_scores_16ths, '{}') AS "component2MillScores16ths",
                 coalesce(v.inner_blank_width_16ths, 0) AS "innerBlankWidth16ths",
                 coalesce(v.inner_blank_length_16ths, 0) AS "innerBlankLength16ths",
                 coalesce(v.inner_cross_scores_16ths, '{}') AS "innerCrossScores16ths",
                 coalesce(v.inner_pieces, 1) AS "innerPieces",
                 (CASE WHEN im.id IS NULL THEN '[]'::json ELSE ${boardCover} END) AS "boardCover",
                 ${sql.literal(PARTITION_WITHOUT_PIECES)} AS "piecesUnknown",
                 v.blank_width_16ths AS "blankWidth16ths",
                 v.blank_length_16ths AS "blankLength16ths",
                 v.number_out_deckle AS "numberOutDeckle", v.number_out_chop AS "numberOutChop",
                 ${sql.literal(PIECES_PER_BOX)}::int AS "piecesPerBox",
                 v.trim_deckle_16ths AS "trimDeckle16ths", v.trim_chop_16ths AS "trimChop16ths",
                 v.sheet_deckle_16ths AS "sheetDeckle16ths", v.sheet_chop_16ths AS "sheetChop16ths",
                 v.order_across AS "orderAcross", v.order_along AS "orderAlong",
                 v.order_trim_width_16ths AS "orderTrimWidth16ths",
                 v.order_trim_length_16ths AS "orderTrimLength16ths",
                 v.die_cut AS "dieCut",
                 v.blank2_width_16ths AS "blank2Width16ths",
                 v.blank2_length_16ths AS "blank2Length16ths",
                 v.number_out_deckle2 AS "numberOutDeckle2",
                 v.number_out_chop2 AS "numberOutChop2",
                 ${sql.literal(PIECES2_PER_BOX)}::int AS "pieces2PerBox",
                 v.sheet2_deckle_16ths AS "sheet2Deckle16ths",
                 v.sheet2_chop_16ths AS "sheet2Chop16ths",
                 v.partition_pieces AS partition,
                 (SELECT dp.part_no FROM parts dp WHERE dp.id = ${sql.literal(DECIDED_STOCK_PART)})
                   AS "decidedPartNo",
                 ${sql.literal(DECIDED_STOCK_SHEETS)}::float8 AS "decidedSheets",
                 ${sql.literal(DECIDED_STOCK_UP)}::float8 AS "decidedUp",
                 ${sql.literal(DECIDED_REST_SHEETS)}::float8 AS "decidedRest",
                 greatest(${decidedCover} - ceil(coalesce(${sql.literal(DECIDED_STOCK_SHEETS)}, 0)
                   * (100 + ${sql.literal(BOARD_OVERAGE_PCT)}) / 100), 0)::float8
                   AS "decidedExtra",
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'materialId', ap.material_id, 'deckle16ths', ap.deckle_16ths,
                            'chop16ths', ap.chop_16ths, 'sheets', pl.quantity::float8,
                            'note', pl.not_as_ordered) ORDER BY pl.id)
                   FROM pallets pl JOIN parts ap ON ap.id = pl.part_id
                   WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
                     AND pl.not_as_ordered IS NOT NULL), '[]'::json) AS "setAside",
                 ${coverOf("", !includeCovered)}, ${coverOf("2")}
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          -- A laminated item's inner sleeve bought for the job (not cut from a stock sheet).
          LEFT JOIN supplier_materials ism
            ON ism.id = v.inner_supplier_material_id AND coalesce(v.inner_sleeve, false)
               AND v.inner_stock_board_part_id IS NULL
          LEFT JOIN materials im ON im.id = ism.material_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          WHERE w.status IN ('open', 'in_progress')
            AND NOT v.bought_in
            AND (${outerOnMill} OR im.id IS NOT NULL)
            -- A kit job is made from its components and needs no board.
            AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
            ${woNos === undefined ? sql`` : sql`AND w.wo_no IN ${sql.in(woNos)}`}
            ${andDueIn(range)}
            AND ${notBoughtWhole}
            -- A job run on rack trim has its board: it is not short (named jobs still are
            -- proposed for).
            ${woNos === undefined ? sql`AND NOT ${sql.literal(RACK_TRIM)}` : sql``}
            -- Nor is one with a roll planned or issued to it (docs/roll-stock.md).
            ${woNos === undefined ? sql`AND NOT ${sql.literal(ROLL_FOR_JOB)}` : sql``}
            -- Nobody needs the board of an order that has gone.
            ${woNos === undefined ? sql`AND NOT ${sql.literal(ORDER_SHIPPED)}` : sql``}
          ORDER BY "requiredBy", w.wo_no
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        if (jobs.length === 0) return [];
        const materialIds = [
          ...new Set(
            jobs.flatMap((j) =>
              [j.materialId, j.innerMaterialId].filter((id): id is number => id !== null),
            ),
          ),
        ];

        const supplierRows = yield* sql`
          SELECT sm.material_id AS "materialId", su.code AS "supplierCode",
                 su.name AS "supplierName", sm.supplier_ref AS "supplierRef",
                 su.currency_code AS "currencyCode", sm.currency_code AS "priceCurrencyCode",
                 su.board_min_msf::float8 AS "minMsf",
                 su.board_small_order_premium::float8 AS "smallOrderPremium",
                 su.board_tolerance_pct::float8 AS "tolerancePct",
                 coalesce((SELECT json_agg(json_build_object(
                             'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                             'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
                           FROM supplier_material_price_bands b
                           WHERE b.supplier_material_id = sm.id), '[]'::json) AS bands,
                 ${sql.literal(PRICE_BOOK_CODE)} AS "priceBookCode"
          FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
          WHERE sm.material_id IN ${sql.in(materialIds)} AND sm.active AND NOT su.inactive
          ORDER BY su.name
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
        const rules = yield* boardSupplierRules(sql, materialIds);
        // The PO is in the supplier's currency, so its prices are read in it.
        const rates = yield* buyingRates(sql);
        const suppliers = supplierRows.map((s) => {
          const { exchangeRate } = rates(s.currencyCode);
          const bands = bandsIn(s.bands, rates(s.priceCurrencyCode), rates(s.currencyCode));
          return { ...s, exchangeRate, bands };
        });
        // A supplier with no price bands of its own for a grade is priced from its price book
        // (Setup › Board prices), as a stock sheet and a line added to the PO are.
        const fromBooks = suppliers.some((s) => s.bands.length === 0 && s.priceBookCode !== null);
        const bookBands = fromBooks ? priceBookBands(yield* quotingSetup.get()) : null;
        const lastPaidTo = (
          supplierCode: string,
          materialId: number,
          price: number | null,
        ): Pick<BoardSupplierOption, "lastPaid"> => {
          const last = paid.find(
            (x) => x.supplierCode === supplierCode && x.materialId === materialId,
          );
          return price === null && last
            ? {
                lastPaid: {
                  pricePerMsf: last.pricePerMsf,
                  poNo: last.poNo,
                  on: last.on as IsoDate,
                },
              }
            : {};
        };
        /** Supplier `s`'s terms for component `c`'s sheet. */
        const termsFor = (s: (typeof suppliers)[number], c: ComponentNeed) => {
          if (s.bands.length > 0 || s.priceBookCode === null || bookBands === null) return s;
          const book = bookBands(
            {
              grade: c.grade,
              fluteCode: c.fluteCode,
              width16ths: c.deckle16ths,
              length16ths: c.chop16ths,
            },
            s.priceBookCode,
          );
          const bands = bandsIn(book.bands, rates(book.currency), rates(s.currencyCode)).map(
            (b) => new BoardPriceBandRow(b),
          );
          return bands.length === 0 ? s : { ...s, bands, priceBook: s.priceBookCode };
        };

        /** What each supplier was last paid for a grade, for one with no price on file. */
        const paid = yield* sql`
          SELECT DISTINCT ON (bp.material_id, po.supplier_code)
                 bp.material_id AS "materialId", po.supplier_code AS "supplierCode",
                 ol.price::float8 AS "pricePerMsf", po.po_no AS "poNo",
                 po.order_date::text AS "on"
          FROM purchase_order_lines ol
          JOIN purchase_orders po ON po.po_no = ol.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          JOIN parts bp ON bp.id = ol.part_id
          WHERE bp.material_id IN ${sql.in(materialIds)} AND ol.price_basis = 'per_msf'
            AND ol.status <> 'cancelled' AND ol.price > 0
            AND po.currency_code = su.currency_code
          ORDER BY bp.material_id, po.supplier_code, po.order_date DESC, po.po_no DESC, ol.id DESC
        `.pipe(Effect.flatMap(decodePaid), Effect.orDie);

        // Who each job's board was last bought from: more of it is asked of them first.
        const supplying = yield* sql`
          SELECT DISTINCT ON (ol.works_order_no, bp.material_id)
                 ol.works_order_no AS "woNo", bp.material_id AS "materialId",
                 po.supplier_code AS "supplierCode"
          FROM purchase_order_lines ol
          JOIN purchase_orders po ON po.po_no = ol.po_no
          JOIN parts bp ON bp.id = ol.part_id AND bp.kind = 'board'
          WHERE ol.works_order_no IN ${sql.in(jobs.map((j) => j.worksOrderNo))}
            AND ol.job_operation_id IS NULL AND ol.status <> 'cancelled'
            AND bp.material_id IN ${sql.in(materialIds)}
          ORDER BY ol.works_order_no, bp.material_id, po.order_date DESC, po.po_no DESC
        `.pipe(Effect.flatMap(decodeSupplying), Effect.orDie);

        const boardParts = yield* sql`
          SELECT id, part_no AS "partNo", material_id AS "materialId",
                 deckle_16ths AS "deckle16ths", chop_16ths AS "chop16ths"
          FROM parts
          WHERE kind = 'board' AND NOT is_trim AND material_id IN ${sql.in(materialIds)}
          ORDER BY active DESC, is_stock_board, id
        `.pipe(Effect.flatMap(decodeBoardParts), Effect.orDie);

        // Stock sheets with free stock; matched to each job's grade below.
        const stockRows = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", m.id AS "materialId", m.grade,
                 m.flute_code AS "fluteCode", p.deckle_16ths AS "deckle16ths",
                 p.chop_16ths AS "chop16ths", f.free::float8 AS "onHand",
                 (CASE WHEN p.trim_tracked THEN 0
                       WHEN f.free > 0 AND f.cost > 0 THEN f.cost / f.free
                       ELSE p.sheet_cost END)::float8 AS "unitCost",
                 p.trim_tracked AS "isTrim"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS free,
                   coalesce(sum(pl.quantity * pl.unit_cost), 0) AS cost
            FROM pallets pl
            WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.works_order_no IS NULL
              AND pl.not_as_ordered IS NULL
          ) f
          WHERE p.kind = 'board' AND (p.is_stock_board OR p.trim_tracked) AND p.active
            AND f.free > 0
          ORDER BY p.trim_tracked DESC, p.part_no
        `.pipe(Effect.flatMap(decodeStock), Effect.orDie);

        // Free sheets jobs left over, by grade and size: not stock sheets, which a board decision
        // chooses, nor trim.
        const ownSizeRows = yield* sql`
          SELECT p.id AS "partId", p.material_id AS "materialId", p.deckle_16ths AS "deckle16ths",
                 p.chop_16ths AS "chop16ths", sum(pl.quantity)::float8 AS free
          FROM parts p JOIN pallets pl ON pl.part_id = p.id
          WHERE ${freeOwnSize} AND p.material_id IN ${sql.in(materialIds)}
            AND p.deckle_16ths > 0 AND p.chop_16ths > 0
          GROUP BY p.id
          ORDER BY p.id
        `.pipe(Effect.flatMap(decodeOwnSize), Effect.orDie);
        const needs = jobs.map((job) => ({ job, components: componentsOf(job) }));
        const grades = needs.flatMap((n) => n.components);
        // Free sheets are free to a job less what other open jobs are promised of them.
        const promises: ReadonlyArray<StockPromise> = yield* stockPromises(sql, [
          ...stockRows.filter((r) => grades.some((c) => sameBoard(r, c))).map((r) => r.partId),
          ...ownSizeRows.map((r) => r.partId),
        ]);
        // What the jobs before each one on the list leave of the free sheets of its own size.
        const taken = new Map<number, number>();

        return needs.flatMap(({ job, components }) =>
          components.flatMap((c) => {
            const numberUp = c.unknown ? 1 : Math.max(1, c.numberOutDeckle * c.numberOutChop);
            // Blanks the boxes take (two a box for a two-piece box) over the number up, no overs.
            // A sleeve's blank is its whole sheet.
            const wholeJob =
              c.component === INNER_SLEEVE_COMPONENT
                ? c.neededSheets
                : job.jobQuantity * Math.max(1, c.piecesPerBox);
            // On the board it was ordered as, when the job has more than one.
            const setAside = job.setAside.filter(
              (a) =>
                components.length === 1 ||
                (a.materialId === c.materialId &&
                  a.deckle16ths === c.deckle16ths &&
                  a.chop16ths === c.chop16ths),
            );
            const stockDecided =
              c.component === 1 && job.firstOnStock && job.decidedPartNo !== null
                ? {
                    partNo: job.decidedPartNo,
                    sheets: job.decidedSheets ?? 0,
                    blanks: (job.decidedSheets ?? 0) * (job.decidedUp ?? 0),
                  }
                : null;
            const blanks = Math.max(0, wholeJob - (stockDecided?.blanks ?? 0));
            const partition = c.component === 1 ? job.partition : null;
            const neededSheets = c.neededSheets;
            const covered = coverTotal(c.cover);
            const terms: ReadonlyArray<
              (typeof suppliers)[number] & { readonly priceBook?: string }
            > = suppliers.filter((s) => s.materialId === c.materialId).map((s) => termsFor(s, c));
            const ruleSupplier = preferredBoardSupplier(
              rules,
              {
                materialId: c.materialId,
                width16ths: c.deckle16ths,
                length16ths: c.chop16ths,
                msf: (neededSheets * sheetFt2Of(c.deckle16ths, c.chop16ths)) / 1000,
                customerCode: job.customerCode,
              },
              (code) => terms.some((t) => t.supplierCode === code),
            );
            const supplier = supplying.find(
              (s) =>
                s.woNo === job.worksOrderNo &&
                s.materialId === c.materialId &&
                terms.some((t) => t.supplierCode === s.supplierCode),
            )?.supplierCode;
            // A top-up's: whoever supplied the rest. Else the grade's preferred supplier (Setup >
            // Board grades), else the item's own.
            const firstSupplier = supplier ?? ruleSupplier ?? c.preferredSupplierCode;
            const tolerancePct =
              terms.find((s) => s.supplierCode === firstSupplier)?.tolerancePct ??
              RECEIPT_TOLERANCE_PCT;
            if (
              !includeCovered &&
              covered > 0 &&
              (c.unknown || !isShortBeyondTolerance(neededSheets, covered, tolerancePct))
            ) {
              return [];
            }
            const short = Math.max(Math.ceil(neededSheets - covered - 1e-6), 0);
            // One whose sheets are not known stays on the list until board is ordered for it.
            if (short <= 0 && !includeCovered && !c.unknown) return [];
            let freeSheets = 0;
            for (const r of ownSizeRows) {
              if (
                r.materialId !== c.materialId ||
                r.deckle16ths !== c.deckle16ths ||
                r.chop16ths !== c.chop16ths
              ) {
                continue;
              }
              const gone =
                promisedToOthers(promises, r.partId, job.worksOrderNo) + (taken.get(r.partId) ?? 0);
              const take = Math.min(short - freeSheets, Math.max(0, Math.floor(r.free - gone)));
              if (take <= 0) continue;
              freeSheets += take;
              taken.set(r.partId, (taken.get(r.partId) ?? 0) + take);
            }
            // Nothing to order when they cover it, or leave it short within the tolerance.
            const sheets =
              freeSheets > 0 &&
              !isShortBeyondTolerance(neededSheets, covered + freeSheets, tolerancePct)
                ? 0
                : short - freeSheets;
            // Hints about stock sheets cover what is still short, not the whole job.
            const shortQuantity = Math.min(blanks, sheets * numberUp);
            const hasBlank = c.blankWidth16ths > 0 && c.blankLength16ths > 0;
            const deckle = c.deckle16ths;
            const chop = c.chop16ths;
            const sheetFt2 = sheetFt2Of(deckle, chop);
            const part = boardParts.find(
              (p) =>
                p.materialId === c.materialId && p.deckle16ths === deckle && p.chop16ths === chop,
            );
            const priced = terms.map((t) => ({ terms: t, ...boardQuote(t, sheets, sheetFt2) }));
            const preferred = priced.find((p) => p.terms.supplierCode === firstSupplier);
            const chosen = preferred ?? cheapestInCad(priced) ?? priced[0];
            const stockSheets = stockRows
              .filter((r) => sameBoard(r, c))
              .map((r) => ({
                ...r,
                onHand: r.onHand - promisedToOthers(promises, r.partId, job.worksOrderNo),
              }))
              .filter((r) => r.onHand > 0)
              .map(
                (r) =>
                  new BoardStockOption({
                    partId: r.partId,
                    partNo: r.partNo,
                    sheetW: r.deckle16ths / 16,
                    sheetL: r.chop16ths / 16,
                    onHand: r.onHand,
                    unitCost: r4(r.unitCost),
                    isTrim: r.isTrim,
                  }),
              );
            const problem = !hasBlank
              ? c.noSize
              : terms.length === 0
                ? `No active supplier sells ${c.grade}: add a supplier price on Materials.`
                : null;
            const paidLast =
              chosen &&
              lastPaidTo(chosen.terms.supplierCode, c.materialId, chosen.pricePerMsf).lastPaid;
            const hints =
              problem === null
                ? boardOrderHints({
                    sheets,
                    sheetFt2,
                    jobQuantity: shortQuantity,
                    blankW: c.blankWidth16ths / 16,
                    blankL: c.blankLength16ths / 16,
                    rotate: c.rotate,
                    partition,
                    supplier: chosen?.terms,
                    pricePerMsf: paidLast?.pricePerMsf ?? null,
                    suppliers: terms,
                    stockSheets,
                  })
                : [];
            return new BoardProposal({
              neededSheets,
              orderedSheets: c.cover.ordered,
              heldSheets: c.cover.held,
              issuedSheets: c.cover.issued,
              freeSheets,
              worksOrderNo: job.worksOrderNo,
              component: c.component,
              salesOrderNo: job.salesOrderNo,
              lineNo: job.lineNo,
              customerPo: job.customerPo,
              customerCode: job.customerCode,
              customerName: job.customerName,
              specNo: job.specNo,
              versionNo: job.versionNo,
              partNo: job.partNo,
              description: job.description,
              jobQuantity: job.jobQuantity,
              jobDueOn: job.jobDueOn as IsoDate,
              requiredBy: job.requiredBy as IsoDate,
              requiredByEstimated: job.requiredByEstimated,
              runsOn: job.runsOn as IsoDate | null,
              customerDueOn: job.customerDueOn as IsoDate,
              materialId: c.materialId,
              grade: c.grade,
              fluteCode: c.fluteCode,
              millScores16ths: c.millScores16ths,
              blankW: c.blankWidth16ths / 16,
              blankL: c.blankLength16ths / 16,
              rotate: c.rotate,
              partition,
              numberUp,
              sheetDeckle16ths: deckle,
              sheetChop16ths: chop,
              // Unrounded: an order exactly on a price break must reach it.
              sheetFt2,
              boardPartId: part?.id ?? null,
              boardPartNo: part?.partNo ?? null,
              sheets,
              shortBlanks: shortQuantity,
              msf: r3(boardMsf(sheets, sheetFt2)),
              supplierCode: chosen?.terms.supplierCode ?? null,
              pricePerMsf: chosen?.pricePerMsf ?? null,
              value: chosen?.value ?? null,
              suppliers: priced.map(
                (p) =>
                  new BoardSupplierOption({
                    supplierCode: p.terms.supplierCode,
                    supplierName: p.terms.supplierName,
                    preferred: p.terms.supplierCode === c.preferredSupplierCode,
                    byRule: p.terms.supplierCode === ruleSupplier,
                    supplierRef: p.terms.supplierRef,
                    currencyCode: p.terms.currencyCode,
                    exchangeRate: p.terms.exchangeRate,
                    bands: p.terms.bands,
                    minMsf: p.terms.minMsf,
                    smallOrderPremium: p.terms.smallOrderPremium,
                    tolerancePct: p.terms.tolerancePct,
                    pricePerMsf: p.pricePerMsf,
                    value: p.value,
                    ...(p.terms.supplierCode === supplier ? { supplying: true } : {}),
                    ...(p.terms.priceBook ? { priceBook: p.terms.priceBook } : {}),
                    priceBookCode: p.terms.priceBookCode,
                    ...lastPaidTo(p.terms.supplierCode, c.materialId, p.pricePerMsf),
                  }),
              ),
              stockSheets,
              hints: hints.map((h) => new BoardProposalHint(h)),
              stockDecided,
              setAside:
                setAside.length === 0
                  ? null
                  : {
                      sheets: setAside.reduce((total, a) => total + a.sheets, 0),
                      note: [...new Set(setAside.map((a) => a.note))].join("; "),
                    },
              problem,
            });
          }),
        );
      });

      const proposals = Effect.fn("BoardPurchasing.proposals")(function* (range?: DueRange) {
        return yield* build(undefined, range);
      });

      const countToOrder = Effect.fn("BoardPurchasing.countToOrder")(function* () {
        return new Set((yield* build()).map((p) => p.worksOrderNo)).size;
      });

      const withoutBoard = Effect.fn("BoardPurchasing.withoutBoard")(function* (range?: DueRange) {
        const rows = yield* sql`
          SELECT w.wo_no AS "worksOrderNo", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName",
                 s.item_no AS "specNo", v.version_no AS "versionNo", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description)
                   AS description,
                 w.quantity::float8 AS "jobQuantity", w.due_on::text AS "jobDueOn"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          CROSS JOIN LATERAL (SELECT ${coverColumns}) cover
          WHERE w.status IN ('open', 'in_progress')
            AND NOT v.bought_in
            AND v.supplier_material_id IS NULL
            AND v.stock_board_part_id IS NULL
            AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
            AND ${notBoughtWhole}
            ${andDueIn(range)}
            -- Board ordered, held or issued by hand: the job has its board.
            AND cover."orderedSheets" + cover."heldSheets" + cover."issuedSheets" <= 0
            AND NOT ${sql.literal(RACK_TRIM)}
            AND NOT ${sql.literal(ROLL_FOR_JOB)}
            AND NOT ${sql.literal(ORDER_SHIPPED)}
          ORDER BY w.due_on, w.wo_no
        `.pipe(Effect.flatMap(decodeNoBoard), Effect.orDie);
        return rows.map((r) => new JobWithoutBoard({ ...r, jobDueOn: r.jobDueOn as IsoDate }));
      });

      const PartNoRow = Schema.Struct({
        id: Schema.Int,
        materialId: Schema.NullOr(Schema.Int),
        deckle16ths: Schema.NullOr(Schema.Int),
        chop16ths: Schema.NullOr(Schema.Int),
      });
      const decodePartNos = Schema.decodeUnknownEffect(Schema.Array(PartNoRow));

      /**
       * The board part of the proposal's grade and size, added when there is none. Its part
       * number keeps the grade's first 10 characters, as the Stock screen names board; when
       * another board already has that number, the part is named with the whole grade.
       */
      const boardPartOf = Effect.fn("BoardPurchasing.boardPartOf")(function* (
        proposal: BoardProposal,
      ) {
        if (proposal.boardPartId !== null) return proposal.boardPartId;
        const deckle16ths = proposal.sheetDeckle16ths;
        const chop16ths = proposal.sheetChop16ths;
        for (const partNo of [
          newBoardPartNo(proposal.grade.slice(0, 10), deckle16ths, chop16ths),
          newBoardPartNo(proposal.grade, deckle16ths, chop16ths),
        ]) {
          const [taken] = yield* sql`
            SELECT id, material_id AS "materialId", deckle_16ths AS "deckle16ths",
                   chop_16ths AS "chop16ths"
            FROM parts WHERE part_no = ${partNo}
          `.pipe(Effect.flatMap(decodePartNos), Effect.orDie);
          if (taken) {
            if (
              taken.materialId === proposal.materialId &&
              taken.deckle16ths === deckle16ths &&
              taken.chop16ths === chop16ths
            ) {
              return taken.id;
            }
            continue;
          }
          const part = yield* stock
            .createPart({
              kind: "board",
              materialId: proposal.materialId,
              deckle16ths,
              chop16ths,
              isStockBoard: false,
              partNo,
            })
            .pipe(
              Effect.catchIf(
                (e): e is AlreadyExists => e instanceof AlreadyExists,
                (e) => Effect.die(`Board part ${e.key} was added while ordering`),
              ),
            );
          return part.id;
        }
        return yield* new ValidationFailed({
          message: `Board part ${newBoardPartNo(proposal.grade, deckle16ths, chop16ths)} already exists as another board: add the sheet size on the Stock screen`,
        });
      });

      /** Board PO `poNo`, locked, when its supplier has not been given it yet. */
      const unsentOrder = Effect.fn("BoardPurchasing.unsentOrder")(function* (poNo: number) {
        const [order] = yield* sql`
          SELECT po.po_no AS "poNo", po.supplier_code AS "supplierCode",
                 (${sql.literal(UNSENT_BOARD_PO)}) AS unsent
          FROM purchase_orders po WHERE po.po_no = ${poNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeUnsent), Effect.orDie);
        if (!order) return yield* new NotFound({ entity: "PurchaseOrder", key: String(poNo) });
        if (!order.unsent) {
          return yield* new InvalidState({
            entity: "PurchaseOrder",
            key: String(poNo),
            message: `PO ${poNo} has been printed, sent or closed since: raise a new PO`,
          });
        }
        return order;
      });

      const raise = Effect.fn("BoardPurchasing.raise")(
        function* (input: RaiseJobBoardInput) {
          yield* holdNumbers(sql, "purchase");
          const keys = input.lines.map((l) => proposalKey(l.worksOrderNo, l.component ?? 1));
          if (new Set(keys).size !== keys.length) {
            return yield* new ValidationFailed({ message: "A job appears on two lines" });
          }
          const woNos = [...new Set(input.lines.map((l) => l.worksOrderNo))];
          // Lock the jobs so two buyers confirming at once cannot order the same board twice.
          yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no IN ${sql.in(woNos)} FOR UPDATE
          `.pipe(Effect.orDie);
          const current = new Map(
            (yield* build(woNos)).map((p) => [proposalKey(p.worksOrderNo, p.component), p]),
          );

          const groups = new Map<
            string,
            {
              lines: Array<PurchaseOrderLineToRaise>;
              jobs: Array<number>;
              orders: Set<number | null>;
            }
          >();
          const tolerance = new Map<string, number>();
          const holds: Array<{ readonly proposal: BoardProposal; readonly sheets: number }> = [];
          for (const line of input.lines) {
            const component = line.component ?? 1;
            const proposal = current.get(proposalKey(line.worksOrderNo, component));
            if (!proposal) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(line.worksOrderNo),
                message:
                  component === 2
                    ? "The job's second component is no longer short of board: the job is closed, has that board ordered, issued or held, or its item has no second component"
                    : component === INNER_SLEEVE_COMPONENT
                      ? "The job's inner sleeve is no longer short of board: the job is closed, has the sleeve's board ordered, issued or held, or its item has no inner sleeve bought for it"
                      : "The job is no longer short of board: it is closed, has its board ordered, issued or held, or takes stock board",
              });
            }
            if (proposal.problem !== null) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(line.worksOrderNo),
                message: proposal.problem,
              });
            }
            const option = proposal.suppliers.find((s) => s.supplierCode === line.supplierCode);
            if (!option) {
              return yield* new ValidationFailed({
                message: `${line.supplierCode} does not sell ${proposal.grade}: choose a supplier with a price for it`,
              });
            }
            tolerance.set(option.supplierCode, option.tolerancePct);
            // As the Board to order screen fills it in, whoever raises it (order entry types none).
            const pricePerMsf =
              line.pricePerMsf ??
              boardQuote(option, line.quantity, proposal.sheetFt2).pricePerMsf ??
              option.lastPaid?.pricePerMsf;
            const partId = yield* boardPartOf(proposal);
            const group = groups.get(line.supplierCode) ?? {
              lines: [],
              jobs: [],
              orders: new Set<number | null>(),
            };
            group.lines.push({
              partId,
              quantity: line.quantity,
              price: pricePerMsf ?? 0,
              priceBasis: "per_msf",
              worksOrderNo: line.worksOrderNo,
              dueOn: line.dueOn ?? proposal.requiredBy,
              // The component's own scores: the second component's, none for a sleeve.
              millScores16ths: proposal.millScores16ths,
              withMillScores: line.withMillScores ?? true,
            });
            if (!group.jobs.includes(line.worksOrderNo)) group.jobs.push(line.worksOrderNo);
            group.orders.add(proposal.salesOrderNo);
            groups.set(line.supplierCode, group);
            // Free sheets of its size make up what is not ordered; ordering it all leaves them.
            holds.push({
              proposal,
              sheets: Math.min(proposal.freeSheets, shortOf(proposal) - line.quantity),
            });
          }

          for (const hold of holds) yield* holdOwnSize(hold.proposal, hold.sheets);

          const open = input.addToPoNo === undefined ? null : yield* unsentOrder(input.addToPoNo);
          if (open !== null && !groups.has(open.supplierCode)) {
            return yield* new ValidationFailed({
              message: `PO ${open.poNo} is with another supplier: raise a new PO`,
            });
          }
          const orders: Array<PurchaseOrder> = [];
          for (const [supplierCode, group] of groups) {
            const [salesOrderNo] = group.orders;
            if (open?.supplierCode === supplierCode) {
              for (const line of group.lines) {
                yield* purchasing
                  .addPurchaseOrderLine(open.poNo, line)
                  .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
              }
              const added = [
                `Board for ${group.jobs.length === 1 ? "job" : "jobs"} ${group.jobs.join(", ")} added.`,
                ...(input.notes?.trim() ? [input.notes.trim()] : []),
              ].join("\n");
              // A PO for more than one sales order names none, as one raised for them together.
              yield* sql`
                UPDATE purchase_orders
                SET notes = concat_ws(E'\n', nullif(notes, ''), ${added}::text),
                    sales_order_no = CASE
                      WHEN ${group.orders.size === 1}
                        AND sales_order_no = ${salesOrderNo ?? null}::int THEN sales_order_no END,
                    updated_at = now()
                WHERE po_no = ${open.poNo}
              `.pipe(Effect.orDie);
              orders.push(yield* purchasing.getPurchaseOrder(open.poNo));
              continue;
            }
            const pct = tolerance.get(supplierCode) ?? 0;
            const notes = [
              `Board for ${group.jobs.length === 1 ? "job" : "jobs"} ${group.jobs.join(", ")}.`,
              ...(pct > 0 ? [`Quantities are sheets needed; the supplier may ship ±${pct}%.`] : []),
              ...(input.notes?.trim() ? [input.notes.trim()] : []),
            ].join("\n");
            orders.push(
              yield* purchasing
                .createPurchaseOrder({
                  type: "board",
                  supplierCode,
                  notes,
                  ...(group.orders.size === 1 && typeof salesOrderNo === "number"
                    ? { salesOrderNo }
                    : {}),
                  lines: group.lines,
                })
                // Only stocked-product lines check spec versions; a board PO never does.
                .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die)),
            );
          }
          return orders;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const forJobs = Effect.fn("BoardPurchasing.forJobs")(function* (
        woNos: ReadonlyArray<number>,
      ) {
        return woNos.length === 0 ? [] : yield* build(woNos);
      });

      const forDecision = Effect.fn("BoardPurchasing.forDecision")(function* (woNo: number) {
        // The decision is the job's: its first component's sheet. A job whose outer is on a
        // stock sheet has none, even when its inner sleeve is bought for it.
        const proposals = yield* build([woNo], undefined, true);
        return proposals.find((p) => p.component === 1) ?? null;
      });

      const othersFor = Effect.fn("BoardPurchasing.othersFor")(function* (woNo: number) {
        return (yield* build([woNo])).filter((p) => p.component !== 1);
      });

      const holdFree = Effect.fn("BoardPurchasing.holdFree")(
        function* (input: { readonly woNo: number; readonly component?: BoardComponent }) {
          const component = input.component ?? 1;
          const [job] = yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no = ${input.woNo} FOR UPDATE
          `.pipe(Effect.orDie);
          if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
          const proposal = (yield* build([input.woNo])).find((p) => p.component === component);
          const sheets = proposal ? yield* holdOwnSize(proposal, proposal.freeSheets) : 0;
          if (sheets <= 0) {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(input.woNo),
              message: `Job ${input.woNo} has no free sheets of its own size to hold: it has its board, or another job took them`,
            });
          }
          return { sheets };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return BoardPurchasing.of({
        proposals,
        countToOrder,
        forJobs,
        forDecision,
        othersFor,
        holdFree,
        withoutBoard,
        raise,
      });
    }),
  ).pipe(
    Layer.provide(StockLedger.layer),
    Layer.provide(QuotingSetupRepo.layer.pipe(Layer.provide(QuoteEngines.layer))),
  );
}
