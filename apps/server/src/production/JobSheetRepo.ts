import {
  BoardCombination,
  blanksOnSheet,
  boardMsf,
  type DocketType,
  innerNumberOut,
  innerSleeveOf,
  JobSheet,
  NotFound,
  orderSheetOf,
  orderSheetsNeeded,
  partitionsOnSheet,
  pressSheetsPerOrderSheet,
  SpecPartition,
  sheetFt2Of,
  styleNameFor,
} from "@rl-one/domain";
import { isHandWork } from "@rl-one/domain/literals";
import { floorNotes, parseStockGrade, shopFloorNotes } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { ITEM_GAPS } from "../specs/itemGaps.ts";
import { HELD_PALLETS, HELD_QTY, PURCHASE_LINES } from "./kitRows.ts";
import { isSundryLine } from "./outworkSql.ts";
import { PIECES_PER_BOX, PIECES2_PER_BOX, secondSheetOf } from "./pieces.ts";
import {
  BOARD_OVERAGE_PCT,
  DECIDED_REST_SHEETS,
  ESTIMATED_HOURS,
  JOB_RUSH,
  JOB_SAMPLE_JSON,
  JOB_SAMPLE_NOTES,
  OUTSIDE_WORK,
  PALLET_COLUMNS,
} from "./rows.ts";

/**
 * MSF of `sheets` sheets of `sheetFt2` ft², to three places, as Board to order rounds it, so
 * the job sheet shows what a board PO for the same sheets would order.
 */
const msfOf = (sheets: number, sheetFt2: number) =>
  Math.round(boardMsf(sheets, sheetFt2) * 1000) / 1000;

/**
 * The job sheet (production docket) of a works order: the job with its order line, customer
 * addresses, spec design, board and the board it needs, the board ordered for it, and the
 * route with planned dates. Read-only; `markJobSheetPrinted` records the print.
 */

/** Solid board, quoted by its thickness ("40pt Chipboard"): it has no flute. */
const isChipboard = (grade: string) => /\bchip(?:\s?board)?\b|\b\d+\s?pt\b/i.test(grade);

/** A board's flute; none for solid board, whose thickness the old system files as one ("40"). */
const fluteOf = (board: { readonly grade: string; readonly fluteCode: string | null }) =>
  isChipboard(board.grade) ? null : board.fluteCode;

const decodeJobSheet = Schema.decodeUnknownEffect(JobSheet);

/** What decides the docket layout. */
export interface DocketFacts {
  /** Style, spec and part descriptions. */
  readonly texts: ReadonlyArray<string>;
  readonly dieCut: boolean;
  /** The spec laminates an inner sleeve to the outer. */
  readonly innerSleeve?: boolean;
  readonly twoDimensional: boolean;
  readonly depth16ths: number;
  /** One entry per route operation: its machine's capabilities. */
  readonly operationCapabilities: ReadonlyArray<ReadonlyArray<string>>;
  /** Machine and operation descriptions on the route. */
  readonly operationTexts: ReadonlyArray<string>;
}

/**
 * The docket a job prints on, in this order: a laminated box (the spec has an inner sleeve), a partition (the style or description says
 * partition, or divider without pad or sheet: a "divider pad" is a pad), a laminated job (a laminating step, or laminated in the
 * description), a labour job (every operation is hand work), a pad or die cut (die cut,
 * a two-dimensional style, or no depth), and otherwise a box.
 */
export const docketTypeOf = (facts: DocketFacts): DocketType => {
  const words = facts.texts.join(" ").toLowerCase();
  const route = facts.operationTexts.join(" ").toLowerCase();
  if (facts.innerSleeve) return "laminated";
  if (/partition/.test(words) || (/divider/.test(words) && !/\b(pads?|sheets?)\b/.test(words))) {
    return "partition";
  }
  if (/lamin/.test(words) || /lamin/.test(route)) return "laminated";
  if (facts.operationCapabilities.length > 0 && facts.operationCapabilities.every(isHandWork)) {
    return "labour";
  }
  if (facts.dieCut || facts.twoDimensional || facts.depth16ths === 0) return "pad_die_cut";
  return "box";
};

const Facts = Schema.Struct({
  styleDescription: Schema.String,
  description: Schema.String,
  partDescription: Schema.String,
  dieCut: Schema.Boolean,
  twoDimensional: Schema.Boolean,
  depth16ths: Schema.Int,
  blankWidth16ths: Schema.Int,
  blankLength16ths: Schema.Int,
  trimDeckle16ths: Schema.Int,
  trimChop16ths: Schema.Int,
  numberOutDeckle: Schema.Int,
  numberOutChop: Schema.Int,
  piecesPerBox: Schema.Int,
  blank2Width16ths: Schema.Int,
  blank2Length16ths: Schema.Int,
  numberOutDeckle2: Schema.Int,
  numberOutChop2: Schema.Int,
  pieces2PerBox: Schema.Int,
  sheet2Deckle16ths: Schema.Int,
  sheet2Chop16ths: Schema.Int,
  partition: Schema.NullOr(SpecPartition),
  sheetDeckle16ths: Schema.Int,
  sheetChop16ths: Schema.Int,
  orderAcross: Schema.Int,
  orderAlong: Schema.Int,
  orderTrimWidth16ths: Schema.Int,
  orderTrimLength16ths: Schema.Int,
  quantity: Schema.Number,
  innerSleeve: Schema.Boolean,
  millScores16ths: Schema.Array(Schema.Int),
  crossScores16ths: Schema.Array(Schema.Int),
  innerBlankWidth16ths: Schema.Int,
  innerBlankLength16ths: Schema.Int,
  innerCrossScores16ths: Schema.Array(Schema.Int),
  innerPieces: Schema.Int,
});
const decodeFacts = Schema.decodeUnknownEffect(Facts);

const BoardRow = Schema.Struct({
  source: Schema.Literals(["stock", "mill"]),
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  partNo: Schema.NullOr(Schema.String),
  supplierCode: Schema.NullOr(Schema.String),
  supplierName: Schema.NullOr(Schema.String),
  deckle16ths: Schema.NullOr(Schema.Int),
  chop16ths: Schema.NullOr(Schema.Int),
  boardCombination: Schema.NullOr(BoardCombination),
});
const decodeBoard = Schema.decodeUnknownEffect(Schema.Array(BoardRow));

/** A board decision that put the job on stock sheets (decided or processed), the latest. */
const StockDecisionRow = Schema.Struct({
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  partNo: Schema.String,
  deckle16ths: Schema.Int,
  chop16ths: Schema.Int,
  sheets: Schema.Int,
  numberUp: Schema.NullOr(Schema.Int),
  /** The item's own sheets still needed when those make too few. */
  rest: Schema.Int,
  boardCombination: Schema.NullOr(BoardCombination),
});
const decodeStockDecision = Schema.decodeUnknownEffect(Schema.Array(StockDecisionRow));

const OperationFacts = Schema.Struct({
  capabilities: Schema.Array(Schema.String),
  machineDescription: Schema.String,
  operationDescription: Schema.String,
});
const decodeOperationFacts = Schema.decodeUnknownEffect(Schema.Array(OperationFacts));

/** `<alias>` address columns (`key` is null when the join found no row) as a printed address, or null when there is no row. */
const addressJson = (alias: string, key: string, name: string) => `
  CASE WHEN ${alias}.${key} IS NULL THEN NULL ELSE json_build_object(
    'name', ${name}, 'lines', ${alias}.address_lines, 'city', ${alias}.city,
    'region', ${alias}.region, 'postcode', ${alias}.postcode, 'country', ${alias}.country,
    'phone', ${alias}.phone) END`;

/** The components of kit job `w` (domain `JobSheetKitComponent`), in the kit's order. */
const KIT_COMPONENTS = `coalesce((
  SELECT json_agg(json_build_object(
           'partNo', kp.part_no,
           'description', coalesce(nullif(kp.description, ''), kv.description, ''),
           'qtyPerKit', k.qty_per_kit::float8,
           'requiredQty', (w.quantity * k.qty_per_kit)::float8,
           'boughtIn', k.bought_in,
           'woNos', ARRAY(SELECT cw.wo_no FROM works_orders cw
                          WHERE cw.kit_wo_no = w.wo_no AND cw.part_id = k.part_id
                            AND cw.status <> 'cancelled' ORDER BY cw.wo_no),
           'poNos', ARRAY(SELECT DISTINCT pol.po_no FROM ${PURCHASE_LINES} ORDER BY pol.po_no),
           'onHandQty', ${HELD_QTY},
           'locations', ARRAY(SELECT DISTINCT pl.location_code FROM ${HELD_PALLETS}
                                AND pl.location_code IS NOT NULL ORDER BY pl.location_code))
         ORDER BY k.seq)
  FROM kit_job_components k
  JOIN parts kp ON kp.id = k.part_id
  LEFT JOIN spec_versions kv ON kv.id = kp.spec_version_id
  WHERE k.kit_wo_no = w.wo_no), '[]'::json)`;

/** The kit job component job `w` is made for. */
const KIT_OF = `(
  SELECT json_build_object(
           'woNo', kw.wo_no, 'partNo', kp.part_no,
           'description', coalesce(nullif(kp.description, ''), kv.description, ''),
           'quantity', kw.quantity::float8, 'dueOn', kw.due_on::text,
           'orderNo', kl.order_no, 'lineNo', kl.line_no)
  FROM works_orders kw
  LEFT JOIN sales_order_lines kl ON kl.id = kw.sales_order_line_id
  JOIN parts kp ON kp.id = kw.part_id
  LEFT JOIN LATERAL job_design(kp.spec_version_id, kw.kept_design) kv ON true
  WHERE kw.wo_no = w.kit_wo_no)`;

export class JobSheetRepo extends Context.Service<
  JobSheetRepo,
  { readonly get: (woNo: number) => Effect.Effect<JobSheet, NotFound> }
>()("rl-one/production/JobSheetRepo") {
  static readonly layer = Layer.effect(
    JobSheetRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const get = Effect.fn("JobSheetRepo.get")(function* (woNo: number) {
        const [header] = yield* sql`
          SELECT w.wo_no AS "woNo", w.status, w.quantity::float8 AS quantity,
                 w.due_on::text AS "dueOn", w.job_sheet_printed_at AS "jobSheetPrintedAt",
                 w.job_sheet_void_note AS "jobSheetVoidNote",
                 w.created_at AS "createdAt", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.order_date::text AS "orderDate",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 coalesce(l.delivery_ref, '') AS "deliveryRef",
                 coalesce(l.exact_qty, false) AS "exactQty",
                 coalesce(l.disposable_pallets, false) AS "disposablePallets",
                 coalesce(l.v_on_flats, false) AS "vOnFlats",
                 ${sql.literal(JOB_RUSH)} AS rush,
                 ${sql.literal(KIT_COMPONENTS)} AS "kitComponents",
                 ${sql.literal(KIT_OF)} AS "kitOf",
                 coalesce(so.special_instructions, '') AS "orderInstructions",
                 c.code AS "customerCode", c.name AS "customerName",
                 ${sql.literal(addressJson("c", "code", "c.name"))} AS "invoiceAddress",
                 ${sql.literal(addressJson("da", "id", "coalesce(nullif(da.name, ''), c.name)"))}
                   AS "deliveryAddress",
                 p.part_no AS "partNo", s.item_no AS "specNo", v.version_no AS "versionNo",
                 coalesce(nullif(l.description, ''), nullif(v.description, ''),
                          p.description, '') AS description,
                 coalesce(v.customer_ref, '') AS "customerRef",
                 st.style_no AS "styleNo", coalesce(st.description, '') AS "styleDescription",
                 st.flute_code AS "fluteCode",
                 CASE WHEN NOT st.non_corrugated THEN st.flute_code END AS "styleFluteCode",
                 coalesce(v.length_16ths, 0) AS "length16ths",
                 coalesce(v.width_16ths, 0) AS "width16ths",
                 coalesce(v.depth_16ths, 0) AS "depth16ths",
                 coalesce(v.joint, 'none') AS joint, coalesce(v.closure, 'none') AS closure,
                 coalesce(v.glue_flap_16ths, 0) AS "glueFlap16ths",
                 coalesce(v.blank_width_16ths, 0) AS "blankWidth16ths",
                 coalesce(v.blank_length_16ths, 0) AS "blankLength16ths",
                 coalesce(v.number_out_deckle, 1) AS "numberOutDeckle",
                 coalesce(v.number_out_chop, 1) AS "numberOutChop",
                 coalesce(v.mill_scores_16ths, '{}') AS "millScores16ths",
                 coalesce(v.cross_scores_16ths, '{}') AS "crossScores16ths",
                 coalesce(v.die_cut, false) AS "dieCut", coalesce(v.die_ref, '') AS "dieRef",
                 CASE WHEN v.die_cut AND v.die_width_16ths > 0 AND v.die_length_16ths > 0 THEN
                   json_build_object('width16ths', v.die_width_16ths,
                                     'length16ths', v.die_length_16ths,
                                     'numberOutDeckle', greatest(1, v.number_out_deckle),
                                     'numberOutChop', greatest(1, v.number_out_chop))
                 END AS die,
                 (SELECT nullif(t.location, '') FROM tooling t
                  WHERE t.kind = 'die' AND t.condition <> 'retired'
                    AND upper(t.number) = upper(btrim(v.die_ref))) AS "dieLocation",
                 coalesce(v.printed, false) AS printed, v.print_method AS "printMethod",
                 coalesce(v.print_ref, '') AS "printRef", coalesce(v.colours, '{}') AS colours,
                 (SELECT nullif(t.location, '') FROM tooling t
                  WHERE t.kind = 'plate' AND t.condition <> 'retired'
                    AND upper(t.number) = upper(btrim(v.print_ref))) AS "plateLocation",
                 (SELECT t.id FROM tooling t
                  WHERE t.kind = 'die' AND t.condition <> 'retired' AND coalesce(v.die_cut, false)
                    AND upper(t.number) = upper(btrim(v.die_ref))) AS "dieToolingId",
                 (SELECT t.id FROM tooling t
                  WHERE t.kind = 'plate' AND t.condition <> 'retired'
                    AND upper(t.number) = upper(btrim(v.print_ref))) AS "plateToolingId",
                 v.created_at AS "versionCreatedAt",
                 coalesce(item_flag_ids(s.id), '{}') AS "flagIds",
                 v.pallet_type_code AS "palletTypeCode",
                 coalesce(pt.description, '') AS "palletTypeDescription",
                 coalesce(v.pallet_qty, 0) AS "palletQty", coalesce(v.bundled, false) AS bundled,
                 coalesce(v.bundle_qty, 0) AS "bundleQty",
                 json_build_object(
                   'palletQtyFixed', coalesce(v.pallet_qty_fixed, false),
                   'labelsPerPallet', coalesce(v.labels_per_pallet, 0),
                   'straps', coalesce(v.straps, 0),
                   'maxPalletHeight16ths', coalesce(v.max_pallet_height_16ths, 0),
                   'overhang', coalesce(v.overhang, false),
                   'shrinkWrap', coalesce(v.shrink_wrap, false),
                   'shroud', coalesce(v.shroud, 'none')) AS packing,
                 coalesce(v.hand_holes, 'none') AS "handHoles",
                 coalesce((SELECT sum(i.quantity) FROM material_issues i
                           WHERE i.wo_no = w.wo_no
                             AND NOT EXISTS (SELECT 1 FROM ink_parts ik
                                             WHERE ik.part_id = i.part_id)),
                          0)::float8 AS "issuedQty",
                 ${sql.literal(BOARD_OVERAGE_PCT)}::float8 AS "boardOveragePct",
                 w.job_notes AS "jobNotes", w.special_requirements AS "specialRequirements",
                 ${sql.literal(JOB_SAMPLE_JSON)} AS sample,
                 ${sql.literal(JOB_SAMPLE_NOTES)} AS "sampleNotes",
                 ${sql.literal(ITEM_GAPS)} AS gaps,
                 v.id AS "versionId", l.id AS "salesOrderLineId"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN styles st ON st.id = v.style_id
          LEFT JOIN supplier_materials sm ON sm.id = v.supplier_material_id
          LEFT JOIN materials m ON m.id = sm.material_id
          LEFT JOIN parts bp ON bp.id = v.stock_board_part_id
          LEFT JOIN materials bm ON bm.id = bp.material_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          LEFT JOIN delivery_addresses da
            ON da.id = coalesce(${sql.literal(LINE_SHIP_TO("l"))}, v.delivery_address_id)
          LEFT JOIN reference_codes pt ON pt.kind = 'pallet_type' AND pt.code = v.pallet_type_code
          WHERE w.wo_no = ${woNo}
        `.pipe(Effect.orDie);
        if (!header) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const versionId = header.versionId as number | null;
        const lineId = header.salesOrderLineId as number | null;

        const facts = yield* sql`
          SELECT coalesce(st.description, '') AS "styleDescription",
                 coalesce(v.description, '') AS description,
                 p.description AS "partDescription",
                 coalesce(v.die_cut, false) AS "dieCut",
                 coalesce(st.two_dimensional, false) AS "twoDimensional",
                 coalesce(v.depth_16ths, 0) AS "depth16ths",
                 coalesce(v.blank_width_16ths, 0) AS "blankWidth16ths",
                 coalesce(v.blank_length_16ths, 0) AS "blankLength16ths",
                 coalesce(v.trim_deckle_16ths, 0) AS "trimDeckle16ths",
                 coalesce(v.trim_chop_16ths, 0) AS "trimChop16ths",
                 coalesce(v.number_out_deckle, 1) AS "numberOutDeckle",
                 coalesce(v.number_out_chop, 1) AS "numberOutChop",
                 ${sql.literal(PIECES_PER_BOX)}::int AS "piecesPerBox",
                 coalesce(v.blank2_width_16ths, 0) AS "blank2Width16ths",
                 coalesce(v.blank2_length_16ths, 0) AS "blank2Length16ths",
                 coalesce(v.number_out_deckle2, 1) AS "numberOutDeckle2",
                 coalesce(v.number_out_chop2, 1) AS "numberOutChop2",
                 ${sql.literal(PIECES2_PER_BOX)}::int AS "pieces2PerBox",
                 coalesce(v.sheet2_deckle_16ths, 0) AS "sheet2Deckle16ths",
                 coalesce(v.sheet2_chop_16ths, 0) AS "sheet2Chop16ths",
                 v.partition_pieces AS "partition",
                 coalesce(v.sheet_deckle_16ths, 0) AS "sheetDeckle16ths",
                 coalesce(v.sheet_chop_16ths, 0) AS "sheetChop16ths",
                 coalesce(v.order_across, 1) AS "orderAcross",
                 coalesce(v.order_along, 1) AS "orderAlong",
                 coalesce(v.order_trim_width_16ths, 0) AS "orderTrimWidth16ths",
                 coalesce(v.order_trim_length_16ths, 0) AS "orderTrimLength16ths",
                 w.quantity::float8 AS quantity,
                 coalesce(v.inner_sleeve, false) AS "innerSleeve",
                 coalesce(v.mill_scores_16ths, '{}') AS "millScores16ths",
                 coalesce(v.cross_scores_16ths, '{}') AS "crossScores16ths",
                 coalesce(v.inner_blank_width_16ths, 0) AS "innerBlankWidth16ths",
                 coalesce(v.inner_blank_length_16ths, 0) AS "innerBlankLength16ths",
                 coalesce(v.inner_cross_scores_16ths, '{}') AS "innerCrossScores16ths",
                 coalesce(v.inner_pieces, 1) AS "innerPieces"
          FROM works_orders w JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN styles st ON st.id = v.style_id
          WHERE w.wo_no = ${woNo}
        `.pipe(
          Effect.flatMap((rows) => decodeFacts(rows[0])),
          Effect.orDie,
        );

        const operations = yield* sql`
          SELECT o.seq, o.machine_code AS "machineCode",
                 coalesce(mc.description, '') AS "machineDescription",
                 o.operation_code AS "operationCode",
                 coalesce(oc.description, '') AS "operationDescription",
                 o.planned_on::text AS "plannedOn", o.planned_qty::float8 AS "plannedQty",
                 o.booked_qty::float8 AS "bookedQty", o.setup_minutes AS "setupMinutes",
                 o.run_speed::float8 AS "runSpeed", o.operators,
                 ${sql.literal(ESTIMATED_HOURS)} AS "estimatedHours",
                 o.completed_at AS "completedAt", o.piece,
                 coalesce(mc.capabilities, '{}') AS capabilities,
                 ${sql.literal(OUTSIDE_WORK)} AS "outsideProcess"
          FROM job_operations o
          LEFT JOIN machines mc ON mc.code = o.machine_code
          LEFT JOIN reference_codes oc ON oc.kind = 'operation_code' AND oc.code = o.operation_code
          WHERE o.wo_no = ${woNo}
          ORDER BY o.seq
        `.pipe(Effect.orDie);
        const operationFacts = yield* decodeOperationFacts(operations).pipe(Effect.orDie);

        /** The design the job is made to, one `spec_versions` row. */
        const design = sql`(
          SELECT jd.* FROM works_orders jw JOIN parts jp ON jp.id = jw.part_id
          JOIN LATERAL job_design(jp.spec_version_id, jw.kept_design) jd ON true
          WHERE jw.wo_no = ${woNo})`;
        /** The outer's board, or the inner sleeve's (`inner_` columns). */
        const boardsOf = (inner: boolean) => {
          const part = sql.literal(inner ? "inner_stock_board_part_id" : "stock_board_part_id");
          const material = sql.literal(
            inner ? "inner_supplier_material_id" : "supplier_material_id",
          );
          // The item's own linerboard combination is for its outer board, not the sleeve's.
          const own = sql.literal(inner ? "NULL::jsonb" : "v.board_combination");
          return versionId === null
            ? Effect.succeed([])
            : sql`
                SELECT 'stock' AS source, bm.grade, bm.flute_code AS "fluteCode",
                       bp.part_no AS "partNo", NULL AS "supplierCode", NULL AS "supplierName",
                       bp.deckle_16ths AS "deckle16ths", bp.chop_16ths AS "chop16ths",
                       coalesce(${own}, bm.board_combination) AS "boardCombination"
                FROM ${design} v
                JOIN parts bp ON bp.id = v.${part}
                JOIN materials bm ON bm.id = bp.material_id
                UNION ALL
                SELECT 'mill', m.grade, m.flute_code, NULL, su.code, su.name, NULL, NULL,
                       coalesce(${own}, m.board_combination)
                FROM ${design} v
                JOIN supplier_materials sm ON sm.id = v.${material}
                JOIN materials m ON m.id = sm.material_id
                JOIN suppliers su ON su.code = sm.supplier_code
              `.pipe(Effect.flatMap(decodeBoard), Effect.orDie);
        };
        const boards = yield* boardsOf(false);
        // A board decision to cut the job from stock sheets takes the place of the item's board.
        const [stockDecision] = yield* sql`
          SELECT bm.grade, bm.flute_code AS "fluteCode", bp.part_no AS "partNo",
                 bp.deckle_16ths AS "deckle16ths", bp.chop_16ths AS "chop16ths",
                 d.sheets, d.number_up AS "numberUp",
                 (SELECT ${sql.literal(DECIDED_REST_SHEETS)} FROM works_orders w
                  JOIN ${design} v ON true WHERE w.wo_no = d.wo_no)::int AS rest,
                 -- The item's own combination when the sheet is of its grade.
                 coalesce((SELECT v.board_combination FROM ${design} v
                           WHERE bp.material_id = coalesce(
                               (SELECT sm.material_id FROM supplier_materials sm
                                WHERE sm.id = v.supplier_material_id),
                               (SELECT sbp.material_id FROM parts sbp
                                WHERE sbp.id = v.stock_board_part_id))),
                          bm.board_combination) AS "boardCombination"
          FROM board_decisions d
          JOIN parts bp ON bp.id = d.stock_part_id
          JOIN materials bm ON bm.id = bp.material_id
          WHERE d.wo_no = ${woNo} AND d.choice = 'stock' AND d.status IN ('decided', 'processed')
          ORDER BY d.id DESC LIMIT 1
        `.pipe(Effect.flatMap(decodeStockDecision), Effect.orDie);
        const innerBoards = facts.innerSleeve ? yield* boardsOf(true) : [];

        const boardOrders = yield* sql`
          SELECT pol.po_no AS "poNo", pol.line_no AS "lineNo", po.supplier_code AS "supplierCode",
                 su.name AS "supplierName", pp.part_no AS "partNo", pol.description,
                 pp.deckle_16ths AS "sheetDeckle16ths", pp.chop_16ths AS "sheetChop16ths",
                 pol.quantity::float8 AS quantity, pol.received_qty::float8 AS "receivedQty",
                 pol.due_on::text AS "dueOn", pol.status
          FROM purchase_order_lines pol
          JOIN purchase_orders po ON po.po_no = pol.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          LEFT JOIN parts pp ON pp.id = pol.part_id
          WHERE pol.status <> 'cancelled' AND pol.job_operation_id IS NULL
            AND NOT ${sql.literal(isSundryLine("pol"))}
            AND (pol.works_order_no = ${woNo}
                 OR (${lineId}::int IS NOT NULL AND pol.sales_order_line_id = ${lineId}::int))
          ORDER BY pol.po_no, pol.line_no
        `.pipe(Effect.orDie);

        // One row per PO: a supplier doing a step, or buying in the whole item.
        const supplierOrders = yield* sql`
          SELECT DISTINCT ON (po.po_no) po.po_no AS "poNo",
                 CASE WHEN pol.job_operation_id IS NOT NULL THEN 'outwork' ELSE 'whole_item' END
                   AS kind,
                 po.supplier_code AS "supplierCode", su.name AS "supplierName", pol.description
          FROM purchase_order_lines pol
          JOIN purchase_orders po ON po.po_no = pol.po_no
          JOIN suppliers su ON su.code = po.supplier_code
          WHERE pol.status <> 'cancelled' AND po.status <> 'cancelled'
            AND (pol.job_operation_id IS NOT NULL OR po.type = 'back_to_back')
            AND (pol.works_order_no = ${woNo}
                 OR (${lineId}::int IS NOT NULL AND pol.sales_order_line_id = ${lineId}::int))
          ORDER BY po.po_no, pol.line_no
        `.pipe(Effect.orDie);

        const pallets = yield* sql`
          SELECT ${sql.literal(PALLET_COLUMNS)}
          FROM pallets pl JOIN parts pp ON pp.id = pl.part_id
          -- A pallet split off one the job booked is the job's too.
          JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
          JOIN job_receipts r ON r.id = src.source_job_receipt_id
          WHERE r.wo_no = ${woNo}
          ORDER BY pl.id
        `.pipe(Effect.orDie);

        // Documents on the job's spec marked to remind staff on the job sheet (PCKt001g).
        const documents = yield* sql`
          SELECT d.reference, d.url, d.notes
          FROM spec_documents d
          JOIN spec_versions v ON v.spec_id = d.spec_id
          WHERE v.id = ${versionId} AND d.remind_on_job_sheet
          ORDER BY d.id
        `.pipe(Effect.orDie);

        const numberUp = Math.max(1, facts.numberOutDeckle * facts.numberOutChop);
        // Blanks a box takes: its style's first component quantity (2 for a two-piece box).
        const piecesPerBox = Math.max(1, facts.piecesPerBox);
        // A partition with no pieces on file: how many sheets it takes is not known.
        const piecesUnknown = (header.gaps as ReadonlyArray<string>).includes("pieces");
        const sheetsRequired = piecesUnknown
          ? 0
          : Math.ceil((facts.quantity * piecesPerBox) / numberUp);
        const board = boards[0];
        // The sheet ordered for the job (carried from the quote), else the stock board's,
        // else the blank times the number out plus trim.
        const ordered = facts.sheetDeckle16ths > 0 && facts.sheetChop16ths > 0;
        const deckle = ordered
          ? facts.sheetDeckle16ths
          : (board?.deckle16ths ??
            (facts.blankWidth16ths > 0
              ? facts.blankWidth16ths * facts.numberOutDeckle + facts.trimDeckle16ths
              : 0));
        const chop = ordered
          ? facts.sheetChop16ths
          : (board?.chop16ths ??
            (facts.blankLength16ths > 0
              ? facts.blankLength16ths * facts.numberOutChop + facts.trimChop16ths
              : 0));
        const sheetFt2 = sheetFt2Of(deckle, chop);
        // The order sheet (Trello card 101): several press sheets on one, bought for the job and
        // cut down before it runs. Not for a stock sheet, which is what it is.
        const layout = {
          across: Math.max(1, facts.orderAcross),
          along: Math.max(1, facts.orderAlong),
          trimWidth16ths: facts.orderTrimWidth16ths,
          trimLength16ths: facts.orderTrimLength16ths,
        };
        const orderSheet =
          !piecesUnknown &&
          board?.source === "mill" &&
          deckle > 0 &&
          chop > 0 &&
          (pressSheetsPerOrderSheet(layout) > 1 ||
            layout.trimWidth16ths > 0 ||
            layout.trimLength16ths > 0)
            ? (() => {
                const size = orderSheetOf({ width16ths: deckle, length16ths: chop }, layout);
                return {
                  sheetDeckle16ths: size.width16ths,
                  sheetChop16ths: size.length16ths,
                  across: layout.across,
                  along: layout.along,
                  sheets: orderSheetsNeeded(
                    facts.quantity * piecesPerBox,
                    numberUp,
                    pressSheetsPerOrderSheet(layout),
                  ),
                };
              })()
            : null;
        const orderFt2 = orderSheet
          ? sheetFt2Of(orderSheet.sheetDeckle16ths, orderSheet.sheetChop16ths)
          : 0;

        const docketType = docketTypeOf({
          texts: [facts.styleDescription, facts.description, facts.partDescription],
          dieCut: facts.dieCut,
          twoDimensional: facts.twoDimensional,
          depth16ths: facts.depth16ths,
          innerSleeve: facts.innerSleeve,
          operationCapabilities: operationFacts.map((o) => o.capabilities),
          operationTexts: operationFacts.flatMap((o) => [
            o.machineDescription,
            o.operationDescription,
          ]),
        });

        // The sleeve is its own size, or the outer's blank length and as tall as its depth:
        // one per sheet when the sheets are bought for the job, as many as fit a stock sheet.
        const sleeve = innerSleeveOf(facts);
        const innerBoard = innerBoards[0];
        const innerDeckle = innerBoard?.deckle16ths ?? sleeve?.blankWidth16ths ?? 0;
        const innerChop = innerBoard?.chop16ths ?? sleeve?.blankLength16ths ?? 0;
        const innerFt2 = sheetFt2Of(innerDeckle, innerChop);
        const innerUp =
          innerNumberOut(facts) *
          (sleeve && innerBoard?.source === "stock"
            ? Math.max(
                1,
                blanksOnSheet(
                  sleeve.blankWidth16ths,
                  sleeve.blankLength16ths,
                  innerDeckle,
                  innerChop,
                  false,
                ).up,
              )
            : 1);
        const innerSheets = Math.ceil((facts.quantity * facts.innerPieces) / innerUp);

        // A second component's blank (OrderlineBOX `dimwidth2`, `nodecal2`): its pieces a box
        // over its own number up, on sheets of its blank times its number out.
        const hasSecond = facts.blank2Width16ths > 0 && facts.blank2Length16ths > 0;
        const numberUp2 = Math.max(1, facts.numberOutDeckle2 * facts.numberOutChop2);
        const pieces2PerBox = Math.max(1, facts.pieces2PerBox);
        const sheets2 = Math.ceil((facts.quantity * pieces2PerBox) / numberUp2);
        // Its own sheet when the item has one (a partition's short pieces, Trello card 121).
        const sheet2 = secondSheetOf(facts);
        const secondComponent = hasSecond
          ? {
              blankWidth16ths: facts.blank2Width16ths,
              blankLength16ths: facts.blank2Length16ths,
              numberOutDeckle: facts.numberOutDeckle2,
              numberOutChop: facts.numberOutChop2,
              piecesPerBox: pieces2PerBox,
              sheetDeckle16ths: sheet2.deckle16ths,
              sheetChop16ths: sheet2.chop16ths,
              sheetsRequired: sheets2,
              msf: msfOf(sheets2, sheetFt2Of(sheet2.deckle16ths, sheet2.chop16ths)),
            }
          : null;

        // On a decided stock sheet: its size, the blanks it takes and the sheets chosen. The
        // blanks lie across and down it as the layout drawing shows, unless they are turned.
        const decidedFit =
          stockDecision && !piecesUnknown
            ? (partitionsOnSheet(
                facts.partition,
                stockDecision.deckle16ths / 16,
                stockDecision.chop16ths / 16,
              ) ??
              blanksOnSheet(
                facts.blankWidth16ths,
                facts.blankLength16ths,
                stockDecision.deckle16ths,
                stockDecision.chop16ths,
                facts.dieCut,
              ))
            : null;
        // A partition on decided stock sheets is cut from them: its first (or only) sheet.
        const partition =
          facts.partition && stockDecision
            ? {
                ...facts.partition,
                sheets: facts.partition.sheets.map((s, i) =>
                  i > 0
                    ? s
                    : {
                        ...s,
                        widthIn: stockDecision.deckle16ths / 16,
                        lengthIn: stockDecision.chop16ths / 16,
                        up: Math.max(1, stockDecision.numberUp ?? decidedFit?.up ?? 1),
                        stock: true,
                        rollWidthIn: null,
                      },
                ),
              }
            : facts.partition;
        const decidedFt2 = stockDecision
          ? sheetFt2Of(stockDecision.deckle16ths, stockDecision.chop16ths)
          : 0;

        // The board's flute, not the style's: a style names a group of flutes ("D" is any double
        // wall), and the floor would take it for the board.
        const runsOn = stockDecision ?? board;
        const named =
          (runsOn && (runsOn.fluteCode ?? parseStockGrade(runsOn.grade)?.flute)) ??
          header.fluteCode;
        // Chipboard has no flute, whatever the style's is.
        const fluteCode = (runsOn && isChipboard(runsOn.grade)) || named === "NA" ? null : named;

        // Whether a step die cuts, and the machines that might: nothing says what they can do.
        const dieCutStep = operations.some(
          (o, i) =>
            o.outsideProcess !== null ||
            operationFacts[i]?.capabilities.includes("die_cutter") === true,
        );
        const dieCutUnknown = [
          ...new Set(
            operations.flatMap((o, i) =>
              (operationFacts[i]?.capabilities ?? []).length === 0 ? [String(o.machineCode)] : [],
            ),
          ),
        ];

        const { versionId: _v, salesOrderLineId: _l, ...fields } = header;
        return yield* decodeJobSheet({
          ...fields,
          fluteCode,
          styleDescription: styleNameFor(facts.styleDescription, [
            runsOn?.grade ?? "",
            facts.description,
            String(header.jobNotes),
          ]),
          jobNotes: floorNotes(shopFloorNotes(String(header.jobNotes)), operationFacts),
          ...(decidedFit && !decidedFit.turned && decidedFit.up > 0
            ? { numberOutDeckle: decidedFit.across, numberOutChop: decidedFit.down }
            : {}),
          docketType,
          ...(facts.dieCut
            ? { dieCutStep, ...(dieCutStep || dieCutUnknown.length === 0 ? {} : { dieCutUnknown }) }
            : {}),
          piecesPerBox,
          secondComponent,
          partition,
          board: stockDecision
            ? {
                source: "stock",
                grade: stockDecision.grade,
                fluteCode: fluteOf(stockDecision),
                partNo: stockDecision.partNo,
                supplierCode: null,
                supplierName: null,
                sheetDeckle16ths: stockDecision.deckle16ths,
                sheetChop16ths: stockDecision.chop16ths,
                numberUp: Math.max(1, stockDecision.numberUp ?? decidedFit?.up ?? 1),
                sheetsRequired: stockDecision.sheets,
                sheetFt2: Math.round(decidedFt2 * 1000) / 1000,
                totalFt2: Math.round(decidedFt2 * stockDecision.sheets * 10) / 10,
                msf: msfOf(stockDecision.sheets, decidedFt2),
                boardCombination: stockDecision.boardCombination,
                ...(board && stockDecision.rest > 0
                  ? {
                      rest: {
                        sheets: stockDecision.rest,
                        sheetDeckle16ths: orderSheet?.sheetDeckle16ths ?? deckle,
                        sheetChop16ths: orderSheet?.sheetChop16ths ?? chop,
                        numberUp: numberUp * pressSheetsPerOrderSheet(layout),
                        grade: board.grade,
                        fluteCode: fluteOf(board),
                      },
                    }
                  : {}),
              }
            : board
              ? {
                  source: board.source,
                  grade: board.grade,
                  fluteCode: fluteOf(board),
                  partNo: board.partNo,
                  supplierCode: board.supplierCode,
                  supplierName: board.supplierName,
                  sheetDeckle16ths: deckle,
                  sheetChop16ths: chop,
                  numberUp: piecesUnknown ? 1 : numberUp,
                  sheetsRequired,
                  ...(orderSheet ? { orderSheet } : {}),
                  sheetFt2: Math.round(sheetFt2 * 1000) / 1000,
                  // The board bought: the order sheets, when there are any.
                  totalFt2: orderSheet
                    ? Math.round(orderFt2 * orderSheet.sheets * 10) / 10
                    : Math.round(sheetFt2 * sheetsRequired * 10) / 10,
                  msf: orderSheet
                    ? msfOf(orderSheet.sheets, orderFt2)
                    : msfOf(sheetsRequired, sheetFt2),
                  boardCombination: board.boardCombination,
                }
              : null,
          boardOrders,
          supplierOrders,
          innerSleeve: facts.innerSleeve
            ? {
                blankWidth16ths: facts.innerBlankWidth16ths,
                blankLength16ths: facts.innerBlankLength16ths,
                crossScores16ths: facts.innerCrossScores16ths,
                piecesPerBox: facts.innerPieces,
                board: innerBoard
                  ? {
                      source: innerBoard.source,
                      grade: innerBoard.grade,
                      fluteCode: fluteOf(innerBoard),
                      partNo: innerBoard.partNo,
                      supplierCode: innerBoard.supplierCode,
                      supplierName: innerBoard.supplierName,
                      sheetDeckle16ths: innerDeckle,
                      sheetChop16ths: innerChop,
                      numberUp: innerUp,
                      sheetsRequired: innerSheets,
                      sheetFt2: Math.round(innerFt2 * 1000) / 1000,
                      totalFt2: Math.round(innerFt2 * innerSheets * 10) / 10,
                      msf: msfOf(innerSheets, innerFt2),
                      boardCombination: innerBoard.boardCombination,
                    }
                  : null,
              }
            : null,
          operations: operations.map(({ capabilities: _c, ...op }) => op),
          pallets,
          documents,
        }).pipe(Effect.orDie);
      });

      return { get };
    }),
  );
}
