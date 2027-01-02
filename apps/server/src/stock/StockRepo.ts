import {
  AlreadyExists,
  businessDate,
  describePartNo,
  InsufficientStock,
  type InvalidState,
  IsoDate,
  inchesText,
  isSharedStock,
  LocationStockLine,
  MinimumStockLine,
  OpenPalletCounts,
  type PalletMove,
  PalletsMoved,
  StockAdjustmentTotal,
  StockMovement,
  StockPallet,
  StockPart,
  StockPartDetail,
  type StockRpcs,
  StockTransferResult,
  StockValuation,
  StockValuationLine,
  type ValidationFailed,
} from "@rl-one/domain";
import { stockAdjustmentTypes } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf, pageOf, partFound } from "../customers/sqlHelpers.ts";
import { requireOpenDay } from "../finance/periods.ts";
import type { Payloads } from "../purchasing/payload.ts";
import { given } from "../purchasing/sqlParts.ts";
import { BOARD_TO_ISSUE } from "../queues/boardSql.ts";
import { holdsPart } from "../shared/customerLocations.ts";
import { isHouseAccount } from "../shared/houseAccount.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { specCostEach } from "../shared/specCost.ts";
import { partPieceText, requireWhole } from "../shared/wholePieces.ts";
import { OVERRUN_PALLET, PART_CATEGORY } from "./categories.ts";
import { PALLET_TOTALS, PART_COLUMNS, partRangeWhere, readPartFigures } from "./figures.ts";
import { checkUnitChange } from "./unitChange.ts";
import { datedLater, palletsAsAt } from "./valuationSql.ts";

type Sent = Payloads<typeof StockRpcs>;
const readParts = rowsAs(StockPart);
const readPalletCounts = rowsAs(OpenPalletCounts);
const readPallets = rowsAs(StockPallet);
const readLastMoves = rowsOf({
  palletId: Schema.Int,
  movedBy: Schema.NullOr(Schema.String),
  movedAt: Schema.Date,
});
const readMovements = rowsAs(StockMovement);

const readMinimumLines = rowsAs(MinimumStockLine);
const readLocationLines = rowsAs(LocationStockLine);
const readMaterials = rowsOf({ id: Schema.Int, grade: Schema.String });
const readPartNoRows = rowsOf({ id: Schema.Int, partNo: Schema.String });
const readWorksOrders = rowsOf({ woNo: Schema.Int, status: Schema.String });
const readAdjustmentTotals = rowsAs(StockAdjustmentTotal);
const readValuation = rowsOf({
  asAt: IsoDate,
  noCostLines: Schema.Int,
  dayEndValue: Schema.Number,
  dayEndNoCost: Schema.Int,
  datedLater: Schema.Number,
  wipValue: Schema.Number,
  wipJobs: Schema.Int,
  lines: Schema.Array(StockValuationLine),
});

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

const round2 = (n: number) => Math.round(n * 100) / 100;

const NO_REASON = "A stock adjustment needs a reason";

const otherPart = (
  pallet: { readonly id: number; readonly partNo: string },
  part: { readonly partNo: string },
) => invalid(`Pallet ${pallet.id} holds part ${pallet.partNo}, not ${part.partNo}`);

const hasTwice = (pallets: ReadonlyArray<{ readonly palletId: number }>) =>
  new Set(pallets.map((p) => p.palletId)).size !== pallets.length;

/** A pallet to add to a part's stock. */
type NewPallet = Omit<NonNullable<Sent["adjustPalletStock"]["add"]>, "pallets">;

/**
 * Parts, pallets and the stock ledger queries. Every quantity change goes through
 * `StockLedger`, which writes the movement row.
 */
export class StockRepo extends Context.Service<StockRepo>()("rl-one/stock/StockRepo", {
  make: Effect.gen(function* () {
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
    const classWhere = (stockClass: Sent["listPallets"]["stockClass"]) =>
      stockClass &&
      (stockClass === "finished" ? sql`p.kind = 'finished'` : sql`p.kind <> 'finished'`);

    /** A job stock can be allocated to: it exists and is neither complete nor cancelled. */
    const checkOpenJob = Effect.fn("StockRepo.checkOpenJob")(function* (worksOrderNo: number) {
      const [job] = yield* sql`
            SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${worksOrderNo}
          `.pipe(readWorksOrders);
      if (!job) return yield* notFound("WorksOrder", worksOrderNo);
      if (job.status === "complete" || job.status === "cancelled") {
        return yield* invalidState("WorksOrder", worksOrderNo, `The job is ${job.status}`);
      }
    });

    const findPart = (id: number) =>
      sql`${partSelect} WHERE p.id = ${id}`.pipe(
        readParts,
        Effect.flatMap(([part]) =>
          part ? Effect.succeed(part) : Effect.fail(notFound("Part", id)),
        ),
      );

    const findPallet = (id: number) =>
      sql`${palletSelect} WHERE pl.id = ${id}`.pipe(
        readPallets,
        Effect.flatMap(([pallet]) =>
          pallet ? Effect.succeed(pallet) : Effect.fail(notFound("Pallet", id)),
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
      const cost =
        part.specVersionId !== null &&
        (yield* specCostEach(sql, part.specVersionId, quantity, { orSmallestBreak: true }));
      return cost && cost > 0 ? cost : (part.sheetCost ?? 0);
    });

    const listParts = Effect.fn("StockRepo.listParts")(function* (input: Sent["listParts"]) {
      const { limit, offset } = pageOf(input);
      const where = given(
        !input.includeInactive && sql`p.active`,
        input.kind && sql`p.kind = ${input.kind}`,
        input.customerCode &&
          (input.withStockItems
            ? sql`(p.customer_code = ${input.customerCode}
                         OR ${sql.literal(isHouseAccount("p.customer_code"))})`
            : sql`p.customer_code = ${input.customerCode}`),
        input.materialId && sql`p.material_id = ${input.materialId}`,
        input.inStockOnly && sql`s.physical > 0`,
        input.stockBoardOnly && sql`p.is_stock_board AND p.kind = 'board'`,
        input.warehouseUseOnly && sql`p.warehouse_use`,
        input.search && partFound(sql, input.search, ["sv.customer_ref"]),
      );
      return yield* sql`
          ${partSelect} WHERE ${sql.and(where)}
          ORDER BY p.part_no LIMIT ${limit} OFFSET ${offset}
        `.pipe(readParts);
    });

    const getPart = Effect.fn("StockRepo.getPart")(function* (id: number) {
      const part = yield* findPart(id);
      const pallets = yield* sql`
          ${palletSelect} WHERE pl.part_id = ${id} AND pl.quantity > 0 ORDER BY pl.id
        `.pipe(readPallets);
      return new StockPartDetail({ ...part, pallets });
    });

    const createPart = Effect.fn("StockRepo.createPart")(function* (input: Sent["createPart"]) {
      if (input.kind === "finished") {
        return yield* invalid("Finished parts are created by sales orders, not here");
      }
      yield* references.check("unitCode", "unit", input.unitCode);
      const isTrim = input.isTrim === true;
      if (isTrim && (input.kind !== "board" || input.isStockBoard === true)) {
        return yield* invalid("Trim is board offcuts: a board part that is not a stock sheet");
      }
      const hasSheet =
        input.materialId !== undefined ||
        input.deckle16ths !== undefined ||
        input.chop16ths !== undefined;
      let partNo = input.partNo?.trim() ?? "";
      let description = input.description;
      if (input.kind === "board") {
        if (input.materialId === undefined || !input.deckle16ths || !input.chop16ths) {
          return yield* invalid("A board part needs a material, a width and a length");
        }
        const [material] = yield* sql`
            SELECT id, grade FROM materials WHERE id = ${input.materialId}
          `.pipe(readMaterials);
        if (!material) return yield* notFound("Material", input.materialId);
        if (partNo === "") {
          // One board part for a grade and size, whatever its number's form, and one trim
          // part: offcuts of a size are kept apart from full sheets of it.
          const [same] = yield* sql`
              SELECT id, part_no AS "partNo" FROM parts
              WHERE kind = 'board' AND material_id = ${input.materialId}
                AND deckle_16ths = ${input.deckle16ths} AND chop_16ths = ${input.chop16ths}
                AND is_trim = ${isTrim}
              LIMIT 1
            `.pipe(readPartNoRows);
          if (same) return yield* new AlreadyExists({ entity: "Part", key: same.partNo });
          partNo = newBoardPartNo(material.grade.slice(0, 10), input.deckle16ths, input.chop16ths);
          if (isTrim) partNo = `TRIM ${partNo}`;
        }
        description ??= `${isTrim ? "Trim " : ""}${material.grade}-${partNoInches(input.deckle16ths)} x ${partNoInches(input.chop16ths)}`;
      } else if (input.kind === "roll") {
        const grade = input.grade?.trim() ?? "";
        if (grade === "" || input.rollWidthIn === undefined || input.lbPerMsf === undefined) {
          return yield* invalid("A roll needs a grade, a width and a basis weight (lb per MSF)");
        }
        if (hasSheet) {
          return yield* invalid("A roll has a width, not a material and a sheet size");
        }
        if (partNo === "") partNo = rollPartNo(grade, input.rollWidthIn);
        description ??= `${grade} roll ${widthText(input.rollWidthIn)}" wide, ${input.lbPerMsf} lb/MSF`;
      } else {
        if (
          input.grade !== undefined ||
          input.rollWidthIn !== undefined ||
          input.lbPerMsf !== undefined
        ) {
          return yield* invalid("Only rolls have a roll width and a basis weight");
        }
        if (hasSheet) {
          return yield* invalid("Only board parts have a material and a sheet size");
        }
        if (partNo === "") return yield* invalid("A part number is required");
      }
      const [created] = yield* sql<{ id: number }>`
          INSERT INTO parts ${sql.insert({
            part_no: partNo,
            kind: input.kind,
            description: description ?? "",
            material_id: input.materialId ?? null,
            deckle_16ths: input.deckle16ths ?? null,
            chop_16ths: input.chop16ths ?? null,
            ...(input.kind === "roll" && {
              roll_grade: input.grade?.trim(),
              roll_width_in: input.rollWidthIn,
              lb_per_msf: input.lbPerMsf,
            }),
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

        Effect.catchTag("SqlError", Effect.die),
      );
      return yield* findPart(created!.id).pipe(Effect.orDie);
    });

    const updatePart = Effect.fn("StockRepo.updatePart")(function* (input: Sent["updatePart"]) {
      yield* sql`SELECT id FROM parts WHERE id = ${input.id} FOR UPDATE`;
      yield* references.check("unitCode", "unit", input.unitCode);
      const part = yield* findPart(input.id);
      yield* refuseChanged({ entity: "Part", key: part.partNo }, input, part);
      if (input.lbPerMsf !== undefined && part.kind !== "roll") {
        return yield* invalid("Only rolls have a basis weight");
      }
      if (input.unitCode !== undefined) yield* checkUnitChange(sql, input.id, input.unitCode);
      if (input.isStockBoard && part.isTrim) {
        return yield* invalid(
          `${describePartNo(part.partNo)} is trim (offcuts), not a stock sheet`,
        );
      }
      const max = input.maxStock === undefined ? part.maxStock : input.maxStock;
      if (max !== null) {
        if (part.kind !== "finished") {
          return yield* invalid("Only finished parts have a maximum");
        }
        const level = Math.max(
          input.minStock ?? part.minStock,
          input.reorderLevel ?? part.reorderLevel,
        );
        if (max < level) {
          return yield* invalid(
            `The maximum must be at least the minimum and re-order level (${level})`,
          );
        }
      }
      const patch = columnsOf(input, ["id", "opened"]);
      if (Object.keys(patch).length > 0) {
        yield* sql`UPDATE parts SET ${sql.update(patch)} WHERE id = ${input.id}`;
      }
      return yield* findPart(input.id);
    }, atomic(sql));

    const listPallets = Effect.fn("StockRepo.listPallets")(function* (input: Sent["listPallets"]) {
      const { limit, offset } = pageOf(input);
      const where = given(
        !input.includeClosed && sql`pl.quantity > 0`,
        input.palletId && sql`pl.id = ${input.palletId}`,
        input.partId && sql`pl.part_id = ${input.partId}`,
        input.worksOrderNo !== undefined && sql`pl.works_order_no = ${input.worksOrderNo}`,
        input.locationCode?.trim() &&
          sql`upper(replace(pl.location_code, ' ', ''))
                = upper(replace(${input.locationCode}, ' ', ''))`,
        input.customerCode && sql`p.customer_code = ${input.customerCode}`,
        classWhere(input.stockClass),
        input.freeOnly && sql`pl.works_order_no IS NULL`,
        input.boardToIssue && sql.literal(BOARD_TO_ISSUE("pl")),
      );
      return yield* sql`
          ${palletSelect} WHERE ${sql.and(where)}
          ORDER BY pl.id DESC LIMIT ${limit} OFFSET ${offset}
        `.pipe(readPallets);
    });

    const openPalletCounts = Effect.fn("StockRepo.openPalletCounts")(function* () {
      const [counts] = yield* sql`
          SELECT count(*)::int AS open,
                 count(*) FILTER (WHERE pl.works_order_no IS NOT NULL)::int AS allocated
          FROM pallets pl WHERE pl.quantity > 0
        `.pipe(readPalletCounts);
      return counts!;
    });

    /** Stock already gone or found is dated today or earlier. */
    const checkMovedOn = (day: IsoDate | undefined, partId: number) =>
      day !== undefined && day > businessDate()
        ? Effect.fail(invalid("The date can't be in the future"))
        : requireOpenDay(sql, day, "The movement", {
            entity: "Part",
            key: String(partId),
          });

    /** What both kinds of adjustment check, and what their movements say. */
    const openAdjustment = Effect.fn("StockRepo.openAdjustment")(function* (
      input: Pick<
        Sent["adjustStock"],
        "partId" | "reasonCode" | "reasonText" | "movedOn" | "confirmSharedStock"
      >,
      place: Partial<NewPallet> = {},
    ) {
      yield* references.checkAll([
        ["reasonCode", "reason", input.reasonCode],
        ["locationCode", "location", place.locationCode],
        ["palletTypeCode", "pallet_type", place.palletTypeCode],
      ]);
      yield* checkMovedOn(input.movedOn, input.partId);
      const part = yield* findPart(input.partId);
      if (isSharedStock(part.kind) && !input.confirmSharedStock) {
        return yield* invalid(
          `${part.partNo} is shared stock (board and bought-in parts any job may use): confirm the adjustment`,
        );
      }
      const note = {
        type: "adjustment" as const,
        reference: "Adjustment",
        reasonCode: input.reasonCode ?? null,
        reasonText: input.reasonText.trim(),
        movedOn: input.movedOn,
      };
      return { part, note };
    });

    /** What the ledger is given for a pallet an adjustment adds. */
    const newPallet = Effect.fn("StockRepo.newPallet")(function* (
      { part, note }: Effect.Success<ReturnType<typeof openAdjustment>>,
      add: NewPallet,
    ) {
      yield* requireWhole(part, add.quantity);
      if (add.worksOrderNo !== undefined) yield* checkOpenJob(add.worksOrderNo);
      const reference = add.reference?.trim();
      return {
        ...note,
        partId: part.id,
        quantity: add.quantity,
        unitCost: add.unitCost ?? (yield* newPalletCost(part, add.quantity)),
        locationCode: add.locationCode,
        palletTypeCode: add.palletTypeCode ?? null,
        worksOrderNo: add.worksOrderNo ?? null,
        ...(reference ? { palletReference: reference } : {}),
      };
    });

    const adjustStock = Effect.fn("StockRepo.adjustStock")(function* (input: Sent["adjustStock"]) {
      const { palletId, quantityDelta } = input;
      if (input.reasonText.trim() === "") return yield* invalid(NO_REASON);
      if (quantityDelta === 0) return yield* invalid("The quantity change cannot be 0");
      const adjustment = yield* openAdjustment(input, input);
      const { part, note } = adjustment;
      if (palletId === undefined) {
        if (quantityDelta < 0) {
          return yield* invalid("Removing stock needs the pallet to take it from");
        }
        const pallet = yield* newPallet(adjustment, { ...input, quantity: quantityDelta });
        return yield* findPallet(yield* ledger.receive(pallet));
      }
      if (input.reference !== undefined || input.worksOrderNo !== undefined) {
        return yield* invalid(
          "A reference and a job are given to a new pallet, not an existing one",
        );
      }
      const pallet = yield* ledger.lockPallet(palletId);
      if (pallet.partId !== part.id) return yield* otherPart(pallet, part);
      yield* requireWhole(part, quantityDelta, pallet.quantity);
      yield* quantityDelta < 0
        ? ledger.take({ ...note, palletId, quantity: -quantityDelta })
        : ledger.addToPallet({ ...note, palletId, quantity: quantityDelta });
      return yield* findPallet(palletId);
    }, atomic(sql));

    const adjustPalletStock = Effect.fn("StockRepo.adjustPalletStock")(function* (
      input: Sent["adjustPalletStock"],
    ) {
      const { add } = input;
      if (input.reasonText.trim() === "") return yield* invalid(NO_REASON);
      if (hasTwice(input.pallets)) return yield* invalid("A pallet is listed twice");
      const adjustment = yield* openAdjustment(input, add);
      const { part, note } = adjustment;
      let changed = 0;
      // Lock in id order, so two adjustments of the same pallets cannot deadlock.
      const changes = [...input.pallets].sort((a, b) => a.palletId - b.palletId);
      yield* ledger.changeMany<ValidationFailed | InvalidState>(
        changes.map((change) => change.palletId),
        (pallet, i) => {
          if (pallet.partId !== part.id) return Effect.fail(otherPart(pallet, part));
          const { was, quantity } = changes[i]!;
          if (was !== undefined && was !== pallet.quantity) {
            return Effect.fail(
              invalidState(
                "Pallet",
                pallet.id,
                `Pallet ${pallet.id} now holds ${pallet.quantity}, not ${was}: somebody else moved stock on it. Check it and type its quantity again`,
              ),
            );
          }
          const delta = round2(quantity - pallet.quantity);
          if (delta === 0) return Effect.succeed(null);
          const parted = partPieceText(part, quantity);
          if (parted !== null) return Effect.fail(invalid(parted));
          changed++;
          return Effect.succeed({ ...note, ...(delta < 0 ? { take: -delta } : { add: delta }) });
        },
      );
      if (add) {
        const pallet = yield* newPallet(adjustment, add);
        yield* ledger.receiveMany(Array.from({ length: add.pallets }, () => pallet));
        changed += add.pallets;
      }
      if (changed === 0) {
        return yield* invalid(
          "Nothing to adjust: no pallet's quantity changed and none were added",
        );
      }
      return yield* getPart(part.id);
    }, atomic(sql));

    /**
     * Used in warehouse: stock taken for RL's own warehouse team, as `warehouse_use`
     * movements (their own type, with who and when), from one pallet or from free pallets
     * oldest first. Stock allocated to a job is left alone.
     */
    const recordWarehouseUse = Effect.fn("StockRepo.recordWarehouseUse")(function* (
      input: Sent["recordWarehouseUse"],
    ) {
      const quantity = round2(input.quantity);
      if (quantity <= 0) return yield* invalid("Enter a quantity of more than 0");
      const part = yield* findPart(input.partId);
      yield* checkMovedOn(input.movedOn, input.partId);
      const use = (palletId: number, quantity: number) =>
        ledger.take({
          type: "warehouse_use",
          palletId,
          quantity,
          reference: "Warehouse use",
          reasonText: input.note?.trim() ?? "",
          movedOn: input.movedOn,
        });
      if (input.palletId !== undefined) {
        const pallet = yield* ledger.lockPallet(input.palletId);
        if (pallet.partId !== part.id) return yield* otherPart(pallet, part);
        if (pallet.worksOrderNo !== null) {
          return yield* invalidState(
            "Pallet",
            pallet.id,
            `Allocated to job ${pallet.worksOrderNo}; free it first or pick another pallet`,
          );
        }
        yield* use(pallet.id, quantity);
        return yield* getPart(part.id);
      }
      // Oldest first, and locked in that one order so two takes cannot deadlock.
      const free = yield* sql<{ id: number; quantity: number }>`
            SELECT id, quantity::float8 AS quantity FROM pallets
            WHERE part_id = ${part.id} AND quantity > 0 AND works_order_no IS NULL
            ORDER BY created_at, id
            FOR UPDATE
          `;
      const available = round2(free.reduce((sum, p) => sum + p.quantity, 0));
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
        yield* use(pallet.id, take);
        left = round2(left - take);
      }
      return yield* getPart(part.id);
    }, atomic(sql));

    const findBoth = (from: number, to: number) =>
      Effect.all({ from: findPallet(from), to: findPallet(to) }).pipe(
        Effect.map((pallets) => new StockTransferResult(pallets)),
      );
    const transferStock = Effect.fn("StockRepo.transferStock")(function* (
      input: Sent["transferStock"],
    ) {
      yield* references.checkAll([
        ["locationCode", "location", input.locationCode],
        ["warehouseCode", "warehouse", input.warehouseCode],
      ]);
      yield* ledger.lockPallet(input.palletId);
      const pallet = yield* findPallet(input.palletId);
      if (pallet.worksOrderNo !== null) {
        return yield* invalidState(
          "Pallet",
          pallet.id,
          `Allocated to job ${pallet.worksOrderNo}; only free stock can be transferred`,
        );
      }
      const from = yield* findPart(pallet.partId).pipe(Effect.orDie);
      const to = yield* findPart(input.toPartId);
      if (to.id === from.id) return yield* invalid("Transfer to the same part");
      if (to.kind !== from.kind) {
        return yield* invalid(`Cannot transfer ${from.kind} stock to a ${to.kind} part`);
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
      return yield* findBoth(pallet.id, newPalletId);
    }, atomic(sql));

    /** Put whole pallets somewhere else, all or none; returned in the order given. */
    const movePallets = Effect.fn("StockRepo.movePallets")(function* (
      moves: ReadonlyArray<PalletMove>,
    ) {
      if (hasTwice(moves)) return yield* invalid("A pallet is listed twice");
      for (const to of new Set(moves.map((m) => m.to))) {
        yield* references.check("locationCode", "location", to);
      }
      const ids = moves.map((m) => m.palletId);
      // Locked in number order, so two moves of the same pallets cannot deadlock.
      yield* ledger.lockPallets([...ids].sort((a, b) => a - b));
      const found = yield* sql`${palletSelect} WHERE pl.id IN ${sql.in(ids)}`.pipe(readPallets);
      const palletOf = new Map(found.map((p) => [p.id, p]));
      const going = moves.map((move) => ({ ...move, pallet: palletOf.get(move.palletId)! }));
      // Already where it is going, whoever took it there: nothing to ask.
      const elsewhere = going.filter(
        ({ pallet: { locationCode: at }, from, to }) =>
          from !== undefined && at !== from && at !== to,
      );
      if (elsewhere.length > 0) {
        const last = yield* sql`
              SELECT DISTINCT ON (sm.pallet_id) sm.pallet_id AS "palletId",
                     said_by(u.name, sm.via_ai) AS "movedBy", sm.occurred_at AS "movedAt"
              FROM stock_movements sm LEFT JOIN auth_user u ON u.id = sm.created_by
              WHERE sm.pallet_id IN ${sql.in(elsewhere.map((m) => m.palletId))}
                AND sm.type = 'transfer_in'
              ORDER BY sm.pallet_id, sm.id DESC
            `.pipe(readLastMoves);
        return yield* new PalletsMoved({
          pallets: elsewhere.map(({ palletId, from, pallet: { locationCode } }) => ({
            movedBy: null,
            movedAt: null,
            ...last.find((l) => l.palletId === palletId),
            palletId,
            from: from!,
            locationCode,
          })),
        });
      }
      for (const { to, pallet } of going) {
        const refuse = (message: string) => invalidState("Pallet", pallet.id, message);
        if (pallet.partKind === "board") {
          return yield* refuse("Board is kept by the sheet, with no location");
        }
        if (pallet.quantity <= 0) return yield* refuse("The pallet is empty");
        if (pallet.locationCode !== to) {
          yield* holdsPart(sql, to, { kind: pallet.partKind, customerCode: pallet.customerCode });
        }
      }
      yield* ledger.relocateMany(
        going
          .filter(({ to, pallet }) => pallet.locationCode !== to)
          .map(({ palletId, to, pallet }) => ({
            palletId,
            locationCode: to,
            reference: `TO ${to}`,
            toReference: `FROM ${pallet.locationCode}`,
          })),
      );
      return going.map(({ to, pallet }) => new StockPallet({ ...pallet, locationCode: to }));
    }, atomic(sql));

    const splitPallet = Effect.fn("StockRepo.splitPallet")(function* (input: Sent["splitPallet"]) {
      const locked = yield* ledger.lockPallet(input.palletId);
      const pallet = yield* findPallet(locked.id);
      const quantity = round2(input.quantity);
      if (pallet.partKind !== "finished") {
        return yield* invalidState(
          "Pallet",
          pallet.id,
          "Only finished-goods pallets are split: board is kept by the sheet",
        );
      }
      if (quantity <= 0 || quantity >= pallet.quantity) {
        return yield* invalid(
          `Split off more than 0 and less than the ${pallet.quantity} on pallet ${pallet.id}`,
        );
      }
      yield* requireWhole(
        { kind: pallet.partKind, partNo: pallet.partNo },
        quantity,
        pallet.quantity,
      );
      const [root] = yield* sql<{ root: number }>`
            SELECT coalesce(split_from, id) AS root FROM pallets WHERE id = ${pallet.id}
          `;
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
      return yield* findBoth(pallet.id, newPalletId);
    }, atomic(sql));

    const allocatePallet = Effect.fn("StockRepo.allocatePallet")(function* (
      palletId: number,
      worksOrderNo: number | null,
    ) {
      const pallet = yield* ledger.lockPallet(palletId);
      if (pallet.quantity <= 0) {
        return yield* invalidState("Pallet", palletId, "The pallet is empty");
      }
      if (pallet.worksOrderNo === worksOrderNo) return yield* findPallet(palletId);
      if (worksOrderNo !== null) {
        yield* checkOpenJob(worksOrderNo);
        if (pallet.worksOrderNo !== null) {
          return yield* invalidState(
            "Pallet",
            palletId,
            `Allocated to job ${pallet.worksOrderNo}; free it first`,
          );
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
    }, atomic(sql));

    const listMovements = Effect.fn("StockRepo.listMovements")(function* (
      input: Sent["listStockMovements"] & {
        /** Left out, by when each was keyed. */
        readonly byDay?: "newest" | "oldest";
      },
    ) {
      const { limit, offset } = pageOf(input);
      const where = given(
        input.partId && sql`sm.part_id = ${input.partId}`,
        input.palletId && sql`sm.pallet_id = ${input.palletId}`,
        input.type && sql`sm.type = ${input.type}`,
        input.from && sql`sm.moved_on >= ${input.from}::date`,
        input.to && sql`sm.moved_on <= ${input.to}::date`,
      );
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
        `.pipe(readMovements);
    });

    /**
     * Stock on hand at the end of `asAt`, from the ledger, in one statement. With no day it is
     * what is on hand now, as the stock list counts it: a BOL dated ahead has taken its boxes,
     * so their value goes with them. `dayEnd` is the value at the end of the day either way,
     * and `datedLater` what makes the two differ.
     */
    const valuation = Effect.fn("StockRepo.valuation")(function* (input: Sent["stockValuation"]) {
      const where = given(
        input.kind && sql`p.kind = ${input.kind}`,
        input.partId && sql`p.id = ${input.partId}`,
      );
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
            WHERE ${sql.and(where)}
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
                      WHERE ${sql.and(where)}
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
        `.pipe(readValuation);
      const { asAt, noCostLines, datedLater: later, lines, ...head } = row!;
      const worthOf = (some: typeof lines) =>
        round2(some.reduce((sum, line) => sum + line.value, 0));
      const whole = input.kind === undefined && input.partId === undefined && !input.noCostOnly;
      return new StockValuation({
        asAt,
        noCostLines,
        dayEnd: { value: head.dayEndValue, noCostLines: head.dayEndNoCost },
        datedLater: later,
        lines,
        totalValue: worthOf(lines),
        rawValue: worthOf(lines.filter((line) => line.kind !== "finished")),
        finishedValue: worthOf(lines.filter((line) => line.kind === "finished")),
        workInProgress: whole ? { value: head.wipValue, jobs: head.wipJobs } : null,
        accounts: [...new Set(lines.map((line) => line.assetAccount))]
          .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
          .map((assetAccount) => {
            const held = lines.filter((line) => line.assetAccount === assetAccount);
            return { assetAccount, parts: held.length, value: worthOf(held) };
          }),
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
        `.pipe(readAdjustmentTotals);
    });

    const minimumStockList = Effect.fn("StockRepo.minimumStockList")(function* (
      input: Sent["minimumStockList"],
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
      const where = given(
        sql`p.active`,
        sql`(p.min_stock > 0 OR p.reorder_level > 0)`,
        input.mode !== "all" && toReorder,
        input.kind && sql`p.kind = ${input.kind}`,
        input.customerCode && sql`p.customer_code = ${input.customerCode}`,
        ...partRangeWhere(sql, input),
      );
      const figures = yield* readPartFigures(sql, input.kind);
      return yield* sql`
          SELECT ${sql.literal(PART_COLUMNS)}, ${sql.literal(PART_CATEGORY)} AS category,
                 p.min_stock::float8 AS "minStock", p.reorder_level::float8 AS "reorderLevel",
                 s.physical::float8 AS physical, s.free::float8 AS free,
                 o.on_order_stock::float8 AS "onOrder", r.required::float8 AS required,
                 (p.min_stock - (${measure}))::float8 AS shortfall,
                 ${toReorder} AS "toReorder"
          FROM parts p
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          ${figures}
          WHERE ${sql.and(where)}
          ORDER BY p.part_no
        `.pipe(readMinimumLines);
    });

    const locationStock = Effect.fn("StockRepo.locationStock")(function* (
      input: Sent["locationStock"],
    ) {
      const { limit, offset } = pageOf(input);
      const where = given(
        sql`pl.quantity > 0`,
        classWhere(input.stockClass),
        input.locationCode && sql`pl.location_code = ${input.locationCode}`,
        input.partId && sql`p.id = ${input.partId}`,
        input.customerCode && sql`p.customer_code = ${input.customerCode}`,
        input.search && partFound(sql, input.search, ["v.description"]),
      );
      return yield* sql`
          SELECT ${sql.literal(PART_COLUMNS)}, ${sql.literal(PART_CATEGORY)} AS category,
                 pl.location_code AS "locationCode", ${sql.literal(PALLET_TOTALS)}
          FROM pallets pl
          JOIN parts p ON p.id = pl.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          WHERE ${sql.and(where)}
          GROUP BY p.id, v.description, pl.location_code
          ORDER BY p.part_no, pl.location_code
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(readLocationLines);
    });

    return {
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
    };
  }),
}) {
  static readonly layer = Layer.effect(StockRepo, StockRepo.make);
}
