import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { ROLL_FOR_JOB } from "../queues/boardSql.ts";
import { FIRST_SHEETS } from "./jobBoardSql.ts";
import { SECOND_COMPONENT_SHEETS, SECOND_SHEET_CHOP, SECOND_SHEET_DECKLE } from "./pieces.ts";
import {
  BOARD_KINDS,
  DECIDED_REST_SHEETS,
  DECIDED_STOCK_PART,
  NEEDS_BOARD,
  ORDER_SHEET_LENGTH,
  ORDER_SHEET_WIDTH,
  RACK_TRIM,
  TWO_SHEETS,
} from "./rows.ts";

/** Sheets of one grade and size an open job still needs bought or issued to it. */
const MillBoardNeed = Schema.Struct({
  woNo: Schema.Int,
  materialId: Schema.Int,
  /** Sixteenths. */
  width: Schema.Int,
  length: Schema.Int,
  sheets: Schema.Number,
});
export type MillBoardNeed = typeof MillBoardNeed.Type;
const decodeNeeds = Schema.decodeUnknownEffect(Schema.Array(MillBoardNeed));

/** Job `w`'s board of its own grade issued so far, of its second component's sheet or not. */
const issued = (second: boolean) => `coalesce((
    SELECT sum(mi.quantity) FROM material_issues mi JOIN parts ip ON ip.id = mi.part_id
    WHERE mi.wo_no = w.wo_no AND ip.kind IN ${BOARD_KINDS} AND ip.id IS DISTINCT FROM ${DECIDED_STOCK_PART}
      AND ${second ? "" : "NOT "}coalesce(${TWO_SHEETS} AND ip.deckle_16ths = ${SECOND_SHEET_DECKLE}
                         AND ip.chop_16ths = ${SECOND_SHEET_CHOP}, false)), 0)`;

/**
 * What each open job made from board bought for it still needs, by grade and sheet: what
 * `BOARD_NEEDS` says of jobs cut from stock sheets. Read once for a whole list, since a job names
 * a grade and a size and not a part. A laminated job's inner sleeve is not in it.
 */
export const millBoardNeeds = (sql: SqlClient.SqlClient) =>
  sql`
    SELECT x."woNo", x."materialId", x.width::int AS width, x.length::int AS length,
           x.sheets::float8 AS sheets
    FROM (
      SELECT w.wo_no AS "woNo", nsm.material_id AS "materialId", need.*
      FROM works_orders w
      JOIN parts fp ON fp.id = w.part_id
      JOIN LATERAL job_design(fp.spec_version_id, w.kept_design) v ON true
      JOIN supplier_materials nsm ON nsm.id = v.supplier_material_id
      CROSS JOIN LATERAL (
        SELECT ${sql.literal(ORDER_SHEET_WIDTH)} AS width, ${sql.literal(ORDER_SHEET_LENGTH)} AS length,
               greatest((CASE WHEN ${sql.literal(DECIDED_STOCK_PART)} IS NULL
                              THEN ${sql.literal(FIRST_SHEETS)}
                                   + CASE WHEN ${sql.literal(TWO_SHEETS)} THEN 0
                                          ELSE ${sql.literal(SECOND_COMPONENT_SHEETS)} END
                              ELSE ${sql.literal(DECIDED_REST_SHEETS)} END)
                        - ${sql.literal(issued(false))}, 0) AS sheets
        UNION ALL
        SELECT ${sql.literal(SECOND_SHEET_DECKLE)}, ${sql.literal(SECOND_SHEET_CHOP)},
               greatest(${sql.literal(SECOND_COMPONENT_SHEETS)} - ${sql.literal(issued(true))}, 0)
        WHERE ${sql.literal(TWO_SHEETS)}
      ) need
      WHERE w.status IN ('open', 'in_progress') AND w.board_issue_completed_at IS NULL
        AND v.stock_board_part_id IS NULL
        AND ${sql.literal(NEEDS_BOARD)} AND NOT ${sql.literal(RACK_TRIM)}
        AND NOT ${sql.literal(ROLL_FOR_JOB)}
    ) x
    WHERE x.sheets > 0 AND x.width > 0 AND x.length > 0
  `.pipe(Effect.flatMap(decodeNeeds), Effect.orDie);
