import {
  CurrentUser,
  dateText,
  Forbidden,
  InvalidState,
  type IsoDate,
  LinkedPurchaseLine,
  type PurchaseLineChange,
  unitCount,
  ValidationFailed,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

const LinkedRow = Schema.Struct({
  id: Schema.Int,
  poNo: Schema.Int,
  lineNo: Schema.Int,
  kind: Schema.Literals(["bought_in", "board"]),
  supplierName: Schema.String,
  quantity: Schema.Number,
  receivedQty: Schema.Number,
  unitCode: Schema.String,
  status: Schema.String,
  printedOn: Schema.NullOr(Schema.String),
});
export type LinkedRow = typeof LinkedRow.Type;
const decodeLinked = Schema.decodeUnknownEffect(Schema.Array(LinkedRow));

/**
 * PO lines bought for order line `lineId` or the board of its job `woNo`, still to come or
 * with goods received: back-to-back lines for the item (by the line, or by its job), and board
 * PO lines for the job. A back-to-back line complete with nothing received was closed unused
 * and is left out. With `lock`, the lines are locked for the caller's transaction.
 */
export const linkedPurchaseLines = Effect.fn("linkedPurchaseLines")(function* (
  sql: SqlClient.SqlClient,
  input: { readonly lineId: number; readonly woNo: number | null; readonly lock: boolean },
) {
  const woNo = input.woNo ?? -1;
  return yield* sql`
    SELECT pl.id, pl.po_no AS "poNo", pl.line_no AS "lineNo",
           CASE WHEN po.type = 'board' THEN 'board' ELSE 'bought_in' END AS kind,
           su.name AS "supplierName", pl.quantity::float8 AS quantity,
           pl.received_qty::float8 AS "receivedQty", pl.unit_code AS "unitCode", pl.status,
           to_char(po.printed_at, 'YYYY-MM-DD') AS "printedOn"
    FROM purchase_order_lines pl
    JOIN purchase_orders po ON po.po_no = pl.po_no
    JOIN suppliers su ON su.code = po.supplier_code
    WHERE pl.job_operation_id IS NULL
      AND ((po.type = 'back_to_back'
            AND (pl.sales_order_line_id = ${input.lineId} OR pl.works_order_no = ${woNo})
            AND pl.status <> 'cancelled'
            AND (pl.status <> 'complete' OR pl.received_qty > 0))
        OR (po.type = 'board' AND pl.works_order_no = ${woNo}
            AND pl.status IN ('open', 'part_received')))
    ORDER BY (po.type = 'board'), pl.po_no, pl.line_no
    ${input.lock ? sql`FOR UPDATE OF pl` : sql``}
  `.pipe(Effect.flatMap(decodeLinked), Effect.orDie);
});

const label = (line: LinkedRow) => `PO ${line.poNo} line ${line.lineNo}`;

/**
 * Why a PO line can be neither changed nor cancelled with its order line: goods have been
 * received on it, or its PO was printed and is locked (PCKs016). Null when it can be.
 */
export const whyLocked = (line: LinkedRow): string | null => {
  if (line.status === "complete") return `${label(line)} is complete`;
  if (line.receivedQty > 0) {
    return `${label(line)} has ${line.receivedQty.toLocaleString("en-CA")} received: change it on the PO`;
  }
  if (line.printedOn !== null) {
    return `PO ${line.poNo} was printed on ${dateText(line.printedOn)} and is locked: unlock it to change it`;
  }
  return null;
};

/** The new quantity of a board line when its job goes from `from` to `to`. */
const scaledBoard = (quantity: number, from: number, to: number) =>
  Math.max(Math.ceil((quantity * to) / from - 1e-9), 1);

/**
 * The linked lines as the amendment preview shows them: what the order line going from
 * `from` to `to` would make each (`proposedQuantity`), or why nothing does. A board line
 * follows the job, so only when `job` can change its quantity.
 */
export const previewLines = (
  lines: ReadonlyArray<LinkedRow>,
  change: {
    readonly from: number;
    readonly to: number;
    readonly job: { readonly quantity: number; readonly canFollow: boolean } | null;
  },
) =>
  lines.map((line) => {
    const locked = whyLocked(line);
    let proposedQuantity: number | null = null;
    let note = "";
    if (locked !== null) {
      note = locked;
    } else if (line.kind === "bought_in") {
      if (line.quantity === change.from) proposedQuantity = change.to;
      else
        note = `Ordered as ${line.quantity} ${unitCount(line.unitCode, line.quantity)}, not the order quantity`;
    } else if (change.job === null || !change.job.canFollow || change.job.quantity <= 0) {
      note = "The job's quantity is not changing";
    } else {
      proposedQuantity =
        change.to === change.job.quantity
          ? line.quantity
          : scaledBoard(line.quantity, change.job.quantity, change.to);
    }
    return new LinkedPurchaseLine({
      id: line.id,
      poNo: line.poNo,
      lineNo: line.lineNo,
      kind: line.kind,
      supplierName: line.supplierName,
      quantity: line.quantity,
      receivedQty: line.receivedQty,
      unitCode: line.unitCode,
      printedOn: line.printedOn as IsoDate | null,
      locked,
      proposedQuantity,
      note,
    });
  });

/** Recompute the given POs' status from their lines (as PurchasingRepo keeps it). */
const refreshStatus = (sql: SqlClient.SqlClient, poNos: ReadonlyArray<number>) =>
  poNos.length === 0
    ? Effect.void
    : sql`
        UPDATE purchase_orders po SET updated_at = now(), status = (
          SELECT CASE
            WHEN bool_and(l.status = 'cancelled') THEN 'cancelled'
            WHEN bool_and(l.status IN ('complete', 'cancelled')) THEN 'complete'
            ELSE 'open' END
          FROM purchase_order_lines l WHERE l.po_no = po.po_no)
        WHERE ${sql.in("po.po_no", [...new Set(poNos)])}
      `.pipe(Effect.asVoid, Effect.orDie);

const requirePurchasing = Effect.gen(function* () {
  if (!(yield* CurrentUser).can("purchasing.edit")) {
    return yield* new Forbidden({ permission: "purchasing.edit" });
  }
});

/**
 * Changes the linked PO lines the caller confirmed to their new quantities, in the caller's
 * transaction. Each must be one of `lines` and neither received on nor locked.
 */
export const changeLinkedLines = Effect.fn("changeLinkedLines")(function* (
  sql: SqlClient.SqlClient,
  lines: ReadonlyArray<LinkedRow>,
  changes: ReadonlyArray<PurchaseLineChange>,
) {
  const changing = [];
  for (const change of changes) {
    const line = lines.find((l) => l.id === change.id);
    if (!line) {
      return yield* new ValidationFailed({
        message: `PO line ${change.id} was not bought for this order line`,
      });
    }
    const locked = whyLocked(line);
    if (locked !== null) {
      return yield* new InvalidState({
        entity: "PurchaseOrderLine",
        key: String(line.id),
        message: locked,
      });
    }
    if (change.quantity !== line.quantity) changing.push({ line, quantity: change.quantity });
  }
  if (changing.length === 0) return;
  yield* requirePurchasing;
  for (const { line, quantity } of changing) {
    yield* sql`UPDATE purchase_order_lines SET quantity = ${quantity} WHERE id = ${line.id}`.pipe(
      Effect.orDie,
    );
  }
  yield* refreshStatus(
    sql,
    changing.map((c) => c.line.poNo),
  );
});

/**
 * The back-to-back lines of an order line being cancelled: cancelled with it when the caller
 * says so (`boughtInPo`), else the line is refused. Refused too when one has goods received
 * or its PO is locked. Joins the caller's transaction.
 */
export const cancelBoughtInLines = Effect.fn("cancelBoughtInLines")(function* (
  sql: SqlClient.SqlClient,
  lineId: number,
  lines: ReadonlyArray<LinkedRow>,
  boughtInPo: "cancel" | undefined,
) {
  const bought = lines.filter((l) => l.kind === "bought_in");
  if (bought.length === 0) return;
  const refuse = (message: string) =>
    new InvalidState({ entity: "SalesOrderLine", key: String(lineId), message });
  for (const line of bought) {
    const locked = whyLocked(line);
    if (locked !== null) return yield* refuse(`the item is bought in, and ${locked}`);
  }
  if (boughtInPo !== "cancel") {
    return yield* refuse(
      `the item is bought in on ${bought.map(label).join(", ")}: cancel the PO line with it`,
    );
  }
  yield* requirePurchasing;
  yield* sql`
    UPDATE purchase_order_lines SET status = 'cancelled', completed_at = now()
    WHERE ${sql.in(
      "id",
      bought.map((l) => l.id),
    )}
  `.pipe(Effect.orDie);
  yield* refreshStatus(
    sql,
    bought.map((l) => l.poNo),
  );
});
