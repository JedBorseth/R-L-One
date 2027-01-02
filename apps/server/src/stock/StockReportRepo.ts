import {
  CustomerStockStatusLine,
  FinishedCoverLine,
  FinishedStockValuation,
  FinishedValuationLine,
  finishedCover,
  IsoDate,
  ItemNo,
  MaterialStockLine,
  MaterialStockValuation,
  MaterialValuationLine,
  RetainedPallet,
  STOCK_REPORT_LIMIT,
  STOCK_VALUATION_BASIS,
  type StockReportRpcs,
  sheetsPerWeek,
  USAGE_BASIS_WEEKS,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { partFound } from "../customers/sqlHelpers.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import type { Payloads } from "../purchasing/payload.ts";
import { given } from "../purchasing/sqlParts.ts";
import { nextDueOn } from "../sales/deliveries.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { PART_CATEGORY } from "./categories.ts";
import { PART_DESCRIPTION, partRangeWhere, readPartFigures } from "./figures.ts";
import { datedLater, palletsAsAt } from "./valuationSql.ts";

type Sent = Payloads<typeof StockReportRpcs>;
const readMaterialLines = rowsAs(MaterialStockLine);
const readValuation = <S extends Schema.Top>(line: S) =>
  rowsOf({
    lineCount: Schema.Int,
    totalValue: Schema.Number,
    noCostLines: Schema.Int,
    datedLater: Schema.Number,
    lines: Schema.Array(line),
  });
const readMaterialValuation = readValuation(MaterialValuationLine);
const readFinishedValuation = readValuation(FinishedValuationLine);
const readStatus = rowsAs(CustomerStockStatusLine);
const readCover = rowsOf({
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  customerName: Schema.NullOr(Schema.String),
  specNo: Schema.NullOr(ItemNo),
  free: Schema.Number,
  onOrder: Schema.Number,
  toMake: Schema.Number,
  used4: Schema.Number,
  used13: Schema.Number,
  used52: Schema.Number,
  historyWeeks: Schema.Number,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  maxStock: Schema.NullOr(Schema.Number),
});
const readRetained = rowsAs(RetainedPallet);
const readAsAt = rowsOf({ asAt: IsoDate });

/**
 * Who the stock that came over from the old system is booked in by: its own import and the
 * accounting stock list's (`STOCK_IMPORT_USER`, whose code the deployed worker doesn't carry).
 */
const STOCK_IMPORTERS: ReadonlyArray<string> = [IMPORT_USER.id, "inventory-import"];

/** The stock reports (go-live questionnaire R1). Read-only. */
export class StockReportRepo extends Context.Service<StockReportRepo>()(
  "rl-one/stock/StockReportRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const resolveAsAt = (asAt: IsoDate | undefined) =>
        sql`SELECT coalesce(${asAt ?? null}::date, current_date)::text AS "asAt"`.pipe(
          readAsAt,
          Effect.map(([row]) => row!.asAt),
        );

      /**
       * The valuation at the end of `asAt` of the parts `where` keeps, a line each of `columns`
       * up to the limit, with the totals of all of them.
       */
      const valued = (
        asAt: IsoDate,
        noCostOnly: boolean | undefined,
        where: ReadonlyArray<Statement.Fragment>,
        part: {
          readonly columns: Statement.Fragment;
          readonly joins: Statement.Fragment;
          readonly groupBy: Statement.Fragment;
          readonly orderBy: Statement.Fragment;
        },
      ) =>
        sql`
          WITH every AS MATERIALIZED (
            SELECT p.id AS "partId", p.part_no AS "partNo", ${part.columns},
                   sum(pa.qty)::float8 AS quantity,
                   round(sum(pa.val) / sum(pa.qty), 4)::float8 AS "averageCost",
                   round(sum(pa.val), 2)::float8 AS value,
                   sum(pa.no_cost_qty)::float8 AS "noCostQty"
            FROM (${palletsAsAt(sql, asAt)}) pa
            JOIN parts p ON p.id = pa.part_id
            ${part.joins}
            WHERE ${sql.and(where)}
            GROUP BY ${part.groupBy}
            HAVING sum(pa.qty) <> 0
          ),
          l AS (SELECT * FROM every ${noCostOnly ? sql`WHERE "noCostQty" > 0` : sql``})
          SELECT (SELECT count(*) FROM l)::int AS "lineCount",
                 (SELECT coalesce(sum(value::numeric), 0) FROM l)::float8 AS "totalValue",
                 (SELECT count(*) FROM every WHERE "noCostQty" > 0)::int AS "noCostLines",
                 ${datedLater(sql, asAt, where)} AS "datedLater",
                 coalesce((SELECT json_agg(x) FROM (
                   SELECT * FROM l ORDER BY ${part.orderBy} LIMIT ${STOCK_REPORT_LIMIT}
                 ) x), '[]'::json) AS lines
        `;
      const materialStockList = Effect.fn("StockReportRepo.materialStockList")(function* (
        input: Sent["materialStockList"],
      ) {
        const show = input.show ?? "held";
        const where = given(
          sql`p.active`,
          sql`p.kind <> 'finished'`,
          input.kind && sql`p.kind = ${input.kind}`,
          input.stockBoardOnly && sql`${sql.literal(PART_CATEGORY)} = 'stockSheets'`,
          ...partRangeWhere(sql, input),
          input.search && partFound(sql, input.search),
          show === "held" && sql`(s.physical <> 0 OR o.on_order <> 0 OR r.required <> 0)`,
          show === "required" && sql`r.required > 0`,
        );
        const figures = yield* readPartFigures(sql, input.kind);
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.kind,
                 ${sql.literal(PART_CATEGORY)} AS category, p.description,
                 coalesce(m.grade, p.roll_grade) AS grade, p.unit_code AS "unitCode",
                 p.is_stock_board AS "isStockBoard", s.physical::float8 AS physical,
                 s.allocated::float8 AS allocated, s.free::float8 AS free,
                 s.set_aside::float8 AS "setAside",
                 o.on_order::float8 AS "onOrder", r.required::float8 AS required,
                 av.available::float8 AS available,
                 p.min_stock::float8 AS "minStock"
          FROM parts p
          LEFT JOIN materials m ON m.id = p.material_id
          ${figures}
          WHERE ${sql.and(where)}
          ORDER BY p.kind, p.part_no
          LIMIT ${STOCK_REPORT_LIMIT}
        `.pipe(readMaterialLines);
      });

      const materialStockValuation = Effect.fn("StockReportRepo.materialStockValuation")(function* (
        input: Sent["materialStockValuation"],
      ) {
        const asAt = yield* resolveAsAt(input.asAt);
        const include = input.include ?? "all";
        const where = given(
          sql`p.kind <> 'finished'`,
          input.kind && sql`p.kind = ${input.kind}`,
          include === "stock" && sql`${sql.literal(PART_CATEGORY)} = 'stockSheets'`,
          include === "bespoke" && sql`${sql.literal(PART_CATEGORY)} = 'customSheets'`,
          ...partRangeWhere(sql, input),
        );
        const pallets = input.detailed
          ? sql`json_agg(json_build_object(
                'palletId', pl.id, 'locationCode', pa.location_code, 'reference', pl.reference,
                'quantity', pa.qty::float8,
                'unitCost', round(pa.val / pa.qty, 4)::float8,
                'value', round(pa.val, 2)::float8) ORDER BY pl.id)`
          : sql`'[]'::json`;
        const [result] = yield* valued(asAt, input.noCostOnly, where, {
          columns: sql`p.kind, p.description, p.unit_code AS "unitCode",
                       p.is_stock_board AS "isStockBoard", ${pallets} AS pallets`,
          joins: sql`JOIN pallets pl ON pl.id = pa.pallet_id`,
          groupBy: sql`p.id`,
          orderBy: sql`kind, "partNo"`,
        }).pipe(readMaterialValuation);
        return new MaterialStockValuation({ asAt, basis: STOCK_VALUATION_BASIS, ...result! });
      });

      const finishedStockValuation = Effect.fn("StockReportRepo.finishedStockValuation")(function* (
        input: Sent["finishedStockValuation"],
      ) {
        const asAt = yield* resolveAsAt(input.asAt);
        const where = given(
          sql`p.kind = 'finished'`,
          input.customerCode && sql`p.customer_code = ${input.customerCode}`,
          input.locationCode && sql`pa.location_code = ${input.locationCode}`,
          ...partRangeWhere(sql, input),
        );
        const [result] = yield* valued(asAt, input.noCostOnly, where, {
          columns: sql`${sql.literal(PART_DESCRIPTION)} AS description,
                       p.customer_code AS "customerCode", c.name AS "customerName",
                       sp.item_no AS "specNo",
                       (SELECT max(sm.moved_on)::text FROM stock_movements sm
                        WHERE sm.part_id = p.id AND sm.type <> 'allocation'
                          AND sm.moved_on <= ${asAt}::date) AS "lastMovementOn"`,
          joins: sql`LEFT JOIN customers c ON c.code = p.customer_code
                     LEFT JOIN spec_versions v ON v.id = p.spec_version_id
                     LEFT JOIN specs sp ON sp.id = v.spec_id`,
          groupBy: sql`p.id, c.name, v.description, sp.item_no`,
          orderBy: sql`"customerCode", "partNo"`,
        }).pipe(readFinishedValuation);
        return new FinishedStockValuation({ asAt, basis: STOCK_VALUATION_BASIS, ...result! });
      });

      const customerStockStatus = Effect.fn("StockReportRepo.customerStockStatus")(function* (
        input: Sent["customerStockStatus"],
      ) {
        const where = given(
          sql`p.kind = 'finished'`,
          sql`(s.physical > 0 OR coalesce(ord.qty, 0) > 0)`,
          input.customerCode && sql`p.customer_code = ${input.customerCode}`,
          input.orderedOnly && sql`coalesce(ord.qty, 0) > 0`,
        );
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo",
                 ${sql.literal(PART_DESCRIPTION)} AS description,
                 p.customer_code AS "customerCode", c.name AS "customerName",
                 s.physical::float8 AS physical, s.allocated::float8 AS allocated,
                 (s.physical - s.allocated)::float8 AS free,
                 coalesce(wip.qty, 0)::float8 AS "inProduction",
                 coalesce(ord.qty, 0)::float8 AS ordered,
                 (s.physical - coalesce(ord.qty, 0))::float8 AS balance,
                 ord.next_due::text AS "nextDueOn",
                 coalesce(ord.orders, '[]'::json) AS orders
          FROM parts p
          JOIN customers c ON c.code = p.customer_code
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS physical,
                   coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0)
                     AS allocated
            FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
          ) s
          LEFT JOIN LATERAL (
            SELECT sum(l.quantity - l.despatched_qty) AS qty, min(${sql.literal(nextDueOn("l"))}) AS next_due,
                   json_agg(json_build_object(
                     'orderNo', l.order_no, 'lineNo', l.line_no, 'customerPo', coalesce(nullif(l.customer_po, ''), so.customer_po),
                     'dueOn', (${sql.literal(nextDueOn("l"))})::text,
                     'outstanding', (l.quantity - l.despatched_qty)::float8)
                     ORDER BY ${sql.literal(nextDueOn("l"))}, l.order_no, l.line_no) AS orders
            FROM sales_order_lines l JOIN sales_orders so ON so.order_no = l.order_no
            WHERE l.part_id = p.id AND l.status = 'open' AND l.quantity > l.despatched_qty
            HAVING count(*) > 0
          ) ord ON true
          LEFT JOIN LATERAL (
            SELECT sum(greatest(w.quantity - coalesce((SELECT sum(jr.quantity) FROM job_receipts jr
                                                       WHERE jr.wo_no = w.wo_no), 0), 0)) AS qty
            FROM works_orders w
            WHERE w.part_id = p.id AND w.status IN ('open', 'in_progress')
              -- What a sample's job makes never comes into stock.
              AND w.spec_sample_id IS NULL
          ) wip ON true
          WHERE ${sql.and(where)}
          ORDER BY p.customer_code, p.part_no
          LIMIT ${STOCK_REPORT_LIMIT}
        `.pipe(readStatus);
      });

      const customerStockRetention = Effect.fn("StockReportRepo.customerStockRetention")(function* (
        input: Sent["customerStockRetention"],
      ) {
        const where = given(
          sql`p.kind = 'finished'`,
          sql`pl.quantity > 0`,
          // Stock the old system gave no date for may be older than any day asked for: always in.
          sql`(bk.since_import OR bk.booked_on <= coalesce(${input.bookedBefore ?? null}::date,
                                                          current_date - 90))`,
          input.customerCode && sql`p.customer_code = ${input.customerCode}`,
          ...partRangeWhere(sql, input),
        );
        return yield* sql`
            SELECT pl.id AS "palletId", p.id AS "partId", p.part_no AS "partNo",
                   ${sql.literal(PART_DESCRIPTION)} AS description,
                   p.customer_code AS "customerCode", c.name AS "customerName",
                   pl.location_code AS "locationCode", pl.reference,
                   coalesce(pl.works_order_no,
                            (SELECT jr.wo_no FROM job_receipts jr
                             WHERE jr.id = src.source_job_receipt_id)) AS "worksOrderNo",
                   bk.booked_on::text AS "bookedOn",
                   (current_date - bk.booked_on)::int AS "ageDays",
                   bk.since_import AS "sinceImport",
                   pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                   round(pl.quantity * pl.unit_cost, 2)::float8 AS value
            FROM pallets pl
            -- A pallet split off another was booked in with it.
            JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
            CROSS JOIN LATERAL (
              SELECT EXISTS (
                SELECT 1 FROM stock_movements m
                WHERE m.pallet_id = src.id AND m.created_by IN ${sql.in(STOCK_IMPORTERS)}
                  AND m.quantity_delta > 0 AND m.occurred_at <= src.created_at + interval '1 day'
              ) AS brought_over
            ) im
            -- Brought over from the old system, a pallet is as old as the job that made it, when
            -- that is known; else all RL One knows is that it was here by then.
            LEFT JOIN works_orders made ON im.brought_over AND made.wo_no = src.works_order_no
              AND made.completed_at < src.created_at
            CROSS JOIN LATERAL (
              SELECT coalesce(made.completed_at, src.created_at)::date AS booked_on,
                     im.brought_over AND made.wo_no IS NULL AS since_import
            ) bk
            JOIN parts p ON p.id = pl.part_id
            JOIN customers c ON c.code = p.customer_code
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE ${sql.and(where)}
            ORDER BY bk.since_import DESC, bk.booked_on, pl.id
            LIMIT ${STOCK_REPORT_LIMIT}
          `.pipe(readRetained);
      });

      const finishedStockCover = Effect.fn("StockReportRepo.finishedStockCover")(function* (
        input: Sent["finishedStockCover"],
      ) {
        const where = given(
          sql`p.active`,
          // Items kept in stock: a level set, or free stock on hand that is being used.
          sql`(p.min_stock > 0 OR p.reorder_level > 0 OR p.max_stock IS NOT NULL
               OR (f.free > 0 AND u.used52 > 0))`,
          input.customerCode && sql`p.customer_code = ${input.customerCode}`,
          ...partRangeWhere(sql, input),
        );
        const rows = yield* sql`
          WITH items AS (
            -- One line an item: its versions are the same box to the customer. The version with
            -- levels set stands for it, else the newest one with free stock, else the newest.
            SELECT array_agg(ip.id) AS part_ids,
                   (array_agg(ip.id ORDER BY
                      (ip.min_stock > 0 OR ip.reorder_level > 0 OR ip.max_stock IS NOT NULL) DESC,
                      EXISTS (SELECT 1 FROM pallets x WHERE x.part_id = ip.id AND x.quantity > 0
                                AND x.works_order_no IS NULL) DESC,
                      iv.version_no DESC))[1] AS part_id
            FROM parts ip JOIN spec_versions iv ON iv.id = ip.spec_version_id
            WHERE ip.kind = 'finished' AND ip.active
            GROUP BY iv.spec_id
          ), used AS (
            SELECT x.part_id, sum(x.qty) FILTER (WHERE x.used_on > current_date - 28) AS used4,
                   sum(x.qty) FILTER (WHERE x.used_on > current_date - 91) AS used13,
                   sum(x.qty) AS used52
            FROM (
              SELECT dl.part_id, dl.quantity AS qty, dn.despatch_date AS used_on
              FROM despatch_lines dl JOIN despatch_notes dn ON dn.despatch_no = dl.despatch_no
              WHERE dn.status = 'confirmed' AND dn.despatch_date > current_date - 364
              UNION ALL
              SELECT mi.part_id, mi.quantity, mi.issued_at::date
              FROM material_issues mi WHERE mi.issued_at > current_date - 364
            ) x GROUP BY x.part_id
          )
          SELECT p.id AS "partId", p.part_no AS "partNo",
                 ${sql.literal(PART_DESCRIPTION)} AS description,
                 p.customer_code AS "customerCode", c.name AS "customerName",
                 sp.item_no AS "specNo", f.free::float8 AS free, o.on_order::float8 AS "onOrder",
                 w.to_make::float8 AS "toMake", u.used4::float8 AS used4,
                 u.used13::float8 AS used13, u.used52::float8 AS used52,
                 coalesce((current_date - (SELECT min(despatch_date) FROM despatch_notes)) / 7.0,
                          0)::float8 AS "historyWeeks",
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 p.max_stock::float8 AS "maxStock"
          FROM items i
          JOIN parts p ON p.id = i.part_id
          JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN specs sp ON sp.id = v.spec_id
          LEFT JOIN customers c ON c.code = p.customer_code
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(pl.quantity), 0) AS free FROM pallets pl
            WHERE pl.part_id = ANY (i.part_ids) AND pl.quantity > 0 AND pl.works_order_no IS NULL
          ) f
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order
            FROM purchase_order_lines ol
            WHERE ol.part_id = ANY (i.part_ids) AND ol.status IN ('open', 'part_received')
              AND ol.works_order_no IS NULL AND ol.sales_order_line_id IS NULL
          ) o
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(greatest(wo.quantity - coalesce(
                     (SELECT sum(jr.quantity) FROM job_receipts jr WHERE jr.wo_no = wo.wo_no), 0),
                     0)), 0) AS to_make
            FROM works_orders wo
            WHERE wo.part_id = ANY (i.part_ids) AND wo.status IN ('open', 'in_progress')
              AND job_line_id(wo.sales_order_line_id, wo.split_from_wo_no) IS NULL
              AND wo.kit_wo_no IS NULL
              AND wo.spec_sample_id IS NULL
          ) w
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(us.used4), 0) AS used4, coalesce(sum(us.used13), 0) AS used13,
                   coalesce(sum(us.used52), 0) AS used52
            FROM used us WHERE us.part_id = ANY (i.part_ids)
          ) u
          WHERE ${sql.and(where)}
          ORDER BY p.customer_code, p.part_no
          LIMIT ${STOCK_REPORT_LIMIT}
        `.pipe(readCover);
        const lines = rows.map(({ used4, used13, used52, historyWeeks, ...row }) => {
          const perWeek13 = sheetsPerWeek(used13, USAGE_BASIS_WEEKS, historyWeeks);
          return new FinishedCoverLine({
            ...row,
            perWeek4: sheetsPerWeek(used4, 4, historyWeeks),
            perWeek13,
            perWeek52: sheetsPerWeek(used52, 52, historyWeeks),
            ...finishedCover({ ...row, perWeek13 }),
          });
        });
        return input.show === "all" ? lines : lines.filter((l) => l.state !== "ok");
      });

      return {
        finishedStockCover,
        materialStockList,
        materialStockValuation,
        finishedStockValuation,
        customerStockStatus,
        customerStockRetention,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(StockReportRepo, StockReportRepo.make);
}
