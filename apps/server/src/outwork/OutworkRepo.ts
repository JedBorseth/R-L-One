import {
  type CurrentUser,
  InvalidState,
  inchesText,
  type ListOutworkInput,
  NotFound,
  OutworkItem,
  OutworkSend,
  type PurchaseOrder,
  type QuotedOutwork,
  type RaiseLineOrderInput,
  type RaiseOutworkOrderInput,
  type RecordOutworkSendInput,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { costAt } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { startJob } from "../production/jobCompletion.ts";
import { isMaterialLine, WHOLE_ITEM_PO } from "../production/outworkSql.ts";
import { OUTSIDE_PROCESS, REMAINING_QTY, SHEET_COLUMNS } from "../production/rows.ts";
import { requireNoTimer } from "../production/runningTimers.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { actorId } from "../shared/Actor.ts";
import { boardNameSql } from "../shared/boardName.ts";
import { jsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { holdNumbers } from "../shared/Sequences.ts";

const decodeSends = Schema.decodeUnknownEffect(Schema.Array(OutworkSend));
const SendRow = Schema.Struct({
  ...OutworkSend.fields,
  createdAt: Schema.DateFromString,
});
const { quoted: _quoted, ...itemFields } = OutworkItem.fields;
/** What conversion kept of a quote's outside work on the item (quoting `QuotedOutsideWork`). */
const QuotedWork = Schema.Struct({
  process: Schema.String,
  label: Schema.String,
  supplier: Schema.String,
  currency: Schema.String,
  per: Schema.Literals(["piece", "order"]),
  cost: Schema.Number,
  costs: Schema.optionalKey(
    Schema.Array(Schema.Struct({ quantity: Schema.Number, cost: Schema.Number })),
  ),
  shipping: Schema.Number,
});
const ItemRow = Schema.Struct({
  ...itemFields,
  sends: Schema.Array(SendRow),
  quotedWork: Schema.NullOr(QuotedWork),
  jobQty: Schema.NullOr(Schema.Number),
});
const decodeItems = Schema.decodeUnknownEffect(Schema.Array(ItemRow));

const StepRow = Schema.Struct({
  id: Schema.Int,
  woNo: Schema.Int,
  jobStatus: Schema.String,
  complete: Schema.Boolean,
  processCode: Schema.NullOr(Schema.String),
  bookings: Schema.Int,
  remainingQty: Schema.Number,
  plannedQty: Schema.Number,
  openPoNos: Schema.Array(Schema.Int),
  wholeItemPoNo: Schema.NullOr(Schema.Int),
  /** Part number and description, for the PO line. */
  item: Schema.String,
  /** The job's press sheet, how many blanks come out of it, and its board; blank when unknown. */
  sheetWidth16ths: Schema.NullOr(Schema.Number),
  sheetLength16ths: Schema.NullOr(Schema.Number),
  numberUp: Schema.Int,
  board: Schema.String,
  colours: Schema.Array(Schema.String),
  quotedLabel: Schema.NullOr(Schema.String),
});
const decodeSteps = Schema.decodeUnknownEffect(Schema.Array(StepRow));

const LineRow = Schema.Struct({
  id: Schema.Int,
  status: Schema.String,
  woNo: Schema.NullOr(Schema.Int),
  jobStatus: Schema.NullOr(Schema.String),
  isKit: Schema.Boolean,
  started: Schema.Boolean,
  /** Live purchase orders already buying the line. */
  buyingPoNos: Schema.Array(Schema.Int),
  /** Live purchase orders for the job: its board, or steps done outside. */
  jobPoNos: Schema.Array(Schema.Int),
});
const decodeLines = Schema.decodeUnknownEffect(Schema.Array(LineRow));

const PoLineRow = Schema.Struct({
  id: Schema.Int,
  status: Schema.String,
  outwork: Schema.Boolean,
  woNo: Schema.NullOr(Schema.Int),
});
const decodePoLines = Schema.decodeUnknownEffect(Schema.Array(PoLineRow));
const decodeSent = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ qty: Schema.Number })));
const decodeText = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ description: Schema.String })),
);

const SEND_COLUMNS = `
  os.id, os.po_line_id AS "poLineId", os.quantity::float8 AS quantity,
  os.sent_on::text AS "sentOn", os.notes, os.created_at AS "createdAt"`;

/** The PO line columns of an outwork item, for a line `pol` of order `po` from supplier `su`. */
const PO_COLUMNS = `
  (CASE WHEN pol.status = 'complete' THEN 'back'
        WHEN pol.received_qty > 0 THEN 'part_back'
        WHEN sent.qty > 0 THEN 'out' ELSE 'ordered' END) AS status,
  pol.id AS "poLineId", pol.po_no AS "poNo", su.code AS "supplierCode",
  su.name AS "supplierName", pol.quantity::float8 AS quantity, pol.unit_code AS "unitCode",
  sent.qty::float8 AS "sentQty", pol.received_qty::float8 AS "receivedQty",
  pol.due_on::text AS "dueBackOn",
  ${jsonRows(`SELECT ${SEND_COLUMNS} FROM outwork_sends os WHERE os.po_line_id = pol.id`, "x.id")}
    AS sends`;

const PO_JOINS = `
  JOIN purchase_orders po ON po.po_no = pol.po_no
  JOIN suppliers su ON su.code = po.supplier_code
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(s.quantity), 0) AS qty FROM outwork_sends s WHERE s.po_line_id = pol.id
  ) sent`;

/** Quoted outside work at a job's quantity. Work nobody had priced yet has no price. */
const quotedAt = (work: typeof QuotedWork.Type, quantity: number): QuotedOutwork => {
  const price = costAt(work, quantity);
  return {
    label: work.label,
    supplier: work.supplier,
    currencyCode: work.currency,
    per: work.per,
    price: price > 0 ? price : null,
    shipping: work.shipping > 0 ? work.shipping : null,
  };
};

/** Who and what a step of job `w` is for, with `JOB_JOINS`. */
const JOB_COLUMNS = `
  w.wo_no AS "woNo", l.order_no AS "orderNo", l.line_no AS "lineNo",
  coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
  c.code AS "customerCode", c.name AS "customerName", p.part_no AS "partNo",
  coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
    AS description,
  w.due_on::text AS "jobDueOn"`;
/**
 * What the quote priced outside step `o` of job `w` at: the item's outside work of its process,
 * the first of them for the job's first such step, the second for the next.
 */
const QUOTED_WORK = `(
  SELECT q.work FROM spec_versions qv
  CROSS JOIN LATERAL (
    SELECT x.work, row_number() OVER (ORDER BY x.n) AS nth
    FROM jsonb_array_elements(qv.outside_work) WITH ORDINALITY x (work, n)
    WHERE x.work ->> 'process' = o.outside_process_code) q
  WHERE qv.id = p.spec_version_id
    AND q.nth = 1 + (SELECT count(*) FROM job_operations qo
                     WHERE qo.wo_no = o.wo_no AND qo.seq < o.seq
                       AND qo.outside_process_code = o.outside_process_code))`;
const STEP_COLUMNS = `
  o.id AS "operationId", o.seq, o.outside_process_code AS "processCode",
  ${OUTSIDE_PROCESS} AS process,
  (CASE WHEN o.completed_at IS NULL THEN ${REMAINING_QTY} ELSE 0 END)::float8
    AS "stepRemainingQty", ${QUOTED_WORK} AS "quotedWork", w.quantity::float8 AS "jobQty"`;
const JOB_JOINS = `
  JOIN works_orders w ON w.wo_no = o.wo_no
  JOIN parts p ON p.id = w.part_id
  LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
  LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
  LEFT JOIN sales_orders so ON so.order_no = l.order_no
  LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)`;

/**
 * Work suppliers do for us (domain Outwork.ts): raising the purchase order for a job step or
 * a whole order line, recording what is sent out, and listing what is with whom. The orders
 * themselves, and goods coming back on them, are `PurchasingRepo`'s; `returns.ts` passes a
 * return on to the job.
 */
export class OutworkRepo extends Context.Service<
  OutworkRepo,
  {
    readonly list: (input: ListOutworkInput) => Effect.Effect<ReadonlyArray<OutworkItem>>;
    readonly raiseStep: (
      input: RaiseOutworkOrderInput,
    ) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
    readonly raiseLine: (
      input: RaiseLineOrderInput,
    ) => Effect.Effect<
      PurchaseOrder,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
    readonly send: (
      input: RecordOutworkSendInput,
    ) => Effect.Effect<OutworkSend, NotFound | InvalidState | ValidationFailed, CurrentUser>;
  }
>()("rl-one/outwork/OutworkRepo") {
  static readonly layer = Layer.effect(
    OutworkRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const purchasing = yield* PurchasingRepo;

      const list = Effect.fn("OutworkRepo.list")(function* (input: ListOutworkInput) {
        const jobFilters = [
          ...(input.woNo === undefined ? [] : [sql`w.wo_no = ${input.woNo}`]),
          ...(input.orderNo === undefined ? [] : [sql`l.order_no = ${input.orderNo}`]),
        ];
        const openLine = input.openOnly ? [sql`pol.status IN ('open', 'part_received')`] : [];
        const rows = yield* sql`
          SELECT * FROM (
            -- Steps on a purchase order.
            SELECT 'step' AS kind, ${sql.literal(PO_COLUMNS)}, ${sql.literal(JOB_COLUMNS)},
                   ${sql.literal(STEP_COLUMNS)}
            FROM purchase_order_lines pol
            ${sql.literal(PO_JOINS)}
            JOIN job_operations o ON o.id = pol.job_operation_id
            ${sql.literal(JOB_JOINS)}
            WHERE ${sql.and([sql`pol.status <> 'cancelled'`, ...openLine, ...jobFilters])}
            UNION ALL
            -- Steps still to order, or to order again for what did not come back.
            SELECT 'step', 'to_order', NULL, NULL, NULL, NULL, 0, NULL, 0, 0, NULL, '[]'::json,
                   ${sql.literal(JOB_COLUMNS)}, ${sql.literal(STEP_COLUMNS)}
            FROM job_operations o
            ${sql.literal(JOB_JOINS)}
            WHERE ${sql.and([
              sql`o.outside_process_code IS NOT NULL AND o.completed_at IS NULL`,
              sql`w.status IN ('open', 'in_progress')`,
              sql.literal(`${WHOLE_ITEM_PO} IS NULL`),
              sql`NOT EXISTS (SELECT 1 FROM purchase_order_lines x
                              WHERE x.job_operation_id = o.id
                                AND x.status IN ('open', 'part_received'))`,
              ...jobFilters,
            ])}
            UNION ALL
            -- Order lines bought whole.
            SELECT 'whole_item', ${sql.literal(PO_COLUMNS)},
                   w.wo_no, l.order_no, l.line_no,
                   coalesce(nullif(l.customer_po, ''), so.customer_po, ''),
                   c.code, c.name, p.part_no,
                   coalesce(nullif(l.description, ''), p.description, ''),
                   l.due_on::text, NULL, NULL, NULL, NULL, NULL, NULL::jsonb, NULL
            FROM purchase_order_lines pol
            ${sql.literal(PO_JOINS)}
            JOIN sales_order_lines l ON l.id = pol.sales_order_line_id
            JOIN sales_orders so ON so.order_no = l.order_no
            JOIN customers c ON c.code = so.customer_code
            JOIN parts p ON p.id = l.part_id
            LEFT JOIN works_orders w ON w.wo_no = pol.works_order_no
            WHERE ${sql.and([
              sql`po.type = 'back_to_back' AND pol.status <> 'cancelled'`,
              ...openLine,
              ...jobFilters,
            ])}
          ) x
          ORDER BY (x.status = 'back'), (x.status <> 'to_order'),
                   coalesce(x."dueBackOn", x."jobDueOn"), x."poNo", x."woNo", x.seq
          LIMIT 500
        `.pipe(Effect.flatMap(decodeItems), Effect.orDie);
        return rows.map(
          ({ quotedWork, jobQty, ...row }) =>
            new OutworkItem({
              ...row,
              sends: row.sends.map((send) => new OutworkSend(send)),
              quoted: quotedWork === null ? null : quotedAt(quotedWork, jobQty ?? 0),
            }),
        );
      });

      const jobState = (woNo: number, message: string) =>
        new InvalidState({ entity: "WorksOrder", key: String(woNo), message });
      const opState = (id: number, message: string) =>
        new InvalidState({ entity: "JobOperation", key: String(id), message });

      const raiseStep = Effect.fn("OutworkRepo.raiseStep")(
        function* (input: RaiseOutworkOrderInput) {
          yield* holdNumbers(sql, "purchase");
          // Locked first, then read: read in the locking statement, a PO raised for the step
          // while this waited would be missed and two requests could both raise one.
          yield* sql`
            SELECT o.id FROM job_operations o JOIN works_orders w ON w.wo_no = o.wo_no
            WHERE o.id = ${input.operationId}
            FOR UPDATE OF w, o
          `.pipe(Effect.orDie);
          const [step] = yield* sql`
            SELECT o.id, o.wo_no AS "woNo", w.status AS "jobStatus",
                   o.completed_at IS NOT NULL AS complete, o.outside_process_code AS "processCode",
                   (SELECT count(*) FROM production_bookings b
                    WHERE b.job_operation_id = o.id)::int AS bookings,
                   ${sql.literal(REMAINING_QTY)} AS "remainingQty",
                   o.planned_qty::float8 AS "plannedQty",
                   ARRAY(SELECT DISTINCT pl.po_no FROM purchase_order_lines pl
                         WHERE pl.job_operation_id = o.id AND pl.status IN ('open', 'part_received')
                         ORDER BY pl.po_no) AS "openPoNos",
                   ${sql.literal(WHOLE_ITEM_PO)} AS "wholeItemPoNo",
                   trim(p.part_no || ' ' || coalesce(nullif(p.description, ''), v.description, ''))
                     AS item,
                   ${sql.literal(SHEET_COLUMNS)},
                   greatest(coalesce(v.number_out_deckle * v.number_out_chop, 1), 1) AS "numberUp",
                   coalesce(v.colours, '{}') AS colours, ${sql.literal(QUOTED_WORK)} ->> 'label' AS "quotedLabel",
                   coalesce((SELECT ${sql.literal(boardNameSql("m.grade", "m.flute_code"))}
                             FROM materials m WHERE m.id = coalesce(
                     (SELECT bp.material_id FROM parts bp WHERE bp.id = v.stock_board_part_id),
                     (SELECT sm.material_id FROM supplier_materials sm
                      WHERE sm.id = v.supplier_material_id))), '') AS board
            FROM job_operations o
            JOIN works_orders w ON w.wo_no = o.wo_no
            JOIN parts p ON p.id = w.part_id
            LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
            WHERE o.id = ${input.operationId}
            FOR UPDATE OF w, o
          `.pipe(Effect.flatMap(decodeSteps), Effect.orDie);
          if (!step) {
            return yield* new NotFound({
              entity: "JobOperation",
              key: String(input.operationId),
            });
          }
          if (step.jobStatus === "complete" || step.jobStatus === "cancelled") {
            return yield* jobState(step.woNo, `job is ${step.jobStatus}`);
          }
          if (step.complete) return yield* opState(step.id, "operation is complete");
          if (step.wholeItemPoNo !== null) {
            return yield* jobState(
              step.woNo,
              `the whole item is being bought on PO ${step.wholeItemPoNo}`,
            );
          }
          if (step.openPoNos.length > 0) {
            return yield* opState(step.id, `the step is on PO ${step.openPoNos.join(", ")}`);
          }
          const processCode = input.outsideProcessCode ?? step.processCode;
          if (processCode === null) {
            return yield* new ValidationFailed({ message: "say what the supplier is to do" });
          }
          yield* references.check("outsideProcessCode", "outside_process", processCode);
          if (step.processCode === null && step.bookings > 0) {
            return yield* opState(
              step.id,
              "part of the step is booked in-house; add a step for the part that goes out",
            );
          }
          if (processCode !== step.processCode) {
            yield* requireNoTimer(sql, { woNo: step.woNo, operationId: step.id });
            // The step leaves the plan: a supplier's due date takes its place.
            yield* sql`
              UPDATE job_operations
              SET outside_process_code = ${processCode}, planned_on = NULL, sequence_on_day = NULL,
                  date_locked = false
              WHERE id = ${step.id}
            `.pipe(Effect.orDie);
          }
          const [process] = yield* sql`
            SELECT coalesce(nullif(description, ''), code) AS description FROM reference_codes
            WHERE kind = 'outside_process' AND code = ${processCode}
          `.pipe(Effect.flatMap(decodeText), Effect.orDie);
          // The line covers what is left of the step, whatever it is counted in: sheets that
          // make two boxes each, or one LOT.
          const covers = step.remainingQty > 0 ? step.remainingQty : step.plannedQty;
          const sheets = [
            input.onSheets === undefined ? "" : `on ${input.onSheets.toLocaleString("en-CA")}`,
            step.sheetWidth16ths && step.sheetLength16ths
              ? `sheets ${inchesText(step.sheetWidth16ths / 16)} × ${inchesText(step.sheetLength16ths / 16)} in`
              : "sheets",
            step.board,
            step.numberUp > 1 ? `${step.numberUp} up` : "",
          ].filter(Boolean);
          const processName = process?.description ?? processCode;
          // A printer is told what to print; whoever else, what the quote called the work.
          const colours = step.colours.map((c) => c.trim()).filter(Boolean);
          const detail = [
            step.quotedLabel !== null &&
            step.quotedLabel.toLowerCase() !== processName.toLowerCase()
              ? step.quotedLabel
              : "",
            /print/i.test(`${processCode} ${processName}`) && colours.length > 0
              ? `prints ${colours.join(", ")}`
              : "",
          ].filter(Boolean);
          const line = {
            description:
              input.description?.trim() ||
              `${processName}${detail.length > 0 ? ` (${detail.join("; ")})` : ""}: ${step.item}${
                input.inSheets || input.onSheets !== undefined
                  ? ` (${sheets.join(", ").replace(/^(on [\d,]+), sheets/, "$1 sheets")})`
                  : ""
              }`,
            quantity: input.quantity,
            unitCode: input.unitCode ?? "EAC",
            price: input.price,
            dueOn: input.dueOn,
            worksOrderNo: step.woNo,
            jobOperation: {
              id: step.id,
              qtyEach: covers > 0 ? covers / input.quantity : 1,
              inSheets: input.inSheets ?? false,
            },
          };
          const withShipping = Effect.fnUntraced(function* (order: PurchaseOrder) {
            if (!input.shipping) return order;
            return yield* purchasing.setPurchaseOrderCharges(order.poNo, [
              ...order.charges.map((c) => ({
                id: c.id,
                ...(c.chargeType === null ? {} : { chargeType: c.chargeType }),
                description: c.description,
                value: c.value ?? 0,
              })),
              { description: `Shipping, job ${step.woNo}`, value: input.shipping },
            ]);
          });
          // Called off against the supplier's blanket PO: a new line on it (WIPm007).
          if (input.blanketPoNo !== undefined) {
            const called = yield* purchasing.addCallOffLine({
              poNo: input.blanketPoNo,
              supplierCode: input.supplierCode,
              line,
            });
            return yield* withShipping(called);
          }
          const raised = yield* purchasing.createPurchaseOrder({
            type: "sundry",
            category: "out_work",
            supplierCode: input.supplierCode,
            ...(input.notes === undefined ? {} : { notes: input.notes }),
            lines: [line],
          });
          return yield* withShipping(raised);
        },
        sql.withTransaction,
        // Only stocked-product lines are checked for their spec's latest version.
        Effect.catchTag(["SqlError", "NotLatestSpecVersion"], Effect.die),
      );

      const raiseLine = Effect.fn("OutworkRepo.raiseLine")(
        function* (input: RaiseLineOrderInput) {
          yield* holdNumbers(sql, "purchase");
          const lineState = (message: string) =>
            new InvalidState({
              entity: "SalesOrderLine",
              key: String(input.salesOrderLineId),
              message,
            });
          yield* sql`
            SELECT wo_no FROM works_orders WHERE sales_order_line_id = ${input.salesOrderLineId}
            FOR UPDATE
          `.pipe(Effect.orDie);
          // The line too, before it is read: a line with no job has no job row to lock, and a
          // PO raised for it while this waited would be missed by the read below.
          yield* sql`
            SELECT id FROM sales_order_lines WHERE id = ${input.salesOrderLineId} FOR UPDATE
          `.pipe(Effect.orDie);
          const [line] = yield* sql`
            SELECT l.id, l.status, w.wo_no AS "woNo", w.status AS "jobStatus",
                   EXISTS (SELECT 1 FROM kit_job_components k WHERE k.kit_wo_no = w.wo_no) AS "isKit",
                   (EXISTS (SELECT 1 FROM production_bookings b
                            JOIN job_operations o ON o.id = b.job_operation_id
                            WHERE o.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM job_operations o
                               WHERE o.wo_no = w.wo_no AND o.booked_qty + o.scrapped_qty > 0))
                     AS started,
                   ARRAY(SELECT DISTINCT pl.po_no FROM purchase_order_lines pl
                         JOIN purchase_orders po ON po.po_no = pl.po_no
                         WHERE pl.sales_order_line_id = l.id AND po.type = 'back_to_back'
                           AND pl.status IN ('open', 'part_received')
                         ORDER BY pl.po_no) AS "buyingPoNos",
                   ARRAY(SELECT DISTINCT pl.po_no FROM purchase_order_lines pl
                         WHERE pl.works_order_no = w.wo_no
                           AND pl.status IN ('open', 'part_received')
                           AND (${sql.literal(isMaterialLine("pl"))}
                                OR pl.job_operation_id IS NOT NULL)
                         ORDER BY pl.po_no) AS "jobPoNos"
            FROM sales_order_lines l
            LEFT JOIN works_orders w ON w.sales_order_line_id = l.id
            WHERE l.id = ${input.salesOrderLineId}
            FOR UPDATE OF l
          `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
          if (!line) {
            return yield* new NotFound({
              entity: "SalesOrderLine",
              key: String(input.salesOrderLineId),
            });
          }
          if (line.status !== "open") return yield* lineState(`line is ${line.status}`);
          if (line.buyingPoNos.length > 0) {
            return yield* lineState(`the line is on PO ${line.buyingPoNos.join(", ")}`);
          }
          const hasJob = line.woNo !== null && line.jobStatus !== "cancelled";
          if (hasJob && line.jobStatus === "complete") {
            return yield* lineState(`job ${line.woNo} has already made it`);
          }
          if (hasJob && line.isKit) {
            return yield* lineState("a kit is assembled from its components, not bought whole");
          }
          if (hasJob && line.started) {
            return yield* lineState(
              `job ${line.woNo} has started: send its remaining steps out instead`,
            );
          }
          if (hasJob && line.woNo !== null) yield* requireNoTimer(sql, { woNo: line.woNo });
          if (hasJob && line.jobPoNos.length > 0) {
            return yield* lineState(
              `job ${line.woNo} has material or a step on PO ${line.jobPoNos.join(", ")}: cancel those lines on the PO first`,
            );
          }
          return yield* purchasing.createPurchaseOrder({
            type: "back_to_back",
            supplierCode: input.supplierCode,
            ...(input.notes === undefined ? {} : { notes: input.notes }),
            lines: [
              {
                salesOrderLineId: line.id,
                quantity: input.quantity,
                unitCode: input.unitCode ?? "EAC",
                price: input.price,
                dueOn: input.dueOn,
                ...(input.description?.trim() ? { description: input.description.trim() } : {}),
                ...(input.supplierRef?.trim() ? { supplierRef: input.supplierRef.trim() } : {}),
                ...(hasJob && line.woNo !== null ? { worksOrderNo: line.woNo } : {}),
              },
            ],
          });
        },
        sql.withTransaction,
        Effect.catchTag(["SqlError", "NotLatestSpecVersion"], Effect.die),
      );

      const send = Effect.fn("OutworkRepo.send")(
        function* (input: RecordOutworkSendInput) {
          const read = (where: ReturnType<typeof sql.and>) =>
            sql`SELECT ${sql.literal(SEND_COLUMNS)} FROM outwork_sends os WHERE ${where}`.pipe(
              Effect.flatMap(decodeSends),
              Effect.orDie,
            );
          const [line] = yield* sql`
            SELECT pol.id, pol.status, pol.works_order_no AS "woNo",
                   (pol.job_operation_id IS NOT NULL OR po.type = 'back_to_back') AS outwork
            FROM purchase_order_lines pol JOIN purchase_orders po ON po.po_no = pol.po_no
            WHERE pol.id = ${input.poLineId}
            FOR UPDATE OF pol
          `.pipe(Effect.flatMap(decodePoLines), Effect.orDie);
          if (!line) {
            return yield* new NotFound({
              entity: "PurchaseOrderLine",
              key: String(input.poLineId),
            });
          }
          if (input.idempotencyKey !== undefined) {
            const [existing] = yield* read(
              sql.and([sql`os.idempotency_key = ${input.idempotencyKey}`]),
            );
            if (existing) return existing;
          }
          if (!line.outwork) {
            return yield* new ValidationFailed({
              message: "nothing is sent out against this line: it is not outwork",
            });
          }
          if (line.status === "complete" || line.status === "cancelled") {
            return yield* new InvalidState({
              entity: "PurchaseOrderLine",
              key: String(line.id),
              message: `The line is ${line.status}`,
            });
          }
          if (input.quantity === 0) {
            return yield* new ValidationFailed({ message: "enter the quantity sent" });
          }
          // Summed after the lock: summed in the locking statement, a take-back committed while
          // it waited would be missed and two could take back more than was sent.
          const [sent] = yield* sql`
            SELECT coalesce(sum(quantity), 0)::float8 AS qty FROM outwork_sends
            WHERE po_line_id = ${line.id}
          `.pipe(Effect.flatMap(decodeSent), Effect.orDie);
          const sentQty = sent?.qty ?? 0;
          if (sentQty + input.quantity < 0) {
            return yield* new ValidationFailed({
              message: `only ${sentQty} was sent, so no more than that can be taken back`,
            });
          }
          const inserted = yield* sql<{ id: number }>`
            INSERT INTO outwork_sends (po_line_id, quantity, sent_on, notes, idempotency_key,
                                       created_by)
            VALUES (${line.id}, ${input.quantity},
                    coalesce(${input.sentOn ?? null}::date, current_date),
                    ${input.notes?.trim() ?? ""}, ${input.idempotencyKey ?? null},
                    ${yield* actorId})
            RETURNING id
          `;
          if (line.woNo !== null && input.quantity > 0) yield* startJob(sql, line.woNo);
          const [row] = yield* read(sql.and([sql`os.id = ${inserted[0]!.id}`]));
          return row!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return OutworkRepo.of({ list, raiseStep, raiseLine, send });
    }),
  );
}
