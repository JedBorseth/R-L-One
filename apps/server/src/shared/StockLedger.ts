import { type CurrentUser, InsufficientStock, type IsoDate, NotFound } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { isSqlError } from "effect/sql/SqlError";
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
  /** Goods back on their pallets: the return to the supplier was cancelled. */
  | "supplier_return"
  /** Sheets put into trim stock at $0 (`moveToTrim`, `addTrimLot`). */
  | "trim"
  /** Empty pallets put back when the booking that used them is reversed. */
  | "pallet_use"
  /** Empty pallets kept from deliveries, at no cost. */
  | "pallet_reuse";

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
  /** Restocked goods taken off again: the customer's return was cancelled. */
  | "customer_return"
  | "stocktake"
  /** A job receipt reversed: its stock taken back off the pallets it made. */
  | "production_receipt"
  /** Stock RL's own warehouse team used (`recordWarehouseUse`). */
  | "warehouse_use"
  /** Stock board taken out to be trimmed, its cost written off (`moveToTrim`). */
  | "trim"
  /** Empty pallets used under finished goods booked to stock. */
  | "pallet_use";

export interface MovementNote {
  /** Free text shown in the stock audit, e.g. "GRN 12 / PO 70001" or "Despatch 500004". */
  readonly reference: string;
  readonly reasonCode?: string | null | undefined;
  readonly reasonText?: string | undefined;
  /**
   * The day it happened: the date on the document, which may be keyed later (or, for a BOL,
   * earlier). Stock is valued as at a day by it. Default today; a day before the pallet's stock
   * came to be counts as that day.
   */
  readonly movedOn?: IsoDate | undefined;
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
  /** Board that is not what was ordered, and what came: set aside until somebody accepts it. */
  readonly notAsOrdered?: string | null | undefined;
}

export interface TakeInput extends MovementNote {
  readonly type: OutboundType;
  readonly palletId: number;
  readonly quantity: number;
}

/** What `changeMany` does to one pallet: take stock off it, or add stock to it. */
export type PalletChange = MovementNote &
  (
    | { readonly type: OutboundType; readonly take: number }
    | { readonly type: InboundType; readonly add: number }
  );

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

/** The stock of each part in `input` (a CTE with `part_id`) before the statement it is used in. */
const STOCK_BEFORE = `
  SELECT i.part_id, coalesce((SELECT sum(p.quantity) FROM pallets p
                              WHERE p.part_id = i.part_id AND p.quantity > 0), 0) AS quantity
  FROM (SELECT DISTINCT part_id FROM input) i`;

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
    /**
     * `receive` for several pallets in one statement, however many there are. Their ids and
     * movements follow the order given, each movement's stock counting the pallets before it.
     * Returns the ids in that order.
     */
    readonly receiveMany: (
      inputs: ReadonlyArray<ReceiveInput>,
    ) => Effect.Effect<ReadonlyArray<number>, never, CurrentUser>;
    /** Add stock to an existing open pallet (e.g. a positive adjustment). */
    readonly addToPallet: (
      input: MovementNote & { palletId: number; quantity: number; type: InboundType },
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /** Remove stock from a pallet; fails if the pallet holds less than `quantity`. */
    readonly take: (
      input: TakeInput,
    ) => Effect.Effect<PalletRow, NotFound | InsufficientStock, CurrentUser>;
    /**
     * Take from and add to several different pallets in two statements, however many there are.
     * Locks them in the order given, then asks `decide` about each in turn (null leaves it
     * alone). Fails, with no pallet changed, on the first that does not exist, that `decide`
     * refuses, or that holds less than is taken. Movements are written in the order given, each
     * one's stock counting those before it. Returns the pallets as they were.
     */
    readonly changeMany: <E = never>(
      palletIds: ReadonlyArray<number>,
      decide: (pallet: PalletRow, index: number) => Effect.Effect<PalletChange | null, E>,
    ) => Effect.Effect<ReadonlyArray<PalletRow>, E | NotFound | InsufficientStock, CurrentUser>;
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
      note: { readonly reference: string; readonly toReference: string },
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /** `relocate` for several different pallets in one statement, in the order given. */
    readonly relocateMany: (
      moves: ReadonlyArray<{
        readonly palletId: number;
        readonly locationCode: string;
        readonly reference: string;
        readonly toReference: string;
      }>,
    ) => Effect.Effect<void, NotFound, CurrentUser>;
    /** Lock these pallets, in the order given, for the rest of the transaction. */
    readonly lockPallets: (
      palletIds: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<PalletRow>, NotFound>;
    /** Read a pallet and lock it for the rest of the transaction. */
    readonly lockPallet: (palletId: number) => Effect.Effect<PalletRow, NotFound>;
  }
>()("rl-one/shared/StockLedger") {
  static readonly layer = Layer.effect(
    StockLedger,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      /** Locks the pallets that exist, in the order given. */
      const lockMany = (palletIds: ReadonlyArray<number>) =>
        sql`
          SELECT p.id, p.part_id AS "partId", parts.part_no AS "partNo",
                 p.quantity::float8 AS quantity, p.unit_cost::float8 AS "unitCost",
                 p.works_order_no AS "worksOrderNo", p.location_code AS "locationCode"
          FROM json_array_elements_text(${JSON.stringify(palletIds)}::json)
            WITH ORDINALITY AS i(id, n)
          JOIN pallets p ON p.id = i.id::bigint
          JOIN parts ON parts.id = p.part_id
          ORDER BY i.n
          FOR UPDATE OF p
        `.pipe(Effect.flatMap(decodePallets), Effect.orDie);

      const lockPallet = Effect.fn("StockLedger.lockPallet")(function* (palletId: number) {
        const [pallet] = yield* lockMany([palletId]);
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
                                         reference, reason_code, reason_text, moved_on,
                                         stock_after, created_by)
            VALUES (${input.partId}, ${input.palletId}, ${input.type}, ${input.delta},
                    ${input.unitCost}, ${input.note.reference}, ${input.note.reasonCode ?? null},
                    ${input.note.reasonText ?? ""}, ${input.note.movedOn ?? null}::date,
                    (SELECT coalesce(sum(quantity), 0) FROM pallets
                     WHERE part_id = ${input.partId} AND quantity > 0),
                    ${createdBy})
          `,
        ).pipe(Effect.asVoid, Effect.orDie);

      const receiveMany = Effect.fn("StockLedger.receiveMany")(function* (
        inputs: ReadonlyArray<ReceiveInput>,
      ) {
        if (inputs.length === 0) return [];
        const pallets = inputs.map((input, n) => ({
          n,
          part_id: input.partId,
          type: input.type,
          quantity: input.quantity,
          unit_cost: input.unitCost,
          location_code: input.locationCode ?? "WHSE",
          warehouse_code: input.warehouseCode ?? null,
          pallet_type_code: input.palletTypeCode ?? null,
          works_order_no: input.worksOrderNo ?? null,
          source_grn_line_id: input.sourceGrnLineId ?? null,
          source_job_receipt_id: input.sourceJobReceiptId ?? null,
          pallet_reference: input.palletReference ?? input.reference,
          po_ref: input.poRef ?? null,
          split_from: input.splitFrom ?? null,
          not_as_ordered: input.notAsOrdered ?? null,
          reference: input.reference,
          reason_code: input.reasonCode ?? null,
          reason_text: input.reasonText ?? "",
          moved_on: input.movedOn ?? null,
        }));
        const rows = yield* sql`
          WITH input AS MATERIALIZED (
            SELECT * FROM json_to_recordset(${JSON.stringify(pallets)}::json) AS i(
              n int, part_id int, type text, quantity numeric, unit_cost numeric,
              location_code text, warehouse_code text, pallet_type_code text,
              works_order_no int, source_grn_line_id int, source_job_receipt_id int,
              pallet_reference text, po_ref text, split_from int, not_as_ordered text,
              reference text, reason_code text, reason_text text, moved_on date)
          ),
          stock AS (${sql.literal(STOCK_BEFORE)}),
          added AS (
            INSERT INTO pallets (part_id, location_code, warehouse_code, pallet_type_code,
                                 reference, quantity, unit_cost, works_order_no,
                                 source_grn_line_id, source_job_receipt_id, po_ref, split_from,
                                 not_as_ordered)
            SELECT part_id, location_code, warehouse_code, pallet_type_code, pallet_reference,
                   quantity, unit_cost, works_order_no, source_grn_line_id,
                   source_job_receipt_id, po_ref, split_from, not_as_ordered
            FROM input ORDER BY n
            RETURNING id, quantity
          ),
          -- Ids are handed out in the order the pallets are given.
          numbered AS (SELECT id, quantity, row_number() OVER (ORDER BY id) - 1 AS n FROM added),
          moved AS (
            INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                         reference, reason_code, reason_text, moved_on,
                                         stock_after, created_by)
            SELECT i.part_id, a.id, i.type, i.quantity, i.unit_cost, i.reference, i.reason_code,
                   i.reason_text, i.moved_on,
                   s.quantity + sum(a.quantity) OVER (PARTITION BY i.part_id ORDER BY i.n),
                   ${yield* actorId}
            FROM input i JOIN numbered a USING (n) JOIN stock s USING (part_id)
            ORDER BY i.n
          )
          SELECT id FROM numbered ORDER BY n
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows.map((row) => row.id);
      });

      const receive = (input: ReceiveInput) =>
        receiveMany([input]).pipe(Effect.map(([palletId]) => palletId!));

      const lockAndChange = Effect.fn("StockLedger.changeMany")(function* <E>(
        palletIds: ReadonlyArray<number>,
        decide: (pallet: PalletRow, index: number) => Effect.Effect<PalletChange | null, E>,
      ) {
        if (palletIds.length === 0) return [];
        if (new Set(palletIds).size !== palletIds.length) {
          return yield* Effect.die(new Error("A pallet is changed twice in one call"));
        }
        const byId = new Map((yield* lockMany(palletIds)).map((pallet) => [pallet.id, pallet]));
        const pallets: Array<PalletRow> = [];
        const changes: Array<Record<string, unknown>> = [];
        for (const [index, palletId] of palletIds.entries()) {
          const pallet = byId.get(palletId);
          if (!pallet) return yield* new NotFound({ entity: "Pallet", key: String(palletId) });
          pallets.push(pallet);
          const change = yield* decide(pallet, index);
          if (change === null) continue;
          const taken = "take" in change;
          if (taken && pallet.quantity < change.take) {
            return yield* new InsufficientStock({
              partNo: pallet.partNo,
              requested: change.take,
              available: pallet.quantity,
            });
          }
          changes.push({
            n: index,
            pallet_id: palletId,
            part_id: pallet.partId,
            taken,
            delta: taken ? -change.take : change.add,
            type: change.type,
            reference: change.reference,
            reason_code: change.reasonCode ?? null,
            reason_text: change.reasonText ?? "",
            moved_on: change.movedOn ?? null,
          });
        }
        if (changes.length === 0) return pallets;
        // The pallets are locked, so `was` is what the update changes.
        yield* sql`
          WITH input AS MATERIALIZED (
            SELECT i.*, p.quantity AS was, p.unit_cost
            FROM json_to_recordset(${JSON.stringify(changes)}::json) AS i(
              n int, pallet_id int, part_id int, taken boolean, delta numeric, type text,
              reference text, reason_code text, reason_text text, moved_on date)
            JOIN pallets p ON p.id = i.pallet_id
            ORDER BY i.n
          ),
          stock AS (${sql.literal(STOCK_BEFORE)}),
          changed AS (
            UPDATE pallets p
            SET quantity = p.quantity + i.delta,
                closed_at = CASE WHEN i.taken AND p.quantity + i.delta = 0 THEN now() END
            FROM input i WHERE p.id = i.pallet_id
            RETURNING p.id, p.quantity
          )
          INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                       reference, reason_code, reason_text, moved_on,
                                       stock_after, created_by)
          SELECT i.part_id, i.pallet_id, i.type, i.delta, i.unit_cost, i.reference,
                 i.reason_code, i.reason_text, i.moved_on,
                 s.quantity + sum(c.quantity - i.was) OVER (PARTITION BY i.part_id ORDER BY i.n),
                 ${yield* actorId}
          FROM input i JOIN changed c ON c.id = i.pallet_id JOIN stock s USING (part_id)
          ORDER BY i.n
        `.pipe(Effect.orDie);
        return pallets;
      });

      const changeMany = <E = never>(
        palletIds: ReadonlyArray<number>,
        decide: (pallet: PalletRow, index: number) => Effect.Effect<PalletChange | null, E>,
      ) =>
        sql
          .withTransaction(lockAndChange(palletIds, decide))
          .pipe(Effect.catchIf(isSqlError, Effect.die));

      const addToPallet = (
        input: MovementNote & { palletId: number; quantity: number; type: InboundType },
      ) =>
        changeMany([input.palletId], () => Effect.succeed({ ...input, add: input.quantity })).pipe(
          Effect.catchTag("InsufficientStock", Effect.die),
          Effect.asVoid,
        );

      const take = (input: TakeInput) =>
        changeMany([input.palletId], () => Effect.succeed({ ...input, take: input.quantity })).pipe(
          Effect.map(([pallet]) => pallet!),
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

      const lockPallets = Effect.fn("StockLedger.lockPallets")(function* (
        palletIds: ReadonlyArray<number>,
      ) {
        const pallets = yield* lockMany(palletIds);
        const gone = palletIds.find((id) => !pallets.some((p) => p.id === id));
        if (gone !== undefined) {
          return yield* new NotFound({ entity: "Pallet", key: String(gone) });
        }
        return pallets;
      });

      const relocateMany = Effect.fn("StockLedger.relocateMany")(
        function* (
          moves: ReadonlyArray<{
            readonly palletId: number;
            readonly locationCode: string;
            readonly reference: string;
            readonly toReference: string;
          }>,
        ) {
          if (moves.length === 0) return;
          yield* lockPallets(moves.map((m) => m.palletId));
          const rows = moves.map((m, n) => ({
            n,
            pallet_id: m.palletId,
            location_code: m.locationCode,
            reference: m.reference,
            to_reference: m.toReference,
          }));
          const by = yield* actorId;
          // A movement is kept at its pallet's location as it is written (the trigger
          // `stock_movement_location`), so the pallets move between the two. The part's stock is
          // less by the quantity on its way, and as it was once it is there.
          const step = (type: "transfer_out" | "transfer_in") => {
            const out = type === "transfer_out";
            return sql`
              WITH input AS MATERIALIZED (
                SELECT i.*, p.part_id, p.quantity, p.unit_cost
                FROM json_to_recordset(${JSON.stringify(rows)}::json) AS i(
                  n int, pallet_id int, reference text, to_reference text)
                JOIN pallets p ON p.id = i.pallet_id
              ),
              stock AS (${sql.literal(STOCK_BEFORE)})
              INSERT INTO stock_movements (part_id, pallet_id, type, quantity_delta, unit_cost,
                                           reference, stock_after, created_by)
              SELECT i.part_id, i.pallet_id, ${type}, ${sql.literal(out ? "-i.quantity" : "i.quantity")},
                     i.unit_cost, ${sql.literal(out ? "i.reference" : "i.to_reference")},
                     s.quantity ${sql.literal(out ? "- i.quantity" : "")}, ${by}
              FROM input i
              JOIN stock s USING (part_id)
              ORDER BY i.n
            `.pipe(Effect.orDie);
          };
          yield* step("transfer_out");
          yield* sql`
            UPDATE pallets p SET location_code = i.location_code
            FROM json_to_recordset(${JSON.stringify(rows)}::json) AS i(
              pallet_id int, location_code text)
            WHERE p.id = i.pallet_id
          `.pipe(Effect.orDie);
          yield* step("transfer_in");
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const relocate = (
        palletId: number,
        locationCode: string,
        note: { readonly reference: string; readonly toReference: string },
      ) => relocateMany([{ palletId, locationCode, ...note }]);

      return StockLedger.of({
        receive,
        receiveMany,
        addToPallet,
        take,
        changeMany,
        allocate,
        relocate,
        relocateMany,
        lockPallets,
        lockPallet,
      });
    }),
  );
}
