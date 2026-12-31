import {
  BoughtInLineToOrder,
  type IsoDate,
  JobBoardStatus,
  type JobBoardStatusInput,
  JobWithoutRoute,
  type WorkQueues,
} from "@rl-one/domain";
import { BOUGHT_TO_SIZE, UNROUTED, unroutedText } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { RETURN_TO_CREDIT } from "../despatch/returnsToCredit.ts";
import { PALLETS_TO_CREDIT_COUNT } from "../finance/PalletBalances.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { IN_HOUSE } from "../production/outworkSql.ts";
import { BOARD_ORDER_IS_JOB, BOARD_ORDER_TO_PRINT } from "../purchasing/boardOrderKind.ts";
import { buyingRates } from "../purchasing/buyingRate.ts";
import { EXPECTED_ON } from "../purchasing/expectedOn.ts";
import { SUNDRY_POS_NOT_SENT_WHERE } from "../purchasing/sendState.ts";
import { QUOTE_REQUEST_STATUS } from "../quote-requests/QuoteRequestNotices.ts";
import { AWAITS_CONVERSION } from "../quoting/QuoteRepo.ts";
import { ACK_CHANGED } from "../sales/ackChanged.ts";
import { PREPAYMENT_DUE } from "../sales/prepayment.ts";
import { BILLED_NOT_SHIPPED } from "../shared/BilledNotShipped.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { SAMPLE_MAKING } from "../specs/sampleSql.ts";
import { INK_BELOW_MIN_COUNT, INK_TO_ORDER_COUNT, jobInk } from "../stock/inkSql.ts";
import {
  jobTooling,
  NEEDS_TO_ORDER_WHERE,
  TOOLING_POS_NOT_SENT_WHERE,
  TOOLS_TO_REPAIR_COUNT,
} from "../tooling/toolingSql.ts";
import { OPEN_PROBLEM } from "../transport/deliveryProblems.ts";
import { PICKUP_WAITING } from "../transport/pickups.ts";
import { BOARD_JOBS_FROM, BOARD_PO_NOS, BOARD_TO_ISSUE, boardState } from "./boardSql.ts";

/**
 * Every queue count but quotes to approve, which follow `QuoteRepo`'s approval rules,
 * customer requests, which `PortalRequestRepo` counts, and roll stock to order, which
 * `RollStockRepo` works out from each job's best roll width.
 */
export type QueueCounts = Omit<
  WorkQueues,
  "quotesToApprove" | "customerRequests" | "rollStockToOrder"
>;

const decodeCounts = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      quotesToConvert: Schema.Int,
      specsToApprove: Schema.Int,
      quoteRequestsToPrice: Schema.Int,
      quoteRequestsLate: Schema.Int,
      ordersToAcknowledge: Schema.Int,
      jobsNeedingBoard: Schema.Int,
      boardDecisionsAwaiting: Schema.Int,
      boardDecisionsToProcess: Schema.Int,
      boardDecisionsReturned: Schema.Int,
      boughtInToOrder: Schema.Int,
      stockBoardToReorder: Schema.Int,
      inkToOrder: Schema.Int,
      inkBelowMinimum: Schema.Int,
      stockBoardOrdersToPrint: Schema.Int,
      jobBoardOrdersToPrint: Schema.Int,
      latePurchaseOrderLines: Schema.Int,
      boardToIssue: Schema.Int,
      jobsToBookToStock: Schema.Int,
      linesReadyToShip: Schema.Int,
      despatchesMissingProof: Schema.Int,
      deliveriesWithProblem: Schema.Int,
      returnsToCredit: Schema.Int,
      palletsToCredit: Schema.Int,
      ordersToPrepay: Schema.Int,
      pickupsWaiting: Schema.Int,
      myCrmTasksDue: Schema.Int,
      quotesAwaitingReply: Schema.Int,
      samplesToMake: Schema.Int,
      samplesToSend: Schema.Int,
      samplesAwaitingReply: Schema.Int,
      planArrears: Schema.Int,
      jobsWithoutRoute: Schema.Int,
      goodsDueToday: Schema.Int,
      supplierFollowUps: Schema.Int,
      tripsToday: Schema.Int,
      invoicesToIssue: Schema.Int,
      invoicesToPost: Schema.Int,
      billedNotShipped: Schema.Int,
      supplierInvoicesToPost: Schema.Int,
      toolingToOrder: Schema.Int,
      toolingPosNotSent: Schema.Int,
      toolingToRepair: Schema.Int,
      sundryPosNotSent: Schema.Int,
      floorProblemsOpen: Schema.Int,
    }),
  ),
);
/**
 * Open or in-progress jobs `w` with no operations, so on no machine's plan. A job bought whole
 * from a supplier on a back-to-back PO has no steps of our own to plan, and neither has a piece
 * bought cut to size.
 */
const NO_ROUTE_WHERE = `w.status IN ('open', 'in_progress')
  AND NOT EXISTS (SELECT 1 FROM job_operations o WHERE o.wo_no = w.wo_no)
  AND position('${BOUGHT_TO_SIZE}' IN w.job_notes) = 0
  AND NOT EXISTS (
    SELECT 1 FROM purchase_order_lines bl
    JOIN purchase_orders bo ON bo.po_no = bl.po_no
    WHERE bl.works_order_no = w.wo_no AND bo.type = 'back_to_back'
      AND bl.status <> 'cancelled')`;

const decodeBoard = Schema.decodeUnknownEffect(Schema.Array(JobBoardStatus));
const { machineToChoose: _, ...noRouteFields } = JobWithoutRoute.fields;
const decodeNoRoute = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ ...noRouteFields, jobNotes: Schema.String })),
);
const decodeBoughtIn = Schema.decodeUnknownEffect(Schema.Array(BoughtInLineToOrder));

/**
 * Open bought-in order lines `l` (with order `so`) and what is left to order on each: the
 * quantity less what is on PO lines for it (received or not) or has shipped, whichever is more.
 */
const BOUGHT_IN_FROM = `
  sales_order_lines l
  JOIN sales_orders so ON so.order_no = l.order_no
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(pol.quantity), 0)::float8 AS ordered
    FROM purchase_order_lines pol
    WHERE pol.sales_order_line_id = l.id AND pol.status <> 'cancelled'
  ) po
  CROSS JOIN LATERAL (
    SELECT greatest(l.quantity - greatest(po.ordered, l.despatched_qty), 0)::float8 AS to_order
  ) t`;
/**
 * Stock board sizes due a re-order, as Board stock (`StockBoardPurchasing`, `stockBoardLevel`)
 * works it out: free sheets plus sheets on order for stock below the minimum, or at or below the
 * re-order level.
 */
const STOCK_BOARD_TO_REORDER = `
  parts p
  CROSS JOIN LATERAL (
    SELECT coalesce((SELECT sum(pl.quantity) FROM pallets pl
                     WHERE pl.part_id = p.id AND pl.quantity > 0
                       AND pl.works_order_no IS NULL), 0)
         + coalesce((SELECT sum(greatest(ol.quantity - ol.received_qty, 0))
                     FROM purchase_order_lines ol
                     WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
                       AND ol.works_order_no IS NULL), 0) AS available
  ) a
  WHERE p.kind = 'board' AND p.is_stock_board AND p.active
    AND p.deckle_16ths > 0 AND p.chop_16ths > 0
    AND ((p.min_stock > 0 AND a.available < p.min_stock)
         OR (p.reorder_level > 0 AND a.available <= p.reorder_level))`;

/** The "Stock board below min" queue, and the "To order" page's Stock sheets tab. */
export const STOCK_BOARD_TO_REORDER_COUNT = `(SELECT count(*)::int FROM ${STOCK_BOARD_TO_REORDER})`;

/** Outstanding jobs whose board is still to order: "Jobs needing board", and the Board tab. */
export const JOBS_NEEDING_BOARD_COUNT = `(SELECT count(*)::int FROM ${BOARD_JOBS_FROM}
  WHERE w.status IN ('open', 'in_progress') AND ${boardState("CURRENT_DATE")} = 'to_order')`;

/** New dies and plates won quotes need, with no tooling PO yet ("Tooling to order"). */
export const TOOLING_TO_ORDER_COUNT = `(SELECT count(*)::int FROM tooling_needs n
  WHERE ${NEEDS_TO_ORDER_WHERE})`;

const BOUGHT_IN_WHERE = `l.order_type = 'bought_in' AND l.status = 'open' AND so.status = 'open'
  AND t.to_order > 0`;

/**
 * The queues behind "whose turn is it" (docs/quote-to-invoice-gaps.md, "Across every step"),
 * each as small as the screen that shows it needs: counts for the dashboard, and the few lists
 * no other screen gives (a job's board, jobs with no route, bought-in lines to order).
 */
export class QueueRepo extends Context.Service<
  QueueRepo,
  {
    /** `email`: the signed-in user's, whose CRM tasks are counted. */
    readonly counts: (asOf: IsoDate, email: string) => Effect.Effect<QueueCounts>;
    readonly boardStatus: (
      input: JobBoardStatusInput,
    ) => Effect.Effect<ReadonlyArray<JobBoardStatus>>;
    /** Jobs with no steps, and jobs with quoted steps nobody chose a machine for. */
    readonly jobsWithoutRoute: () => Effect.Effect<ReadonlyArray<JobWithoutRoute>>;
    readonly boughtInToOrder: (
      salesOrderLineIds?: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<BoughtInLineToOrder>>;
  }
>()("rl-one/queues/QueueRepo") {
  static readonly layer = Layer.effect(
    QueueRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const counts = Effect.fn("QueueRepo.counts")(function* (asOf: IsoDate, email: string) {
        const [row] = yield* sql`
          SELECT
            (SELECT count(*)::int FROM specs s
             JOIN spec_versions v ON v.spec_id = s.id AND v.version_no = s.latest_version
             WHERE NOT s.archived AND v.status IN ('pending', 'unapproved'))
              AS "specsToApprove",
            (SELECT count(*)::int FROM quote_requests r
             WHERE ${sql.literal(QUOTE_REQUEST_STATUS)} IN ('new', 'quoting'))
              AS "quoteRequestsToPrice",
            (SELECT count(*)::int FROM quote_requests r
             WHERE r.due_on < ${asOf}::date
               AND ${sql.literal(QUOTE_REQUEST_STATUS)} IN ('new', 'quoting'))
              AS "quoteRequestsLate",
            (SELECT count(*)::int FROM sales_orders so
             WHERE so.status = 'open'
               AND (so.ack_sent_at IS NULL OR ${sql.literal(ACK_CHANGED("so"))}))
              AS "ordersToAcknowledge",
            ${sql.literal(JOBS_NEEDING_BOARD_COUNT)} AS "jobsNeedingBoard",
            (SELECT count(*)::int FROM board_decisions d WHERE d.status = 'awaiting_decision')
              AS "boardDecisionsAwaiting",
            (SELECT count(*)::int FROM board_decisions d WHERE d.status = 'decided')
              AS "boardDecisionsToProcess",
            (SELECT count(*)::int FROM board_decisions d WHERE d.status = 'returned')
              AS "boardDecisionsReturned",
            (SELECT count(*)::int FROM ${sql.literal(BOUGHT_IN_FROM)}
             WHERE ${sql.literal(BOUGHT_IN_WHERE)})
              AS "boughtInToOrder",
            ${sql.literal(STOCK_BOARD_TO_REORDER_COUNT)} AS "stockBoardToReorder",
            (SELECT count(*)::int FROM purchase_orders po
             WHERE ${sql.literal(BOARD_ORDER_TO_PRINT)} AND NOT ${sql.literal(BOARD_ORDER_IS_JOB)})
              AS "stockBoardOrdersToPrint",
            (SELECT count(*)::int FROM purchase_orders po
             WHERE ${sql.literal(BOARD_ORDER_TO_PRINT)} AND ${sql.literal(BOARD_ORDER_IS_JOB)})
              AS "jobBoardOrdersToPrint",
            (SELECT count(*)::int FROM purchase_order_lines pol
             JOIN purchase_orders po ON po.po_no = pol.po_no
             WHERE pol.status IN ('open', 'part_received') AND po.status = 'open'
               AND ${sql.literal(EXPECTED_ON("pol"))} < ${asOf}::date)
              AS "latePurchaseOrderLines",
            (SELECT count(DISTINCT pl.works_order_no)::int FROM pallets pl
             WHERE ${sql.literal(BOARD_TO_ISSUE("pl"))})
              AS "boardToIssue",
            (SELECT count(*)::int FROM works_orders w
             WHERE w.status = 'complete'
               -- A sample's boxes never go into stock.
               AND w.spec_sample_id IS NULL
               AND w.created_by IS DISTINCT FROM ${IMPORT_USER.id}
               AND EXISTS (SELECT 1 FROM job_operations o
                           WHERE o.wo_no = w.wo_no AND o.booked_qty > 0)
               AND NOT EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
               -- Bought whole from a supplier: goods in put it on pallets instead.
               AND NOT EXISTS (SELECT 1 FROM pallets fp
                               WHERE fp.works_order_no = w.wo_no AND fp.part_id = w.part_id))
              AS "jobsToBookToStock",
            (SELECT count(*)::int FROM sales_order_lines l
             JOIN sales_orders so ON so.order_no = l.order_no
             WHERE l.status = 'open' AND so.status = 'open' AND l.quantity > l.despatched_qty
               AND EXISTS (
                 SELECT 1 FROM pallets pa
                 WHERE pa.part_id = l.part_id AND pa.quantity > 0
                   AND (pa.works_order_no IS NULL
                        OR pa.works_order_no IN (SELECT wo.wo_no FROM works_orders wo
                                                 WHERE wo.sales_order_line_id = l.id))
                   AND NOT ${atCustomerLocation(sql, "pa")}))
              AS "linesReadyToShip",
            (SELECT count(*)::int FROM despatch_notes d
             WHERE d.status = 'confirmed'
               AND NOT EXISTS (SELECT 1 FROM despatch_proofs pr
                               WHERE pr.despatch_no = d.despatch_no))
              AS "despatchesMissingProof",
            (SELECT count(*)::int FROM despatch_notes d
             WHERE d.status = 'confirmed' AND ${sql.literal(OPEN_PROBLEM)})
              AS "deliveriesWithProblem",
            (SELECT count(*)::int FROM customer_returns r
             WHERE ${sql.literal(RETURN_TO_CREDIT("r"))})
              AS "returnsToCredit",
            ${sql.literal(PALLETS_TO_CREDIT_COUNT)} AS "palletsToCredit",
            (SELECT count(*)::int FROM sales_orders so WHERE ${sql.literal(PREPAYMENT_DUE("so"))})
              AS "ordersToPrepay",
            (SELECT count(*)::int FROM despatch_notes d WHERE ${sql.literal(PICKUP_WAITING)})
              AS "pickupsWaiting",
            (SELECT count(*)::int FROM crm_tasks t
             WHERE t.completed_at IS NULL AND t.assigned_to = ${email.toLowerCase()}
               AND t.due_on <= ${asOf}::date)
              AS "myCrmTasksDue",
            (SELECT count(*)::int FROM quotes q WHERE q.status = 'sent')
              AS "quotesAwaitingReply",
            (SELECT count(*)::int FROM quotes q WHERE ${sql.literal(AWAITS_CONVERSION)})
              AS "quotesToConvert",
            sm.to_make AS "samplesToMake", sm.to_send AS "samplesToSend",
            sm.awaiting AS "samplesAwaitingReply",
            (SELECT count(*)::int FROM job_operations o
             JOIN works_orders w ON w.wo_no = o.wo_no
             WHERE o.planned_on < ${asOf}::date AND o.completed_at IS NULL
               AND w.status IN ('open', 'in_progress') AND ${sql.literal(IN_HOUSE)})
              AS "planArrears",
            (SELECT count(*)::int FROM works_orders w WHERE ${sql.literal(NO_ROUTE_WHERE)})
              AS "jobsWithoutRoute",
            (SELECT count(*)::int FROM purchase_order_lines pol
             JOIN purchase_orders po ON po.po_no = pol.po_no
             WHERE pol.status IN ('open', 'part_received') AND po.status = 'open'
               AND ${sql.literal(EXPECTED_ON("pol"))} = ${asOf}::date)
              AS "goodsDueToday",
            (SELECT count(*)::int FROM purchase_follow_ups f WHERE f.cleared_at IS NULL)
              AS "supplierFollowUps",
            (SELECT count(*)::int FROM trips tr
             WHERE tr.trip_date = ${asOf}::date AND tr.status <> 'done')
              AS "tripsToday",
            (SELECT count(*)::int FROM invoices i WHERE i.status = 'pending')
              AS "invoicesToIssue",
            (SELECT count(*)::int FROM invoices i WHERE i.status = 'issued')
              AS "invoicesToPost",
            (SELECT count(*)::int FROM (${sql.literal(BILLED_NOT_SHIPPED)}) bns)
              AS "billedNotShipped",
            (SELECT count(*)::int FROM purchase_invoices pi WHERE pi.status = 'entered')
              AS "supplierInvoicesToPost",
            ${sql.literal(INK_TO_ORDER_COUNT)} AS "inkToOrder",
            ${sql.literal(INK_BELOW_MIN_COUNT)} AS "inkBelowMinimum",
            ${sql.literal(TOOLING_TO_ORDER_COUNT)} AS "toolingToOrder",
            (SELECT count(*)::int FROM purchase_orders po
             WHERE ${sql.literal(TOOLING_POS_NOT_SENT_WHERE)})
              AS "toolingPosNotSent",
            ${sql.literal(TOOLS_TO_REPAIR_COUNT)} AS "toolingToRepair",
            (SELECT count(*)::int FROM purchase_orders po
             WHERE ${sql.literal(SUNDRY_POS_NOT_SENT_WHERE)})
              AS "sundryPosNotSent",
            (SELECT count(*)::int FROM floor_problems f WHERE f.status <> 'fixed')
              AS "floorProblemsOpen"
          FROM (
            SELECT count(*) FILTER (WHERE x.making = 'to_make')::int AS to_make,
                   count(*) FILTER (WHERE x.making = 'made')::int AS to_send,
                   count(*) FILTER (WHERE x.making = 'sent')::int AS awaiting
            FROM (SELECT ${sql.literal(SAMPLE_MAKING)} AS making
                  FROM spec_samples sa
                  LEFT JOIN works_orders w ON w.spec_sample_id = sa.id AND w.status <> 'cancelled'
                  WHERE sa.status = 'pending') x
          ) sm
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        return row!;
      });

      const boardStatus = Effect.fn("QueueRepo.boardStatus")(function* (
        input: JobBoardStatusInput,
      ) {
        return yield* sql`
          SELECT w.wo_no AS "woNo",
                 ${sql.literal(boardState("today.d"))} AS state,
                 CASE WHEN b.on_order > 0 THEN b.due_on::text END AS "dueOn",
                 b.on_order AS "onOrderQty", b.held AS "heldQty", b.issued AS "issuedQty",
                 ${sql.literal(BOARD_PO_NOS)} AS "poNos",
                 ${sql.literal(jobTooling("today.d"))} AS tooling,
                 ${sql.literal(jobInk("today.d"))} AS ink
          FROM (SELECT ${input.asOf}::date AS d) today, ${sql.literal(BOARD_JOBS_FROM)}
          WHERE ${
            input.woNo === undefined
              ? sql`w.status IN ('open', 'in_progress')`
              : sql`w.wo_no = ${input.woNo}`
          }
          ORDER BY w.wo_no
        `.pipe(Effect.flatMap(decodeBoard), Effect.orDie);
      });

      const jobsWithoutRoute = Effect.fn("QueueRepo.jobsWithoutRoute")(function* () {
        return yield* sql`
          SELECT w.wo_no AS "woNo", w.status, c.code AS "customerCode",
                 c.name AS "customerName", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description,
                 s.item_no AS "specNo", v.version_no AS "versionNo",
                 w.quantity::float8 AS quantity, w.due_on::text AS "dueOn",
                 EXISTS (SELECT 1 FROM job_operations o WHERE o.wo_no = w.wo_no) AS "hasRoute",
                 w.job_notes AS "jobNotes"
          FROM works_orders w
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          WHERE (${sql.literal(NO_ROUTE_WHERE)})
             -- One that has started keeps the steps it was started with.
             OR (w.status = 'open' AND position(${UNROUTED}::text IN w.job_notes) > 0)
          ORDER BY w.due_on, w.wo_no
        `.pipe(
          Effect.flatMap(decodeNoRoute),
          Effect.map((rows) =>
            rows.map(({ jobNotes, ...job }) => ({
              ...job,
              machineToChoose: unroutedText(jobNotes) ?? "",
            })),
          ),
          Effect.orDie,
        );
      });

      const boughtInToOrder = Effect.fn("QueueRepo.boughtInToOrder")(function* (
        salesOrderLineIds?: ReadonlyArray<number>,
      ) {
        // Cheapest for the goods to order, in Canadian dollars, whatever unit or currency each
        // supplier prices in.
        const usd = (yield* buyingRates(sql))("USD").exchangeRate;
        return yield* sql`
          SELECT l.id AS "salesOrderLineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 coalesce(nullif(l.customer_po, ''), so.customer_po, '') AS "customerPo",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 l.part_id AS "partId", p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description,
                 v.bought_in_type AS "boughtInType",
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
                 po.ordered AS "orderedQty", t.to_order AS "toOrderQty",
                 coalesce((SELECT sum(fp.quantity) FROM pallets fp
                           WHERE fp.part_id = l.part_id AND fp.works_order_no IS NULL
                             AND fp.quantity > 0), 0)::float8 AS "freeStock",
                 l.due_on::text AS "dueOn",
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'supplierCode', su.code, 'supplierName', su.name,
                            'price', spp.price::float8, 'unitCode', spp.unit_code,
                            'currencyCode', su.currency_code,
                            'exchangeRate', CASE su.currency_code WHEN 'CAD' THEN 1
                                            WHEN 'USD' THEN ${usd}::float8 END,
                            'packSize', spp.pack_size::float8, 'supplierRef', spp.supplier_ref)
                          ORDER BY priced_value(t.to_order::numeric, spp.price, spp.unit_code)
                                   * (CASE su.currency_code WHEN 'CAD' THEN 1
                                      WHEN 'USD' THEN ${usd}::numeric END), su.code)
                   FROM supplier_part_prices spp
                   JOIN suppliers su ON su.code = spp.supplier_code
                   WHERE spp.part_id = l.part_id AND NOT su.inactive), '[]'::json) AS suppliers,
                 -- The break the order falls in, else the item's smallest.
                 (SELECT nullif(b.total_cost_per_1000, 0)::float8 / 1000
                  FROM spec_qty_breaks b WHERE b.spec_version_id = v.id
                  ORDER BY b.quantity <= l.quantity DESC,
                           CASE WHEN b.quantity <= l.quantity THEN -b.quantity ELSE b.quantity END
                  LIMIT 1) AS "quotedCostEach"
          FROM ${sql.literal(BOUGHT_IN_FROM)}
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          WHERE ${sql.literal(BOUGHT_IN_WHERE)}
            ${
              salesOrderLineIds === undefined
                ? sql``
                : sql`AND l.id IN ${sql.in(salesOrderLineIds)}`
            }
          ORDER BY l.due_on, l.order_no, l.line_no
        `.pipe(Effect.flatMap(decodeBoughtIn), Effect.orDie);
      });

      return QueueRepo.of({ counts, boardStatus, jobsWithoutRoute, boughtInToOrder });
    }),
  );
}
