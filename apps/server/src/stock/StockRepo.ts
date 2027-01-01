import {
  AlreadyExists,
  businessDate,
  type CurrentUser,
  describePartNo,
  InsufficientStock,
  InvalidState,
  IsoDate,
  inchesText,
  isSharedStock,
  LocationStockLine,
  MinimumStockLine,
  type MinimumStockMode,
  type NewPalletsInput,
  NotFound,
  OpenPalletCounts,
  type PalletMove,
  type PalletQuantityChange,
  PalletsMoved,
  StockAdjustmentTotal,
  type StockClass,
  StockMovement,
  type StockMovementType,
  StockPallet,
  StockPart,
  StockPartDetail,
  type StockPartKind,
  StockTransferResult,
  StockValuation,
  StockValuationLine,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import { stockAdjustmentTypes } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { partFound } from "../customers/sqlHelpers.ts";
import { requireOpenDay } from "../finance/periods.ts";
import { millBoardNeeds } from "../production/millBoardNeeds.ts";
import { BOARD_TO_ISSUE } from "../queues/boardSql.ts";
import { holdsPart } from "../shared/customerLocations.ts";
import { isHouseAccount } from "../shared/houseAccount.ts";
import { decodeJsonRows } from "../shared/JsonRows.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { specCostEach } from "../shared/specCost.ts";
import { partPieceText, requireWhole } from "../shared/wholePieces.ts";
import { OVERRUN_PALLET, PART_CATEGORY } from "./categories.ts";
import { type PartRangeInput, partFigures, partRangeWhere } from "./figures.ts";
import { rollNeeds } from "./rollDemand.ts";
import { checkUnitChange } from "./unitChange.ts";
import { datedLater, palletsAsAt } from "./valuationSql.ts";

export interface ListPartsInput {
  readonly kind?: StockPartKind;
  readonly search?: string;
  readonly customerCode?: string;
  readonly withStockItems?: boolean;
  readonly materialId?: number;
  readonly includeInactive?: boolean;
  readonly inStockOnly?: boolean;
  readonly stockBoardOnly?: boolean;
  readonly warehouseUseOnly?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface CreatePartInput {
  readonly kind: StockPartKind;
  readonly partNo?: string;
  readonly description?: string;
  readonly materialId?: number;
  readonly deckle16ths?: number;
  readonly chop16ths?: number;
  readonly grade?: string;
  readonly rollWidthIn?: number;
  readonly lbPerMsf?: number;
  readonly unitCode?: string;
  readonly isStockBoard?: boolean;
  /** Board parts: reusable offcuts (trim), never a stock sheet. */
  readonly isTrim?: boolean;
  readonly sheetCost?: number;
  readonly minStock?: number;
  readonly reorderLevel?: number;
}

export interface UpdatePartInput {
  readonly id: number;
  readonly description?: string;
  readonly unitCode?: string;
  readonly isStockBoard?: boolean;
  readonly sheetCost?: number;
  readonly minStock?: number;
  readonly reorderLevel?: number;
  readonly maxStock?: number | null;
  readonly active?: boolean;
  readonly lbPerMsf?: number;
  readonly warehouseUse?: boolean;
  /** What the form opened with (`Opened`). */
  readonly opened?: Readonly<Record<string, unknown>>;
}

export interface ListPalletsInput {
  readonly palletId?: number;
  readonly partId?: number;
  readonly worksOrderNo?: number;
  readonly locationCode?: string;
  readonly customerCode?: string;
  readonly stockClass?: StockClass;
  readonly freeOnly?: boolean;
  readonly boardToIssue?: boolean;
  readonly includeClosed?: boolean;
  readonly limit?: number;
  readonly offset?: number;
}

export interface AdjustStockInput {
  readonly partId: number;
  readonly quantityDelta: number;
  readonly palletId?: number;
  readonly unitCost?: number;
  readonly reasonCode?: string;
  readonly reasonText: string;
  readonly locationCode?: string;
  readonly palletTypeCode?: string;
  readonly reference?: string;
  readonly worksOrderNo?: number;
  readonly confirmSharedStock?: boolean;
  readonly movedOn?: IsoDate;
}

export interface AdjustPalletStockInput {
  readonly partId: number;
  readonly pallets: ReadonlyArray<PalletQuantityChange>;
  readonly add?: NewPalletsInput;
  readonly reasonCode?: string;
  readonly reasonText: string;
  readonly confirmSharedStock?: boolean;
  readonly movedOn?: IsoDate;
}

export interface WarehouseUseInput {
  readonly partId: number;
  readonly quantity: number;
  readonly palletId?: number;
  readonly note?: string;
  readonly movedOn?: IsoDate;
}

export interface TransferStockInput {
  readonly palletId: number;
  readonly quantity: number;
  readonly toPartId: number;
  readonly reference?: string;
  readonly locationCode?: string;
  readonly warehouseCode?: string;
}

export interface SplitPalletInput {
  readonly palletId: number;
  readonly quantity: number;
}

export interface LocationStockInput {
  readonly stockClass?: StockClass;
  readonly locationCode?: string;
  readonly partId?: number;
  readonly customerCode?: string;
  readonly search?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface ListMovementsInput {
  readonly partId?: number;
  readonly palletId?: number;
  readonly type?: StockMovementType;
  readonly from?: IsoDate;
  readonly to?: IsoDate;
  /** Left out, by when each was keyed. */
  readonly byDay?: "newest" | "oldest";
  readonly limit?: number;
  readonly offset?: number;
}

export interface MinimumStockInput extends PartRangeInput {
  readonly kind?: StockPartKind;
  readonly mode?: MinimumStockMode;
  readonly customerCode?: string;
}

export interface ValuationInput {
  readonly asAt?: IsoDate;
  readonly kind?: StockPartKind;
  readonly partId?: number;
  readonly noCostOnly?: boolean;
}

const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const decodeParts = Schema.decodeUnknownEffect(Schema.Array(StockPart));
const decodePalletCounts = Schema.decodeUnknownEffect(Schema.Array(OpenPalletCounts));
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(StockPallet));
const decodeLastMoves = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      palletId: Schema.Int,
      movedBy: Schema.NullOr(Schema.String),
      movedAt: Schema.Date,
    }),
  ),
);
const decodeMovements = Schema.decodeUnknownEffect(Schema.Array(StockMovement));
const decodeJsonValuationLines = decodeJsonRows(StockValuationLine);
const decodeMinimumLines = Schema.decodeUnknownEffect(Schema.Array(MinimumStockLine));
const decodeLocationLines = Schema.decodeUnknownEffect(Schema.Array(LocationStockLine));
const decodeMaterials = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, grade: Schema.String })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodePartNoRows = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, partNo: Schema.String })),
);
const decodeWorksOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, status: Schema.String })),
);
const decodeAdjustmentTotals = Schema.decodeUnknownEffect(Schema.Array(StockAdjustmentTotal));
const decodeValuationHead = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      asAt: IsoDate,
      noCostLines: Schema.Int,
      dayEndValue: Schema.Number,
      dayEndNoCost: Schema.Int,
      datedLater: Schema.Number,
      wipValue: Schema.Number,
      wipJobs: Schema.Int,
    }),
  ),
);

/** Sixteenths as decimal inches for a part number: 768 → "48", 628 → "39.25". */
const partNoInches = (sixteenths: number) => inchesText(sixteenths / 16);

/**
 * The part number a new board part gets when none is given: the grade and the sheet's width
 * x length in inches, "ECT 32 C-48x96", "ECT 32 C-39.25x78.5". Board parts numbered before
 * (and those imported from OrderlineBOX) keep their sixteenths, "ECT 32 C-0768x1536": four
 * digits read as millimetres, so new numbers are in inches.
 */
export const newBoardPartNo = (grade: string, width16ths: number, length16ths: number) =>
  `${grade}-${partNoInches(width16ths)}x${partNoInches(length16ths)}`;
/** A roll width for a part number: 42 → "42", 42.5 → "42.5". */
const widthText = (inches: number) => String(Math.round(inches * 1000) / 1000);

/** The part number a roll gets when none is given: `ROLL <GRADE> <width>"`. */
export const rollPartNo = (grade: string, widthIn: number) =>
  `ROLL ${grade.trim().toUpperCase()} ${widthText(widthIn)}"`.replace(/\s+/g, " ");

/**
 * Parts, pallets and the stock ledger queries. Every quantity change goes through
 * `StockLedger`, which writes the movement row.
 */
export class StockRepo extends Context.Service<
  StockRepo,
  {
    readonly listParts: (input: ListPartsInput) => Effect.Effect<ReadonlyArray<StockPart>>;
    readonly getPart: (id: number) => Effect.Effect<StockPartDetail, NotFound>;
    readonly createPart: (
      input: CreatePartInput,
    ) => Effect.Effect<StockPart, NotFound | UnknownReference | ValidationFailed | AlreadyExists>;
    readonly updatePart: (
      input: UpdatePartInput,
    ) => Effect.Effect<StockPart, InvalidState | NotFound | UnknownReference | ValidationFailed>;
    readonly listPallets: (input: ListPalletsInput) => Effect.Effect<ReadonlyArray<StockPallet>>;
    readonly openPalletCounts: () => Effect.Effect<OpenPalletCounts>;
    readonly adjustStock: (
      input: AdjustStockInput,
    ) => Effect.Effect<
      StockPallet,
      NotFound | UnknownReference | ValidationFailed | InsufficientStock | InvalidState,
      CurrentUser
    >;
    readonly adjustPalletStock: (
      input: AdjustPalletStockInput,
    ) => Effect.Effect<
      StockPartDetail,
      NotFound | UnknownReference | ValidationFailed | InsufficientStock | InvalidState,
      CurrentUser
    >;
    readonly recordWarehouseUse: (
      input: WarehouseUseInput,
    ) => Effect.Effect<
      StockPartDetail,
      NotFound | ValidationFailed | InsufficientStock | InvalidState,
      CurrentUser
    >;
    readonly transferStock: (
      input: TransferStockInput,
    ) => Effect.Effect<
      StockTransferResult,
      NotFound | InvalidState | ValidationFailed | InsufficientStock | UnknownReference,
      CurrentUser
    >;
    readonly splitPallet: (
      input: SplitPalletInput,
    ) => Effect.Effect<
      StockTransferResult,
      NotFound | InvalidState | ValidationFailed | InsufficientStock,
      CurrentUser
    >;
    /** Put whole pallets somewhere else, all or none; returned in the order given. */
    readonly movePallets: (
      moves: ReadonlyArray<PalletMove>,
    ) => Effect.Effect<
      ReadonlyArray<StockPallet>,
      NotFound | InvalidState | ValidationFailed | UnknownReference | PalletsMoved,
      CurrentUser
    >;
    readonly allocatePallet: (
      palletId: number,
      worksOrderNo: number | null,
    ) => Effect.Effect<StockPallet, NotFound | InvalidState, CurrentUser>;
    readonly listMovements: (
      input: ListMovementsInput,
    ) => Effect.Effect<ReadonlyArray<StockMovement>>;
    readonly valuation: (input: ValuationInput) => Effect.Effect<StockValuation>;
    readonly adjustmentTotals: (
      from: string,
      to: string,
    ) => Effect.Effect<ReadonlyArray<StockAdjustmentTotal>>;
    readonly minimumStockList: (
      input: MinimumStockInput,
    ) => Effect.Effect<ReadonlyArray<MinimumStockLine>>;
    readonly locationStock: (
      input: LocationStockInput,
    ) => Effect.Effect<ReadonlyArray<LocationStockLine>>;
  }
>()("rl-one/stock/StockRepo") {
  static readonly layer = Layer.effect(
    StockRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;
      const ledger = yield* StockLedger;

      // Physical and allocated stock from open pallets; on order from open PO lines.
      const partFrom = sql`
        FROM parts p
        LEFT JOIN materials m ON m.id = p.material_id
        LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(pl.quantity), 0) AS physical,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0) AS allocated,
                 -- Sheets set aside as not what was ordered are free for nothing until accepted.
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL
                                                     AND pl.not_as_ordered IS NULL), 0) AS free,
                 coalesce(sum(pl.quantity) FILTER (WHERE ${sql.literal(OVERRUN_PALLET)}), 0) AS overrun,
                 coalesce(sum(pl.quantity) FILTER (
                   WHERE pl.works_order_no IS NOT NULL AND ${sql.literal(OVERRUN_PALLET)}), 0
                 ) AS overrun_allocated
          FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
        ) s
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order,
                 coalesce(sum(greatest(ol.quantity - ol.received_qty, 0))
                            FILTER (WHERE ol.works_order_no IS NULL), 0) AS on_order_stock
          FROM purchase_order_lines ol
          WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
        ) o
      `;
      const partSelect = sql`
        SELECT p.id, p.part_no AS "partNo", p.kind, p.description,
               p.spec_version_id AS "specVersionId", p.customer_code AS "customerCode",
               nullif(sv.customer_ref, '') AS "customerRef", p.material_id AS "materialId", coalesce(m.grade, p.roll_grade) AS grade,
               p.deckle_16ths AS "deckle16ths", p.chop_16ths AS "chop16ths",
               round(p.deckle_16ths::numeric * p.chop_16ths / 256 / 144, 4)::float8 AS "sheetFt2",
               p.roll_width_in::float8 AS "rollWidthIn", p.lb_per_msf::float8 AS "lbPerMsf",
               p.unit_code AS "unitCode", p.is_stock_board AS "isStockBoard",
               p.is_trim AS "isTrim", ${sql.literal(PART_CATEGORY)} AS category,
               p.warehouse_use AS "warehouseUse",
               p.sheet_cost::float8 AS "sheetCost", p.min_stock::float8 AS "minStock",
               p.reorder_level::float8 AS "reorderLevel", p.max_stock::float8 AS "maxStock", p.active, p.created_at AS "createdAt",
               s.physical::float8 AS physical, s.allocated::float8 AS allocated,
               s.free::float8 AS free, o.on_order::float8 AS "onOrder",
               o.on_order_stock::float8 AS "onOrderForStock",
               s.overrun::float8 AS overrun, s.overrun_allocated::float8 AS "overrunAllocated"
        ${partFrom}
      `;
      const palletSelect = sql`
        SELECT pl.id, pl.part_id AS "partId", p.part_no AS "partNo",
               coalesce(nullif(p.description, ''), pv.description, '') AS "partDescription",
               p.kind AS "partKind", p.customer_code AS "customerCode",
               (SELECT cn.name FROM customers cn WHERE cn.code = p.customer_code) AS "customerName",
               pl.location_code AS "locationCode",
               pl.warehouse_code AS "warehouseCode", pl.pallet_type_code AS "palletTypeCode",
               pl.reference, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
               pl.works_order_no AS "worksOrderNo", ${sql.literal(OVERRUN_PALLET)} AS overrun,
               pl.source_grn_line_id AS "sourceGrnLineId", pl.po_ref AS "poRef",
               pl.not_as_ordered AS "notAsOrdered",
               (CASE WHEN p.kind = 'finished' THEN coalesce(pl.works_order_no,
                  (SELECT jr.wo_no FROM pallets src
                   JOIN job_receipts jr ON jr.id = src.source_job_receipt_id
                   WHERE src.id = coalesce(pl.split_from, pl.id)))
                END) AS "jobNo",
               pl.created_at AS "createdAt", pl.closed_at AS "closedAt"
        FROM pallets pl JOIN parts p ON p.id = pl.part_id
        LEFT JOIN spec_versions pv ON pv.id = p.spec_version_id
      `;

      /** Finished stock, or material (every other kind). */
      const classWhere = (stockClass: StockClass | undefined) =>
        stockClass === "finished"
          ? [sql`p.kind = 'finished'`]
          : stockClass === "material"
            ? [sql`p.kind <> 'finished'`]
            : [];

      /** Shared stock (board, rolls, bought-in parts) is adjusted only when confirmed. */
      const checkShared = (
        part: { readonly kind: StockPartKind; readonly partNo: string },
        confirmed: boolean | undefined,
      ) =>
        isSharedStock(part.kind) && !confirmed
          ? Effect.fail(
              new ValidationFailed({
                message: `${part.partNo} is shared stock (board and bought-in parts any job may use): confirm the adjustment`,
              }),
            )
          : Effect.void;

      /** A job stock can be allocated to: it exists and is neither complete nor cancelled. */
      const checkOpenJob = (worksOrderNo: number) =>
        Effect.gen(function* () {
          const [job] = yield* sql`
            SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${worksOrderNo}
          `.pipe(Effect.flatMap(decodeWorksOrders), Effect.orDie);
          if (!job) {
            return yield* new NotFound({ entity: "WorksOrder", key: String(worksOrderNo) });
          }
          if (job.status === "complete" || job.status === "cancelled") {
            return yield* new InvalidState({
              entity: "WorksOrder",
              key: String(worksOrderNo),
              message: `The job is ${job.status}`,
            });
          }
        });

      const findPart = (id: number) =>
        sql`${partSelect} WHERE p.id = ${id}`.pipe(
          Effect.flatMap(decodeParts),
          Effect.orDie,
          Effect.flatMap(([part]) =>
            part
              ? Effect.succeed(part)
              : Effect.fail(new NotFound({ entity: "Part", key: String(id) })),
          ),
        );

      const findPallet = (id: number) =>
        sql`${palletSelect} WHERE pl.id = ${id}`.pipe(
          Effect.flatMap(decodePallets),
          Effect.orDie,
          Effect.flatMap(([pallet]) =>
            pallet
              ? Effect.succeed(pallet)
              : Effect.fail(new NotFound({ entity: "Pallet", key: String(id) })),
          ),
        );

      /**
       * What a new pallet costs per unit when no cost is given. A finished part takes its
       * item's cost, as the old system's Adjust Pallet Stock fills in the spec cost: the
       * costing of the break at or below the pallet's quantity, or of the smallest break for
       * a smaller pallet. A part with no item, or an item never costed, takes the part's own
       * unit cost, else 0.
       */
      const newPalletCost = Effect.fn("StockRepo.newPalletCost")(function* (
        part: StockPart,
        quantity: number,
      ) {
        if (part.specVersionId !== null) {
          const cost = yield* specCostEach(sql, part.specVersionId, quantity, {
            orSmallestBreak: true,
          });
          if (cost !== null && cost > 0) return cost;
        }
        return part.sheetCost ?? 0;
      });

      const listParts = Effect.fn("StockRepo.listParts")(function* (input: ListPartsInput) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.includeInactive ? [] : [sql`p.active`]),
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.customerCode
            ? [
                input.withStockItems
                  ? sql`(p.customer_code = ${input.customerCode}
                         OR ${sql.literal(isHouseAccount("p.customer_code"))})`
                  : sql`p.customer_code = ${input.customerCode}`,
              ]
            : []),
          ...(input.materialId ? [sql`p.material_id = ${input.materialId}`] : []),
          ...(input.inStockOnly ? [sql`s.physical > 0`] : []),
          ...(input.stockBoardOnly ? [sql`p.is_stock_board`, sql`p.kind = 'board'`] : []),
          ...(input.warehouseUseOnly ? [sql`p.warehouse_use`] : []),
          ...(input.search ? [partFound(sql, input.search, ["sv.customer_ref"])] : []),
        ];
        return yield* sql`
          ${partSelect} WHERE ${sql.and(where)}
          ORDER BY p.part_no LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
      });

      const getPart = Effect.fn("StockRepo.getPart")(function* (id: number) {
        const part = yield* findPart(id);
        const pallets = yield* sql`
          ${palletSelect} WHERE pl.part_id = ${id} AND pl.quantity > 0 ORDER BY pl.id
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
        return new StockPartDetail({ ...part, pallets });
      });

      const createPart = Effect.fn("StockRepo.createPart")(function* (input: CreatePartInput) {
        if (input.kind === "finished") {
          return yield* new ValidationFailed({
            message: "Finished parts are created by sales orders, not here",
          });
        }
        yield* references.check("unitCode", "unit", input.unitCode);
        const isTrim = input.isTrim === true;
        if (isTrim && (input.kind !== "board" || input.isStockBoard === true)) {
          return yield* new ValidationFailed({
            message: "Trim is board offcuts: a board part that is not a stock sheet",
          });
        }
        let partNo = input.partNo?.trim() ?? "";
        let description = input.description;
        if (input.kind === "board") {
          if (input.materialId === undefined || !input.deckle16ths || !input.chop16ths) {
            return yield* new ValidationFailed({
              message: "A board part needs a material, a width and a length",
            });
          }
          const [material] = yield* sql`
            SELECT id, grade FROM materials WHERE id = ${input.materialId}
          `.pipe(Effect.flatMap(decodeMaterials), Effect.orDie);
          if (!material) {
            return yield* new NotFound({ entity: "Material", key: String(input.materialId) });
          }
          if (partNo === "") {
            // One board part for a grade and size, whatever its number's form, and one trim
            // part: offcuts of a size are kept apart from full sheets of it.
            const [same] = yield* sql`
              SELECT id, part_no AS "partNo" FROM parts
              WHERE kind = 'board' AND material_id = ${input.materialId}
                AND deckle_16ths = ${input.deckle16ths} AND chop_16ths = ${input.chop16ths}
                AND is_trim = ${isTrim}
              LIMIT 1
            `.pipe(Effect.flatMap(decodePartNoRows), Effect.orDie);
            if (same) return yield* new AlreadyExists({ entity: "Part", key: same.partNo });
            partNo = newBoardPartNo(
              material.grade.slice(0, 10),
              input.deckle16ths,
              input.chop16ths,
            );
            if (isTrim) partNo = `TRIM ${partNo}`;
          }
          description ??= `${isTrim ? "Trim " : ""}${material.grade}-${partNoInches(input.deckle16ths)} x ${partNoInches(input.chop16ths)}`;
        } else if (input.kind === "roll") {
          const grade = input.grade?.trim() ?? "";
          if (grade === "" || input.rollWidthIn === undefined || input.lbPerMsf === undefined) {
            return yield* new ValidationFailed({
              message: "A roll needs a grade, a width and a basis weight (lb per MSF)",
            });
          }
          if (
            input.materialId !== undefined ||
            input.deckle16ths !== undefined ||
            input.chop16ths !== undefined
          ) {
            return yield* new ValidationFailed({
              message: "A roll has a width, not a material and a sheet size",
            });
          }
          if (partNo === "") partNo = rollPartNo(grade, input.rollWidthIn);
          description ??= `${grade} roll ${widthText(input.rollWidthIn)}" wide, ${input.lbPerMsf} lb/MSF`;
        } else {
          if (
            input.grade !== undefined ||
            input.rollWidthIn !== undefined ||
            input.lbPerMsf !== undefined
          ) {
            return yield* new ValidationFailed({
              message: "Only rolls have a roll width and a basis weight",
            });
          }
          if (
            input.materialId !== undefined ||
            input.deckle16ths !== undefined ||
            input.chop16ths !== undefined
          ) {
            return yield* new ValidationFailed({
              message: "Only board parts have a material and a sheet size",
            });
          }
          if (partNo === "") {
            return yield* new ValidationFailed({ message: "A part number is required" });
          }
        }
        const rows = yield* sql`
          INSERT INTO parts ${sql.insert({
            part_no: partNo,
            kind: input.kind,
            description: description ?? "",
            material_id: input.materialId ?? null,
            deckle_16ths: input.deckle16ths ?? null,
            chop_16ths: input.chop16ths ?? null,
            roll_grade: input.kind === "roll" ? (input.grade?.trim() ?? null) : null,
            roll_width_in: input.kind === "roll" ? (input.rollWidthIn ?? null) : null,
            lb_per_msf: input.kind === "roll" ? (input.lbPerMsf ?? null) : null,
            unit_code: input.unitCode ?? (input.kind === "roll" ? "LB" : "EAC"),
            is_stock_board:
              !isTrim && (input.isStockBoard ?? (input.kind === "board" || input.kind === "roll")),
            is_trim: isTrim,
            sheet_cost: input.sheetCost ?? 0,
            min_stock: input.minStock ?? 0,
            reorder_level: input.reorderLevel ?? 0,
          })}
          RETURNING id
        `.pipe(
          Effect.catchIf(
            (error) => error.reason._tag === "UniqueViolation",
            () => new AlreadyExists({ entity: "Part", key: partNo }),
          ),
          Effect.flatMap((rows) => Effect.orDie(decodeIds(rows))),
          Effect.catchTag("SqlError", Effect.die),
        );
        return yield* findPart(rows[0]!.id).pipe(Effect.orDie);
      });

      const updatePart = Effect.fn("StockRepo.updatePart")(
        function* (input: UpdatePartInput) {
          yield* sql`SELECT id FROM parts WHERE id = ${input.id} FOR UPDATE`;
          yield* references.check("unitCode", "unit", input.unitCode);
          const part = yield* findPart(input.id);
          yield* refuseChanged({ entity: "Part", key: part.partNo }, input, part);
          const patch: Record<string, unknown> = {};
          if (input.lbPerMsf !== undefined) {
            if (part.kind !== "roll") {
              return yield* new ValidationFailed({ message: "Only rolls have a basis weight" });
            }
            patch.lb_per_msf = input.lbPerMsf;
          }
          if (input.description !== undefined) patch.description = input.description;
          if (input.unitCode !== undefined) {
            yield* checkUnitChange(sql, input.id, input.unitCode);
            patch.unit_code = input.unitCode;
          }
          if (input.isStockBoard !== undefined) {
            if (input.isStockBoard && part.isTrim) {
              return yield* new ValidationFailed({
                message: `${describePartNo(part.partNo)} is trim (offcuts), not a stock sheet`,
              });
            }
            patch.is_stock_board = input.isStockBoard;
          }
          if (input.sheetCost !== undefined) patch.sheet_cost = input.sheetCost;
          if (input.minStock !== undefined) patch.min_stock = input.minStock;
          if (input.reorderLevel !== undefined) patch.reorder_level = input.reorderLevel;
          if (input.maxStock !== undefined) patch.max_stock = input.maxStock;
          const max = input.maxStock === undefined ? part.maxStock : input.maxStock;
          if (max !== null) {
            if (part.kind !== "finished") {
              return yield* new ValidationFailed({ message: "Only finished parts have a maximum" });
            }
            const level = Math.max(
              input.minStock ?? part.minStock,
              input.reorderLevel ?? part.reorderLevel,
            );
            if (max < level) {
              return yield* new ValidationFailed({
                message: `The maximum must be at least the minimum and re-order level (${level})`,
              });
            }
          }
          if (input.active !== undefined) patch.active = input.active;
          if (input.warehouseUse !== undefined) patch.warehouse_use = input.warehouseUse;
          if (Object.keys(patch).length > 0) {
            yield* sql`UPDATE parts SET ${sql.update(patch)} WHERE id = ${input.id}`.pipe(
              Effect.orDie,
            );
          }
          return yield* findPart(input.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const listPallets = Effect.fn("StockRepo.listPallets")(function* (input: ListPalletsInput) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.includeClosed ? [] : [sql`pl.quantity > 0`]),
          ...(input.palletId ? [sql`pl.id = ${input.palletId}`] : []),
          ...(input.partId ? [sql`pl.part_id = ${input.partId}`] : []),
          ...(input.worksOrderNo !== undefined
            ? [sql`pl.works_order_no = ${input.worksOrderNo}`]
            : []),
          ...(input.locationCode?.trim()
            ? [
                sql`upper(replace(pl.location_code, ' ', ''))
                    = upper(replace(${input.locationCode}, ' ', ''))`,
              ]
            : []),
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...classWhere(input.stockClass),
          ...(input.freeOnly ? [sql`pl.works_order_no IS NULL`] : []),
          ...(input.boardToIssue ? [sql.literal(BOARD_TO_ISSUE("pl"))] : []),
        ];
        return yield* sql`
          ${palletSelect} WHERE ${sql.and(where)}
          ORDER BY pl.id DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
      });

      const openPalletCounts = Effect.fn("StockRepo.openPalletCounts")(function* () {
        const [counts] = yield* sql`
          SELECT count(*)::int AS open,
                 count(*) FILTER (WHERE pl.works_order_no IS NOT NULL)::int AS allocated
          FROM pallets pl WHERE pl.quantity > 0
        `.pipe(Effect.flatMap(decodePalletCounts), Effect.orDie);
        return counts!;
      });

      /** Stock already gone or found is dated today or earlier. */
      const checkMovedOn = (day: IsoDate | undefined, partId: number) =>
        day !== undefined && day > businessDate()
          ? Effect.fail(new ValidationFailed({ message: "The date can't be in the future" }))
          : requireOpenDay(sql, day, "The movement", {
              entity: "Part",
              key: String(partId),
            });

      const adjustStock = Effect.fn("StockRepo.adjustStock")(
        function* (input: AdjustStockInput) {
          const reasonText = input.reasonText.trim();
          if (reasonText === "") {
            return yield* new ValidationFailed({ message: "A stock adjustment needs a reason" });
          }
          if (input.quantityDelta === 0) {
            return yield* new ValidationFailed({ message: "The quantity change cannot be 0" });
          }
          yield* references.checkAll([
            ["reasonCode", "reason", input.reasonCode],
            ["locationCode", "location", input.locationCode],
            ["palletTypeCode", "pallet_type", input.palletTypeCode],
          ]);
          yield* checkMovedOn(input.movedOn, input.partId);
          const part = yield* findPart(input.partId);
          yield* checkShared(part, input.confirmSharedStock);
          if (
            input.palletId !== undefined &&
            (input.reference !== undefined || input.worksOrderNo !== undefined)
          ) {
            return yield* new ValidationFailed({
              message: "A reference and a job are given to a new pallet, not an existing one",
            });
          }
          const note = {
            reference: "Adjustment",
            reasonCode: input.reasonCode ?? null,
            reasonText,
            movedOn: input.movedOn,
          };
          if (input.palletId !== undefined) {
            const pallet = yield* ledger.lockPallet(input.palletId);
            if (pallet.partId !== part.id) {
              return yield* new ValidationFailed({
                message: `Pallet ${pallet.id} holds part ${pallet.partNo}, not ${part.partNo}`,
              });
            }
            yield* requireWhole(part, input.quantityDelta, pallet.quantity);
            if (input.quantityDelta < 0) {
              yield* ledger.take({
                ...note,
                type: "adjustment",
                palletId: pallet.id,
                quantity: -input.quantityDelta,
              });
            } else {
              yield* ledger.addToPallet({
                ...note,
                type: "adjustment",
                palletId: pallet.id,
                quantity: input.quantityDelta,
              });
            }
            return yield* findPallet(pallet.id);
          }
          if (input.quantityDelta < 0) {
            return yield* new ValidationFailed({
              message: "Removing stock needs the pallet to take it from",
            });
          }
          yield* requireWhole(part, input.quantityDelta);
          if (input.worksOrderNo !== undefined) yield* checkOpenJob(input.worksOrderNo);
          const reference = input.reference?.trim();
          const palletId = yield* ledger.receive({
            ...note,
            type: "adjustment",
            partId: part.id,
            quantity: input.quantityDelta,
            unitCost: input.unitCost ?? (yield* newPalletCost(part, input.quantityDelta)),
            locationCode: input.locationCode,
            palletTypeCode: input.palletTypeCode ?? null,
            worksOrderNo: input.worksOrderNo ?? null,
            ...(reference ? { palletReference: reference } : {}),
          });
          return yield* findPallet(palletId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const adjustPalletStock = Effect.fn("StockRepo.adjustPalletStock")(
        function* (input: AdjustPalletStockInput) {
          const reasonText = input.reasonText.trim();
          if (reasonText === "") {
            return yield* new ValidationFailed({ message: "A stock adjustment needs a reason" });
          }
          const ids = input.pallets.map((change) => change.palletId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "A pallet is listed twice" });
          }
          const add = input.add;
          yield* references.checkAll([
            ["reasonCode", "reason", input.reasonCode],
            ["locationCode", "location", add?.locationCode],
            ["palletTypeCode", "pallet_type", add?.palletTypeCode],
          ]);
          yield* checkMovedOn(input.movedOn, input.partId);
          const part = yield* findPart(input.partId);
          yield* checkShared(part, input.confirmSharedStock);
          const note = {
            reference: "Adjustment",
            reasonCode: input.reasonCode ?? null,
            reasonText,
            movedOn: input.movedOn,
          };
          let changed = 0;
          // Lock in id order, so two adjustments of the same pallets cannot deadlock.
          const changes = [...input.pallets].sort((a, b) => a.palletId - b.palletId);
          yield* ledger.changeMany<ValidationFailed | InvalidState>(
            changes.map((change) => change.palletId),
            (pallet, i) => {
              if (pallet.partId !== part.id) {
                return Effect.fail(
                  new ValidationFailed({
                    message: `Pallet ${pallet.id} holds part ${pallet.partNo}, not ${part.partNo}`,
                  }),
                );
              }
              const { was } = changes[i]!;
              if (was !== undefined && was !== pallet.quantity) {
                return Effect.fail(
                  new InvalidState({
                    entity: "Pallet",
                    key: String(pallet.id),
                    message: `Pallet ${pallet.id} now holds ${pallet.quantity}, not ${was}: somebody else moved stock on it. Check it and type its quantity again`,
                  }),
                );
              }
              const delta = Math.round((changes[i]!.quantity - pallet.quantity) * 100) / 100;
              if (delta === 0) return Effect.succeed(null);
              const parted = partPieceText(part, changes[i]!.quantity);
              if (parted !== null) return Effect.fail(new ValidationFailed({ message: parted }));
              changed++;
              return Effect.succeed({
                ...note,
                type: "adjustment" as const,
                ...(delta < 0 ? { take: -delta } : { add: delta }),
              });
            },
          );
          if (add) {
            yield* requireWhole(part, add.quantity);
            if (add.worksOrderNo !== undefined) yield* checkOpenJob(add.worksOrderNo);
            const reference = add.reference?.trim();
            const unitCost = add.unitCost ?? (yield* newPalletCost(part, add.quantity));
            const pallet = {
              ...note,
              type: "adjustment" as const,
              partId: part.id,
              quantity: add.quantity,
              unitCost,
              locationCode: add.locationCode,
              palletTypeCode: add.palletTypeCode ?? null,
              worksOrderNo: add.worksOrderNo ?? null,
              ...(reference ? { palletReference: reference } : {}),
            };
            yield* ledger.receiveMany(Array.from({ length: add.pallets }, () => pallet));
            changed += add.pallets;
          }
          if (changed === 0) {
            return yield* new ValidationFailed({
              message: "Nothing to adjust: no pallet's quantity changed and none were added",
            });
          }
          return yield* getPart(part.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * Used in warehouse: stock taken for RL's own warehouse team, as `warehouse_use`
       * movements (their own type, with who and when), from one pallet or from free pallets
       * oldest first. Stock allocated to a job is left alone.
       */
      const recordWarehouseUse = Effect.fn("StockRepo.recordWarehouseUse")(
        function* (input: WarehouseUseInput) {
          const quantity = Math.round(input.quantity * 100) / 100;
          if (quantity <= 0) {
            return yield* new ValidationFailed({ message: "Enter a quantity of more than 0" });
          }
          const part = yield* findPart(input.partId);
          yield* checkMovedOn(input.movedOn, input.partId);
          const note = {
            reference: "Warehouse use",
            reasonText: input.note?.trim() ?? "",
            movedOn: input.movedOn,
          };
          if (input.palletId !== undefined) {
            const pallet = yield* ledger.lockPallet(input.palletId);
            if (pallet.partId !== part.id) {
              return yield* new ValidationFailed({
                message: `Pallet ${pallet.id} holds part ${pallet.partNo}, not ${part.partNo}`,
              });
            }
            if (pallet.worksOrderNo !== null) {
              return yield* new InvalidState({
                entity: "Pallet",
                key: String(pallet.id),
                message: `Allocated to job ${pallet.worksOrderNo}; free it first or pick another pallet`,
              });
            }
            yield* ledger.take({ ...note, type: "warehouse_use", palletId: pallet.id, quantity });
            return yield* getPart(part.id);
          }
          // Free pallets, oldest first, locked in that one order so two takes cannot deadlock.
          const free = yield* sql<{ id: number; quantity: number }>`
            SELECT id, quantity::float8 AS quantity FROM pallets
            WHERE part_id = ${part.id} AND quantity > 0 AND works_order_no IS NULL
            ORDER BY created_at, id
            FOR UPDATE
          `.pipe(Effect.orDie);
          const available = Math.round(free.reduce((sum, p) => sum + p.quantity, 0) * 100) / 100;
          if (available < quantity) {
            return yield* new InsufficientStock({
              partNo: part.partNo,
              requested: quantity,
              available,
            });
          }
          let left = quantity;
          for (const pallet of free) {
            if (left <= 0) break;
            const take = Math.min(left, pallet.quantity);
            yield* ledger.take({
              ...note,
              type: "warehouse_use",
              palletId: pallet.id,
              quantity: take,
            });
            left = Math.round((left - take) * 100) / 100;
          }
          return yield* getPart(part.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const transferStock = Effect.fn("StockRepo.transferStock")(
        function* (input: TransferStockInput) {
          yield* references.checkAll([
            ["locationCode", "location", input.locationCode],
            ["warehouseCode", "warehouse", input.warehouseCode],
          ]);
          yield* ledger.lockPallet(input.palletId);
          const pallet = yield* findPallet(input.palletId);
          if (pallet.worksOrderNo !== null) {
            return yield* new InvalidState({
              entity: "Pallet",
              key: String(pallet.id),
              message: `Allocated to job ${pallet.worksOrderNo}; only free stock can be transferred`,
            });
          }
          const from = yield* findPart(pallet.partId).pipe(Effect.orDie);
          const to = yield* findPart(input.toPartId);
          if (to.id === from.id) {
            return yield* new ValidationFailed({ message: "Transfer to the same part" });
          }
          if (to.kind !== from.kind) {
            return yield* new ValidationFailed({
              message: `Cannot transfer ${from.kind} stock to a ${to.kind} part`,
            });
          }
          yield* requireWhole(from, input.quantity, pallet.quantity);
          yield* holdsPart(sql, input.locationCode ?? pallet.locationCode, to);
          yield* ledger.take({
            type: "transfer_out",
            palletId: pallet.id,
            quantity: input.quantity,
            reference: `TO ${to.partNo}`,
          });
          const newPalletId = yield* ledger.receive({
            type: "transfer_in",
            partId: to.id,
            quantity: input.quantity,
            unitCost: pallet.unitCost ?? 0,
            locationCode: input.locationCode ?? pallet.locationCode,
            warehouseCode: input.warehouseCode ?? pallet.warehouseCode,
            palletTypeCode: pallet.palletTypeCode,
            reference: `FROM ${from.partNo}`,
            palletReference: input.reference ?? `FROM ${from.partNo}`,
            poRef: pallet.poRef,
          });
          return new StockTransferResult({
            from: yield* findPallet(pallet.id),
            to: yield* findPallet(newPalletId),
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const movePallets = Effect.fn("StockRepo.movePallets")(
        function* (moves: ReadonlyArray<PalletMove>) {
          const ids = moves.map((m) => m.palletId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({ message: "A pallet is listed twice" });
          }
          for (const to of new Set(moves.map((m) => m.to))) {
            yield* references.check("locationCode", "location", to);
          }
          // Locked in number order, so two moves of the same pallets cannot deadlock.
          yield* ledger.lockPallets([...ids].sort((a, b) => a - b));
          const found = yield* sql`${palletSelect} WHERE pl.id IN ${sql.in(ids)}`.pipe(
            Effect.flatMap(decodePallets),
            Effect.orDie,
          );
          const palletOf = new Map(found.map((p) => [p.id, p]));
          const elsewhere = moves.filter(({ palletId, from, to }) => {
            const at = palletOf.get(palletId)!.locationCode;
            // Already where it is going, whoever took it there: nothing to ask.
            return from !== undefined && at !== from && at !== to;
          });
          if (elsewhere.length > 0) {
            const last = yield* sql`
              SELECT DISTINCT ON (sm.pallet_id) sm.pallet_id AS "palletId",
                     said_by(u.name, sm.via_ai) AS "movedBy", sm.occurred_at AS "movedAt"
              FROM stock_movements sm LEFT JOIN auth_user u ON u.id = sm.created_by
              WHERE sm.pallet_id IN ${sql.in(elsewhere.map((m) => m.palletId))}
                AND sm.type = 'transfer_in'
              ORDER BY sm.pallet_id, sm.id DESC
            `.pipe(Effect.flatMap(decodeLastMoves), Effect.orDie);
            return yield* new PalletsMoved({
              pallets: elsewhere.map(({ palletId, from }) => {
                const move = last.find((l) => l.palletId === palletId);
                return {
                  palletId,
                  from: from!,
                  locationCode: palletOf.get(palletId)!.locationCode,
                  movedBy: move?.movedBy ?? null,
                  movedAt: move?.movedAt ?? null,
                };
              }),
            });
          }
          const going = moves.filter((m) => palletOf.get(m.palletId)!.locationCode !== m.to);
          for (const { palletId, to } of moves) {
            const pallet = palletOf.get(palletId)!;
            const refuse = (message: string) =>
              new InvalidState({ entity: "Pallet", key: String(pallet.id), message });
            if (pallet.partKind === "board") {
              return yield* refuse("Board is kept by the sheet, with no location");
            }
            if (pallet.quantity <= 0) return yield* refuse("The pallet is empty");
            if (pallet.locationCode !== to) {
              yield* holdsPart(sql, to, {
                kind: pallet.partKind,
                customerCode: pallet.customerCode,
              });
            }
          }
          yield* ledger.relocateMany(
            going.map(({ palletId, to }) => ({
              palletId,
              locationCode: to,
              reference: `TO ${to}`,
              toReference: `FROM ${palletOf.get(palletId)!.locationCode}`,
            })),
          );
          return moves.map(({ palletId, to }) => {
            const pallet = palletOf.get(palletId)!;
            return new StockPallet({ ...pallet, locationCode: to });
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const splitPallet = Effect.fn("StockRepo.splitPallet")(
        function* (input: SplitPalletInput) {
          const locked = yield* ledger.lockPallet(input.palletId);
          const pallet = yield* findPallet(locked.id);
          const quantity = Math.round(input.quantity * 100) / 100;
          if (pallet.partKind !== "finished") {
            return yield* new InvalidState({
              entity: "Pallet",
              key: String(pallet.id),
              message: "Only finished-goods pallets are split: board is kept by the sheet",
            });
          }
          if (quantity <= 0 || quantity >= pallet.quantity) {
            return yield* new ValidationFailed({
              message: `Split off more than 0 and less than the ${pallet.quantity} on pallet ${pallet.id}`,
            });
          }
          yield* requireWhole(
            { kind: pallet.partKind, partNo: pallet.partNo },
            quantity,
            pallet.quantity,
          );
          const [root] = yield* sql<{ root: number }>`
            SELECT coalesce(split_from, id) AS root FROM pallets WHERE id = ${pallet.id}
          `.pipe(Effect.orDie);
          yield* ledger.take({
            type: "transfer_out",
            palletId: pallet.id,
            quantity,
            reference: `Split pallet ${pallet.id}`,
          });
          const newPalletId = yield* ledger.receive({
            type: "transfer_in",
            partId: pallet.partId,
            quantity,
            unitCost: locked.unitCost,
            locationCode: pallet.locationCode,
            warehouseCode: pallet.warehouseCode,
            palletTypeCode: pallet.palletTypeCode,
            worksOrderNo: pallet.worksOrderNo,
            reference: `Split from pallet ${pallet.id}`,
            palletReference: pallet.reference,
            splitFrom: root?.root ?? pallet.id,
          });
          return new StockTransferResult({
            from: yield* findPallet(pallet.id),
            to: yield* findPallet(newPalletId),
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const allocatePallet = Effect.fn("StockRepo.allocatePallet")(
        function* (palletId: number, worksOrderNo: number | null) {
          const pallet = yield* ledger.lockPallet(palletId);
          if (pallet.quantity <= 0) {
            return yield* new InvalidState({
              entity: "Pallet",
              key: String(palletId),
              message: "The pallet is empty",
            });
          }
          if (pallet.worksOrderNo === worksOrderNo) return yield* findPallet(palletId);
          if (worksOrderNo !== null) {
            yield* checkOpenJob(worksOrderNo);
            if (pallet.worksOrderNo !== null) {
              return yield* new InvalidState({
                entity: "Pallet",
                key: String(palletId),
                message: `Allocated to job ${pallet.worksOrderNo}; free it first`,
              });
            }
          }
          yield* ledger.allocate(
            palletId,
            worksOrderNo,
            worksOrderNo === null
              ? `Freed from job ${pallet.worksOrderNo}`
              : `Allocated to job ${worksOrderNo}`,
          );
          return yield* findPallet(palletId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const listMovements = Effect.fn("StockRepo.listMovements")(function* (
        input: ListMovementsInput,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.partId ? [sql`sm.part_id = ${input.partId}`] : []),
          ...(input.palletId ? [sql`sm.pallet_id = ${input.palletId}`] : []),
          ...(input.type ? [sql`sm.type = ${input.type}`] : []),
          ...(input.from ? [sql`sm.moved_on >= ${input.from}::date`] : []),
          ...(input.to ? [sql`sm.moved_on <= ${input.to}::date`] : []),
        ];
        return yield* sql`
          SELECT sm.id, sm.part_id AS "partId", p.part_no AS "partNo", sm.pallet_id AS "palletId",
                 coalesce(sm.location_code, '') AS "locationCode",
                 sm.type, sm.quantity_delta::float8 AS "quantityDelta",
                 sm.unit_cost::float8 AS "unitCost", sm.reference, sm.reason_code AS "reasonCode",
                 sm.reason_text AS "reasonText", sm.stock_after::float8 AS "stockAfter",
                 sm.moved_on::text AS "movedOn", sm.occurred_at AS "occurredAt",
                 said_by(u.name, sm.via_ai) AS "createdByName"
          FROM stock_movements sm JOIN parts p ON p.id = sm.part_id
          LEFT JOIN auth_user u ON u.id = sm.created_by
          WHERE ${sql.and(where)}
          ORDER BY ${
            input.byDay === undefined
              ? sql`sm.occurred_at DESC, sm.id DESC`
              : input.byDay === "oldest"
                ? sql`sm.moved_on, sm.occurred_at, sm.id`
                : sql`sm.moved_on DESC, sm.occurred_at DESC, sm.id DESC`
          }
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeMovements), Effect.orDie);
      });

      /**
       * Stock on hand at the end of `asAt`, from the ledger, in one statement. With no day it is
       * what is on hand now, as the stock list counts it: a BOL dated ahead has taken its boxes,
       * so their value goes with them. `dayEnd` is the value at the end of the day either way,
       * and `datedLater` what makes the two differ.
       */
      const valuation = Effect.fn("StockRepo.valuation")(function* (input: ValuationInput) {
        const where = [
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.partId ? [sql`p.id = ${input.partId}`] : []),
        ];
        const [row] = yield* sql`
          WITH d AS (SELECT coalesce(${input.asAt ?? null}::date, current_date) AS as_at,
                            coalesce(${input.asAt ?? null}::date, 'infinity') AS moved_by),
          l AS MATERIALIZED (
            SELECT p.id AS "partId", p.part_no AS "partNo", p.kind, p.description,
                   sum(pa.qty)::float8 AS quantity, round(sum(pa.val), 2)::float8 AS value,
                   round(sum(pa.val) / sum(pa.qty), 6)::float8 AS "averageCost",
                   sum(pa.no_cost_qty)::float8 AS "noCostQty",
                   (SELECT coalesce(nullif(a.own_asset, ''), a.rule_asset)
                    FROM part_accounts a WHERE a.part_id = p.id) AS "assetAccount"
            FROM (${palletsAsAt(sql, sql`(SELECT moved_by FROM d)`)}) pa
            JOIN parts p ON p.id = pa.part_id
            ${where.length > 0 ? sql`WHERE ${sql.and(where)}` : sql``}
            GROUP BY p.id
            HAVING sum(pa.qty) <> 0
          ),
          -- As the valuation reports have it, whichever day the lines are of.
          day_end AS MATERIALIZED (
            ${
              input.asAt
                ? sql`SELECT value::numeric AS value, "noCostQty" AS no_cost FROM l`
                : sql`SELECT round(sum(pa.val), 2) AS value, sum(pa.no_cost_qty) AS no_cost
                      FROM (${palletsAsAt(sql, sql`(SELECT as_at FROM d)`)}) pa
                      JOIN parts p ON p.id = pa.part_id
                      ${where.length > 0 ? sql`WHERE ${sql.and(where)}` : sql``}
                      GROUP BY p.id
                      HAVING sum(pa.qty) <> 0`
            }
          )
          SELECT d.as_at::text AS "asAt",
                 (SELECT coalesce(sum(value), 0) FROM day_end)::float8 AS "dayEndValue",
                 (SELECT count(*) FROM day_end WHERE no_cost > 0)::int AS "dayEndNoCost",
                 ${datedLater(sql, sql`(SELECT as_at FROM d)`, where)} AS "datedLater",
                 (SELECT count(*) FROM l WHERE l."noCostQty" > 0)::int AS "noCostLines",
                 coalesce((SELECT json_agg(l ORDER BY l."partNo") FROM l
                           ${input.noCostOnly ? sql`WHERE l."noCostQty" > 0` : sql``}),
                          '[]'::json) AS lines,
                 wip.value::float8 AS "wipValue", wip.jobs AS "wipJobs"
          FROM d
          -- Material on open jobs, less the share of the job made: what is made is finished stock.
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(j.value), 0) AS value,
                   count(*) FILTER (WHERE j.value <> 0)::int AS jobs
            FROM (
              SELECT round(i.cost * greatest(0, 1 - coalesce((
                       SELECT sum(jr.quantity) FROM job_receipts jr
                       WHERE jr.wo_no = w.wo_no AND jr.received_at < d.as_at + 1), 0)
                       / w.quantity), 2) AS value
              FROM works_orders w
              CROSS JOIN LATERAL (
                SELECT sum(mi.quantity * mi.unit_cost) AS cost FROM material_issues mi
                WHERE mi.wo_no = w.wo_no AND mi.issued_at < d.as_at + 1
              ) i
              WHERE w.status <> 'cancelled' AND i.cost IS NOT NULL
                AND (w.completed_at IS NULL OR w.completed_at >= d.as_at + 1)
            ) j
          ) wip
        `.pipe(Effect.orDie);
        const [head] = yield* decodeValuationHead([row]).pipe(Effect.orDie);
        const lines = yield* decodeJsonValuationLines(row!.lines);
        const worthOf = (some: typeof lines) =>
          Math.round(some.reduce((sum, line) => sum + line.value, 0) * 100) / 100;
        const accounts = new Map<string, Array<(typeof lines)[number]>>();
        for (const line of lines) {
          accounts.set(line.assetAccount, [...(accounts.get(line.assetAccount) ?? []), line]);
        }
        const whole = input.kind === undefined && input.partId === undefined && !input.noCostOnly;
        return new StockValuation({
          asAt: head!.asAt,
          noCostLines: head!.noCostLines,
          dayEnd: { value: head!.dayEndValue, noCostLines: head!.dayEndNoCost },
          datedLater: head!.datedLater,
          lines,
          totalValue: worthOf(lines),
          rawValue: worthOf(lines.filter((line) => line.kind !== "finished")),
          finishedValue: worthOf(lines.filter((line) => line.kind === "finished")),
          workInProgress: whole ? { value: head!.wipValue, jobs: head!.wipJobs } : null,
          accounts: [...accounts]
            .sort(([a], [b]) => a.localeCompare(b, "en", { numeric: true }))
            .map(([assetAccount, held]) => ({
              assetAccount,
              parts: held.length,
              value: worthOf(held),
            })),
        });
      });

      /** What each asset account's stock was adjusted by, by cause. */
      const adjustmentTotals = Effect.fn("StockRepo.adjustmentTotals")(function* (
        from: string,
        to: string,
      ) {
        return yield* sql`
          WITH m AS (
            SELECT coalesce((SELECT coalesce(nullif(a.own_asset, ''), a.rule_asset)
                             FROM part_accounts a WHERE a.part_id = sm.part_id), '') AS account,
                   sm.type, coalesce(sm.unit_cost, 0) AS unit_cost,
                   sm.quantity_delta * coalesce(sm.unit_cost, 0) AS value
            FROM stock_movements sm
            WHERE sm.type IN ${sql.in(stockAdjustmentTypes)}
              AND sm.moved_on BETWEEN ${from}::date AND ${to}::date
          ), t AS (
            SELECT account, type, count(*)::int AS movements,
                   round(coalesce(sum(value) FILTER (WHERE value > 0), 0), 2) AS up,
                   round(coalesce(sum(value) FILTER (WHERE value < 0), 0), 2) AS down,
                   count(*) FILTER (WHERE unit_cost = 0)::int AS no_cost
            FROM m GROUP BY account, type
          )
          SELECT account AS "assetAccount", type, movements, up::float8 AS increase,
                 down::float8 AS decrease, (up + down)::float8 AS net,
                 no_cost AS "noCostMovements"
          FROM t ORDER BY account, type
        `.pipe(Effect.flatMap(decodeAdjustmentTotals), Effect.orDie);
      });

      const minimumStockList = Effect.fn("StockRepo.minimumStockList")(function* (
        input: MinimumStockInput,
      ) {
        // The figure each mode compares with the minimum. Stock held or on order for a job is
        // that job's: it is not free, and it meets that job's need, not the minimum. Board is
        // always less what open jobs still need of it as stock, as on Board inventory (partFigures).
        const available = sql`(CASE WHEN p.kind = 'board' THEN av.for_stock
                                    ELSE s.free + o.on_order_stock END)`;
        const measure = {
          all: available,
          physical: sql`(s.physical - s.set_aside)`,
          available,
          availableLessOrders: sql`av.for_stock`,
        }[input.mode ?? "available"];
        // Below the minimum, or at or below the re-order level when the part has one.
        const toReorder = sql`((${measure}) < p.min_stock
                               OR (p.reorder_level > 0 AND (${measure}) <= p.reorder_level))`;
        const where = [
          sql`p.active`,
          sql`(p.min_stock > 0 OR p.reorder_level > 0)`,
          ...(input.mode === "all" ? [] : [toReorder]),
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...partRangeWhere(sql, input),
        ];
        const rolls =
          input.kind === undefined || input.kind === "roll" ? yield* rollNeeds(sql) : [];
        const mill =
          input.kind === undefined || input.kind === "board" ? yield* millBoardNeeds(sql) : [];
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.kind,
                 ${sql.literal(PART_CATEGORY)} AS category,
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
                 p.customer_code AS "customerCode",
                 (SELECT cn.name FROM customers cn WHERE cn.code = p.customer_code) AS "customerName",
                 p.unit_code AS "unitCode",
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 s.physical::float8 AS physical, s.free::float8 AS free,
                 o.on_order_stock::float8 AS "onOrder", r.required::float8 AS required,
                 (p.min_stock - (${measure}))::float8 AS shortfall,
                 ${toReorder} AS "toReorder"
          FROM parts p
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          ${partFigures(sql, rolls, mill)}
          WHERE ${sql.and(where)}
          ORDER BY p.part_no
        `.pipe(Effect.flatMap(decodeMinimumLines), Effect.orDie);
      });

      const locationStock = Effect.fn("StockRepo.locationStock")(function* (
        input: LocationStockInput,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          sql`pl.quantity > 0`,
          ...classWhere(input.stockClass),
          ...(input.locationCode ? [sql`pl.location_code = ${input.locationCode}`] : []),
          ...(input.partId ? [sql`p.id = ${input.partId}`] : []),
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...(input.search ? [partFound(sql, input.search, ["v.description"])] : []),
        ];
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.kind,
                 ${sql.literal(PART_CATEGORY)} AS category,
                 coalesce(nullif(p.description, ''), v.description, '') AS description,
                 p.customer_code AS "customerCode",
                 (SELECT cn.name FROM customers cn WHERE cn.code = p.customer_code) AS "customerName",
                 p.unit_code AS "unitCode",
                 pl.location_code AS "locationCode", count(*)::int AS pallets,
                 sum(pl.quantity)::float8 AS physical,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0)::float8
                   AS allocated,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NULL), 0)::float8
                   AS free
          FROM pallets pl
          JOIN parts p ON p.id = pl.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          WHERE ${sql.and(where)}
          GROUP BY p.id, v.description, pl.location_code
          ORDER BY p.part_no, pl.location_code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeLocationLines), Effect.orDie);
      });

      return StockRepo.of({
        listParts,
        getPart,
        createPart,
        updatePart,
        listPallets,
        openPalletCounts,
        adjustStock,
        adjustPalletStock,
        recordWarehouseUse,
        transferStock,
        splitPallet,
        movePallets,
        allocatePallet,
        listMovements,
        valuation,
        adjustmentTotals,
        minimumStockList,
        locationStock,
      });
    }),
  );
}
