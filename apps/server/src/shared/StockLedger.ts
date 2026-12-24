import { type CurrentUser, InsufficientStock, NotFound } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "./Actor.ts";

/** Movement types that add stock (`receive`, `addToPallet`). */
export type InboundType =
  | "goods_receipt"
  | "production_receipt"
  | "material_return"
  | "adjustment"
  | "transfer_in"
  | "stocktake"
  /** Goods a customer sent back against a despatch, restocked (`recordCustomerReturn`). */
  | "customer_return"
  /** Sheets moved into trim stock at $0 (`moveToTrim`). */
  | "trim";

/**
 * Movement types that remove stock (`take`). `goods_receipt` here takes back a receipt that
 * was cancelled, so receipts net out in the ledger.
 */
export type OutboundType =
  | "goods_receipt"
  | "despatch_issue"
  | "material_issue"
  | "adjustment"
  | "transfer_out"
  | "supplier_return"
  | "stocktake"
  /** A job receipt reversed: its stock taken back off the pallets it made. */
  | "production_receipt"
  /** Stock RL's own warehouse team used (`recordWarehouseUse`). */
  | "warehouse_use"
  /** Stock board taken out to be trimmed, its cost written off (`moveToTrim`). */
  | "trim";

export interface MovementNote {
  /** Free text shown in the stock audit, e.g. "GRN 12 / PO 70001" or "Despatch 500004". */
  readonly reference: string;
  readonly reasonCode?: string | null | undefined;
  readonly reasonText?: string | undefined;
}

export interface ReceiveInput extends MovementNote {
  readonly type: InboundType;
  readonly partId: number;
  readonly quantity: number;
  readonly unitCost: number;
  readonly locationCode?: string | undefined;
  /** The pallet's warehouse; `null` = the default one. */
  readonly warehouseCode?: string | null | undefined;
  readonly palletTypeCode?: string | null | undefined;
  /** Allocate the new pallet to this works order (finished stock booked from a job). */
  readonly worksOrderNo?: number | null | undefined;
  readonly sourceGrnLineId?: number | null | undefined;
  /** The job receipt that made this pallet (finished stock booked from a job). */
  readonly sourceJobReceiptId?: number | null | undefined;
  /** Written to the pallet's reference; defaults to `reference`. */
  readonly palletReference?: string | undefined;
  /** Board and trim lots: the PO on the supplier's load tag; null = PO unknown. */
  readonly poRef?: string | null | undefined;
  /** A finished pallet split off another: the pallet first split. */
  readonly splitFrom?: number | null | undefined;
}

export interface TakeInput extends MovementNote {
  readonly type: OutboundType;
  readonly palletId: number;
  readonly quantity: number;
}

export interface PalletRow {
  readonly id: number;
  readonly partId: number;
  readonly partNo: string;
  readonly quantity: number;
  readonly unitCost: number;
  readonly worksOrderNo: number | null;
  readonly locationCode: string;
}

const PalletRowSchema = Schema.Struct({
  id: Schema.Int,
  partId: Schema.Int,
  partNo: Schema.String,
  quantity: Schema.Number,
  unitCost: Schema.Number,
  worksOrderNo: Schema.NullOr(Schema.Int),
  locationCode: Schema.String,
});
const decodePallets = Schema.decodeUnknownEffect(Schema.Array(PalletRowSchema));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/**
 * The only code that changes pallet quantities. Every change writes a `stock_movements`
 * row with the part's physical stock afterwards, so the ledger is the audit trail and the
 * basis for "as at" valuation.
 *
 * Methods join the caller's transaction (nested calls become savepoints). Run them inside
 * the `sql.withTransaction` that writes the business document (GRN, booking, despatch).
 */
export class StockLedger extends Context.Service<
  StockLedger,
  {
    /** Put stock on a new pallet. Returns the pallet id. */
    readonly receive: (input: ReceiveInput) => Effect.Effect<number, never, CurrentUser>;
    /** Add stock to an existing open pallet (e.g. a positive adjustment). */
    readonly addToPallet: (
      input: MovementNote & { palletId: number; quantity: number; type: InboundType },
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /** Remove stock from a pallet; fails if the pallet holds less than `quantity`. */
    readonly take: (
      input: TakeInput,
    ) => Effect.Effect<PalletRow, NotFound | InsufficientStock, CurrentUser>;
    /** Allocate a pallet to a works order, or free it with `null`. Quantity is unchanged. */
    readonly allocate: (
      palletId: number,
      worksOrderNo: number | null,
      reference: string,
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /**
     * Move a whole pallet to another location; its quantity, cost, job and history stay. The
     * audit gets the move as a transfer out of the old location and into the new one.
     */
    readonly relocate: (
      palletId: number,
      locationCode: string,
      note: MovementNote & { readonly toReference: string },
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /** Read a pallet and lock it for the rest of the transaction. */
    readonly lockPallet: (palletId: number) => Effect.Effect<PalletRow, NotFound>;
  }
>()("rl-one/shared/StockLedger") {
  static readonly layer = Layer.effect(
    StockLedger,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const lockPallet = Effect.fn("StockLedger.lockPallet")(function* (palletId: number) {
        const rows = yield* sql`
          SELECT p.id, p.part_id AS "partId", parts.part_no AS "partNo",
                 p.quantity::float8 AS quantity, p.unit_cost::float8 AS "unitCost",
                 p.works_order_no AS "worksOrderNo", p.location_code AS "locationCode"
          FROM pallets p JOIN parts ON parts.id = p.part_id
          WHERE p.id = ${palletId}
          FOR UPDATE OF p
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);
        const [pallet] = rows;
        if (!pallet) return yield* new NotFound({ entity: "Pallet", key: String(palletId) });
        return pallet;
      });

      const writeMovement = (input: {
        readonly partId: number;
        readonly palletId: number;
        readonly type: InboundType | OutboundType | "allocation";
        readonly delta: number;
        readonly unitCost: number;
        readonly note: MovementNote;
      }) =>
        Effect.flatMap(
          actorId,
          (createdBy) => sql`
            INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                         reference, reason_code, reason_text, stock_after,
                                         created_by)
            VALUES (${input.partId}, ${input.palletId}, ${input.type}, ${input.delta},
                    ${input.unitCost}, ${input.note.reference}, ${input.note.reasonCode ?? null},
                    ${input.note.reasonText ?? ""},
                    (SELECT coalesce(sum(quantity), 0) FROM pallets
                     WHERE part_id = ${input.partId} AND quantity > 0),
                    ${createdBy})
          `,
        ).pipe(Effect.asVoid, Effect.orDie);

      const receive = Effect.fn("StockLedger.receive")(
        function* (input: ReceiveInput) {
          const rows = yield* sql`
          INSERT INTO pallets ${sql.insert({
            part_id: input.partId,
            location_code: input.locationCode ?? "WHSE",
            warehouse_code: input.warehouseCode ?? null,
            pallet_type_code: input.palletTypeCode ?? null,
            reference: input.palletReference ?? input.reference,
            quantity: input.quantity,
            unit_cost: input.unitCost,
            works_order_no: input.worksOrderNo ?? null,
            source_grn_line_id: input.sourceGrnLineId ?? null,
            source_job_receipt_id: input.sourceJobReceiptId ?? null,
            po_ref: input.poRef ?? null,
            split_from: input.splitFrom ?? null,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const palletId = rows[0]!.id;
          yield* writeMovement({
            partId: input.partId,
            palletId,
            type: input.type,
            delta: input.quantity,
            unitCost: input.unitCost,
            note: input,
          });
          return palletId;
        },
        sql.withTransaction,
        Effect.orDie,
      );

      const addToPallet = Effect.fn("StockLedger.addToPallet")(
        function* (
          input: MovementNote & { palletId: number; quantity: number; type: InboundType },
        ) {
          const pallet = yield* lockPallet(input.palletId);
          yield* sql`
          UPDATE pallets SET quantity = quantity + ${input.quantity}, closed_at = NULL
          WHERE id = ${pallet.id}
        `.pipe(Effect.orDie);
          yield* writeMovement({
            partId: pallet.partId,
            palletId: pallet.id,
            type: input.type,
            delta: input.quantity,
            unitCost: pallet.unitCost,
            note: input,
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const take = Effect.fn("StockLedger.take")(
        function* (input: TakeInput) {
          const pallet = yield* lockPallet(input.palletId);
          if (pallet.quantity < input.quantity) {
            return yield* new InsufficientStock({
              partNo: pallet.partNo,
              requested: input.quantity,
              available: pallet.quantity,
            });
          }
          yield* sql`
          UPDATE pallets
          SET quantity = quantity - ${input.quantity},
              closed_at = CASE WHEN quantity - ${input.quantity} = 0 THEN now() ELSE NULL END
          WHERE id = ${pallet.id}
        `.pipe(Effect.orDie);
          yield* writeMovement({
            partId: pallet.partId,
            palletId: pallet.id,
            type: input.type,
            delta: -input.quantity,
            unitCost: pallet.unitCost,
            note: input,
          });
          return pallet;
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const allocate = Effect.fn("StockLedger.allocate")(
        function* (palletId: number, worksOrderNo: number | null, reference: string) {
          const pallet = yield* lockPallet(palletId);
          yield* sql`UPDATE pallets SET works_order_no = ${worksOrderNo} WHERE id = ${pallet.id}`.pipe(
            Effect.orDie,
          );
          yield* writeMovement({
            partId: pallet.partId,
            palletId: pallet.id,
            type: "allocation",
            delta: 0,
            unitCost: pallet.unitCost,
            note: { reference },
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const relocate = Effect.fn("StockLedger.relocate")(
        function* (
          palletId: number,
          locationCode: string,
          note: MovementNote & { readonly toReference: string },
        ) {
          const pallet = yield* lockPallet(palletId);
          yield* writeMovement({
            partId: pallet.partId,
            palletId: pallet.id,
            type: "transfer_out",
            delta: -pallet.quantity,
            unitCost: pallet.unitCost,
            note,
          });
          yield* sql`UPDATE pallets SET location_code = ${locationCode} WHERE id = ${pallet.id}`.pipe(
            Effect.orDie,
          );
          yield* writeMovement({
            partId: pallet.partId,
            palletId: pallet.id,
            type: "transfer_in",
            delta: pallet.quantity,
            unitCost: pallet.unitCost,
            note: { ...note, reference: note.toReference },
          });
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      return StockLedger.of({ receive, addToPallet, take, allocate, relocate, lockPallet });
    }),
  );
}
