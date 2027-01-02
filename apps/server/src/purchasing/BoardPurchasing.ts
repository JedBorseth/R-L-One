import {
  AlreadyExists,
  type BoardComponent,
  BoardProposal,
  BoardProposalHint,
  BoardStockOption,
  BoardSupplierOption,
  boardMsf,
  boardOrderHints,
  boardQuote,
  cheapestInCad,
  INNER_SLEEVE_COMPONENT,
  innerNumberOut,
  innerSleeveOf,
  isShortBeyondTolerance,
  JobWithoutBoard,
  NO_PIECES_TEXT,
  orderSheetOf,
  orderSheetsNeeded,
  type PurchaseOrder,
  type PurchasingRpcs,
  pressSheetsPerOrderSheet,
  RECEIPT_TOLERANCE_PCT,
  SpecPartition,
  sheetFt2Of,
} from "@rl-one/domain";
import { parseStockGrade } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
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
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { newBoardPartNo, StockRepo } from "../stock/StockRepo.ts";
import { boardSuppliers } from "./boardSuppliers.ts";
import { type PurchaseOrderLineToRaise, PurchasingRepo } from "./PurchasingRepo.ts";
import type { Payloads } from "./payload.ts";
import { UNSENT_BOARD_PO } from "./sendState.ts";
import { given } from "./sqlParts.ts";

type Sent = Payloads<typeof PurchasingRpcs>;
type DueRange = Sent["listJobBoardProposals"];
type RaiseJobBoardInput = Sent["raiseJobBoardPurchaseOrders"] & {
  /**
   * Put the lines for its supplier on this board PO, one that has not gone to the supplier yet,
   * instead of raising another.
   */
  readonly addToPoNo?: number;
};

/** Sheets covering a component: still to come on PO lines, held for the job, issued to it. */
const Cover = Schema.Struct({
  ordered: Schema.Number,
  held: Schema.Number,
  issued: Schema.Number,
});
type Cover = typeof Cover.Type;

/** Board by its grade and size. */
const Sheet = Schema.Struct({
  materialId: Schema.NullOr(Schema.Int),
  deckle16ths: Schema.NullOr(Schema.Int),
  chop16ths: Schema.NullOr(Schema.Int),
});
type Sheet = typeof Sheet.Type;
const sameSheet = (a: Sheet, b: Sheet) =>
  a.materialId === b.materialId && a.deckle16ths === b.deckle16ths && a.chop16ths === b.chop16ths;
const readSupplying = rowsOf({
  woNo: Schema.Int,
  materialId: Schema.Int,
  supplierCode: Schema.String,
});
const readUnsent = rowsOf({
  poNo: Schema.Int,
  supplierCode: Schema.String,
  unsent: Schema.Boolean,
});

const JobRow = Schema.Struct({
  ...JobWithoutBoard.fields,
  ...Struct.pick(BoardProposal.fields, [
    "requiredBy",
    "requiredByEstimated",
    "runsOn",
    "customerDueOn",
  ]),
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
  boardCover: Schema.Array(Schema.Struct({ ...Sheet.fields, ...Cover.fields })),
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
    Schema.Struct({ ...Sheet.fields, sheets: Schema.Number, note: Schema.String }),
  ),
  blank2Width16ths: Schema.Int,
  blank2Length16ths: Schema.Int,
  numberOutDeckle2: Schema.Int,
  numberOutChop2: Schema.Int,
  pieces2PerBox: Schema.Int,
  sheet2Deckle16ths: Schema.Int,
  sheet2Chop16ths: Schema.Int,
  cover: Cover,
  /** Of it, the second component's. */
  cover2: Cover,
});
type JobRow = typeof JobRow.Type;
const readJobs = rowsAs(JobRow);
const readNoBoard = rowsAs(JobWithoutBoard);
const readBoardParts = rowsOf({ id: Schema.Int, partNo: Schema.String, ...Sheet.fields });
const readStock = rowsOf({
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
const readOwnSize = rowsOf({ partId: Schema.Int, ...Sheet.fields, free: Schema.Number });
const readFreeLots = rowsOf({
  id: Schema.Int,
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  locationCode: Schema.String,
  warehouseCode: Schema.NullOr(Schema.String),
  palletTypeCode: Schema.NullOr(Schema.String),
  poRef: Schema.NullOr(Schema.String),
});
const coverWith =
  (sum: (a: number, b: number) => number) =>
  (a: Cover, b: Cover): Cover => ({
    ordered: sum(a.ordered, b.ordered),
    held: sum(a.held, b.held),
    issued: sum(a.issued, b.issued),
  });
const coverPlus = coverWith((a, b) => a + b);
const coverLess = coverWith((a, b) => Math.max(a - b, 0));
const NO_COVER: Cover = { ordered: 0, held: 0, issued: 0 };
/** Up to `sheets` of the cover, issued first, then held, then on order. */
const coverUpTo = (c: Cover, sheets: number): Cover => {
  const issued = Math.min(c.issued, sheets);
  const held = Math.min(c.held, sheets - issued);
  return { issued, held, ordered: Math.min(c.ordered, sheets - issued - held) };
};

/** One component of a job's spec to propose board for: its sheet, blank, number up and cover. */
interface ComponentNeed {
  readonly component: BoardComponent;
  readonly materialId: number;
  readonly grade: string;
  readonly fluteCode: string | null;
  readonly preferredSupplierCode: string;
  readonly rotate: boolean;
  /** Why its sheet cannot be worked out when its blank has no size. */
  readonly noSize: string;
  /** The sheets can't be worked out (a partition with no pieces on file): `noSize` says why. */
  readonly unknown: boolean;
  readonly blankWidth16ths: number;
  readonly blankLength16ths: number;
  readonly numberUp: number;
  /** Blanks the job's boxes take (two a box for a two-piece box), no overs. */
  readonly blanks: number;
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
  const sheet = {
    materialId: job.innerMaterialId,
    deckle16ths: geometry?.blankWidth16ths ?? 0,
    chop16ths: geometry?.blankLength16ths ?? 0,
  };
  const board =
    geometry === null
      ? NO_COVER
      : job.boardCover.filter((r) => sameSheet(r, sheet)).reduce<Cover>(coverPlus, NO_COVER);
  const first = outerOf(job, null)[0];
  const cover =
    first && sameSheet(first, sheet)
      ? coverLess(board, coverUpTo(board, first.neededSheets))
      : board;
  const neededSheets = Math.ceil((job.jobQuantity * job.innerPieces) / innerNumberOut(job));
  const need: ComponentNeed = {
    ...sheet,
    component: INNER_SLEEVE_COMPONENT,
    grade: job.innerGrade,
    fluteCode: job.innerFluteCode,
    preferredSupplierCode: job.innerSupplierCode,
    rotate: false,
    noSize: `Item ${job.specNo}'s inner sleeve has no size: give it its own size on the item's Lamination panel, or set the outer's mill and cross scores to work out the sleeve's sheet.`,
    unknown: false,
    blankWidth16ths: sheet.deckle16ths,
    blankLength16ths: sheet.chop16ths,
    // A sleeve's blank is its whole sheet.
    numberUp: 1,
    blanks: neededSheets,
    neededSheets,
    cover,
    millScores16ths: [],
  };
  return {
    need,
    /** The sleeve's cover at a sheet size: none unless it is the sleeve's own. */
    bySize: (deckle: number, chop: number) =>
      deckle === sheet.deckle16ths && chop === sheet.chop16ths ? cover : NO_COVER,
  };
};

/** The outer's components (`componentsOf`), less the sleeve's cover when there is a sleeve. */
const outerOf = (
  job: JobRow,
  sleeve: ReturnType<typeof sleeveOf>,
): ReadonlyArray<ComponentNeed> => {
  const { materialId, grade, preferredSupplierCode } = job;
  if (!job.outerOnMill || materialId === null || grade === null || preferredSupplierCode === null) {
    return [];
  }
  const board = {
    materialId,
    grade,
    fluteCode: job.fluteCode,
    preferredSupplierCode,
    rotate: job.dieCut,
    noSize: job.piecesUnknown
      ? `${NO_PIECES_TEXT}, so its sheets can't be worked out: put them on item ${job.specNo}, or have stock sheets chosen for the job.`
      : `Item ${job.specNo} has no blank size: set it on the item to work out the sheet.`,
    unknown: job.piecesUnknown,
  };
  const noSheet = { width16ths: 0, length16ths: 0 };
  // The press sheet: the one recorded, else the blank times the number out plus trim.
  const press =
    job.sheetDeckle16ths > 0 && job.sheetChop16ths > 0
      ? { width16ths: job.sheetDeckle16ths, length16ths: job.sheetChop16ths }
      : job.blankWidth16ths > 0 && job.blankLength16ths > 0
        ? {
            width16ths: job.blankWidth16ths * job.numberOutDeckle + job.trimDeckle16ths,
            length16ths: job.blankLength16ths * job.numberOutChop + job.trimChop16ths,
          }
        : noSheet;
  // The order sheet bought (Trello card 101): press sheets across and along, plus extra trim.
  const layout = {
    across: Math.max(1, job.orderAcross),
    along: Math.max(1, job.orderAlong),
    trimWidth16ths: job.orderTrimWidth16ths,
    trimLength16ths: job.orderTrimLength16ths,
  };
  const { width16ths: deckle16ths, length16ths: chop16ths } =
    press.width16ths > 0 && press.length16ths > 0 ? orderSheetOf(press, layout) : noSheet;
  const perOrderSheet = pressSheetsPerOrderSheet(layout);
  const perPressSheet = job.numberOutDeckle * job.numberOutChop;
  const blanks = job.jobQuantity * Math.max(1, job.piecesPerBox);
  // On stock sheets that make too few: its own sheets for the rest, less what more of the stock
  // sheet than was decided makes.
  const neededSheets = job.piecesUnknown
    ? 0
    : job.firstOnStock
      ? Math.max(
          0,
          job.decidedRest -
            Math.floor(
              (job.decidedExtra * (job.decidedUp ?? 0)) /
                (Math.max(1, perPressSheet) * perOrderSheet) +
                1e-9,
            ),
        )
      : orderSheetsNeeded(blanks, perPressSheet, perOrderSheet);
  // The item's mill scores are across one press sheet: an order sheet of more than one across,
  // or with extra width trim, is ordered plain.
  const scoresFit = layout.across === 1 && layout.trimWidth16ths === 0;
  const all = coverLess(job.cover, sleeve?.need.cover ?? NO_COVER);
  const first = {
    ...board,
    component: 1 as const,
    // A partition's blank on file is no piece of it: nothing is laid out on a sheet from it.
    blankWidth16ths: job.piecesUnknown ? 0 : job.blankWidth16ths,
    blankLength16ths: job.piecesUnknown ? 0 : job.blankLength16ths,
    // Blanks across and along the order sheet.
    numberUp: job.piecesUnknown ? 1 : Math.max(1, perPressSheet * layout.across * layout.along),
    blanks,
    deckle16ths,
    chop16ths,
    neededSheets,
    millScores16ths: scoresFit ? job.millScores16ths : [],
  };
  if (!(job.blank2Width16ths > 0 && job.blank2Length16ths > 0)) {
    return [{ ...first, cover: all }];
  }
  const numberUp2 = Math.max(1, job.numberOutDeckle2 * job.numberOutChop2);
  const blanks2 = job.jobQuantity * Math.max(1, job.pieces2PerBox);
  // Its own sheet when the item has one (a partition's short pieces, Trello card 121).
  const sheet2 = secondSheetOf(job);
  const cover2 = coverLess(
    job.cover2,
    sleeve?.bySize(sheet2.deckle16ths, sheet2.chop16ths) ?? NO_COVER,
  );
  // Cut from stock sheets, the first component takes none of the second's.
  const shared =
    sheet2.deckle16ths === deckle16ths && sheet2.chop16ths === chop16ths && neededSheets > 0;
  const firstCover = shared ? coverUpTo(all, neededSheets) : coverLess(all, cover2);
  return [
    { ...first, cover: firstCover },
    {
      ...board,
      ...sheet2,
      component: 2,
      blankWidth16ths: job.blank2Width16ths,
      blankLength16ths: job.blank2Length16ths,
      numberUp: job.piecesUnknown ? 1 : numberUp2,
      blanks: blanks2,
      neededSheets: Math.ceil(blanks2 / numberUp2),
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

interface Grade {
  readonly materialId: number;
  readonly grade: string;
  readonly fluteCode: string | null;
}
/** Two grades are the same board: one material, or texts that read as the same grade. */
const sameBoard = (a: Grade, b: Grade) => {
  if (a.materialId === b.materialId) return true;
  const ga = parseStockGrade(a.grade, a.fluteCode);
  const gb = parseStockGrade(b.grade, b.fluteCode);
  return ga !== null && ga.grade === gb?.grade && ga.flute === gb.flute && ga.liner === gb.liner;
};

/** Job `w`'s columns of `JobWithoutBoard`, from `JOB` and `JOB_ORDER`. */
const JOB_COLUMNS = `
  w.wo_no AS "worksOrderNo", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
  coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
  c.code AS "customerCode", c.name AS "customerName",
  s.item_no AS "specNo", v.version_no AS "versionNo", p.part_no AS "partNo",
  coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description) AS description,
  w.quantity::float8 AS "jobQuantity", w.due_on::text AS "jobDueOn"`;
const JOB = `
  works_orders w
  JOIN parts p ON p.id = w.part_id
  JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  JOIN specs s ON s.id = v.spec_id`;
const JOB_ORDER = `
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)`;
/**
 * An open job that may need board: not one bought in, nor a kit, which is made from its
 * components, nor one whose order line is bought in whole (back-to-back).
 */
const TAKES_BOARD = `w.status IN ('open', 'in_progress') AND NOT v.bought_in
  AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
  AND NOT ${BOUGHT_WHOLE}`;
/**
 * And is still to have it bought: not run on rack trim, with no roll planned or issued to it
 * (docs/roll-stock.md), nor on an order that has gone.
 */
const BUYS_BOARD = `NOT ${RACK_TRIM} AND NOT ${ROLL_FOR_JOB} AND NOT ${ORDER_SHIPPED}`;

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
export class BoardPurchasing extends Context.Service<BoardPurchasing>()(
  "rl-one/purchasing/BoardPurchasing",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const stock = yield* StockRepo;
      const purchasing = yield* PurchasingRepo;
      const quotingSetup = yield* QuotingSetupRepo;
      const ledger = yield* StockLedger;

      /**
       * What already covers job `w`'s board, in sheets: still to come on its board PO lines, on
       * pallets held for it, and issued to it net of returns. Only boards `bp` that are `which`.
       */
      const coverOf = (which: Statement.Fragment = sql`true`) => {
        const board = sql`bp.kind = 'board' AND ${which}`;
        return {
          ordered: sql`coalesce((
            SELECT sum(greatest(pol.quantity - pol.received_qty, 0))
            FROM purchase_order_lines pol JOIN parts bp ON bp.id = pol.part_id
            WHERE pol.works_order_no = w.wo_no AND pol.job_operation_id IS NULL
              AND pol.status IN ('open', 'part_received') AND ${board}), 0)::float8`,
          held: sql`coalesce((
            SELECT sum(pl.quantity) FROM pallets pl JOIN parts bp ON bp.id = pl.part_id
            WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
              AND pl.not_as_ordered IS NULL AND ${board}), 0)::float8`,
          issued: sql`coalesce((
            SELECT sum(i.quantity) FROM material_issues i JOIN parts bp ON bp.id = i.part_id
            WHERE i.wo_no = w.wo_no AND ${board}), 0)::float8`,
        };
      };
      const coverJson = (which?: Statement.Fragment) => {
        const { ordered, held, issued } = coverOf(which);
        return sql`json_build_object('ordered', ${ordered}, 'held', ${held}, 'issued', ${issued})`;
      };
      // Not the stock sheet a board decision chose: it covers what it was decided for, and the
      // rest is counted without it.
      const notDecided = sql`bp.id IS DISTINCT FROM ${sql.literal(DECIDED_STOCK_PART)}`;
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
        const reference = `Allocated to job ${woNo}`;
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
        `.pipe(readFreeLots);
        let held = 0;
        for (const { id, ...lot } of lots) {
          const quantity = Math.min(want - held, lot.quantity);
          if (quantity <= 0) break;
          if (quantity === lot.quantity) {
            yield* ledger
              .allocate(id, woNo, reference)
              .pipe(Effect.catchTag("NotFound", Effect.die));
          } else {
            // Part of a lot: the rest stays free, and both keep the PO they came in on.
            yield* ledger
              .take({ type: "transfer_out", palletId: id, quantity, reference })
              .pipe(Effect.orDie);
            yield* ledger.receive({
              ...lot,
              type: "transfer_in",
              quantity,
              worksOrderNo: woNo,
              reference,
            });
          }
          held += quantity;
        }
        return held;
      });

      /** Jobs `w` due in the range. */
      const dueIn = (range: DueRange) =>
        sql.and(
          given(
            range.dueFrom && sql`w.due_on >= ${range.dueFrom}::date`,
            range.dueTo && sql`w.due_on <= ${range.dueTo}::date`,
          ),
        );

      /**
       * Proposals for open jobs short of board, or for the given jobs only. A job a board
       * decision put on stock sheets is not short of mill board for its first component, unless
       * those sheets make too few of it: then the rest is; a second component's is still bought. `includeCovered` proposes for
       * the given jobs whatever covers their board, and whatever was decided.
       */
      const build = Effect.fn("BoardPurchasing.build")(function* (
        woNos?: ReadonlyArray<number>,
        range: DueRange = {},
        includeCovered = false,
      ) {
        // The outer's board is mill board to propose: its item names a grade and no stock
        // sheet. A laminated job's sleeve bought for it is proposed either way.
        const outerOnMill = sql`(sm.id IS NOT NULL AND v.stock_board_part_id IS NULL)`;
        const firstOnStock = includeCovered
          ? sql`false`
          : sql`(${sql.literal(DECIDED_STOCK_PART)} IS NOT NULL)`;
        const jobs = yield* sql`
          SELECT ${sql.literal(JOB_COLUMNS)},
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
                 ${coverJson(includeCovered ? undefined : notDecided)} AS cover,
                 ${coverJson(sql`bp.deckle_16ths = ${sql.literal(SECOND_SHEET_DECKLE)}
                   AND bp.chop_16ths = ${sql.literal(SECOND_SHEET_CHOP)} AND ${notDecided}`)}
                   AS cover2
          FROM ${sql.literal(JOB)}
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          -- A laminated item's inner sleeve bought for the job (not cut from a stock sheet).
          LEFT JOIN supplier_materials ism
            ON ism.id = v.inner_supplier_material_id AND coalesce(v.inner_sleeve, false)
               AND v.inner_stock_board_part_id IS NULL
          LEFT JOIN materials im ON im.id = ism.material_id
          ${sql.literal(JOB_ORDER)}
          WHERE ${sql.literal(TAKES_BOARD)} AND (${outerOnMill} OR im.id IS NOT NULL)
            AND ${dueIn(range)}
            -- Jobs named are proposed for even on rack trim or a roll.
            AND ${woNos === undefined ? sql.literal(BUYS_BOARD) : sql`w.wo_no IN ${sql.in(woNos)}`}
          ORDER BY "requiredBy", w.wo_no
        `.pipe(readJobs);
        if (jobs.length === 0) return [];
        const materialIds = [
          ...new Set(
            jobs.flatMap((j) =>
              [j.materialId, j.innerMaterialId].filter((id): id is number => id !== null),
            ),
          ),
        ];

        const selling = yield* boardSuppliers(sql, quotingSetup.get(), materialIds);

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
        `.pipe(readSupplying);

        const boardParts = yield* sql`
          SELECT id, part_no AS "partNo", material_id AS "materialId",
                 deckle_16ths AS "deckle16ths", chop_16ths AS "chop16ths"
          FROM parts
          WHERE kind = 'board' AND NOT is_trim AND material_id IN ${sql.in(materialIds)}
          ORDER BY active DESC, is_stock_board, id
        `.pipe(readBoardParts);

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
        `.pipe(readStock);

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
        `.pipe(readOwnSize);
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
            const { neededSheets, numberUp } = c;
            // On the board it was ordered as, when the job has more than one.
            const setAside = job.setAside.filter((a) => components.length === 1 || sameSheet(a, c));
            const stockDecided =
              c.component === 1 && job.firstOnStock && job.decidedPartNo !== null
                ? {
                    partNo: job.decidedPartNo,
                    sheets: job.decidedSheets ?? 0,
                    blanks: (job.decidedSheets ?? 0) * (job.decidedUp ?? 0),
                  }
                : null;
            const blanks = Math.max(0, c.blanks - (stockDecided?.blanks ?? 0));
            const partition = c.component === 1 ? job.partition : null;
            const covered = c.cover.ordered + c.cover.held + c.cover.issued;
            // Unrounded: an order exactly on a price break must reach it.
            const sheetFt2 = sheetFt2Of(c.deckle16ths, c.chop16ths);
            const sheet = { ...c, width16ths: c.deckle16ths, length16ths: c.chop16ths };
            const terms = selling.sellersOf(sheet);
            const ruleSupplier = selling.byRule(
              {
                ...sheet,
                msf: boardMsf(neededSheets, sheetFt2),
                customerCode: job.customerCode,
              },
              terms,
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
              if (!sameSheet(r, c)) continue;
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
            const part = boardParts.find((p) => sameSheet(p, c));
            const priced = terms.map((t) => ({ terms: t, ...boardQuote(t, sheets, sheetFt2) }));
            const preferred = priced.find((p) => p.terms.supplierCode === firstSupplier);
            const chosen = preferred ?? cheapestInCad(priced) ?? priced[0];
            const stockSheets = stockRows
              .filter((r) => sameBoard(r, c))
              .map(
                (r) =>
                  new BoardStockOption({
                    ...r,
                    sheetW: r.deckle16ths / 16,
                    sheetL: r.chop16ths / 16,
                    onHand: r.onHand - promisedToOthers(promises, r.partId, job.worksOrderNo),
                    unitCost: r4(r.unitCost),
                  }),
              )
              .filter((r) => r.onHand > 0);
            const problem = !hasBlank
              ? c.noSize
              : terms.length === 0
                ? `No active supplier sells ${c.grade}: add a supplier price on Materials.`
                : null;
            const paidLast = chosen && selling.lastPaid(chosen.terms, chosen.pricePerMsf).lastPaid;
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
              ...job,
              ...c,
              orderedSheets: c.cover.ordered,
              heldSheets: c.cover.held,
              issuedSheets: c.cover.issued,
              freeSheets,
              blankW: c.blankWidth16ths / 16,
              blankL: c.blankLength16ths / 16,
              partition,
              sheetDeckle16ths: c.deckle16ths,
              sheetChop16ths: c.chop16ths,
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
                ({ terms, pricePerMsf, value }) =>
                  new BoardSupplierOption({
                    ...terms,
                    preferred: terms.supplierCode === c.preferredSupplierCode,
                    byRule: terms.supplierCode === ruleSupplier,
                    pricePerMsf,
                    value,
                    ...(terms.supplierCode === supplier ? { supplying: true } : {}),
                    ...selling.lastPaid(terms, pricePerMsf),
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

      const proposals = (range?: DueRange) => build(undefined, range);

      /** How many jobs `proposals` lists: the dashboard's "Jobs needing board" and the Board tab. */
      const countToOrder = Effect.fn("BoardPurchasing.countToOrder")(function* () {
        return new Set((yield* build()).map((p) => p.worksOrderNo)).size;
      });

      /** Open jobs on mill board whose spec names no board, so none can be proposed. */
      const withoutBoard = Effect.fn("BoardPurchasing.withoutBoard")(function* (range: DueRange) {
        const { ordered, held, issued } = coverOf();
        return yield* sql`
          SELECT ${sql.literal(JOB_COLUMNS)}
          FROM ${sql.literal(JOB)} ${sql.literal(JOB_ORDER)}
          WHERE ${sql.literal(TAKES_BOARD)}
            AND v.supplier_material_id IS NULL
            AND v.stock_board_part_id IS NULL
            AND ${dueIn(range)}
            -- Board ordered, held or issued by hand: the job has its board.
            AND ${ordered} + ${held} + ${issued} <= 0
            AND ${sql.literal(BUYS_BOARD)}
          ORDER BY w.due_on, w.wo_no
        `.pipe(readNoBoard);
      });

      /**
       * The board part of the proposal's grade and size, added when there is none. Its part
       * number keeps the grade's first 10 characters, as the Stock screen names board; when
       * another board already has that number, the part is named with the whole grade.
       */
      const boardPartOf = Effect.fn("BoardPurchasing.boardPartOf")(function* (
        proposal: BoardProposal,
      ) {
        if (proposal.boardPartId !== null) return proposal.boardPartId;
        const sheet = {
          materialId: proposal.materialId,
          deckle16ths: proposal.sheetDeckle16ths,
          chop16ths: proposal.sheetChop16ths,
        };
        const named = (grade: string) => newBoardPartNo(grade, sheet.deckle16ths, sheet.chop16ths);
        for (const partNo of [named(proposal.grade.slice(0, 10)), named(proposal.grade)]) {
          const [taken] = yield* sql`
            SELECT id, part_no AS "partNo", material_id AS "materialId",
                   deckle_16ths AS "deckle16ths", chop_16ths AS "chop16ths"
            FROM parts WHERE part_no = ${partNo}
          `.pipe(readBoardParts);
          if (taken) {
            if (sameSheet(taken, sheet)) return taken.id;
            continue;
          }
          const part = yield* stock
            .createPart({ ...sheet, kind: "board", isStockBoard: false, partNo })
            .pipe(
              Effect.catchIf(
                (e): e is AlreadyExists => e instanceof AlreadyExists,
                (e) => Effect.die(`Board part ${e.key} was added while ordering`),
              ),
            );
          return part.id;
        }
        return yield* invalid(
          `Board part ${named(proposal.grade)} already exists as another board: add the sheet size on the Stock screen`,
        );
      });

      /** Board PO `poNo`, locked, when its supplier has not been given it yet. */
      const unsentOrder = Effect.fn("BoardPurchasing.unsentOrder")(function* (poNo: number) {
        const [order] = yield* sql`
          SELECT po.po_no AS "poNo", po.supplier_code AS "supplierCode",
                 (${sql.literal(UNSENT_BOARD_PO)}) AS unsent
          FROM purchase_orders po WHERE po.po_no = ${poNo} FOR UPDATE
        `.pipe(readUnsent);
        if (!order) return yield* notFound("PurchaseOrder", poNo);
        if (!order.unsent) {
          return yield* invalidState(
            "PurchaseOrder",
            poNo,
            `PO ${poNo} has been printed, sent or closed since: raise a new PO`,
          );
        }
        return order;
      });

      const raise = Effect.fn("BoardPurchasing.raise")(function* (input: RaiseJobBoardInput) {
        yield* holdNumbers(sql, "purchase");
        const keys = input.lines.map((l) => proposalKey(l.worksOrderNo, l.component ?? 1));
        if (new Set(keys).size !== keys.length) {
          return yield* invalid("A job appears on two lines");
        }
        const woNos = [...new Set(input.lines.map((l) => l.worksOrderNo))];
        // Lock the jobs so two buyers confirming at once cannot order the same board twice.
        yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no IN ${sql.in(woNos)} FOR UPDATE
          `;
        const current = new Map(
          (yield* build(woNos)).map((p) => [proposalKey(p.worksOrderNo, p.component), p]),
        );

        const groups = new Map<
          string,
          {
            readonly tolerancePct: number;
            readonly lines: Array<PurchaseOrderLineToRaise>;
            readonly jobs: Set<number>;
            readonly orders: Set<number | null>;
          }
        >();
        const holds: Array<{ readonly proposal: BoardProposal; readonly sheets: number }> = [];
        for (const line of input.lines) {
          const component = line.component ?? 1;
          const proposal = current.get(proposalKey(line.worksOrderNo, component));
          if (!proposal) {
            return yield* invalidState(
              "WorksOrder",
              line.worksOrderNo,
              component === 2
                ? "The job's second component is no longer short of board: the job is closed, has that board ordered, issued or held, or its item has no second component"
                : component === INNER_SLEEVE_COMPONENT
                  ? "The job's inner sleeve is no longer short of board: the job is closed, has the sleeve's board ordered, issued or held, or its item has no inner sleeve bought for it"
                  : "The job is no longer short of board: it is closed, has its board ordered, issued or held, or takes stock board",
            );
          }
          if (proposal.problem !== null) {
            return yield* invalidState("WorksOrder", line.worksOrderNo, proposal.problem);
          }
          const option = proposal.suppliers.find((s) => s.supplierCode === line.supplierCode);
          if (!option) {
            return yield* invalid(
              `${line.supplierCode} does not sell ${proposal.grade}: choose a supplier with a price for it`,
            );
          }
          // As the Board to order screen fills it in, whoever raises it (order entry types none).
          const pricePerMsf =
            line.pricePerMsf ??
            boardQuote(option, line.quantity, proposal.sheetFt2).pricePerMsf ??
            option.lastPaid?.pricePerMsf;
          const partId = yield* boardPartOf(proposal);
          const group = groups.get(line.supplierCode) ?? {
            tolerancePct: option.tolerancePct,
            lines: [],
            jobs: new Set(),
            orders: new Set(),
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
          group.jobs.add(line.worksOrderNo);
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
          return yield* invalid(`PO ${open.poNo} is with another supplier: raise a new PO`);
        }
        const orders: Array<PurchaseOrder> = [];
        for (const [supplierCode, group] of groups) {
          const [salesOrderNo] = group.orders;
          const boardFor = `Board for ${group.jobs.size === 1 ? "job" : "jobs"} ${[...group.jobs].join(", ")}`;
          const typed = input.notes?.trim() ? [input.notes.trim()] : [];
          if (open?.supplierCode === supplierCode) {
            for (const line of group.lines) {
              yield* purchasing
                .addPurchaseOrderLine(open.poNo, line)
                .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
            }
            const added = [`${boardFor} added.`, ...typed].join("\n");
            // A PO for more than one sales order names none, as one raised for them together.
            yield* sql`
                UPDATE purchase_orders
                SET notes = concat_ws(E'\n', nullif(notes, ''), ${added}::text),
                    sales_order_no = CASE
                      WHEN ${group.orders.size === 1}
                        AND sales_order_no = ${salesOrderNo ?? null}::int THEN sales_order_no END,
                    updated_at = now()
                WHERE po_no = ${open.poNo}
              `;
            orders.push(yield* purchasing.getPurchaseOrder(open.poNo));
            continue;
          }
          const pct = group.tolerancePct;
          const notes = [
            `${boardFor}.`,
            ...(pct > 0 ? [`Quantities are sheets needed; the supplier may ship ±${pct}%.`] : []),
            ...typed,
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
      }, atomic(sql));

      /** The proposals for the given jobs: none for a job that is not short of mill board. */
      const forJobs = (woNos: ReadonlyArray<number>) =>
        woNos.length === 0 ? Effect.succeed([]) : build(woNos);

      /**
       * The proposal for an open job on mill board even when its board is covered (then for 0
       * sheets), for a board decision; null for a job on no mill board.
       */
      const forDecision = Effect.fn("BoardPurchasing.forDecision")(function* (woNo: number) {
        // The decision is the job's: its first component's sheet. A job whose outer is on a
        // stock sheet has none, even when its inner sleeve is bought for it.
        const proposals = yield* build([woNo], {}, true);
        return proposals.find((p) => p.component === 1) ?? null;
      });

      /** The proposals for a job's components a board decision does not choose for: all but the first. */
      const othersFor = Effect.fn("BoardPurchasing.othersFor")(function* (woNo: number) {
        return (yield* build([woNo])).filter((p) => p.component !== 1);
      });

      /** Holds the free sheets of a component's own size its proposal counts for the job. */
      const holdFree = Effect.fn("BoardPurchasing.holdFree")(function* (
        input: Sent["holdFreeBoardForJob"],
      ) {
        const component = input.component ?? 1;
        const [job] = yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no = ${input.woNo} FOR UPDATE
          `;
        if (!job) return yield* notFound("WorksOrder", input.woNo);
        const proposal = (yield* build([input.woNo])).find((p) => p.component === component);
        const sheets = proposal ? yield* holdOwnSize(proposal, proposal.freeSheets) : 0;
        if (sheets <= 0) {
          return yield* invalidState(
            "WorksOrder",
            input.woNo,
            `Job ${input.woNo} has no free sheets of its own size to hold: it has its board, or another job took them`,
          );
        }
        return { sheets };
      }, atomic(sql));

      return {
        proposals,
        countToOrder,
        forJobs,
        forDecision,
        othersFor,
        holdFree,
        withoutBoard,
        raise,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(BoardPurchasing, BoardPurchasing.make).pipe(
    Layer.provide(StockLedger.layer),
    Layer.provide(QuotingSetupRepo.layer.pipe(Layer.provide(QuoteEngines.layer))),
  );
}
