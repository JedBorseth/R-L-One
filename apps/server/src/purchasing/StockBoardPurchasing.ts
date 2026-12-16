import {
  BoardPriceBandRow,
  BoardSupplierOption,
  boardQuote,
  type CurrentUser,
  InvalidState,
  type IsoDate,
  type NewPurchaseOrderLine,
  type NotFound,
  type PurchaseOrder,
  StockBoardLine,
  type StockBoardReorderLine,
  sheetFt2Of,
  stockBoardLevel,
  stockBoardReorderSheets,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { partFigures } from "../stock/figures.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";

export interface ListStockBoardInput {
  readonly includeJobBoard?: boolean;
  readonly includeInactive?: boolean;
  readonly toReorderOnly?: boolean;
}

export interface RaiseStockBoardInput {
  readonly lines: ReadonlyArray<StockBoardReorderLine>;
  readonly notes?: string;
}

const PartRow = Schema.Struct({
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  isStockBoard: Schema.Boolean,
  active: Schema.Boolean,
  materialId: Schema.Int,
  grade: Schema.String,
  fluteCode: Schema.NullOr(Schema.String),
  ect: Schema.NullOr(Schema.Int),
  burstLbs: Schema.NullOr(Schema.Int),
  width16ths: Schema.Int,
  length16ths: Schema.Int,
  onHand: Schema.Number,
  allocated: Schema.Number,
  onOrder: Schema.Number,
  required: Schema.Number,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  sheetCost: Schema.Number,
  lastSupplierCode: Schema.NullOr(Schema.String),
  lastOrderedOn: Schema.NullOr(Schema.String),
});
const SupplierRow = Schema.Struct({
  materialId: Schema.Int,
  supplierCode: Schema.String,
  supplierName: Schema.String,
  supplierRef: Schema.String,
  currencyCode: Schema.String,
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  tolerancePct: Schema.Number,
  bands: Schema.Array(BoardPriceBandRow),
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodeSuppliers = Schema.decodeUnknownEffect(Schema.Array(SupplierRow));

const r4 = (v: number) => Math.round(v * 10000) / 10000;

/**
 * Board stock (OrderlineBOX `PCKm007`, with `PCKp042`'s minimum stock rule): every stock sheet
 * size with its sheets on hand, allocated to jobs, on order for stock and needed by open jobs,
 * against its minimum and re-order level, with the suppliers that sell its grade priced for the
 * sheets that would bring it back up. A buyer ticks the sizes and raises the board POs; nothing
 * is ordered by itself.
 *
 * Available is on hand less allocated, plus what is on order for stock. Board on order for a job
 * is left out: goods in holds it for that job, so it never tops up the stock.
 */
export class StockBoardPurchasing extends Context.Service<
  StockBoardPurchasing,
  {
    readonly list: (input: ListStockBoardInput) => Effect.Effect<ReadonlyArray<StockBoardLine>>;
    readonly raise: (
      input: RaiseStockBoardInput,
    ) => Effect.Effect<
      ReadonlyArray<PurchaseOrder>,
      NotFound | UnknownReference | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/purchasing/StockBoardPurchasing") {
  static readonly layer = Layer.effect(
    StockBoardPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* PurchasingRepo;

      const build = Effect.fn("StockBoardPurchasing.build")(function* (
        input: ListStockBoardInput & { readonly partIds?: ReadonlyArray<number> },
      ) {
        const where = [
          sql`p.kind = 'board'`,
          sql`p.deckle_16ths > 0`,
          sql`p.chop_16ths > 0`,
          ...(input.includeJobBoard || input.partIds ? [] : [sql`p.is_stock_board`]),
          // Trim (offcuts) is never bought, so it has no place among sizes to re-order.
          ...(input.partIds ? [] : [sql`NOT p.is_trim`]),
          ...(input.includeInactive || input.partIds ? [] : [sql`p.active`]),
          ...(input.partIds ? [sql`p.id IN ${sql.in(input.partIds)}`] : []),
        ];
        const parts = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.description,
                 p.is_stock_board AS "isStockBoard", p.active,
                 m.id AS "materialId", m.grade, m.flute_code AS "fluteCode", m.ect,
                 m.burst_lbs AS "burstLbs",
                 p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
                 s.physical::float8 AS "onHand", s.allocated::float8 AS allocated,
                 so.on_order::float8 AS "onOrder", r.required::float8 AS required,
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 p.sheet_cost::float8 AS "sheetCost",
                 last.supplier_code AS "lastSupplierCode",
                 last.order_date::text AS "lastOrderedOn"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          ${partFigures(sql)}
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order
            FROM purchase_order_lines ol
            WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
              AND ol.works_order_no IS NULL
          ) so
          LEFT JOIN LATERAL (
            SELECT po.supplier_code, po.order_date
            FROM purchase_order_lines ol JOIN purchase_orders po ON po.po_no = ol.po_no
            WHERE ol.part_id = p.id AND ol.status <> 'cancelled'
            ORDER BY po.order_date DESC, po.po_no DESC
            LIMIT 1
          ) last ON true
          WHERE ${sql.and(where)}
          ORDER BY m.grade, p.deckle_16ths, p.chop_16ths, p.id
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
        if (parts.length === 0) return [];

        const materialIds = [...new Set(parts.map((p) => p.materialId))];
        const suppliers = yield* sql`
          SELECT sm.material_id AS "materialId", su.code AS "supplierCode",
                 su.name AS "supplierName", sm.supplier_ref AS "supplierRef",
                 sm.currency_code AS "currencyCode", su.board_min_msf::float8 AS "minMsf",
                 su.board_small_order_premium::float8 AS "smallOrderPremium",
                 su.board_tolerance_pct::float8 AS "tolerancePct",
                 coalesce((SELECT json_agg(json_build_object(
                             'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                             'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
                           FROM supplier_material_price_bands b
                           WHERE b.supplier_material_id = sm.id), '[]'::json) AS bands
          FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
          WHERE sm.material_id IN ${sql.in(materialIds)} AND sm.active AND NOT su.inactive
          ORDER BY su.name
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);

        const lines = parts.map((p) => {
          const available = p.onHand - p.allocated + p.onOrder;
          const figures = { available, minStock: p.minStock, reorderLevel: p.reorderLevel };
          const level = stockBoardLevel(figures);
          const reorderSheets = stockBoardReorderSheets(figures);
          const sheetFt2 = sheetFt2Of(p.width16ths, p.length16ths);
          // Price the sheets to order, or one sheet's worth when none are due.
          const sheets = Math.max(reorderSheets, 1);
          const priced = suppliers
            .filter((s) => s.materialId === p.materialId)
            .map((terms) => ({ terms, ...boardQuote(terms, sheets, sheetFt2) }));
          const last = priced.find((o) => o.terms.supplierCode === p.lastSupplierCode);
          const cheapest = priced
            .filter((o) => o.value !== null)
            .sort((a, b) => a.value! - b.value!)[0];
          const chosen = last ?? cheapest ?? priced[0];
          return new StockBoardLine({
            partId: p.partId,
            partNo: p.partNo,
            description: p.description,
            isStockBoard: p.isStockBoard,
            active: p.active,
            materialId: p.materialId,
            grade: p.grade,
            fluteCode: p.fluteCode,
            ect: p.ect,
            burstLbs: p.burstLbs,
            width16ths: p.width16ths,
            length16ths: p.length16ths,
            sheetFt2: r4(sheetFt2),
            onHand: p.onHand,
            allocated: p.allocated,
            onOrder: p.onOrder,
            required: p.required,
            available,
            minStock: p.minStock,
            reorderLevel: p.reorderLevel,
            level,
            reorderSheets,
            sheetCost: p.sheetCost,
            suppliers: priced.map(
              (o) =>
                new BoardSupplierOption({
                  supplierCode: o.terms.supplierCode,
                  supplierName: o.terms.supplierName,
                  preferred: o.terms.supplierCode === p.lastSupplierCode,
                  supplierRef: o.terms.supplierRef,
                  currencyCode: o.terms.currencyCode,
                  bands: o.terms.bands,
                  minMsf: o.terms.minMsf,
                  smallOrderPremium: o.terms.smallOrderPremium,
                  tolerancePct: o.terms.tolerancePct,
                  pricePerMsf: o.pricePerMsf,
                  value: o.value,
                }),
            ),
            supplierCode: chosen?.terms.supplierCode ?? null,
            lastOrderedOn: (p.lastOrderedOn as IsoDate | null) ?? null,
          });
        });
        return input.toReorderOnly ? lines.filter((l) => l.level !== "ok") : lines;
      });

      const list = Effect.fn("StockBoardPurchasing.list")(function* (input: ListStockBoardInput) {
        return yield* build(input);
      });

      const raise = Effect.fn("StockBoardPurchasing.raise")(
        function* (input: RaiseStockBoardInput) {
          const partIds = input.lines.map((l) => l.partId);
          if (new Set(partIds).size !== partIds.length) {
            return yield* new ValidationFailed({ message: "A sheet size appears on two lines" });
          }
          // Lock the parts so two buyers raising at once see each other's orders.
          yield* sql`SELECT id FROM parts WHERE id IN ${sql.in(partIds)} FOR UPDATE`.pipe(
            Effect.orDie,
          );
          const current = new Map((yield* build({ partIds })).map((l) => [l.partId, l]));

          const groups = new Map<string, Array<NewPurchaseOrderLine>>();
          for (const line of input.lines) {
            const size = current.get(line.partId);
            if (!size) {
              return yield* new InvalidState({
                entity: "Part",
                key: String(line.partId),
                message: "Not a board sheet size: only board parts with a width and length",
              });
            }
            if (!size.isStockBoard || !size.active) {
              return yield* new InvalidState({
                entity: "Part",
                key: size.partNo,
                message: !size.active
                  ? `${size.partNo} is inactive`
                  : `${size.partNo} is board bought for one job, not stock board: order it on Board to order`,
              });
            }
            const option = size.suppliers.find((s) => s.supplierCode === line.supplierCode);
            if (!option) {
              return yield* new ValidationFailed({
                message: `${line.supplierCode} does not sell ${size.grade}: choose a supplier with a price for it`,
              });
            }
            const pricePerMsf =
              line.pricePerMsf ?? boardQuote(option, line.quantity, size.sheetFt2).pricePerMsf;
            if (pricePerMsf === null) {
              return yield* new ValidationFailed({
                message: `${option.supplierName} has no price for ${size.grade}: enter a price per MSF`,
              });
            }
            const group = groups.get(line.supplierCode) ?? [];
            group.push({
              partId: line.partId,
              quantity: line.quantity,
              price: pricePerMsf,
              priceBasis: "per_msf",
              ...(line.dueOn ? { dueOn: line.dueOn } : {}),
            });
            groups.set(line.supplierCode, group);
          }

          const orders: Array<PurchaseOrder> = [];
          for (const [supplierCode, lines] of groups) {
            const notes = [
              "Stock board, to bring sheet sizes back up to their minimum.",
              ...(input.notes?.trim() ? [input.notes.trim()] : []),
            ].join("\n");
            orders.push(
              yield* purchasing
                .createPurchaseOrder({ type: "board", supplierCode, notes, lines })
                // Only stocked-product lines check spec versions; a board PO never does.
                .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die)),
            );
          }
          return orders;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return StockBoardPurchasing.of({ list, raise });
    }),
  );
}
