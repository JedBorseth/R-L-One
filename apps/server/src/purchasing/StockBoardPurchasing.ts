import {
  BoardPriceBandRow,
  BoardSupplierOption,
  bandPrice,
  boardQuote,
  type CurrentUser,
  cheapestInCad,
  coverSettings,
  describePartNo,
  InvalidState,
  type IsoDate,
  type NewPurchaseOrderLine,
  NotFound,
  type PriceCurrency,
  type PurchaseOrder,
  preferredBoardSupplier,
  reviewStockBoardOrder,
  StockBoardLine,
  type StockBoardOrderReview,
  type StockBoardReorderLine,
  type StockBoardReviewLine,
  type StockOrderSupplierTerms,
  sheetFt2Of,
  sheetsPerWeek,
  stockBoardForStock,
  stockBoardLevel,
  stockBoardReorderSheets,
  suggestedLevels,
  suggestedOrderSheets,
  type UnknownReference,
  USAGE_BASIS_WEEKS,
  ValidationFailed,
  weeksOfCover,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { stockPromises } from "../production/boardPromises.ts";
import { millBoardNeeds } from "../production/millBoardNeeds.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { partFigures, stockSheetListed } from "../stock/figures.ts";
import { boardSupplierRules } from "./BoardSupplierRules.ts";
import { bandsIn, buyingRates } from "./buyingRate.ts";
import { lastPaidPrices } from "./lastPaid.ts";
import { PurchasingRepo } from "./PurchasingRepo.ts";
import { PRICE_BOOK_CODE, priceBookBands } from "./priceBookBands.ts";
import { boardFt2OnOrder } from "./purchaseValues.ts";

export interface ListStockBoardInput {
  readonly includeJobBoard?: boolean;
  readonly includeInactive?: boolean;
  readonly toReorderOnly?: boolean;
}

export interface RaiseStockBoardInput {
  readonly lines: ReadonlyArray<StockBoardReorderLine>;
  readonly notes?: string;
}

export interface ReviewStockBoardInput {
  readonly lines: ReadonlyArray<StockBoardReviewLine>;
  readonly poNo?: number;
}

export interface StockBoardSettingsInput {
  readonly partId: number;
  readonly minStock?: number;
  readonly reorderLevel?: number;
  readonly coverWeeks?: number | null;
  readonly maxCoverWeeks?: number | null;
  readonly orderMultiple?: number | null;
  readonly standardOrderSheets?: number | null;
  readonly standardOrderSupplierCode?: string | null;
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
  setAside: Schema.Number,
  available: Schema.Number,
  toBuyForJobs: Schema.Number,
  onOrder: Schema.Number,
  required: Schema.Number,
  minStock: Schema.Number,
  reorderLevel: Schema.Number,
  sheetCost: Schema.Number,
  lastSupplierCode: Schema.NullOr(Schema.String),
  lastOrderedOn: Schema.NullOr(Schema.String),
  lastPricePerMsf: Schema.NullOr(Schema.Number),
  lastCurrencyCode: Schema.NullOr(Schema.String),
  lastExchangeRate: Schema.NullOr(Schema.Number),
  used4: Schema.Number,
  used13: Schema.Number,
  used52: Schema.Number,
  ownCoverWeeks: Schema.NullOr(Schema.Number),
  ownMaxCoverWeeks: Schema.NullOr(Schema.Number),
  orderMultiple: Schema.NullOr(Schema.Int),
  standardOrderSheets: Schema.NullOr(Schema.Int),
  standardOrderSupplierCode: Schema.NullOr(Schema.String),
});
const SupplierTermsRow = Schema.Struct({
  supplierCode: Schema.String,
  supplierName: Schema.String,
  currencyCode: Schema.String,
  minMsf: Schema.Number,
  smallOrderPremium: Schema.NullOr(Schema.Number),
  breaksPerOrder: Schema.Boolean,
  leadDays: Schema.NullOr(Schema.Number),
  coverWeeks: Schema.NullOr(Schema.Number),
  maxCoverWeeks: Schema.NullOr(Schema.Number),
});
const SupplierRow = Schema.Struct({
  materialId: Schema.Int,
  supplierRef: Schema.String,
  /** The currency its prices for the grade are kept in, usually its own. */
  priceCurrencyCode: Schema.String,
  tolerancePct: Schema.Number,
  bands: Schema.Array(BoardPriceBandRow),
  /** The active price book linked to the supplier, which prices a grade it has no bands for. */
  priceBookCode: Schema.NullOr(Schema.String),
  ...SupplierTermsRow.fields,
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodeSuppliers = Schema.decodeUnknownEffect(Schema.Array(SupplierRow));
const decodeTerms = Schema.decodeUnknownEffect(Schema.Array(SupplierTermsRow));
const Context0 = Schema.Struct({ companyLeadDays: Schema.Number, historyWeeks: Schema.Number });
const decodeContext = Schema.decodeUnknownEffect(Schema.Array(Context0));
const PoRow = Schema.Struct({
  supplierCode: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
const decodePo = Schema.decodeUnknownEffect(Schema.Array(PoRow));

/** The supplier columns the re-order terms come from, as `su`. */
const TERMS = `su.code AS "supplierCode", su.name AS "supplierName",
  su.currency_code AS "currencyCode",
  su.board_min_msf::float8 AS "minMsf",
  su.board_small_order_premium::float8 AS "smallOrderPremium",
  su.board_breaks_per_order AS "breaksPerOrder", su.board_lead_days AS "leadDays",
  su.board_cover_weeks::float8 AS "coverWeeks",
  su.board_max_cover_weeks::float8 AS "maxCoverWeeks"`;

/**
 * Board stock (OrderlineBOX `PCKm007`, with `PCKp042`'s minimum stock rule): every stock sheet
 * size with its sheets on hand, allocated to jobs, on order for stock and needed by open jobs,
 * against its minimum and re-order level, with the suppliers that sell its grade priced for the
 * sheets that would bring it back up. A buyer ticks the sizes and raises the board POs; nothing
 * is ordered by itself.
 *
 * Available is `partFigures`' one figure, as the Board to order page and the stock reports show
 * it: what is free and on order for stock, less what open jobs still need with no board held or on
 * order for them. Board on order for a job is left out of it: goods in holds it for that job, so it
 * never tops up the stock. Below 0 open jobs are short, and the size is due a re-order with no
 * minimum set; unless it is a custom size they are to have bought for them (`toBuyForJobs`),
 * which Board to order does.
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
    /** Reviews sheets being ordered; orders nothing. Money only when `showMoney`. */
    readonly review: (
      input: ReviewStockBoardInput,
      showMoney: boolean,
    ) => Effect.Effect<StockBoardOrderReview, NotFound | ValidationFailed>;
    readonly setSettings: (
      input: StockBoardSettingsInput,
    ) => Effect.Effect<StockBoardLine, NotFound | ValidationFailed>;
  }
>()("rl-one/purchasing/StockBoardPurchasing") {
  static readonly layer = Layer.effect(
    StockBoardPurchasing,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* PurchasingRepo;
      const quotingSetup = yield* QuotingSetupRepo;

      /**
       * The company's purchase lead time, and the weeks of board issue history RL One has:
       * usage over a window longer than that is averaged over the history instead.
       */
      const loadContext = sql`
        SELECT coalesce((SELECT purchase_lead_days FROM system_parameters), 0)::float8
                 AS "companyLeadDays",
               coalesce(extract(epoch FROM now() - (SELECT min(issued_at) FROM material_issues))
                          / 604800, 0)::float8 AS "historyWeeks"
      `.pipe(
        Effect.flatMap(decodeContext),
        Effect.map((rows) => rows[0] ?? { companyLeadDays: 0, historyWeeks: 0 }),
        Effect.orDie,
      );

      /** Board terms of the suppliers named, whether or not they sell the grade. */
      const supplierTerms = (codes: ReadonlyArray<string>) =>
        codes.length === 0
          ? Effect.succeed([] as ReadonlyArray<StockOrderSupplierTerms>)
          : sql`SELECT ${sql.literal(TERMS)} FROM suppliers su WHERE su.code IN ${sql.in(codes)}`.pipe(
              Effect.flatMap(decodeTerms),
              Effect.orDie,
            );

      const build = Effect.fn("StockBoardPurchasing.build")(function* (
        input: ListStockBoardInput & {
          readonly partIds?: ReadonlyArray<number>;
          /** The PO being added to: its supplier's prices are read in its currency, at its rate. */
          readonly po?: { readonly supplierCode: string; readonly currency: PriceCurrency };
        },
      ) {
        const where = [
          sql`p.kind = 'board'`,
          sql`p.deckle_16ths > 0`,
          sql`p.chop_16ths > 0`,
          ...(input.partIds
            ? [sql`p.id IN ${sql.in(input.partIds)}`]
            : [
                sql`(${sql.literal(stockSheetListed("av.for_stock"))}
                     OR (NOT p.is_trim
                         ${input.includeJobBoard ? sql`` : sql`AND p.is_stock_board`}
                         ${input.includeInactive ? sql`` : sql`AND p.active`}))`,
              ]),
        ];
        const mill = yield* millBoardNeeds(sql);
        const parts = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.description,
                 p.is_stock_board AS "isStockBoard", p.active,
                 m.id AS "materialId", m.grade, m.flute_code AS "fluteCode", m.ect,
                 m.burst_lbs AS "burstLbs",
                 p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
                 (s.physical - s.set_aside)::float8 AS "onHand", s.allocated::float8 AS allocated,
                 s.set_aside::float8 AS "setAside", av.available::float8 AS available,
                 r.to_buy::float8 AS "toBuyForJobs",
                 o.on_order::float8 AS "onOrder", r.required::float8 AS required,
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 p.sheet_cost::float8 AS "sheetCost",
                 last.supplier_code AS "lastSupplierCode",
                 last.order_date::text AS "lastOrderedOn",
                 last.price_per_msf AS "lastPricePerMsf",
                 last.currency_code AS "lastCurrencyCode",
                 last.exchange_rate AS "lastExchangeRate",
                 u.used4::float8 AS used4, u.used13::float8 AS used13,
                 u.used52::float8 AS used52,
                 p.cover_weeks::float8 AS "ownCoverWeeks",
                 p.max_cover_weeks::float8 AS "ownMaxCoverWeeks",
                 p.order_multiple AS "orderMultiple",
                 p.standard_order_sheets AS "standardOrderSheets",
                 p.standard_order_supplier_code AS "standardOrderSupplierCode"
          FROM parts p
          JOIN materials m ON m.id = p.material_id
          ${partFigures(sql, [], mill)}
          -- The newest order's newest line. Aggregated, not ORDER BY … LIMIT 1: for that Postgres
          -- walks every purchase order, newest first, looking for one of this sheet's, and a
          -- sheet never ordered makes it read them all.
          LEFT JOIN LATERAL (
            SELECT (array_agg(po.supplier_code
                      ORDER BY po.order_date DESC, po.po_no DESC, ol.id DESC))[1] AS supplier_code,
                   max(po.order_date) AS order_date,
                   (array_agg(po.currency_code
                      ORDER BY po.order_date DESC, po.po_no DESC, ol.id DESC))[1] AS currency_code,
                   (array_agg(po.exchange_rate::float8
                      ORDER BY po.order_date DESC, po.po_no DESC, ol.id DESC))[1] AS exchange_rate,
                   (array_agg(CASE WHEN ol.price_basis = 'per_msf' THEN ol.price::float8 END
                      ORDER BY po.order_date DESC, po.po_no DESC, ol.id DESC))[1] AS price_per_msf
            FROM purchase_order_lines ol JOIN purchase_orders po ON po.po_no = ol.po_no
            WHERE ol.part_id = p.id AND ol.status <> 'cancelled'
          ) last ON true
          -- Usage: sheets issued to jobs, less any returned (a reversal is a negative issue).
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(i.quantity)
                     FILTER (WHERE i.issued_at >= now() - interval '4 weeks'), 0) AS used4,
                   coalesce(sum(i.quantity)
                     FILTER (WHERE i.issued_at >= now() - interval '13 weeks'), 0) AS used13,
                   coalesce(sum(i.quantity), 0) AS used52
            FROM material_issues i
            WHERE i.part_id = p.id AND i.issued_at >= now() - interval '52 weeks'
          ) u
          WHERE ${sql.and(where)}
          ORDER BY m.grade, p.deckle_16ths, p.chop_16ths, p.id
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
        if (parts.length === 0) return [];

        const materialIds = [...new Set(parts.map((p) => p.materialId))];
        const supplierRows = yield* sql`
          SELECT sm.material_id AS "materialId", ${sql.literal(TERMS)},
                 sm.supplier_ref AS "supplierRef", sm.currency_code AS "priceCurrencyCode",
                 su.board_tolerance_pct::float8 AS "tolerancePct",
                 coalesce((SELECT json_agg(json_build_object(
                             'fromFt2', b.from_ft2::float8, 'toFt2', b.to_ft2::float8,
                             'pricePerMsf', b.price_per_msf::float8) ORDER BY b.from_ft2)
                           FROM supplier_material_price_bands b
                           WHERE b.supplier_material_id = sm.id), '[]'::json) AS bands,
                 ${sql.literal(PRICE_BOOK_CODE)} AS "priceBookCode"
          FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
          WHERE sm.material_id IN ${sql.in(materialIds)} AND sm.active AND NOT su.inactive
          ORDER BY su.name
        `.pipe(Effect.flatMap(decodeSuppliers), Effect.orDie);
        const rules = yield* boardSupplierRules(sql, materialIds);
        // The PO is in the supplier's currency, so its prices are read in it.
        const rates = yield* buyingRates(sql);
        const suppliers = supplierRows.map((s) => {
          const currency =
            input.po?.supplierCode === s.supplierCode ? input.po.currency : rates(s.currencyCode);
          return {
            ...s,
            ...currency,
            ownCurrency: currency.currencyCode === s.currencyCode,
            bands: bandsIn(s.bands, rates(s.priceCurrencyCode), currency),
          };
        });
        const lastPaidTo = yield* lastPaidPrices(sql, materialIds);
        const { companyLeadDays, historyWeeks } = yield* loadContext;

        // A supplier with no price bands of its own for a grade is priced from its price book
        // (rl-erp's lists, Setup › Board prices), one band per tier for each sheet size.
        const fromBooks = suppliers.some((s) => s.bands.length === 0 && s.priceBookCode !== null);
        const setup = fromBooks ? yield* quotingSetup.get() : null;
        const bookBands = setup ? priceBookBands(setup) : null;
        const bandsFor = (
          s: (typeof suppliers)[number],
          p: (typeof parts)[number],
        ): { readonly bands: ReadonlyArray<BoardPriceBandRow>; readonly priceBook?: string } => {
          if (s.bands.length > 0 || s.priceBookCode === null || !bookBands) {
            return { bands: s.bands };
          }
          const book = bookBands(p, s.priceBookCode);
          const bands = bandsIn(book.bands, rates(book.currency), s).map(
            (b) => new BoardPriceBandRow(b),
          );
          return bands.length > 0 ? { bands, priceBook: s.priceBookCode } : { bands: [] };
        };

        // The open jobs a size is short for: those promised its free sheets last go without.
        const promises = yield* stockPromises(
          sql,
          parts.filter((p) => stockBoardForStock(p) < 0).map((p) => p.partId),
        );
        const shortFor = (partId: number) =>
          promises.filter((n) => n.partId === partId).map(({ woNo, sheets }) => ({ woNo, sheets }));

        const lines = parts.map((p) => {
          const { available } = p;
          const forStock = stockBoardForStock(p);
          const figures = {
            available: forStock,
            minStock: p.minStock,
            reorderLevel: p.reorderLevel,
          };
          const level = stockBoardLevel(figures);
          const reorderSheets = stockBoardReorderSheets(figures);
          const sheetFt2 = sheetFt2Of(p.width16ths, p.length16ths);
          // Price the sheets to order, or one sheet's worth when none are due.
          const sheets = Math.max(reorderSheets, 1);
          const priced = suppliers
            .filter((s) => s.materialId === p.materialId)
            .map((s) => {
              const { bands, priceBook } = bandsFor(s, p);
              const terms = { ...s, bands };
              return {
                terms,
                priceBook,
                ownCurrency: s.ownCurrency,
                ...boardQuote(terms, sheets, sheetFt2),
              };
            });
          const last = priced.find((o) => o.terms.supplierCode === p.lastSupplierCode);
          const ruleSupplier = preferredBoardSupplier(
            rules,
            { ...p, msf: (sheets * sheetFt2) / 1000 },
            (code) => priced.some((o) => o.terms.supplierCode === code),
          );
          const byRule = priced.find((o) => o.terms.supplierCode === ruleSupplier);
          const chosen = byRule ?? last ?? cheapestInCad(priced) ?? priced[0];
          const usage = {
            sheetsPerWeek4: sheetsPerWeek(p.used4, 4, historyWeeks),
            sheetsPerWeek13: sheetsPerWeek(p.used13, USAGE_BASIS_WEEKS, historyWeeks),
            sheetsPerWeek52: sheetsPerWeek(p.used52, 52, historyWeeks),
            historyWeeks: Math.round(Math.min(52, historyWeeks) * 10) / 10,
          };
          const weeklySheets = usage.sheetsPerWeek13;
          const settings = coverSettings(p, chosen?.terms, companyLeadDays);
          const levels = suggestedLevels(weeklySheets, settings);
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
            // Unrounded: an order exactly on a price break must reach it.
            sheetFt2,
            onHand: p.onHand,
            setAside: p.setAside,
            allocated: p.allocated,
            onOrder: p.onOrder,
            required: p.required,
            available,
            toBuyForJobs: p.toBuyForJobs,
            shortFor: forStock < 0 ? shortFor(p.partId) : [],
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
                  byRule: o.terms.supplierCode === ruleSupplier,
                  supplierRef: o.terms.supplierRef,
                  currencyCode: o.terms.currencyCode,
                  exchangeRate: o.terms.exchangeRate,
                  bands: o.terms.bands,
                  minMsf: o.terms.minMsf,
                  smallOrderPremium: o.terms.smallOrderPremium,
                  tolerancePct: o.terms.tolerancePct,
                  pricePerMsf: o.pricePerMsf,
                  value: o.value,
                  ...(o.priceBook ? { priceBook: o.priceBook } : {}),
                  // Last paid in its own currency: not for a PO kept in another.
                  ...(o.ownCurrency
                    ? lastPaidTo(o.terms.supplierCode, p.materialId, o.pricePerMsf)
                    : {}),
                }),
            ),
            supplierCode: chosen?.terms.supplierCode ?? null,
            lastOrderedOn: (p.lastOrderedOn as IsoDate | null) ?? null,
            lastPricePerMsf: p.lastPricePerMsf,
            lastCurrencyCode: p.lastCurrencyCode,
            lastExchangeRate: p.lastExchangeRate,
            usage: { ...usage, weeklySheets, weeksOfCover: weeksOfCover(forStock, weeklySheets) },
            ownCoverWeeks: p.ownCoverWeeks,
            ownMaxCoverWeeks: p.ownMaxCoverWeeks,
            orderMultiple: p.orderMultiple,
            leadDays: settings.leadDays,
            coverWeeks: settings.coverWeeks,
            maxCoverWeeks: settings.maxCoverWeeks,
            suggestedSheets: suggestedOrderSheets({
              weeklySheets,
              available: forStock,
              settings,
              orderMultiple: p.orderMultiple,
            }),
            suggestedMinStock: levels?.minStock ?? null,
            suggestedReorderLevel: levels?.reorderLevel ?? null,
            standardOrderSheets: p.standardOrderSheets,
            standardOrderSupplierCode: p.standardOrderSupplierCode,
          });
        });
        return input.toReorderOnly ? lines.filter((l) => l.level !== "ok") : lines;
      });

      const list = Effect.fn("StockBoardPurchasing.list")(function* (input: ListStockBoardInput) {
        return yield* build(input);
      });

      const raise = Effect.fn("StockBoardPurchasing.raise")(
        function* (input: RaiseStockBoardInput) {
          yield* holdNumbers(sql, "purchase");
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
          // A supplier whose breaks count the whole order prices each line at the order's area.
          const orderFt2 = new Map<string, number>();
          for (const line of input.lines) {
            const size = current.get(line.partId);
            if (!size) continue;
            orderFt2.set(
              line.supplierCode,
              (orderFt2.get(line.supplierCode) ?? 0) + line.quantity * size.sheetFt2,
            );
          }
          const perOrder = new Set(
            (yield* supplierTerms(input.lines.map((l) => l.supplierCode)))
              .filter((t) => t.breaksPerOrder)
              .map((t) => t.supplierCode),
          );
          for (const line of input.lines) {
            const size = current.get(line.partId);
            if (!size) {
              return yield* new InvalidState({
                entity: "Part",
                key: String(line.partId),
                message: "Not a board sheet size: only board parts with a width and length",
              });
            }
            // A custom size is bought here only when jobs cut from it are short.
            if ((!size.isStockBoard && stockBoardForStock(size) >= 0) || !size.active) {
              return yield* new InvalidState({
                entity: "Part",
                key: size.partNo,
                message: !size.active
                  ? `${describePartNo(size.partNo)} is inactive`
                  : `${describePartNo(size.partNo)} is board bought for one job, not stock board: order it on Board to order`,
              });
            }
            const option = size.suppliers.find((s) => s.supplierCode === line.supplierCode);
            if (!option) {
              return yield* new ValidationFailed({
                message: `${line.supplierCode} does not sell ${size.grade}: choose a supplier with a price for it`,
              });
            }
            // As the Re-order panel fills it in: the supplier's price, else the last one paid it.
            const pricePerMsf =
              line.pricePerMsf ??
              (perOrder.has(line.supplierCode)
                ? bandPrice(option.bands, orderFt2.get(line.supplierCode) ?? 0)
                : boardQuote(option, line.quantity, size.sheetFt2).pricePerMsf) ??
              option.lastPaid?.pricePerMsf;
            if (pricePerMsf === undefined) {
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

      const review = Effect.fn("StockBoardPurchasing.review")(function* (
        input: ReviewStockBoardInput,
        showMoney: boolean,
      ) {
        const partIds = [...new Set(input.lines.map((l) => l.partId))];
        const otherFt2: Record<string, number> = {};
        let onPo: { supplierCode: string; currency: PriceCurrency } | undefined;
        if (input.poNo !== undefined) {
          const [po] = yield* sql`
            SELECT po.supplier_code AS "supplierCode", po.currency_code AS "currencyCode",
                   po.exchange_rate::float8 AS "exchangeRate"
            FROM purchase_orders po WHERE po.po_no = ${input.poNo}
          `.pipe(Effect.flatMap(decodePo), Effect.orDie);
          if (!po) return yield* new NotFound({ entity: "PurchaseOrder", key: String(input.poNo) });
          const elsewhere = input.lines.find((l) => l.supplierCode !== po.supplierCode);
          if (elsewhere) {
            return yield* new ValidationFailed({
              message: `PO ${input.poNo} is to ${po.supplierCode}, not ${elsewhere.supplierCode}`,
            });
          }
          otherFt2[po.supplierCode] = yield* boardFt2OnOrder(sql, input.poNo);
          const currency = (yield* buyingRates(sql))(po.currencyCode);
          onPo = {
            supplierCode: po.supplierCode,
            currency: { ...currency, exchangeRate: po.exchangeRate ?? currency.exchangeRate },
          };
        }
        const sizes = new Map(
          (partIds.length > 0 ? yield* build({ partIds, ...(onPo ? { po: onPo } : {}) }) : []).map(
            (l) => [l.partId, l],
          ),
        );
        for (const id of partIds) {
          if (!sizes.has(id))
            return yield* new NotFound({ entity: "Board sheet size", key: String(id) });
        }
        const codes = [...new Set(input.lines.map((l) => l.supplierCode))];
        const rates = yield* buyingRates(sql);
        const terms = (yield* supplierTerms(codes)).map((t) => ({
          ...t,
          ...(onPo ? onPo.currency : rates(t.currencyCode ?? "CAD")),
        }));
        for (const code of codes) {
          if (!terms.some((t) => t.supplierCode === code)) {
            return yield* new NotFound({ entity: "Supplier", key: code });
          }
        }
        const { companyLeadDays } = yield* loadContext;
        return reviewStockBoardOrder({
          lines: input.lines.map((l) => {
            const size = sizes.get(l.partId)!;
            const option = size.suppliers.find((s) => s.supplierCode === l.supplierCode);
            return {
              partId: l.partId,
              supplierCode: l.supplierCode,
              sheets: l.quantity,
              sheetFt2: size.sheetFt2,
              pricePerMsf: l.pricePerMsf ?? null,
              bands: option?.bands ?? [],
              lastPaid: option?.lastPaid ?? null,
              available: stockBoardForStock(size),
              weeklySheets: size.usage.weeklySheets,
              reorderSheets: size.reorderSheets,
              ownCoverWeeks: size.ownCoverWeeks,
              ownMaxCoverWeeks: size.ownMaxCoverWeeks,
              orderMultiple: size.orderMultiple,
            };
          }),
          suppliers: terms,
          otherFt2,
          companyLeadDays,
          showMoney,
        });
      });

      const setSettings = Effect.fn("StockBoardPurchasing.setSettings")(
        function* (input: StockBoardSettingsInput) {
          const patch: Record<string, unknown> = {};
          if (input.minStock !== undefined) patch.min_stock = input.minStock;
          if (input.reorderLevel !== undefined) patch.reorder_level = input.reorderLevel;
          if (input.coverWeeks !== undefined) patch.cover_weeks = input.coverWeeks;
          if (input.maxCoverWeeks !== undefined) patch.max_cover_weeks = input.maxCoverWeeks;
          if (input.orderMultiple !== undefined) patch.order_multiple = input.orderMultiple;
          if (input.standardOrderSheets !== undefined) {
            patch.standard_order_sheets = input.standardOrderSheets;
          }
          if (input.standardOrderSupplierCode !== undefined) {
            patch.standard_order_supplier_code = input.standardOrderSupplierCode;
          }
          const [found] = yield* sql<{ readonly materialId: number }>`
            SELECT material_id AS "materialId" FROM parts
            WHERE id = ${input.partId} AND kind = 'board' AND deckle_16ths > 0 AND chop_16ths > 0
            FOR UPDATE
          `;
          if (!found) {
            return yield* new NotFound({ entity: "Board sheet size", key: String(input.partId) });
          }
          const supplierCode = input.standardOrderSupplierCode;
          if (supplierCode) {
            // Only a supplier that sells the grade: the standard order must be orderable.
            const [sells] = yield* sql`
              SELECT 1 AS ok FROM supplier_materials sm JOIN suppliers su ON su.code = sm.supplier_code
              WHERE sm.supplier_code = ${supplierCode} AND sm.material_id = ${found.materialId}
                AND sm.active AND NOT su.inactive
            `;
            if (!sells) {
              return yield* new ValidationFailed({
                message: `${supplierCode} does not sell this grade: choose a supplier that does`,
              });
            }
          }
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE parts SET ${sql.update(patch)} WHERE id = ${input.partId}`;
          }
          const [line] = yield* build({ partIds: [input.partId] });
          return line!;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return StockBoardPurchasing.of({ list, raise, review, setSettings });
    }),
  );
}
