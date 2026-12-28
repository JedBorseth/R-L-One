import { PurchaseOrderNotSent } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BOARD_ORDER_IS_JOB } from "../purchasing/boardOrderKind.ts";
import { PO_SEND_STATE } from "../purchasing/sendState.ts";
import { INK_BELOW_MIN, INK_SHORT_FOR_JOBS, INKS_FROM } from "../stock/inkSql.ts";
import { TOOLS_TO_REPAIR_COUNT } from "../tooling/toolingSql.ts";
import {
  JOBS_NEEDING_BOARD_COUNT,
  STOCK_BOARD_TO_REORDER_COUNT,
  TOOLING_TO_ORDER_COUNT,
} from "./QueueRepo.ts";

/**
 * The "To order" page (Trello card 117): its tab counts, each worked out with the SQL the
 * dashboard's queue for the same screen uses so the two agree, and the one list of POs of every
 * type that have not gone to the supplier.
 */

/** Open POs `po` not printed or marked as sent, leaving out untouched old-system orders. */
export const PO_NOT_SENT_WHERE = `po.status = 'open' AND ${PO_SEND_STATE} = 'not_sent'`;

/** Purchase order `po`'s line `kl`, not cancelled, buys a part matching `match` (part `kp`). */
const buys = (match: string) => `EXISTS (
  SELECT 1 FROM purchase_order_lines kl JOIN parts kp ON kp.id = kl.part_id
  WHERE kl.po_no = po.po_no AND kl.status <> 'cancelled' AND ${match})`;

/** What purchase order `po` buys, as a `PurchaseOrderKind`. */
export const PO_KIND = `(CASE
  WHEN po.type = 'tooling' THEN 'tooling'
  WHEN po.type IN ('stocked_product', 'back_to_back') THEN 'bought_in'
  WHEN po.type = 'board' AND ${buys("kp.kind = 'roll'")} THEN 'rolls'
  WHEN po.type = 'board' AND ${BOARD_ORDER_IS_JOB} THEN 'board'
  WHEN po.type = 'board' THEN 'stock_sheets'
  WHEN ${buys("EXISTS (SELECT 1 FROM ink_parts ki WHERE ki.part_id = kp.id)")} THEN 'ink'
  ELSE 'sundry' END)`;

/** Inks Ink to order lists, each once: short for open jobs, or stock ink below its minimum. */
const INK_TAB_COUNT = `(SELECT count(*)::int FROM ${INKS_FROM}
  WHERE ip.active AND (${INK_SHORT_FOR_JOBS} OR ${INK_BELOW_MIN}))`;

const decodeCounts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      board: Schema.Int,
      stockSheets: Schema.Int,
      ink: Schema.Int,
      tooling: Schema.Int,
      notSent: Schema.Int,
    }),
  ),
);
const decodeNotSent = Schema.decodeUnknownEffect(Schema.Array(PurchaseOrderNotSent));

/**
 * Every tab's count but Rolls and Empty pallets, which `RollStockRepo.countToOrder` and
 * `EmptyPalletRepo.countToOrder` work out the way their screens do.
 */
export interface ToOrderSqlCounts {
  readonly board: number;
  readonly stockSheets: number;
  readonly ink: number;
  readonly tooling: number;
  readonly notSent: number;
}

export class ToOrderRepo extends Context.Service<
  ToOrderRepo,
  {
    readonly counts: () => Effect.Effect<ToOrderSqlCounts>;
    readonly notSent: () => Effect.Effect<ReadonlyArray<PurchaseOrderNotSent>>;
  }
>()("rl-one/queues/ToOrderRepo") {
  static readonly layer = Layer.effect(
    ToOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const counts = Effect.fn("ToOrderRepo.counts")(function* () {
        const [row] = yield* sql`
          SELECT ${sql.literal(JOBS_NEEDING_BOARD_COUNT)} AS board,
                 ${sql.literal(STOCK_BOARD_TO_REORDER_COUNT)} AS "stockSheets",
                 ${sql.literal(INK_TAB_COUNT)} AS ink,
                 (${sql.literal(TOOLING_TO_ORDER_COUNT)} + ${sql.literal(TOOLS_TO_REPAIR_COUNT)})
                   AS tooling,
                 (SELECT count(*)::int FROM purchase_orders po
                  WHERE ${sql.literal(PO_NOT_SENT_WHERE)}) AS "notSent"
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        return row!;
      });

      const notSent = Effect.fn("ToOrderRepo.notSent")(function* () {
        return yield* sql`
          SELECT po.po_no AS "poNo", ${sql.literal(PO_KIND)} AS kind, po.type,
                 po.supplier_code AS "supplierCode", s.name AS "supplierName",
                 po.order_date::text AS "orderDate",
                 (SELECT u.name FROM auth_user u WHERE u.id = po.created_by) AS "createdByName",
                 l.line_count AS "lineCount", l.due_on::text AS "earliestDueOn"
          FROM purchase_orders po
          JOIN suppliers s ON s.code = po.supplier_code
          CROSS JOIN LATERAL (
            SELECT count(*) FILTER (WHERE pl.status <> 'cancelled')::int AS line_count,
                   min(pl.due_on) FILTER (WHERE pl.status IN ('open', 'part_received')) AS due_on
            FROM purchase_order_lines pl WHERE pl.po_no = po.po_no
          ) l
          WHERE ${sql.literal(PO_NOT_SENT_WHERE)}
          ORDER BY po.order_date, po.po_no
          LIMIT 1000
        `.pipe(Effect.flatMap(decodeNotSent), Effect.orDie);
      });

      return ToOrderRepo.of({ counts, notSent });
    }),
  );
}
