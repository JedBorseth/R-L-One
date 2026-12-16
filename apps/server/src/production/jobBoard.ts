import {
  BoardOnOrder,
  type CancelLineBoardPo,
  CurrentUser,
  Forbidden,
  type IsoDate,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { StockLedger } from "../shared/StockLedger.ts";
import { BOARD_KINDS } from "./rows.ts";

const BoardLine = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  printedOn: Schema.NullOr(Schema.String),
});
const decodeBoardLines = Schema.decodeUnknownEffect(Schema.Array(BoardLine));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * Board and roll pallets held for job `woNo` (bought or received for it, or returned to its
 * pallet) go back to free stock, each with an allocation on its history. Joins the caller's
 * transaction.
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
  `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
  for (const pallet of pallets) {
    yield* ledger.allocate(pallet.id, null, reference).pipe(Effect.orDie);
  }
  return pallets.length;
});

/**
 * Settles the board of a job that is being cancelled (quote-to-invoice: cancelling a job left
 * its board allocated to it). Board PO lines still to come for the job are refused with
 * `BoardOnOrder` until the caller says what to do with them:
 *
 * - `cancel` (needs `purchasing.edit`) cancels each line nothing has been received on, on a PO
 *   that is not printed and locked;
 * - `keep`, and every line `cancel` leaves (part received, or on a locked PO), stays on order
 *   unlinked from the job, so its board comes in as free stock.
 *
 * Board held for the job goes back to free stock. Joins the caller's transaction.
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
  `.pipe(Effect.flatMap(decodeBoardLines), Effect.orDie);
  const cancel =
    boardPo === "cancel" ? open.filter((l) => l.receivedQty === 0 && l.printedOn === null) : [];
  if (open.length > 0) {
    const named = open.map((l) => `PO ${l.poNo} line ${l.lineNo}`).join(", ");
    if (boardPo === undefined) {
      return yield* new BoardOnOrder({
        worksOrderNo: woNo,
        lines: open.map((l) => ({
          poNo: l.poNo,
          lineNo: l.lineNo,
          quantity: l.quantity,
          receivedQty: l.receivedQty,
          printedOn: l.printedOn as IsoDate | null,
        })),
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
        WHERE ${sql.in(
          "id",
          cancel.map((l) => l.id),
        )}
      `.pipe(Effect.orDie);
      // A PO whose lines are all cancelled or complete is too (as PurchasingRepo keeps it).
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
        WHERE ${sql.in(
          "id",
          unlink.map((l) => l.id),
        )}
      `.pipe(Effect.orDie);
    }
  }
  yield* freeHeldBoard(sql, ledger, woNo, input.reference);
});

/**
 * A job cancelled without anyone being asked (a kit's component job nobody started): its
 * board on order stays on order and comes in as free stock, and board held for it is freed.
 */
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
