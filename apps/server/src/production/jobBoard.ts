import {
  BoardOnOrder,
  type CancelLineBoardPo,
  CurrentUser,
  Forbidden,
  IsoDate,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { rowsOf } from "../shared/rows.ts";
import type { StockLedger } from "../shared/StockLedger.ts";
import { BOARD_KINDS, readIds } from "./rows.ts";

const readBoardLines = rowsOf({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  printedOn: Schema.NullOr(IsoDate),
});

/**
 * Held for job `woNo`: bought or received for it, or returned to its pallet. Each gets an
 * allocation on its history. Joins the caller's transaction.
 */
export const freeHeldBoard = Effect.fn("freeHeldBoard")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  woNo: number,
  reference: string,
) {
  const pallets = yield* sql`
    SELECT pl.id FROM pallets pl JOIN parts bp ON bp.id = pl.part_id
    WHERE pl.works_order_no = ${woNo} AND pl.quantity > 0 AND bp.kind IN ${sql.literal(BOARD_KINDS)}
    ORDER BY pl.id
    FOR UPDATE OF pl
  `.pipe(readIds);
  for (const pallet of pallets) {
    yield* ledger.allocate(pallet.id, null, reference).pipe(Effect.orDie);
  }
  return pallets.length;
});

/**
 * Settles the board of a job being cancelled. PO lines still to come for it are refused with
 * `BoardOnOrder` until the caller says:
 *
 * - `cancel` (needs `purchasing.edit`): cancels each line with nothing received, on a PO not
 *   printed and locked;
 * - `keep`, and every line `cancel` leaves: stays on order unlinked, so its board comes in as free
 *   stock.
 *
 * Board held for the job is freed. Joins the caller's transaction.
 */
export const settleJobBoard = Effect.fn("settleJobBoard")(function* (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  input: {
    readonly woNo: number;
    readonly boardPo: CancelLineBoardPo | undefined;
    readonly reference: string;
  },
) {
  const { woNo, boardPo } = input;
  const open = yield* sql`
    SELECT l.id, l.po_no AS "poNo", l.line_no AS "lineNo",
           l.quantity::float8 AS quantity, l.received_qty::float8 AS "receivedQty",
           to_char(o.printed_at, 'YYYY-MM-DD') AS "printedOn"
    FROM purchase_order_lines l JOIN purchase_orders o ON o.po_no = l.po_no
    WHERE l.works_order_no = ${woNo} AND o.type = 'board' AND l.job_operation_id IS NULL
      AND l.status IN ('open', 'part_received')
    ORDER BY l.po_no, l.line_no
    FOR UPDATE OF l
  `.pipe(readBoardLines);
  const cancel =
    boardPo === "cancel" ? open.filter((l) => l.receivedQty === 0 && l.printedOn === null) : [];
  const ids = (lines: typeof open) =>
    sql.in(
      "id",
      lines.map((l) => l.id),
    );
  if (open.length > 0) {
    const named = open.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ");
    if (boardPo === undefined) {
      return yield* new BoardOnOrder({
        worksOrderNo: woNo,
        lines: open,
        message: `board for job ${woNo} is on order on ${named}: cancel it or keep it as free stock`,
      });
    }
    if (cancel.length > 0 && !(yield* CurrentUser).can("purchasing.edit")) {
      return yield* new Forbidden({ permission: "purchasing.edit" });
    }
    const unlink = open.filter((l) => !cancel.includes(l));
    if (cancel.length > 0) {
      yield* sql`
        UPDATE purchase_order_lines SET status = 'cancelled', completed_at = now()
        WHERE ${ids(cancel)}
      `.pipe(Effect.orDie);
      // As PurchasingRepo keeps it.
      yield* sql`
        UPDATE purchase_orders po SET updated_at = now(), status = (
          SELECT CASE
            WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
            WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
            ELSE 'open' END
          FROM purchase_order_lines l WHERE l.po_no = po.po_no)
        WHERE ${sql.in("po.po_no", [...new Set(cancel.map((l) => l.poNo))])}
      `.pipe(Effect.orDie);
    }
    if (unlink.length > 0) {
      yield* sql`
        UPDATE purchase_order_lines SET works_order_no = NULL
        WHERE ${ids(unlink)}
      `.pipe(Effect.orDie);
    }
  }
  yield* freeHeldBoard(sql, ledger, woNo, input.reference);
});

/** For a job cancelled without anyone being asked: a kit's component job nobody started. */
export const releaseJobBoard = (
  sql: SqlClient.SqlClient,
  ledger: StockLedger["Service"],
  woNo: number,
  reference: string,
) =>
  settleJobBoard(sql, ledger, { woNo, boardPo: "keep", reference }).pipe(
    // Keeping asks nothing and needs no permission.
    Effect.catchTag(["BoardOnOrder", "Forbidden"], Effect.die),
  );
