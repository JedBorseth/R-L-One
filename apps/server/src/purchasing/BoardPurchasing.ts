import {
  AlreadyExists,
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
  InvalidState,
  type IsoDate,
  ItemNo,
  isShortBeyondTolerance,
  JobWithoutBoard,
  type NewPurchaseOrderLine,
  type NotFound,
  type PurchaseOrder,
  RECEIPT_TOLERANCE_PCT,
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
import { PIECES_PER_BOX } from "../production/pieces.ts";
import { DECIDED_STOCK_PART } from "../queues/boardSql.ts";
import { newBoardPartNo, StockRepo } from "../stock/StockRepo.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

/** Jobs due in a range: either end may be left open. */
export interface DueRange {
  readonly dueFrom?: IsoDate;
  readonly dueTo?: IsoDate;
}

export interface RaiseJobBoardInput {
  readonly lines: ReadonlyArray<ConfirmedBoardLine>;
  readonly notes?: string;
}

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
  materialId: Schema.Int,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  preferredSupplierCode: Schema.String,
  blankWidth16ths: Schema.Int,
  blankLength16ths: Schema.Int,
  numberOutDeckle: Schema.Int,
  numberOutChop: Schema.Int,
  piecesPerBox: Schema.Int,
  trimDeckle16ths: Schema.Int,
  trimChop16ths: Schema.Int,
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  dieCut: Schema.Boolean,
  orderedSheets: Schema.Number,
  heldSheets: Schema.Number,
  issuedSheets: Schema.Number,
});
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
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  bands: Schema.Array(BoardPriceBandRow),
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
});
const decodeJobs = Schema.decodeUnknownEffect(Schema.Array(JobRow));
const decodeNoBoard = Schema.decodeUnknownEffect(Schema.Array(NoBoardRow));
const decodeSuppliers = Schema.decodeUnknownEffect(Schema.Array(SupplierRow));
const decodeBoardParts = Schema.decodeUnknownEffect(Schema.Array(BoardPartRow));
const decodeStock = Schema.decodeUnknownEffect(Schema.Array(StockRow));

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
 * ordered until the buyer confirms.
 */
export class BoardPurchasing extends Context.Service<
  BoardPurchasing,
  {
    readonly proposals: (range?: DueRange) => Effect.Effect<ReadonlyArray<BoardProposal>>;
    /** The proposals for the given jobs: none for a job that is not short of mill board. */
    readonly forJobs: (woNos: ReadonlyArray<number>) => Effect.Effect<ReadonlyArray<BoardProposal>>;
    /**
     * The proposal for an open job on mill board even when its board is covered (then for 0
     * sheets), for a board decision; null for a job on no mill board.
     */
    readonly forDecision: (woNo: number) => Effect.Effect<BoardProposal | null>;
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

      // What already covers a job `w`'s board, in sheets of whatever size: still to come on its
      // board PO lines, on pallets held for it, and issued to it net of returns.
      const coverColumns = sql`
        coalesce((SELECT sum(greatest(pol.quantity - pol.received_qty, 0))
                  FROM purchase_order_lines pol JOIN parts bp ON bp.id = pol.part_id
                  WHERE pol.works_order_no = w.wo_no AND pol.job_operation_id IS NULL
                    AND pol.status IN ('open', 'part_received') AND bp.kind = 'board'), 0)::float8
          AS "orderedSheets",
        coalesce((SELECT sum(pl.quantity) FROM pallets pl JOIN parts bp ON bp.id = pl.part_id
                  WHERE pl.works_order_no = w.wo_no AND pl.quantity > 0
                    AND bp.kind = 'board'), 0)::float8 AS "heldSheets",
        coalesce((SELECT sum(i.quantity) FROM material_issues i JOIN parts bp ON bp.id = i.part_id
                  WHERE i.wo_no = w.wo_no AND bp.kind = 'board'), 0)::float8 AS "issuedSheets"
      `;
      // A job whose order line is bought in whole (back-to-back) needs no board.
      const notBoughtWhole = sql`
        NOT EXISTS (
          SELECT 1 FROM purchase_order_lines pol
          WHERE pol.status <> 'cancelled' AND w.sales_order_line_id IS NOT NULL
            AND pol.sales_order_line_id = w.sales_order_line_id)
      `;

      /** Jobs `w` due in the range. */
      const dueIn = (range: DueRange | undefined) => [
        ...(range?.dueFrom ? [sql`w.due_on >= ${range.dueFrom}::date`] : []),
        ...(range?.dueTo ? [sql`w.due_on <= ${range.dueTo}::date`] : []),
      ];
      const andDueIn = (range: DueRange | undefined) =>
        dueIn(range).length === 0 ? sql`` : sql`AND ${sql.and(dueIn(range))}`;

      /**
       * Proposals for open jobs short of board, or for the given jobs only. A job a board
       * decision put on stock sheets is not short of mill board. `includeCovered` proposes for
       * the given jobs whatever covers their board, and whatever was decided.
       */
      const build = Effect.fn("BoardPurchasing.build")(function* (
        woNos?: ReadonlyArray<number>,
        range?: DueRange,
        includeCovered = false,
      ) {
        const jobs = yield* sql`
          SELECT w.wo_no AS "worksOrderNo", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 c.code AS "customerCode", c.name AS "customerName",
                 s.item_no AS "specNo", v.version_no AS "versionNo", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description)
                   AS description,
                 w.quantity::float8 AS "jobQuantity", w.due_on::text AS "jobDueOn",
                 coalesce(w.board_required_on,
                          (SELECT min(o.planned_on) FROM job_operations o
                           WHERE o.wo_no = w.wo_no AND o.completed_at IS NULL),
                          w.due_on)::text AS "requiredBy",
                 m.id AS "materialId", m.grade, m.flute_code AS "fluteCode",
                 sm.supplier_code AS "preferredSupplierCode",
                 v.blank_width_16ths AS "blankWidth16ths",
                 v.blank_length_16ths AS "blankLength16ths",
                 v.number_out_deckle AS "numberOutDeckle", v.number_out_chop AS "numberOutChop",
                 ${sql.literal(PIECES_PER_BOX)}::int AS "piecesPerBox",
                 v.trim_deckle_16ths AS "trimDeckle16ths", v.trim_chop_16ths AS "trimChop16ths",
                 v.sheet_deckle_16ths AS "sheetDeckle16ths", v.sheet_chop_16ths AS "sheetChop16ths",
                 v.die_cut AS "dieCut", ${coverColumns}
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN specs s ON s.id = v.spec_id
          JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          JOIN materials m ON m.id = sm.material_id
          LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          WHERE w.status IN ('open', 'in_progress')
            AND NOT v.bought_in
            AND v.stock_board_part_id IS NULL
            -- A kit job is made from its components and needs no board.
            AND NOT EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no)
            ${woNos === undefined ? sql`` : sql`AND w.wo_no IN ${sql.in(woNos)}`}
            ${andDueIn(range)}
            AND ${notBoughtWhole}
            ${includeCovered ? sql`` : sql`AND ${sql.literal(DECIDED_STOCK_PART)} IS NULL`}
          ORDER BY "requiredBy", w.wo_no
        `.pipe(Effect.flatMap(decodeJobs), Effect.orDie);
        if (jobs.length === 0) return [];
        const materialIds = [...new Set(jobs.map((j) => j.materialId))];

        const suppliers = yield* sql`
          SELECT sm.material_id AS "materialId", su.code AS "supplierCode",
                 su.name AS "supplierName", sm.supplier_ref AS "supplierRef",
                 sm.currency_code AS "currencyCode", su.board_min_msf::float8 AS "minMsf",
                 su.board_small_order_premium::float8 AS "smallOrderPremium",
                 su.board_tolerance_pct::float8 AS "tolerancePct",
                 coalesce((SELECT json_agg(json_build_object(
                             'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                             'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
                           FROM supplier_material_price_bands b
                           WHERE b.supplier_material_id = sm.id), '[]'::json) AS bands
          FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
          WHERE sm.material_id IN ${sql.in(materialIds)} AND sm.active AND NOT su.inactive
          ORDER BY su.name
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);

        const boardParts = yield* sql`
          SELECT id, part_no AS "partNo", material_id AS "materialId",
                 deckle_16ths AS "deckle16ths", chop_16ths AS "chop16ths"
          FROM parts
          WHERE kind = 'board' AND material_id IN ${sql.in(materialIds)}
          ORDER BY active DESC, is_stock_board, id
        `.pipe(Effect.flatMap(decodeBoardParts), Effect.orDie);

        // Stock sheets with free stock; matched to each job's grade below.
        const stockRows = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", m.id AS "materialId", m.grade,
                 m.flute_code AS "fluteCode", p.deckle_16ths AS "deckle16ths",
                 p.chop_16ths AS "chop16ths", f.free::float8 AS "onHand",
                 (CASE WHEN f.free > 0 AND f.cost > 0 THEN f.cost / f.free
                       ELSE p.sheet_cost END)::float8 AS "unitCost"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS free,
                   coalesce(sum(pl.quantity * pl.unit_cost), 0) AS cost
            FROM pallets pl
            WHERE pl.part_id = p.id AND pl.quantity > 0 AND pl.works_order_no IS NULL
          ) f
          WHERE p.kind = 'board' AND p.is_stock_board AND p.active AND f.free > 0
          ORDER BY p.part_no
        `.pipe(Effect.flatMap(decodeStock), Effect.orDie);

        return jobs.flatMap((job) => {
          const numberUp = Math.max(1, job.numberOutDeckle * job.numberOutChop);
          // Blanks the boxes take (two a box for a two-piece box) over the number up, no overs.
          const blanks = job.jobQuantity * Math.max(1, job.piecesPerBox);
          const neededSheets = Math.ceil(blanks / numberUp);
          const covered = job.orderedSheets + job.heldSheets + job.issuedSheets;
          const tolerancePct =
            suppliers.find(
              (s) =>
                s.materialId === job.materialId && s.supplierCode === job.preferredSupplierCode,
            )?.tolerancePct ?? RECEIPT_TOLERANCE_PCT;
          if (
            !includeCovered &&
            covered > 0 &&
            !isShortBeyondTolerance(neededSheets, covered, tolerancePct)
          ) {
            return [];
          }
          const sheets = Math.max(Math.ceil(neededSheets - covered - 1e-6), 0);
          if (sheets <= 0 && !includeCovered) return [];
          // Hints about stock sheets cover what is still short, not the whole job.
          const shortQuantity = Math.min(blanks, sheets * numberUp);
          const hasBlank = job.blankWidth16ths > 0 && job.blankLength16ths > 0;
          // The sheet ordered for the job (carried from the quote), else the blank times the
          // number out plus trim, as the job sheet works it out.
          const ordered = job.sheetDeckle16ths > 0 && job.sheetChop16ths > 0;
          const deckle = ordered
            ? job.sheetDeckle16ths
            : hasBlank
              ? job.blankWidth16ths * job.numberOutDeckle + job.trimDeckle16ths
              : 0;
          const chop = ordered
            ? job.sheetChop16ths
            : hasBlank
              ? job.blankLength16ths * job.numberOutChop + job.trimChop16ths
              : 0;
          const sheetFt2 = sheetFt2Of(deckle, chop);
          const part = boardParts.find(
            (p) =>
              p.materialId === job.materialId && p.deckle16ths === deckle && p.chop16ths === chop,
          );
          const terms = suppliers.filter((s) => s.materialId === job.materialId);
          const priced = terms.map((t) => ({ terms: t, ...boardQuote(t, sheets, sheetFt2) }));
          const preferred = priced.find((p) => p.terms.supplierCode === job.preferredSupplierCode);
          const cheapest = priced
            .filter((p) => p.value !== null)
            .sort((a, b) => a.value! - b.value!)[0];
          const chosen = preferred ?? cheapest ?? priced[0];
          const stockSheets = stockRows
            .filter((r) => sameBoard(r, job))
            .map(
              (r) =>
                new BoardStockOption({
                  partId: r.partId,
                  partNo: r.partNo,
                  sheetW: r.deckle16ths / 16,
                  sheetL: r.chop16ths / 16,
                  onHand: r.onHand,
                  unitCost: r4(r.unitCost),
                }),
            );
          const problem = !hasBlank
            ? `Item ${job.specNo} has no blank size: set it on the item to work out the sheet.`
            : terms.length === 0
              ? `No active supplier sells ${job.grade}: add a supplier price on Materials.`
              : null;
          const hints =
            problem === null
              ? boardOrderHints({
                  sheets,
                  sheetFt2,
                  jobQuantity: shortQuantity,
                  blankW: job.blankWidth16ths / 16,
                  blankL: job.blankLength16ths / 16,
                  rotate: job.dieCut,
                  supplier: chosen?.terms,
                  suppliers: terms,
                  stockSheets,
                })
              : [];
          return new BoardProposal({
            neededSheets,
            orderedSheets: job.orderedSheets,
            heldSheets: job.heldSheets,
            issuedSheets: job.issuedSheets,
            worksOrderNo: job.worksOrderNo,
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
            materialId: job.materialId,
            grade: job.grade,
            fluteCode: job.fluteCode,
            blankW: job.blankWidth16ths / 16,
            blankL: job.blankLength16ths / 16,
            rotate: job.dieCut,
            numberUp,
            sheetDeckle16ths: deckle,
            sheetChop16ths: chop,
            sheetFt2: r4(sheetFt2),
            boardPartId: part?.id ?? null,
            boardPartNo: part?.partNo ?? null,
            sheets,
            msf: r3(boardMsf(sheets, sheetFt2)),
            supplierCode: chosen?.terms.supplierCode ?? null,
            pricePerMsf: chosen?.pricePerMsf ?? null,
            value: chosen?.value ?? null,
            suppliers: priced.map(
              (p) =>
                new BoardSupplierOption({
                  supplierCode: p.terms.supplierCode,
                  supplierName: p.terms.supplierName,
                  preferred: p.terms.supplierCode === job.preferredSupplierCode,
                  supplierRef: p.terms.supplierRef,
                  currencyCode: p.terms.currencyCode,
                  bands: p.terms.bands,
                  minMsf: p.terms.minMsf,
                  smallOrderPremium: p.terms.smallOrderPremium,
                  tolerancePct: p.terms.tolerancePct,
                  pricePerMsf: p.pricePerMsf,
                  value: p.value,
                }),
            ),
            stockSheets,
            hints: hints.map((h) => new BoardProposalHint(h)),
            problem,
          });
        });
      });

      const proposals = Effect.fn("BoardPurchasing.proposals")(function* (range?: DueRange) {
        return yield* build(undefined, range);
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
          JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines l ON l.id = w.sales_order_line_id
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

      const raise = Effect.fn("BoardPurchasing.raise")(
        function* (input: RaiseJobBoardInput) {
          const woNos = input.lines.map((l) => l.worksOrderNo);
          if (new Set(woNos).size !== woNos.length) {
            return yield* new ValidationFailed({ message: "A job appears on two lines" });
          }
          // Lock the jobs so two buyers confirming at once cannot order the same board twice.
          yield* sql`
            SELECT wo_no FROM works_orders WHERE wo_no IN ${sql.in(woNos)} FOR UPDATE
          `.pipe(Effect.orDie);
          const current = new Map((yield* build(woNos)).map((p) => [p.worksOrderNo, p]));

          const groups = new Map<
            string,
            { lines: Array<NewPurchaseOrderLine>; jobs: Array<number>; orders: Set<number | null> }
          >();
          const tolerance = new Map<string, number>();
          for (const line of input.lines) {
            const proposal = current.get(line.worksOrderNo);
            if (!proposal) {
              return yield* new InvalidState({
                entity: "WorksOrder",
                key: String(line.worksOrderNo),
                message:
                  "The job is no longer short of board: it is closed, has its board ordered, issued or held, or takes stock board",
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
            const pricePerMsf =
              line.pricePerMsf ?? boardQuote(option, line.quantity, proposal.sheetFt2).pricePerMsf;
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
            });
            group.jobs.push(line.worksOrderNo);
            group.orders.add(proposal.salesOrderNo);
            groups.set(line.supplierCode, group);
          }

          const orders: Array<PurchaseOrder> = [];
          for (const [supplierCode, group] of groups) {
            const [salesOrderNo] = group.orders;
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
        const [proposal] = yield* build([woNo], undefined, true);
        return proposal ?? null;
      });

      return BoardPurchasing.of({ proposals, forJobs, forDecision, withoutBoard, raise });
    }),
  );
}
