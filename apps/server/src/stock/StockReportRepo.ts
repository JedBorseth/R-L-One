import {
  CustomerStockStatusLine,
  FinishedCoverLine,
  type FinishedCoverShow,
  FinishedStockValuation,
  FinishedValuationLine,
  finishedCover,
  type IsoDate,
  ItemNo,
  type MaterialKind,
  MaterialStockLine,
  type MaterialStockShow,
  MaterialStockValuation,
  type MaterialValuationInclude,
  MaterialValuationLine,
  RetainedPallet,
  STOCK_VALUATION_BASIS,
  sheetsPerWeek,
  USAGE_BASIS_WEEKS,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern } from "../customers/sqlHelpers.ts";
import { nextDueOn } from "../sales/deliveries.ts";
import { PART_CATEGORY } from "./categories.ts";
import { type PartRangeInput, partFigures, partRangeWhere } from "./figures.ts";
import { rollNeeds } from "./rollDemand.ts";

export interface MaterialStockListInput extends PartRangeInput {
  readonly show?: MaterialStockShow;
  readonly kind?: MaterialKind;
  readonly stockBoardOnly?: boolean;
  readonly search?: string;
}

export interface MaterialValuationInput extends PartRangeInput {
  readonly asAt?: IsoDate;
  readonly kind?: MaterialKind;
  readonly include?: MaterialValuationInclude;
  readonly detailed?: boolean;
}

export interface FinishedValuationInput extends PartRangeInput {
  readonly asAt?: IsoDate;
  readonly customerCode?: string;
  readonly locationCode?: string;
}

export interface FinishedCoverInput extends PartRangeInput {
  readonly show?: FinishedCoverShow;
  readonly customerCode?: string;
}

export interface RetentionInput extends PartRangeInput {
  readonly bookedBefore?: IsoDate;
  readonly customerCode?: string;
}

/** Reports return every matching row; this caps a runaway query. */
const REPORT_LIMIT = 5000;

const decodeMaterialLines = Schema.decodeUnknownEffect(Schema.Array(MaterialStockLine));
const decodeMaterialValuation = Schema.decodeUnknownEffect(Schema.Array(MaterialValuationLine));
const decodeFinishedValuation = Schema.decodeUnknownEffect(Schema.Array(FinishedValuationLine));
const decodeStatus = Schema.decodeUnknownEffect(Schema.Array(CustomerStockStatusLine));
const decodeCover = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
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
    }),
  ),
);
const decodeRetained = Schema.decodeUnknownEffect(Schema.Array(RetainedPallet));
const decodeAsAt = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ asAt: Schema.String })));

const total = (lines: ReadonlyArray<{ readonly value: number }>) =>
  Math.round(lines.reduce((sum, line) => sum + line.value, 0) * 100) / 100;

/** The stock reports (go-live questionnaire R1). Read-only. */
export class StockReportRepo extends Context.Service<
  StockReportRepo,
  {
    readonly materialStockList: (
      input: MaterialStockListInput,
    ) => Effect.Effect<ReadonlyArray<MaterialStockLine>>;
    readonly materialStockValuation: (
      input: MaterialValuationInput,
    ) => Effect.Effect<MaterialStockValuation>;
    readonly finishedStockValuation: (
      input: FinishedValuationInput,
    ) => Effect.Effect<FinishedStockValuation>;
    readonly customerStockStatus: (input: {
      readonly customerCode?: string;
      readonly orderedOnly?: boolean;
    }) => Effect.Effect<ReadonlyArray<CustomerStockStatusLine>>;
    readonly customerStockRetention: (
      input: RetentionInput,
    ) => Effect.Effect<ReadonlyArray<RetainedPallet>>;
    readonly finishedStockCover: (
      input: FinishedCoverInput,
    ) => Effect.Effect<ReadonlyArray<FinishedCoverLine>>;
  }
>()("rl-one/stock/StockReportRepo") {
  static readonly layer = Layer.effect(
    StockReportRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const resolveAsAt = (asAt: IsoDate | undefined) =>
        sql`SELECT coalesce(${asAt ?? null}::date, current_date)::text AS "asAt"`.pipe(
          Effect.flatMap(decodeAsAt),
          Effect.map((rows) => rows[0]!.asAt as IsoDate),
          Effect.orDie,
        );

      /** Each pallet's quantity, value and location at the end of `asAt`, rebuilt from the ledger. */
      const palletsAsAt = (asAt: IsoDate) => sql`
        SELECT sm.pallet_id, sm.part_id, sum(sm.quantity_delta) AS qty,
               sum(sm.quantity_delta * sm.unit_cost) AS val,
               (array_agg(sm.location_code ORDER BY sm.occurred_at DESC, sm.id DESC))[1]
                 AS location_code
        FROM stock_movements sm
        WHERE sm.occurred_at < ${asAt}::date + 1
        GROUP BY sm.pallet_id, sm.part_id
        HAVING sum(sm.quantity_delta) <> 0
      `;

      const materialStockList = Effect.fn("StockReportRepo.materialStockList")(function* (
        input: MaterialStockListInput,
      ) {
        const show = input.show ?? "held";
        const where = [
          sql`p.active`,
          sql`p.kind <> 'finished'`,
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.stockBoardOnly ? [sql`${sql.literal(PART_CATEGORY)} = 'stockSheets'`] : []),
          ...partRangeWhere(sql, { partFrom: input.partFrom, partTo: input.partTo }),
          ...(input.search
            ? [
                sql`(p.part_no ILIKE ${containsPattern(input.search)} OR p.description ILIKE ${containsPattern(input.search)})`,
              ]
            : []),
          ...(show === "held"
            ? [sql`(s.physical <> 0 OR o.on_order <> 0 OR r.required <> 0)`]
            : show === "required"
              ? [sql`r.required > 0`]
              : []),
        ];
        const rolls =
          input.kind === undefined || input.kind === "roll" ? yield* rollNeeds(sql) : [];
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.kind,
                 ${sql.literal(PART_CATEGORY)} AS category, p.description,
                 coalesce(m.grade, p.roll_grade) AS grade, p.unit_code AS "unitCode",
                 p.is_stock_board AS "isStockBoard", s.physical::float8 AS physical,
                 s.allocated::float8 AS allocated, (s.physical - s.allocated)::float8 AS free,
                 o.on_order::float8 AS "onOrder", r.required::float8 AS required,
                 (s.physical + o.on_order - r.required)::float8 AS available,
                 p.min_stock::float8 AS "minStock"
          FROM parts p
          LEFT JOIN materials m ON m.id = p.material_id
          ${partFigures(sql, rolls)}
          WHERE ${sql.and(where)}
          ORDER BY p.kind, p.part_no
          LIMIT ${REPORT_LIMIT}
        `.pipe(Effect.flatMap(decodeMaterialLines), Effect.orDie);
      });

      const materialStockValuation = Effect.fn("StockReportRepo.materialStockValuation")(function* (
        input: MaterialValuationInput,
      ) {
        const asAt = yield* resolveAsAt(input.asAt);
        const include = input.include ?? "all";
        const where = [
          sql`p.kind <> 'finished'`,
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(include === "stock" ? [sql`${sql.literal(PART_CATEGORY)} = 'stockSheets'`] : []),
          ...(include === "bespoke" ? [sql`${sql.literal(PART_CATEGORY)} = 'customSheets'`] : []),
          ...partRangeWhere(sql, { partFrom: input.partFrom, partTo: input.partTo }),
        ];
        const pallets = input.detailed
          ? sql`json_agg(json_build_object(
                'palletId', pl.id, 'locationCode', pa.location_code, 'reference', pl.reference,
                'quantity', pa.qty::float8,
                'unitCost', round(pa.val / pa.qty, 4)::float8,
                'value', round(pa.val, 2)::float8) ORDER BY pl.id)`
          : sql`'[]'::json`;
        const lines = yield* sql`
            WITH pa AS (${palletsAsAt(asAt)})
            SELECT p.id AS "partId", p.part_no AS "partNo", p.kind, p.description,
                   p.unit_code AS "unitCode", p.is_stock_board AS "isStockBoard",
                   sum(pa.qty)::float8 AS quantity,
                   CASE WHEN sum(pa.qty) = 0 THEN 0
                        ELSE round(sum(pa.val) / sum(pa.qty), 4) END::float8 AS "averageCost",
                   round(sum(pa.val), 2)::float8 AS value,
                   ${pallets} AS pallets
            FROM pa
            JOIN parts p ON p.id = pa.part_id
            JOIN pallets pl ON pl.id = pa.pallet_id
            WHERE ${sql.and(where)}
            GROUP BY p.id
            HAVING sum(pa.qty) <> 0
            ORDER BY p.kind, p.part_no
            LIMIT ${REPORT_LIMIT}
          `.pipe(Effect.flatMap(decodeMaterialValuation), Effect.orDie);
        return new MaterialStockValuation({
          asAt,
          basis: STOCK_VALUATION_BASIS,
          lines,
          totalValue: total(lines),
        });
      });

      const finishedStockValuation = Effect.fn("StockReportRepo.finishedStockValuation")(function* (
        input: FinishedValuationInput,
      ) {
        const asAt = yield* resolveAsAt(input.asAt);
        const where = [
          sql`p.kind = 'finished'`,
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...(input.locationCode ? [sql`pa.location_code = ${input.locationCode}`] : []),
          ...partRangeWhere(sql, input),
        ];
        const lines = yield* sql`
            WITH pa AS (${palletsAsAt(asAt)})
            SELECT p.id AS "partId", p.part_no AS "partNo",
                   coalesce(nullif(p.description, ''), v.description, '') AS description,
                   p.customer_code AS "customerCode", c.name AS "customerName",
                   sp.item_no AS "specNo", sum(pa.qty)::float8 AS quantity,
                   CASE WHEN sum(pa.qty) = 0 THEN 0
                        ELSE round(sum(pa.val) / sum(pa.qty), 4) END::float8 AS "averageCost",
                   round(sum(pa.val), 2)::float8 AS value,
                   (SELECT max(sm.occurred_at)::date::text FROM stock_movements sm
                    WHERE sm.part_id = p.id AND sm.type <> 'allocation'
                      AND sm.occurred_at < ${asAt}::date + 1) AS "lastMovementOn"
            FROM pa
            JOIN parts p ON p.id = pa.part_id
            LEFT JOIN customers c ON c.code = p.customer_code
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN specs sp ON sp.id = v.spec_id
            WHERE ${sql.and(where)}
            GROUP BY p.id, c.name, v.description, sp.item_no
            HAVING sum(pa.qty) <> 0
            ORDER BY p.customer_code, p.part_no
            LIMIT ${REPORT_LIMIT}
          `.pipe(Effect.flatMap(decodeFinishedValuation), Effect.orDie);
        return new FinishedStockValuation({
          asAt,
          basis: STOCK_VALUATION_BASIS,
          lines,
          totalValue: total(lines),
        });
      });

      const customerStockStatus = Effect.fn("StockReportRepo.customerStockStatus")(
        function* (input: { readonly customerCode?: string; readonly orderedOnly?: boolean }) {
          const where = [
            sql`p.kind = 'finished'`,
            sql`(s.physical > 0 OR coalesce(ord.qty, 0) > 0)`,
            ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
            ...(input.orderedOnly ? [sql`coalesce(ord.qty, 0) > 0`] : []),
          ];
          return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo",
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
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
          LIMIT ${REPORT_LIMIT}
        `.pipe(Effect.flatMap(decodeStatus), Effect.orDie);
        },
      );

      const customerStockRetention = Effect.fn("StockReportRepo.customerStockRetention")(function* (
        input: RetentionInput,
      ) {
        const where = [
          sql`p.kind = 'finished'`,
          sql`pl.quantity > 0`,
          sql`src.created_at::date <= coalesce(${input.bookedBefore ?? null}::date,
                                                 current_date - 90)`,
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...partRangeWhere(sql, input),
        ];
        return yield* sql`
            SELECT pl.id AS "palletId", p.id AS "partId", p.part_no AS "partNo",
                   coalesce(nullif(p.description, ''), v.description, '') AS description,
                   p.customer_code AS "customerCode", c.name AS "customerName",
                   pl.location_code AS "locationCode", pl.reference,
                   coalesce(pl.works_order_no,
                            (SELECT jr.wo_no FROM job_receipts jr
                             WHERE jr.id = src.source_job_receipt_id)) AS "worksOrderNo",
                   src.created_at::date::text AS "bookedOn",
                   (current_date - src.created_at::date)::int AS "ageDays",
                   pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                   round(pl.quantity * pl.unit_cost, 2)::float8 AS value
            FROM pallets pl
            -- A pallet split off another was booked in with it.
            JOIN pallets src ON src.id = coalesce(pl.split_from, pl.id)
            JOIN parts p ON p.id = pl.part_id
            JOIN customers c ON c.code = p.customer_code
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            WHERE ${sql.and(where)}
            ORDER BY src.created_at, pl.id
            LIMIT ${REPORT_LIMIT}
          `.pipe(Effect.flatMap(decodeRetained), Effect.orDie);
      });

      const finishedStockCover = Effect.fn("StockReportRepo.finishedStockCover")(function* (
        input: FinishedCoverInput,
      ) {
        const where = [
          sql`p.active`,
          // Items kept in stock: a level set, or free stock on hand that is being used.
          sql`(p.min_stock > 0 OR p.reorder_level > 0 OR p.max_stock IS NOT NULL
               OR (f.free > 0 AND u.used52 > 0))`,
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...partRangeWhere(sql, input),
        ];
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
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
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
          LIMIT ${REPORT_LIMIT}
        `.pipe(Effect.flatMap(decodeCover), Effect.orDie);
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

      return StockReportRepo.of({
        finishedStockCover,
        materialStockList,
        materialStockValuation,
        finishedStockValuation,
        customerStockStatus,
        customerStockRetention,
      });
    }),
  );
}
