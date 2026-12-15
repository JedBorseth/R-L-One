import {
  AlreadyExists,
  type CurrentUser,
  type InsufficientStock,
  InvalidState,
  type IsoDate,
  MinimumStockLine,
  type MinimumStockMode,
  NotFound,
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
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { BOARD_TO_ISSUE } from "../queues/boardSql.ts";
import { decodeJsonRows } from "../shared/JsonRows.ts";
import { References } from "../shared/References.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { partFigures } from "./figures.ts";

export interface ListPartsInput {
  readonly kind?: StockPartKind;
  readonly search?: string;
  readonly customerCode?: string;
  readonly materialId?: number;
  readonly includeInactive?: boolean;
  readonly inStockOnly?: boolean;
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
  readonly active?: boolean;
  readonly lbPerMsf?: number;
}

export interface ListPalletsInput {
  readonly partId?: number;
  readonly worksOrderNo?: number;
  readonly locationCode?: string;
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
}

export interface TransferStockInput {
  readonly palletId: number;
  readonly quantity: number;
  readonly toPartId: number;
  readonly reference?: string;
}

export interface ListMovementsInput {
  readonly partId?: number;
  readonly palletId?: number;
  readonly type?: StockMovementType;
  readonly from?: IsoDate;
  readonly to?: IsoDate;
  readonly limit?: number;
  readonly offset?: number;
}

export interface MinimumStockInput {
  readonly kind?: StockPartKind;
  readonly mode?: MinimumStockMode;
  readonly customerCode?: string;
}

export interface ValuationInput {
  readonly asAt?: IsoDate;
  readonly kind?: StockPartKind;
  readonly partId?: number;
}

const pageOf = (input: { readonly limit?: number; readonly offset?: number }) => ({
  limit: Math.min(input.limit ?? 100, 500),
  offset: input.offset ?? 0,
});

const decodeParts = Schema.decodeUnknownEffect(Schema.Array(StockPart));
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(StockPallet));
const decodeMovements = Schema.decodeUnknownEffect(Schema.Array(StockMovement));
const decodeJsonValuationLines = decodeJsonRows(StockValuationLine);
const decodeMinimumLines = Schema.decodeUnknownEffect(Schema.Array(MinimumStockLine));
const decodeMaterials = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, grade: Schema.String })),
);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeWorksOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, status: Schema.String })),
);
const decodeAsAt = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ asAt: Schema.String })));

const pad4 = (n: number) => String(n).padStart(4, "0");
const inches = (sixteenths: number) => (sixteenths / 16).toFixed(4);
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
    ) => Effect.Effect<StockPart, NotFound | UnknownReference | ValidationFailed>;
    readonly listPallets: (input: ListPalletsInput) => Effect.Effect<ReadonlyArray<StockPallet>>;
    readonly adjustStock: (
      input: AdjustStockInput,
    ) => Effect.Effect<
      StockPallet,
      NotFound | UnknownReference | ValidationFailed | InsufficientStock,
      CurrentUser
    >;
    readonly transferStock: (
      input: TransferStockInput,
    ) => Effect.Effect<
      StockTransferResult,
      NotFound | InvalidState | ValidationFailed | InsufficientStock,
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
    readonly minimumStockList: (
      input: MinimumStockInput,
    ) => Effect.Effect<ReadonlyArray<MinimumStockLine>>;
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
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(pl.quantity), 0) AS physical,
                 coalesce(sum(pl.quantity) FILTER (WHERE pl.works_order_no IS NOT NULL), 0) AS allocated
          FROM pallets pl WHERE pl.part_id = p.id AND pl.quantity > 0
        ) s
        CROSS JOIN LATERAL (
          SELECT coalesce(sum(greatest(ol.quantity - ol.received_qty, 0)), 0) AS on_order
          FROM purchase_order_lines ol
          WHERE ol.part_id = p.id AND ol.status IN ('open', 'part_received')
        ) o
      `;
      const partSelect = sql`
        SELECT p.id, p.part_no AS "partNo", p.kind, p.description,
               p.spec_version_id AS "specVersionId", p.customer_code AS "customerCode",
               p.material_id AS "materialId", coalesce(m.grade, p.roll_grade) AS grade,
               p.deckle_16ths AS "deckle16ths", p.chop_16ths AS "chop16ths",
               round(p.deckle_16ths::numeric * p.chop_16ths / 256 / 144, 4)::float8 AS "sheetFt2",
               p.roll_width_in::float8 AS "rollWidthIn", p.lb_per_msf::float8 AS "lbPerMsf",
               p.unit_code AS "unitCode", p.is_stock_board AS "isStockBoard",
               p.sheet_cost::float8 AS "sheetCost", p.min_stock::float8 AS "minStock",
               p.reorder_level::float8 AS "reorderLevel", p.active, p.created_at AS "createdAt",
               s.physical::float8 AS physical, s.allocated::float8 AS allocated,
               (s.physical - s.allocated)::float8 AS free, o.on_order::float8 AS "onOrder"
        ${partFrom}
      `;
      const palletSelect = sql`
        SELECT pl.id, pl.part_id AS "partId", p.part_no AS "partNo",
               pl.location_code AS "locationCode", pl.pallet_type_code AS "palletTypeCode",
               pl.reference, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
               pl.works_order_no AS "worksOrderNo", pl.source_grn_line_id AS "sourceGrnLineId",
               pl.created_at AS "createdAt", pl.closed_at AS "closedAt"
        FROM pallets pl JOIN parts p ON p.id = pl.part_id
      `;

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

      const listParts = Effect.fn("StockRepo.listParts")(function* (input: ListPartsInput) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.includeInactive ? [] : [sql`p.active`]),
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.customerCode ? [sql`p.customer_code = ${input.customerCode}`] : []),
          ...(input.materialId ? [sql`p.material_id = ${input.materialId}`] : []),
          ...(input.inStockOnly ? [sql`s.physical > 0`] : []),
          ...(input.search
            ? [
                sql`(p.part_no ILIKE ${`%${input.search}%`} OR p.description ILIKE ${`%${input.search}%`})`,
              ]
            : []),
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
        let partNo = input.partNo?.trim() ?? "";
        let description = input.description;
        if (input.kind === "board") {
          if (input.materialId === undefined || !input.deckle16ths || !input.chop16ths) {
            return yield* new ValidationFailed({
              message: "A board part needs a material, a deckle and a chop",
            });
          }
          const [material] = yield* sql`
            SELECT id, grade FROM materials WHERE id = ${input.materialId}
          `.pipe(Effect.flatMap(decodeMaterials), Effect.orDie);
          if (!material) {
            return yield* new NotFound({ entity: "Material", key: String(input.materialId) });
          }
          if (partNo === "") {
            partNo = `${material.grade.slice(0, 10)}-${pad4(input.deckle16ths)}x${pad4(input.chop16ths)}`;
          }
          description ??= `${material.grade}-${inches(input.deckle16ths)} x${inches(input.chop16ths)}`;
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
            is_stock_board: input.isStockBoard ?? (input.kind === "board" || input.kind === "roll"),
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

      const updatePart = Effect.fn("StockRepo.updatePart")(function* (input: UpdatePartInput) {
        yield* references.check("unitCode", "unit", input.unitCode);
        const part = yield* findPart(input.id);
        const patch: Record<string, unknown> = {};
        if (input.lbPerMsf !== undefined) {
          if (part.kind !== "roll") {
            return yield* new ValidationFailed({ message: "Only rolls have a basis weight" });
          }
          patch.lb_per_msf = input.lbPerMsf;
        }
        if (input.description !== undefined) patch.description = input.description;
        if (input.unitCode !== undefined) patch.unit_code = input.unitCode;
        if (input.isStockBoard !== undefined) patch.is_stock_board = input.isStockBoard;
        if (input.sheetCost !== undefined) patch.sheet_cost = input.sheetCost;
        if (input.minStock !== undefined) patch.min_stock = input.minStock;
        if (input.reorderLevel !== undefined) patch.reorder_level = input.reorderLevel;
        if (input.active !== undefined) patch.active = input.active;
        if (Object.keys(patch).length > 0) {
          yield* sql`UPDATE parts SET ${sql.update(patch)} WHERE id = ${input.id}`.pipe(
            Effect.orDie,
          );
        }
        return yield* findPart(input.id);
      });

      const listPallets = Effect.fn("StockRepo.listPallets")(function* (input: ListPalletsInput) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.includeClosed ? [] : [sql`pl.quantity > 0`]),
          ...(input.partId ? [sql`pl.part_id = ${input.partId}`] : []),
          ...(input.worksOrderNo !== undefined
            ? [sql`pl.works_order_no = ${input.worksOrderNo}`]
            : []),
          ...(input.locationCode ? [sql`pl.location_code = ${input.locationCode}`] : []),
          ...(input.freeOnly ? [sql`pl.works_order_no IS NULL`] : []),
          ...(input.boardToIssue ? [sql.literal(BOARD_TO_ISSUE("pl"))] : []),
        ];
        return yield* sql`
          ${palletSelect} WHERE ${sql.and(where)}
          ORDER BY pl.id DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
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
          const part = yield* findPart(input.partId);
          const note = {
            reference: "Adjustment",
            reasonCode: input.reasonCode ?? null,
            reasonText,
          };
          if (input.palletId !== undefined) {
            const pallet = yield* ledger.lockPallet(input.palletId);
            if (pallet.partId !== part.id) {
              return yield* new ValidationFailed({
                message: `Pallet ${pallet.id} holds part ${pallet.partNo}, not ${part.partNo}`,
              });
            }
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
          const palletId = yield* ledger.receive({
            ...note,
            type: "adjustment",
            partId: part.id,
            quantity: input.quantityDelta,
            unitCost: input.unitCost ?? part.sheetCost ?? 0,
            locationCode: input.locationCode,
            palletTypeCode: input.palletTypeCode ?? null,
          });
          return yield* findPallet(palletId);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const transferStock = Effect.fn("StockRepo.transferStock")(
        function* (input: TransferStockInput) {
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
            locationCode: pallet.locationCode,
            palletTypeCode: pallet.palletTypeCode,
            reference: `FROM ${from.partNo}`,
            palletReference: input.reference ?? `FROM ${from.partNo}`,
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
          ...(input.from ? [sql`sm.occurred_at >= ${input.from}::date`] : []),
          ...(input.to ? [sql`sm.occurred_at < ${input.to}::date + 1`] : []),
        ];
        return yield* sql`
          SELECT sm.id, sm.part_id AS "partId", p.part_no AS "partNo", sm.pallet_id AS "palletId",
                 sm.type, sm.quantity_delta::float8 AS "quantityDelta",
                 sm.unit_cost::float8 AS "unitCost", sm.reference, sm.reason_code AS "reasonCode",
                 sm.reason_text AS "reasonText", sm.stock_after::float8 AS "stockAfter",
                 sm.occurred_at AS "occurredAt"
          FROM stock_movements sm JOIN parts p ON p.id = sm.part_id
          WHERE ${sql.and(where)}
          ORDER BY sm.occurred_at DESC, sm.id DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodeMovements), Effect.orDie);
      });

      /** Stock on hand at the end of `asAt` (default today), from the ledger, in one statement. */
      const valuation = Effect.fn("StockRepo.valuation")(function* (input: ValuationInput) {
        const where = [
          sql`sm.occurred_at < d.as_at + 1`,
          ...(input.kind ? [sql`p.kind = ${input.kind}`] : []),
          ...(input.partId ? [sql`p.id = ${input.partId}`] : []),
        ];
        const [row] = yield* sql`
          WITH d AS (SELECT coalesce(${input.asAt ?? null}::date, current_date) AS as_at)
          SELECT d.as_at::text AS "asAt",
                 coalesce((SELECT json_agg(x ORDER BY x."partNo") FROM (
                   SELECT p.id AS "partId", p.part_no AS "partNo", p.kind, p.description,
                          sum(sm.quantity_delta)::float8 AS quantity,
                          round(sum(sm.quantity_delta * sm.unit_cost), 2)::float8 AS value
                   FROM stock_movements sm JOIN parts p ON p.id = sm.part_id
                   WHERE ${sql.and(where)}
                   GROUP BY p.id
                   HAVING sum(sm.quantity_delta) <> 0
                 ) x), '[]'::json) AS lines
          FROM d
        `.pipe(Effect.orDie);
        const [day] = yield* decodeAsAt([row]).pipe(Effect.orDie);
        const lines = yield* decodeJsonValuationLines(row!.lines);
        const totalValue = Math.round(lines.reduce((sum, line) => sum + line.value, 0) * 100) / 100;
        return new StockValuation({ asAt: day!.asAt as IsoDate, lines, totalValue });
      });

      const minimumStockList = Effect.fn("StockRepo.minimumStockList")(function* (
        input: MinimumStockInput,
      ) {
        // The figure each mode compares with the minimum.
        const measure = {
          all: sql`(s.physical - s.allocated) + o.on_order`,
          physical: sql`s.physical`,
          available: sql`(s.physical - s.allocated) + o.on_order`,
          availableLessOrders: sql`(s.physical - s.allocated) + o.on_order - r.required`,
        }[input.mode ?? "available"];
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.kind, p.description,
                 p.customer_code AS "customerCode", p.unit_code AS "unitCode",
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 s.physical::float8 AS physical, (s.physical - s.allocated)::float8 AS free,
                 o.on_order::float8 AS "onOrder", r.required::float8 AS required,
                 (p.min_stock - (${measure}))::float8 AS shortfall
          FROM parts p
          ${partFigures(sql)}
          WHERE p.active AND p.min_stock > 0
            ${input.mode === "all" ? sql`` : sql`AND (${measure}) < p.min_stock`}
            ${input.kind ? sql`AND p.kind = ${input.kind}` : sql``}
            ${input.customerCode ? sql`AND p.customer_code = ${input.customerCode}` : sql``}
          ORDER BY p.part_no
        `.pipe(Effect.flatMap(decodeMinimumLines), Effect.orDie);
      });

      return StockRepo.of({
        listParts,
        getPart,
        createPart,
        updatePart,
        listPallets,
        adjustStock,
        transferStock,
        allocatePallet,
        listMovements,
        valuation,
        minimumStockList,
      });
    }),
  );
}
