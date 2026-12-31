import {
  boardUse,
  CheckBoard,
  DEFAULT_YIELD_TOLERANCE_PCT,
  JobBoardLayout,
  JobCheckFacts,
  saysNoOverruns,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { PIECES_PER_BOX } from "./pieces.ts";
import {
  BOARD_LAYOUT_JSON,
  BOARD_REQUIRED,
  JOB_BOARD_PART,
  LEFTOVERS_FROM,
  MADE_QTY,
  NEEDS_BOARD,
} from "./rows.ts";

const IssuedBoard = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  width16ths: Schema.NullOr(Schema.Int),
  length16ths: Schema.NullOr(Schema.Int),
  materialId: Schema.NullOr(Schema.Int),
  sheets: Schema.Number,
});

const FactsRow = Schema.Struct({
  woNo: Schema.Int,
  tolerancePct: Schema.NullOr(Schema.Number),
  jobQty: Schema.Number,
  orderQty: Schema.NullOr(Schema.Number),
  exactQty: Schema.Boolean,
  instructions: Schema.String,
  sample: Schema.Boolean,
  newItem: Schema.Boolean,
  photoOnFile: Schema.Boolean,
  needsBoard: Schema.Boolean,
  plannedBoardPartId: Schema.NullOr(Schema.Int),
  plannedBoardPartNo: Schema.NullOr(Schema.String),
  millGrade: Schema.NullOr(Schema.String),
  millMaterialId: Schema.NullOr(Schema.Int),
  plannedSheets: Schema.NullOr(Schema.Number),
  layout: Schema.NullOr(JobBoardLayout),
  piecesPerBox: Schema.Number,
  madeQty: Schema.Number,
  scrapQty: Schema.Number,
  bookedToStockQty: Schema.Number,
  palletsBooked: Schema.Int,
  lastStepDone: Schema.Boolean,
  palletQty: Schema.Int,
  bundleQty: Schema.Int,
  lastOffInitials: Schema.String,
  lastStepUnbooked: Schema.Boolean,
  boards: Schema.Array(IssuedBoard),
});
const decodeFacts = Schema.decodeUnknownEffect(Schema.Array(FactsRow));
const decodeQuoting = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);

/** A board part as the checks need it: its sheet and grade. */
export interface BoardPartFacts {
  readonly id: number;
  readonly width16ths: number | null;
  readonly length16ths: number | null;
  readonly materialId: number | null;
}

/** What a job's own board is: its stock sheet, or the mill grade bought for it. */
export interface OwnBoard {
  readonly partId: number | null;
  readonly materialId: number | null;
}

/** The part is the job's own board (`issueMaterial` issues anything else as a substitute). */
export const isOwnBoard = (own: OwnBoard, part: Pick<BoardPartFacts, "id" | "materialId">) =>
  part.id === own.partId || (own.materialId !== null && part.materialId === own.materialId);

/**
 * Blanks the job gets out of a sheet of `part`: its own board's number up, else what the
 * part's size gives (`boardUse`); null when that can't be worked out.
 */
export const numberUpOf = (
  facts: Pick<JobCheckFacts, "layout" | "plannedSheets" | "plannedNumberUp">,
  own: boolean,
  part: Pick<BoardPartFacts, "width16ths" | "length16ths">,
): number | null => {
  if (own) return facts.plannedNumberUp;
  if (facts.layout === null) return null;
  return boardUse(
    facts.layout,
    facts.plannedSheets ?? 0,
    { width16ths: part.width16ths, length16ths: part.length16ths },
    false,
  ).up;
};

/**
 * What job `woNo`'s close-out checks read (domain `JobCheckFacts`), and its own board. Joins the
 * caller's transaction. Undefined when there is no such job.
 */
export const readJobCheckFacts = (sql: SqlClient.SqlClient, woNo: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      SELECT w.wo_no AS "woNo",
        (SELECT cs.yield_tolerance_pct FROM company_settings cs WHERE cs.id)::float8
          AS "tolerancePct",
        w.quantity::float8 AS "jobQty",
        (CASE WHEN w.spec_sample_id IS NULL THEN l.quantity END)::float8 AS "orderQty",
        coalesce(l.exact_qty, false) AS "exactQty",
        concat_ws(E'\\n', w.special_requirements, w.job_notes) AS instructions,
        w.spec_sample_id IS NOT NULL AS sample,
        (v.spec_id IS NOT NULL AND NOT EXISTS (
           SELECT 1 FROM works_orders ow
           JOIN parts op ON op.id = ow.part_id
           JOIN LATERAL job_design(op.spec_version_id, ow.kept_design) ov ON true
           WHERE ov.spec_id = v.spec_id AND ow.wo_no <> w.wo_no AND ow.status <> 'cancelled'
             AND ow.created_at < w.created_at)) AS "newItem",
        EXISTS (SELECT 1 FROM attachments a
                WHERE a.wo_no = w.wo_no AND a.content_type LIKE 'image/%') AS "photoOnFile",
        coalesce(${sql.literal(NEEDS_BOARD)}, false) AS "needsBoard",
        ${sql.literal(JOB_BOARD_PART)} AS "plannedBoardPartId",
        (SELECT bp.part_no FROM parts bp WHERE bp.id = ${sql.literal(JOB_BOARD_PART)})
          AS "plannedBoardPartNo",
        (SELECT m.grade FROM supplier_materials msm JOIN materials m ON m.id = msm.material_id
         WHERE msm.id = v.supplier_material_id) AS "millGrade",
        (SELECT msm.material_id FROM supplier_materials msm
         WHERE msm.id = v.supplier_material_id) AS "millMaterialId",
        ${sql.literal(BOARD_REQUIRED)}::float8 AS "plannedSheets",
        ${sql.literal(BOARD_LAYOUT_JSON)} AS layout,
        coalesce(${sql.literal(PIECES_PER_BOX)}, 1)::float8 AS "piecesPerBox",
        ${sql.literal(MADE_QTY)} AS "madeQty",
        coalesce((SELECT sum(o.scrapped_qty) FROM job_operations o WHERE o.wo_no = w.wo_no), 0)
          ::float8 AS "scrapQty",
        coalesce((SELECT sum(r.quantity) FROM job_receipts r WHERE r.wo_no = w.wo_no), 0)::float8
          AS "bookedToStockQty",
        (SELECT count(*) FROM pallets pl JOIN job_receipts r ON r.id = pl.source_job_receipt_id
         WHERE r.wo_no = w.wo_no
           AND NOT EXISTS (SELECT 1 FROM job_receipts rr WHERE rr.reversal_of = r.id))::int
          AS "palletsBooked",
        (w.status = 'complete' OR coalesce((
           SELECT o.completed_at IS NOT NULL FROM job_operations o WHERE o.wo_no = w.wo_no
           ORDER BY o.seq DESC LIMIT 1), false)) AS "lastStepDone",
        coalesce(v.pallet_qty, 0) AS "palletQty",
        (CASE WHEN coalesce(v.bundled, false) THEN coalesce(v.bundle_qty, 0) ELSE 0 END)
          AS "bundleQty",
        coalesce(
          (SELECT r.last_off_initials FROM job_receipts r
           WHERE r.wo_no = w.wo_no AND r.last_off_initials <> '' ORDER BY r.id DESC LIMIT 1),
          (SELECT c.last_off_initials FROM job_close_outs c
           WHERE c.wo_no = w.wo_no AND c.last_off_initials <> '' ORDER BY c.id DESC LIMIT 1),
          '') AS "lastOffInitials",
        coalesce((
          SELECT NOT EXISTS (SELECT 1 FROM production_bookings b WHERE b.job_operation_id = o.id)
          FROM job_operations o WHERE o.wo_no = w.wo_no ORDER BY o.seq DESC LIMIT 1), false)
          AS "lastStepUnbooked",
        coalesce((
          SELECT json_agg(json_build_object(
                   'partId', ip.id, 'partNo', ip.part_no,
                   'width16ths', nullif(ip.deckle_16ths, 0),
                   'length16ths', nullif(ip.chop_16ths, 0),
                   'materialId', ip.material_id, 'sheets', t.sheets) ORDER BY ip.part_no)
          FROM (
            -- Leftovers moved to trim are no longer with the job (a move saved before trim kept
            -- its board: as many sheets as it made, off the job's board of the grade).
            SELECT m.part_id, sum(m.sheets)::float8 AS sheets
            FROM (
              SELECT i.part_id, i.quantity AS sheets FROM material_issues i
              WHERE i.wo_no = w.wo_no
              UNION ALL
              SELECT coalesce(tm.from_part_id,
                              ${sql.literal(LEFTOVERS_FROM("w.wo_no", "tp.material_id"))}),
                     -(CASE WHEN tm.from_part_id IS NULL AND tm.from_quantity = 0
                            THEN tm.quantity ELSE tm.from_quantity END)
              FROM trim_moves tm JOIN parts tp ON tp.id = tm.part_id
              WHERE tm.source = 'job' AND tm.from_wo_no = w.wo_no
            ) m GROUP BY m.part_id
          ) t
          JOIN parts ip ON ip.id = t.part_id
          WHERE ip.kind = 'board' AND t.sheets > 0), '[]'::json) AS boards
      FROM works_orders w
      JOIN parts p ON p.id = w.part_id
      LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
      LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
      WHERE w.wo_no = ${woNo}
    `.pipe(Effect.flatMap(decodeFacts));
    if (!row) return undefined;
    const [quoting] = yield* sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
      Effect.flatMap(decodeQuoting),
    );
    const overUnderPct = row.exactQty ? 0 : quotingSettings(quoting?.value ?? {}).overUnderPct;
    const own: OwnBoard = { partId: row.plannedBoardPartId, materialId: row.millMaterialId };
    const plannedNumberUp = row.layout?.numberUp ?? 1;
    const base = {
      layout: row.layout,
      plannedSheets: row.plannedSheets,
      plannedNumberUp,
    };
    const facts = new JobCheckFacts({
      woNo: row.woNo,
      tolerancePct: row.tolerancePct ?? DEFAULT_YIELD_TOLERANCE_PCT,
      jobQty: row.jobQty,
      orderQty: row.orderQty,
      overUnderPct,
      noOverruns: row.exactQty || saysNoOverruns(row.instructions),
      sample: row.sample,
      newItem: row.newItem,
      photoOnFile: row.photoOnFile,
      needsBoard: row.needsBoard,
      plannedBoardPartId: row.plannedBoardPartId,
      plannedMaterialId: row.millMaterialId,
      plannedBoardText:
        row.plannedBoardPartNo ??
        (row.millGrade === null ? null : `${row.millGrade}, bought for the job`),
      plannedSheets: row.plannedSheets,
      plannedNumberUp,
      layout: row.layout,
      piecesPerBox: row.piecesPerBox,
      boards: row.boards.map((b) => {
        const isOwn = isOwnBoard(own, { id: b.partId, materialId: b.materialId });
        return new CheckBoard({
          partId: b.partId,
          partNo: b.partNo,
          width16ths: b.width16ths,
          length16ths: b.length16ths,
          own: isOwn,
          sheets: b.sheets,
          numberUp: numberUpOf(base, isOwn, b),
        });
      }),
      madeQty: row.madeQty,
      scrapQty: row.scrapQty,
      bookedToStockQty: row.bookedToStockQty,
      palletsBooked: row.palletsBooked,
      lastStepDone: row.lastStepDone,
      palletQty: row.palletQty,
      bundleQty: row.bundleQty,
      lastOffInitials: row.lastOffInitials,
      lastStepUnbooked: row.lastStepUnbooked,
    });
    return { facts, own };
  });
