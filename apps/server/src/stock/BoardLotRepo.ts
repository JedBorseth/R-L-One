import {
  type AddTrimLotInput,
  BoardLot,
  BoardTrace,
  BoardTraceJob,
  type CurrentUser,
  describePartNo,
  InsufficientStock,
  InvalidState,
  JobTrim,
  type MoveToTrimInput,
  NotFound,
  normalisePoRef,
  RackTrimUse,
  TrimMove,
  TrimSettings,
  trimBelowCutOff,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { LEFTOVERS_FROM } from "../production/rows.ts";
import { actorId } from "../shared/Actor.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { newBoardPartNo } from "./StockRepo.ts";

export interface ListBoardLotsInput {
  readonly partId?: number;
  readonly woNo?: number;
  readonly trimOnly?: boolean;
}

export interface MarkRackTrimInput {
  readonly woNo: number;
  readonly poRef: string | null;
  readonly note?: string;
}

/** The board issued to a job its leftovers were cut from, and how many of its sheets. */
export interface LeftoversFrom {
  readonly partId: number;
  readonly sheets: number;
}

const decodeLots = Schema.decodeUnknownEffect(Schema.Array(BoardLot));
const decodeMoves = Schema.decodeUnknownEffect(Schema.Array(TrimMove));
const decodeRack = Schema.decodeUnknownEffect(Schema.Array(RackTrimUse));
const decodeTraceJobs = Schema.decodeUnknownEffect(Schema.Array(BoardTraceJob));
const decodeSettings = Schema.decodeUnknownEffect(Schema.Array(TrimSettings));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeMaterial = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, grade: Schema.String })),
);
const decodeJob = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ woNo: Schema.Int, status: Schema.String })),
);
const decodeFromPart = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      partNo: Schema.String,
      kind: Schema.String,
      isTrim: Schema.Boolean,
      width16ths: Schema.NullOr(Schema.Int),
      length16ths: Schema.NullOr(Schema.Int),
    }),
  ),
);
const decodeTakeLots = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      quantity: Schema.Number,
      unitCost: Schema.Number,
      poRef: Schema.NullOr(Schema.String),
    }),
  ),
);
const decodePo = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      poNo: Schema.Int,
      supplierCode: Schema.String,
      supplierName: Schema.String,
    }),
  ),
);

/** A quantity in whole hundredths, so sums do not drift. */
const cents = (quantity: number) => Math.round(quantity * 100);

const MOVE_COLUMNS = `
  t.id, t.source, t.from_wo_no AS "fromWoNo", fp.part_no AS "fromPartNo",
  t.from_quantity::float8 AS "fromQuantity", t.part_id AS "partId", tp.part_no AS "partNo",
  (SELECT m.grade FROM materials m WHERE m.id = tp.material_id) AS grade,
  tp.deckle_16ths AS "width16ths", tp.chop_16ths AS "length16ths",
  t.pallet_id AS "palletId", t.quantity::float8 AS quantity, t.po_ref AS "poRef",
  t.write_off_value::float8 AS "writeOffValue", t.reason, t.below_cut_off AS "belowCutOff",
  (SELECT u.name FROM auth_user u WHERE u.id = t.created_by) AS "createdByName",
  t.created_at AS "createdAt"`;
const MOVE_FROM = `
  trim_moves t JOIN parts tp ON tp.id = t.part_id LEFT JOIN parts fp ON fp.id = t.from_part_id`;

/**
 * Board by the sheet and trim (docs/departures.md, "Board is tracked by the sheet, by PO" and
 * "Trim is reused at $0"): board lots per PO, recall tracing by PO, Move to trim, trim added by
 * hand and rack trim.
 */
export class BoardLotRepo extends Context.Service<
  BoardLotRepo,
  {
    readonly lots: (input: ListBoardLotsInput) => Effect.Effect<ReadonlyArray<BoardLot>>;
    readonly trace: (poRef: string) => Effect.Effect<BoardTrace>;
    readonly settings: Effect.Effect<TrimSettings>;
    readonly setSettings: (input: TrimSettings) => Effect.Effect<TrimSettings>;
    readonly moveToTrim: (
      input: MoveToTrimInput,
      leftoversFrom?: LeftoversFrom,
    ) => Effect.Effect<
      TrimMove,
      NotFound | InvalidState | ValidationFailed | InsufficientStock,
      CurrentUser
    >;
    readonly addTrim: (
      input: AddTrimLotInput,
    ) => Effect.Effect<TrimMove, NotFound | ValidationFailed, CurrentUser>;
    readonly toRack: (
      partId: number,
      poRef: string | null,
    ) => Effect.Effect<{ readonly sheets: number }, NotFound | InvalidState, CurrentUser>;
    readonly moves: (woNo: number | undefined) => Effect.Effect<ReadonlyArray<TrimMove>>;
    readonly jobTrim: (woNo: number) => Effect.Effect<JobTrim, NotFound>;
    readonly markRackTrim: (
      input: MarkRackTrimInput,
    ) => Effect.Effect<JobTrim, NotFound | InvalidState, CurrentUser>;
    readonly unmarkRackTrim: (id: number) => Effect.Effect<JobTrim, NotFound>;
  }
>()("rl-one/stock/BoardLotRepo") {
  static readonly layer = Layer.effect(
    BoardLotRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;

      const lots = Effect.fn("BoardLotRepo.lots")(function* (input: ListBoardLotsInput) {
        const where = [
          sql`pl.quantity > 0`,
          sql`p.kind = 'board'`,
          ...(input.partId !== undefined ? [sql`pl.part_id = ${input.partId}`] : []),
          ...(input.trimOnly ? [sql`p.is_trim`] : []),
          ...(input.woNo !== undefined
            ? [
                sql`(pl.works_order_no IS NULL OR pl.works_order_no = ${input.woNo})`,
                sql`NOT ${atCustomerLocation(sql, "pl")}`,
                // Sheets that are not what was ordered are for no job until they are accepted.
                sql`pl.not_as_ordered IS NULL`,
              ]
            : []),
        ];
        return yield* sql`
          SELECT pl.part_id AS "partId", p.part_no AS "partNo", m.grade,
                 p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
                 pl.po_ref AS "poRef", pl.works_order_no AS "worksOrderNo",
                 sum(pl.quantity)::float8 AS sheets,
                 min(pl.created_at) AS "receivedAt",
                 (sum(pl.quantity * pl.unit_cost) / sum(pl.quantity))::float8 AS "unitCost",
                 p.is_trim AS "isTrim", p.kind = 'roll' AS "isRoll"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          LEFT JOIN materials m ON m.id = p.material_id
          WHERE ${sql.and(where)}
          GROUP BY pl.part_id, p.id, m.id, pl.po_ref, pl.works_order_no, p.is_trim, p.kind
          ORDER BY p.part_no, (pl.works_order_no IS NULL), min(pl.created_at), pl.po_ref
        `.pipe(Effect.flatMap(decodeLots), Effect.orDie);
      });

      const moves = Effect.fn("BoardLotRepo.moves")(function* (woNo: number | undefined) {
        return yield* sql`
          SELECT ${sql.literal(MOVE_COLUMNS)} FROM ${sql.literal(MOVE_FROM)}
          WHERE ${woNo === undefined ? sql`true` : sql`t.from_wo_no = ${woNo}`}
          ORDER BY t.created_at DESC, t.id DESC
          LIMIT 500
        `.pipe(Effect.flatMap(decodeMoves), Effect.orDie);
      });

      const readMove = (id: number) =>
        sql`SELECT ${sql.literal(MOVE_COLUMNS)} FROM ${sql.literal(MOVE_FROM)} WHERE t.id = ${id}`.pipe(
          Effect.flatMap(decodeMoves),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const trace = Effect.fn("BoardLotRepo.trace")(function* (text: string) {
        const poRef = normalisePoRef(text);
        if (poRef === null) {
          return new BoardTrace({
            poRef: text.trim(),
            poNo: null,
            supplierCode: null,
            supplierName: null,
            jobs: [],
            inStock: [],
            movedToTrim: [],
          });
        }
        const [po] = yield* sql`
          SELECT po.po_no AS "poNo", po.supplier_code AS "supplierCode", su.name AS "supplierName"
          FROM purchase_orders po JOIN suppliers su ON su.code = po.supplier_code
          WHERE po.po_no::text = ${poRef}
        `.pipe(Effect.flatMap(decodePo), Effect.orDie);
        const jobs = yield* sql`
          WITH used AS (
            SELECT i.wo_no, (CASE WHEN ip.is_trim THEN 'trim' WHEN ip.kind = 'roll' THEN 'rolls'
                              ELSE 'sheets' END) AS use,
                   sum(i.quantity) AS sheets, ip.part_no, min(i.issued_at) AS first_used_at
            FROM material_issues i
            JOIN pallets pa ON pa.id = i.pallet_id
            JOIN parts ip ON ip.id = i.part_id
            WHERE pa.po_ref = ${poRef}
            GROUP BY i.wo_no, ip.is_trim, ip.kind, ip.part_no
            HAVING sum(i.quantity) <> 0
            UNION ALL
            SELECT rt.wo_no, 'rack_trim', NULL, NULL, rt.created_at
            FROM job_rack_trim rt WHERE rt.po_ref = ${poRef}
          )
          SELECT x.wo_no AS "woNo", x.use, x.sheets::float8 AS sheets, x.part_no AS "partNo",
                 x.first_used_at AS "firstUsedAt", c.code AS "customerCode",
                 c.name AS "customerName", l.order_no AS "salesOrderNo", l.line_no AS "lineNo",
                 nullif(coalesce(nullif(l.customer_po, ''), so.customer_po, ''), '')
                   AS "customerPo",
                 s.item_no AS "specNo",
                 coalesce(nullif(l.description, ''), nullif(p.description, ''), v.description, '')
                   AS description
          FROM used x
          JOIN works_orders w ON w.wo_no = x.wo_no
          JOIN parts p ON p.id = w.part_id
          LEFT JOIN LATERAL job_design(p.spec_version_id, w.kept_design) v ON true
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
          LEFT JOIN sales_orders so ON so.order_no = l.order_no
          LEFT JOIN customers c ON c.code = coalesce(so.customer_code, p.customer_code)
          ORDER BY x.first_used_at, x.wo_no
        `.pipe(Effect.flatMap(decodeTraceJobs), Effect.orDie);
        const inStock = yield* sql`
          SELECT pl.part_id AS "partId", p.part_no AS "partNo", m.grade,
                 p.deckle_16ths AS "width16ths", p.chop_16ths AS "length16ths",
                 pl.po_ref AS "poRef", pl.works_order_no AS "worksOrderNo",
                 sum(pl.quantity)::float8 AS sheets,
                 min(pl.created_at) AS "receivedAt",
                 (sum(pl.quantity * pl.unit_cost) / sum(pl.quantity))::float8 AS "unitCost",
                 p.is_trim AS "isTrim", p.kind = 'roll' AS "isRoll"
          FROM pallets pl JOIN parts p ON p.id = pl.part_id
          LEFT JOIN materials m ON m.id = p.material_id
          WHERE pl.quantity > 0 AND pl.po_ref = ${poRef}
          GROUP BY pl.part_id, p.id, m.id, pl.po_ref, pl.works_order_no, p.is_trim, p.kind
          ORDER BY p.part_no
        `.pipe(Effect.flatMap(decodeLots), Effect.orDie);
        const movedToTrim = yield* sql`
          SELECT ${sql.literal(MOVE_COLUMNS)} FROM ${sql.literal(MOVE_FROM)}
          WHERE t.po_ref = ${poRef}
          ORDER BY t.created_at, t.id
        `.pipe(Effect.flatMap(decodeMoves), Effect.orDie);
        return new BoardTrace({
          poRef,
          poNo: po?.poNo ?? null,
          supplierCode: po?.supplierCode ?? null,
          supplierName: po?.supplierName ?? null,
          jobs,
          inStock,
          movedToTrim,
        });
      });

      const settings = sql`
        SELECT trim_min_sheets AS "minSheets", trim_min_width_16ths AS "minWidth16ths",
               trim_min_length_16ths AS "minLength16ths"
        FROM company_settings
      `.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map(
          (rows) =>
            rows[0] ??
            new TrimSettings({ minSheets: 50, minWidth16ths: null, minLength16ths: null }),
        ),
        Effect.orDie,
      );

      const setSettings = Effect.fn("BoardLotRepo.setSettings")(function* (input: TrimSettings) {
        yield* sql`
          INSERT INTO company_settings (id, trim_min_sheets, trim_min_width_16ths,
                                        trim_min_length_16ths)
          VALUES (true, ${input.minSheets}, ${input.minWidth16ths}, ${input.minLength16ths})
          ON CONFLICT (id) DO UPDATE
          SET trim_min_sheets = excluded.trim_min_sheets,
              trim_min_width_16ths = excluded.trim_min_width_16ths,
              trim_min_length_16ths = excluded.trim_min_length_16ths
        `.pipe(Effect.orDie);
        return yield* settings;
      });

      /**
       * The tracked trim part of a grade and size, made when there is none. Trim parts made
       * before tracking (the generic trim part) are never reused for new trim.
       */
      const trimPart = Effect.fn("BoardLotRepo.trimPart")(function* (
        materialId: number,
        width16ths: number,
        length16ths: number,
      ) {
        const [found] = yield* sql`
          SELECT id FROM parts
          WHERE kind = 'board' AND is_trim AND trim_tracked AND material_id = ${materialId}
            AND deckle_16ths = ${width16ths} AND chop_16ths = ${length16ths}
          ORDER BY id LIMIT 1
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (found) {
          // Sheets on it again: planning only suggests active parts.
          yield* sql`
            UPDATE parts SET active = true WHERE id = ${found.id} AND NOT active
          `.pipe(Effect.orDie);
          return found.id;
        }
        const [material] = yield* sql`
          SELECT id, grade FROM materials WHERE id = ${materialId}
        `.pipe(Effect.flatMap(decodeMaterial), Effect.orDie);
        if (!material) return yield* new NotFound({ entity: "Material", key: String(materialId) });
        const base = `TRIM ${newBoardPartNo(material.grade.slice(0, 10), width16ths, length16ths)}`;
        const inches = (n: number) => String(Math.round((n / 16) * 1000) / 1000);
        for (const partNo of [base, `${base} T`, `${base} T${Date.now() % 100000}`]) {
          const rows = yield* sql`
            INSERT INTO parts ${sql.insert({
              part_no: partNo,
              kind: "board",
              description: `Trim ${material.grade}-${inches(width16ths)} x ${inches(length16ths)}`,
              material_id: materialId,
              deckle_16ths: width16ths,
              chop_16ths: length16ths,
              unit_code: "EAC",
              is_stock_board: false,
              is_trim: true,
              trim_tracked: true,
              sheet_cost: 0,
            })}
            ON CONFLICT DO NOTHING
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          if (rows[0]) return rows[0].id;
        }
        return yield* Effect.die(new Error(`No free part number for ${base}`));
      });

      /**
       * Whether a lot is under the trim cut-off (or smaller than the minimum sheet); refused
       * then unless staff said to track it anyway.
       */
      const checkCutOff = Effect.fn("BoardLotRepo.checkCutOff")(function* (
        lot: Pick<AddTrimLotInput, "quantity" | "width16ths" | "length16ths" | "acceptBelowCutOff">,
      ) {
        const below = trimBelowCutOff(yield* settings, lot);
        if (below.length > 0 && lot.acceptBelowCutOff !== true) {
          return yield* new ValidationFailed({
            message: `${below.join("; ")}: put it on the trim rack, or confirm to track it anyway`,
          });
        }
        return below.length > 0;
      });

      const moveToTrim = Effect.fn("BoardLotRepo.moveToTrim")(
        function* (input: MoveToTrimInput, leftoversFrom?: LeftoversFrom) {
          const reason = input.reason?.trim() ?? "";
          const belowCutOff = yield* checkCutOff(input);
          let poRef =
            input.poRef === undefined ? undefined : normalisePoRef(input.poRef ?? undefined);
          let fromQuantity = 0;
          let writeOffValue = 0;
          let fromPartId: number | null = null;
          if (input.source === "job") {
            if (input.woNo === undefined) {
              return yield* new ValidationFailed({
                message: "Name the job the leftovers are from",
              });
            }
            if (input.fromPartId !== undefined) {
              return yield* new ValidationFailed({
                message: "A job's leftovers take no stock board: they were issued to the job",
              });
            }
            const [job] = yield* sql`
              SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${input.woNo}
            `.pipe(Effect.flatMap(decodeJob), Effect.orDie);
            if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
            if (poRef === undefined) poRef = null;
            if (leftoversFrom === undefined) {
              const [from] = yield* sql<{ partId: number | null }>`
                SELECT ${sql.literal(LEFTOVERS_FROM(String(job.woNo), String(input.materialId)))}
                  AS "partId"
              `.pipe(Effect.orDie);
              fromPartId = from?.partId ?? null;
              fromQuantity = input.fromQuantity ?? input.quantity;
            } else {
              fromPartId = leftoversFrom.partId;
              fromQuantity = leftoversFrom.sheets;
            }
          } else {
            if (input.fromPartId === undefined) {
              return yield* new ValidationFailed({ message: "Choose the stock board to trim" });
            }
            if (input.woNo !== undefined) {
              return yield* new ValidationFailed({
                message: "Stock board has no job: move a job's leftovers from the job",
              });
            }
            if (reason === "") {
              return yield* new ValidationFailed({
                message: "Stock board moved to trim is written off: give the reason",
              });
            }
            const [from] = yield* sql`
              SELECT id, part_no AS "partNo", kind, is_trim AS "isTrim",
                     deckle_16ths AS "width16ths", chop_16ths AS "length16ths"
              FROM parts WHERE id = ${input.fromPartId}
            `.pipe(Effect.flatMap(decodeFromPart), Effect.orDie);
            if (!from) {
              return yield* new NotFound({ entity: "Part", key: String(input.fromPartId) });
            }
            if (from.kind !== "board" || from.isTrim) {
              return yield* new ValidationFailed({
                message: `${from.partNo} is not board sheets: only board is moved to trim`,
              });
            }
            fromPartId = from.id;
            fromQuantity = Math.round((input.fromQuantity ?? input.quantity) * 100) / 100;
            if (!Number.isInteger(fromQuantity)) {
              return yield* new ValidationFailed({
                message: "Stock board is taken in whole sheets",
              });
            }
            if (from.width16ths !== null && from.length16ths !== null) {
              const across = Math.max(from.width16ths, from.length16ths);
              const along = Math.min(from.width16ths, from.length16ths);
              const size = `${from.width16ths / 16} × ${from.length16ths / 16} in`;
              if (
                Math.max(input.width16ths, input.length16ths) > across ||
                Math.min(input.width16ths, input.length16ths) > along
              ) {
                return yield* new ValidationFailed({
                  message: `The trimmed size is bigger than the ${size} sheet it is cut from`,
                });
              }
              const most = Math.floor(
                (fromQuantity * from.width16ths * from.length16ths) /
                  (input.width16ths * input.length16ths),
              );
              if (input.quantity > most) {
                return yield* new ValidationFailed({
                  message: `${fromQuantity} ${fromQuantity === 1 ? "sheet" : "sheets"} of ${size} can't make ${input.quantity} trimmed sheets of that size: at most ${most}`,
                });
              }
            }
            const fromPo =
              input.fromPoRef === undefined
                ? sql`true`
                : normalisePoRef(input.fromPoRef) === null
                  ? sql`pl.po_ref IS NULL`
                  : sql`pl.po_ref = ${normalisePoRef(input.fromPoRef)}`;
            // Free sheets only, oldest lot first: board held for a job is that job's.
            const candidates = yield* sql`
              SELECT pl.id, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                     pl.po_ref AS "poRef"
              FROM pallets pl
              WHERE pl.part_id = ${from.id} AND pl.quantity > 0 AND pl.works_order_no IS NULL
                AND ${fromPo}
              ORDER BY pl.created_at, pl.id
              FOR UPDATE OF pl
            `.pipe(Effect.flatMap(decodeTakeLots), Effect.orDie);
            let remaining = cents(fromQuantity);
            const takes: Array<{ id: number; quantity: number; unitCost: number }> = [];
            const pos = new Set<string | null>();
            for (const lot of candidates) {
              if (remaining === 0) break;
              const take = Math.min(remaining, cents(lot.quantity));
              takes.push({ id: lot.id, quantity: take / 100, unitCost: lot.unitCost });
              pos.add(lot.poRef);
              remaining -= take;
            }
            if (remaining > 0) {
              return yield* new InsufficientStock({
                partNo: from.partNo,
                requested: fromQuantity,
                available: candidates.reduce((sum, l) => sum + cents(l.quantity), 0) / 100,
              });
            }
            if (poRef === undefined) {
              if (pos.size > 1) {
                return yield* new ValidationFailed({
                  message:
                    "These sheets come from more than one PO: choose the PO lot, or move each PO's sheets apart",
                });
              }
              poRef = [...pos][0] ?? null;
            }
            for (const take of takes) {
              yield* ledger.take({
                type: "trim",
                palletId: take.id,
                quantity: take.quantity,
                reference: "Moved to trim (written off)",
                reasonText: reason,
              });
              writeOffValue += take.quantity * take.unitCost;
            }
          }
          const partId = yield* trimPart(input.materialId, input.width16ths, input.length16ths);
          const palletId = yield* ledger.receive({
            type: "trim",
            partId,
            quantity: input.quantity,
            unitCost: 0,
            reference:
              input.source === "job"
                ? `Trim from job ${input.woNo}`
                : `Trim from stock board (written off)`,
            reasonText: reason,
            poRef,
          });
          const [row] = yield* sql`
            INSERT INTO trim_moves ${sql.insert({
              source: input.source,
              from_wo_no: input.woNo ?? null,
              from_part_id: fromPartId,
              from_quantity: fromQuantity,
              part_id: partId,
              pallet_id: palletId,
              quantity: input.quantity,
              po_ref: poRef ?? null,
              write_off_value: Math.round(writeOffValue * 100) / 100,
              reason,
              below_cut_off: belowCutOff,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          return yield* readMove(row!.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const addTrim = Effect.fn("BoardLotRepo.addTrim")(
        function* (input: AddTrimLotInput) {
          const reason = input.reason.trim();
          if (reason === "") {
            return yield* new ValidationFailed({
              message: "Say why the trim is added, such as opening count or found on floor",
            });
          }
          const belowCutOff = yield* checkCutOff(input);
          const poRef = normalisePoRef(input.poRef);
          const partId = yield* trimPart(input.materialId, input.width16ths, input.length16ths);
          const palletId = yield* ledger.receive({
            type: "trim",
            partId,
            quantity: input.quantity,
            unitCost: 0,
            reference: "Trim added by hand",
            reasonText: reason,
            poRef,
          });
          const [row] = yield* sql`
            INSERT INTO trim_moves ${sql.insert({
              source: "added",
              part_id: partId,
              pallet_id: palletId,
              quantity: input.quantity,
              po_ref: poRef,
              reason,
              below_cut_off: belowCutOff,
              created_by: yield* actorId,
            })}
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          return yield* readMove(row!.id);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const toRack = Effect.fn("BoardLotRepo.toRack")(
        function* (partId: number, poRefText: string | null) {
          const [part] = yield* sql`
            SELECT id, part_no AS "partNo", kind, is_trim AS "isTrim",
                   deckle_16ths AS "width16ths", chop_16ths AS "length16ths"
            FROM parts WHERE id = ${partId}
          `.pipe(Effect.flatMap(decodeFromPart), Effect.orDie);
          if (!part) return yield* new NotFound({ entity: "Part", key: String(partId) });
          if (!part.isTrim) {
            return yield* new InvalidState({
              entity: "Part",
              key: String(partId),
              message: `${describePartNo(part.partNo)} is not trim`,
            });
          }
          const poRef = normalisePoRef(poRefText);
          const lots = yield* sql`
            SELECT pl.id, pl.quantity::float8 AS quantity, pl.unit_cost::float8 AS "unitCost",
                   pl.po_ref AS "poRef"
            FROM pallets pl
            WHERE pl.part_id = ${partId} AND pl.quantity > 0 AND pl.works_order_no IS NULL
              AND ${poRef === null ? sql`pl.po_ref IS NULL` : sql`pl.po_ref = ${poRef}`}
            ORDER BY pl.id
            FOR UPDATE OF pl
          `.pipe(Effect.flatMap(decodeTakeLots), Effect.orDie);
          let sheets = 0;
          for (const lot of lots) {
            yield* ledger
              .take({
                type: "trim",
                palletId: lot.id,
                quantity: lot.quantity,
                reference: "Moved to the trim rack (uncounted)",
              })
              .pipe(Effect.orDie); // the lot is locked and taken whole: it cannot be short
            sheets += lot.quantity;
          }
          return { sheets: Math.round(sheets * 100) / 100 };
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const jobTrim = Effect.fn("BoardLotRepo.jobTrim")(function* (woNo: number) {
        const [job] = yield* sql`
          SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${woNo}
        `.pipe(Effect.flatMap(decodeJob), Effect.orDie);
        if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(woNo) });
        const rackTrim = yield* sql`
          SELECT rt.id, rt.wo_no AS "woNo", rt.po_ref AS "poRef", rt.note,
                 (SELECT u.name FROM auth_user u WHERE u.id = rt.created_by) AS "createdByName",
                 rt.created_at AS "createdAt"
          FROM job_rack_trim rt WHERE rt.wo_no = ${woNo}
          ORDER BY rt.created_at, rt.id
        `.pipe(Effect.flatMap(decodeRack), Effect.orDie);
        return new JobTrim({ rackTrim, movedToTrim: yield* moves(woNo) });
      });

      const markRackTrim = Effect.fn("BoardLotRepo.markRackTrim")(function* (
        input: MarkRackTrimInput,
      ) {
        const [job] = yield* sql`
          SELECT wo_no AS "woNo", status FROM works_orders WHERE wo_no = ${input.woNo}
        `.pipe(Effect.flatMap(decodeJob), Effect.orDie);
        if (!job) return yield* new NotFound({ entity: "WorksOrder", key: String(input.woNo) });
        if (job.status === "cancelled") {
          return yield* new InvalidState({
            entity: "WorksOrder",
            key: String(job.woNo),
            message: "The job is cancelled",
          });
        }
        const poRef = normalisePoRef(input.poRef);
        yield* sql`
          INSERT INTO job_rack_trim (wo_no, po_ref, note, created_by)
          VALUES (${job.woNo}, ${poRef}, ${input.note?.trim() ?? ""}, ${yield* actorId})
          ON CONFLICT (wo_no, coalesce(po_ref, '')) DO NOTHING
        `.pipe(Effect.orDie);
        return yield* jobTrim(job.woNo);
      });

      const unmarkRackTrim = Effect.fn("BoardLotRepo.unmarkRackTrim")(function* (id: number) {
        const rows = yield* sql<{ woNo: number }>`
          DELETE FROM job_rack_trim WHERE id = ${id} RETURNING wo_no AS "woNo"
        `.pipe(Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "RackTrimUse", key: String(id) });
        return yield* jobTrim(row.woNo);
      });

      return BoardLotRepo.of({
        lots,
        trace,
        settings,
        setSettings,
        moveToTrim,
        addTrim,
        toRack,
        moves,
        jobTrim,
        markRackTrim,
        unmarkRackTrim,
      });
    }),
  );
}
