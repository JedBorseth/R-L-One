import { type CollectedPallets, type CurrentUser, InsufficientStock } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import type { MovementNote, OutboundType, StockLedger } from "./StockLedger.ts";

/**
 * Empty pallet stock (docs/empty-pallets.md) as finished goods are booked onto pallets and
 * taken back off. A stocked pallet size is an ordinary part with lots (`pallets` rows), so
 * every change goes through the stock ledger and shows in the stock audit.
 */

type Ledger = typeof StockLedger.Service;

const LotRow = Schema.Struct({ id: Schema.Int, quantity: Schema.Number });
const decodeLots = Schema.decodeUnknownEffect(Schema.Array(LotRow));
const UseRow = Schema.Struct({ partId: Schema.Int, partNo: Schema.String, pallets: Schema.Number });
const decodeUses = Schema.decodeUnknownEffect(Schema.Array(UseRow));
const BackRow = Schema.Struct({
  partId: Schema.Int,
  quantity: Schema.Number,
  unitCost: Schema.Number,
});
const decodeBacks = Schema.decodeUnknownEffect(Schema.Array(BackRow));

const SizeRow = Schema.Struct({
  code: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
});
const decodeSizes = Schema.decodeUnknownEffect(Schema.Array(SizeRow));

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Takes `quantity` of a part off its free lots, oldest first, locked in that one order so two
 * takes cannot deadlock. `short: "fail"` refuses when there is not that much
 * (`InsufficientStock`); `"cap"` takes what there is and never goes below 0. Returns what was
 * taken.
 */
export const takeOldestFirst = (
  sql: SqlClient.SqlClient,
  ledger: Ledger,
  input: MovementNote & {
    readonly partId: number;
    readonly partNo: string;
    readonly quantity: number;
    readonly type: OutboundType;
    readonly short: "fail" | "cap";
  },
): Effect.Effect<number, InsufficientStock, CurrentUser> =>
  Effect.gen(function* () {
    const lots = yield* sql`
      SELECT id, quantity::float8 AS quantity FROM pallets
      WHERE part_id = ${input.partId} AND quantity > 0 AND works_order_no IS NULL
      ORDER BY created_at, id
      FOR UPDATE
    `.pipe(Effect.flatMap(decodeLots), Effect.orDie);
    const available = round2(lots.reduce((sum, lot) => sum + lot.quantity, 0));
    if (available < input.quantity && input.short === "fail") {
      return yield* new InsufficientStock({
        partNo: input.partNo,
        requested: input.quantity,
        available,
      });
    }
    let left = Math.min(input.quantity, available);
    const taken = left;
    for (const lot of lots) {
      if (left <= 0) break;
      const quantity = Math.min(left, lot.quantity);
      // The lots are locked and were read just now: each holds what is taken.
      yield* ledger
        .take({
          type: input.type,
          palletId: lot.id,
          quantity,
          reference: input.reference,
          reasonCode: input.reasonCode ?? null,
          reasonText: input.reasonText ?? "",
          movedOn: input.movedOn,
        })
        .pipe(Effect.orDie);
      left = round2(left - quantity);
    }
    return taken;
  });

/**
 * Finished goods were booked onto pallets `palletIds`: take one empty pallet of each one's size
 * off stock (`pallet_use`, with `note`). A pallet's size is its own pallet type, else
 * its item's. Sizes RL does not stock are left alone, and a size never goes below 0: a count
 * that was low is put right at the next count.
 */
export const useEmptyPallets = (
  sql: SqlClient.SqlClient,
  ledger: Ledger,
  palletIds: ReadonlyArray<number>,
  note: MovementNote,
): Effect.Effect<void, never, CurrentUser> =>
  Effect.gen(function* () {
    if (palletIds.length === 0) return;
    const uses = yield* sql`
      SELECT e.part_id AS "partId", ep.part_no AS "partNo", count(*)::float8 AS pallets
      FROM pallets pl
      JOIN parts fp ON fp.id = pl.part_id
      LEFT JOIN spec_versions v ON v.id = fp.spec_version_id
      JOIN empty_pallet_sizes e
        ON e.pallet_type_code = coalesce(pl.pallet_type_code, v.pallet_type_code)
      JOIN parts ep ON ep.id = e.part_id AND ep.active
      WHERE pl.id IN ${sql.in(palletIds)}
      GROUP BY e.part_id, ep.part_no
      ORDER BY e.part_id
    `.pipe(Effect.flatMap(decodeUses), Effect.orDie);
    for (const use of uses) {
      yield* takeOldestFirst(sql, ledger, {
        type: "pallet_use",
        partId: use.partId,
        partNo: use.partNo,
        quantity: use.pallets,
        short: "cap",
        ...note,
      }).pipe(Effect.catchTag("InsufficientStock", Effect.die));
    }
  });

/**
 * A booking was reversed: put back the empty pallets its booking took (`pallet_use` movements
 * with reference `bookedAs`), at what they cost, with reference `reference`.
 */
export const returnEmptyPallets = (
  sql: SqlClient.SqlClient,
  ledger: Ledger,
  bookedAs: string,
  note: MovementNote,
): Effect.Effect<void, never, CurrentUser> =>
  Effect.gen(function* () {
    const backs = yield* sql`
      SELECT m.part_id AS "partId", (-sum(m.quantity_delta))::float8 AS quantity,
             coalesce(sum(m.quantity_delta * m.unit_cost) / nullif(sum(m.quantity_delta), 0),
                      0)::float8 AS "unitCost"
      FROM stock_movements m
      WHERE m.type = 'pallet_use' AND m.reference = ${bookedAs}
      GROUP BY m.part_id
      HAVING sum(m.quantity_delta) < 0
      ORDER BY m.part_id
    `.pipe(Effect.flatMap(decodeBacks), Effect.orDie);
    for (const back of backs) {
      yield* ledger.receive({
        type: "pallet_use",
        partId: back.partId,
        quantity: back.quantity,
        unitCost: Math.round(back.unitCost * 10000) / 10000,
        reference: note.reference,
        reasonCode: note.reasonCode ?? null,
        reasonText: note.reasonText ?? "",
      });
    }
  });

/**
 * The empty pallets counted at the door of BOL `despatchNo` were `was` and are now `now`: what
 * was added goes into stock at no cost (`pallet_reuse`), as Add reused does; what was taken back
 * comes off again, never below 0. Sizes RL does not stock are left alone.
 */
export const collectEmptyPallets = (
  sql: SqlClient.SqlClient,
  ledger: Ledger,
  despatchNo: number,
  was: ReadonlyArray<CollectedPallets>,
  now: ReadonlyArray<CollectedPallets>,
): Effect.Effect<void, never, CurrentUser> =>
  Effect.gen(function* () {
    const change = new Map<string, number>();
    for (const { code, quantity } of now) change.set(code, (change.get(code) ?? 0) + quantity);
    for (const { code, quantity } of was) change.set(code, (change.get(code) ?? 0) - quantity);
    const codes = [...change].filter(([, by]) => by !== 0).map(([code]) => code);
    if (codes.length === 0) return;
    const sizes = yield* sql`
      SELECT e.pallet_type_code AS code, e.part_id AS "partId", p.part_no AS "partNo"
      FROM empty_pallet_sizes e JOIN parts p ON p.id = e.part_id AND p.active
      WHERE e.pallet_type_code IN ${sql.in(codes)}
      ORDER BY e.part_id
    `.pipe(Effect.flatMap(decodeSizes), Effect.orDie);
    const reference = `Collected on BOL ${despatchNo}`;
    for (const { code, partId, partNo } of sizes) {
      const by = change.get(code)!;
      if (by > 0) {
        yield* ledger.receive({
          type: "pallet_reuse",
          partId,
          quantity: by,
          unitCost: 0,
          reference,
        });
      } else {
        yield* takeOldestFirst(sql, ledger, {
          type: "adjustment",
          partId,
          partNo,
          quantity: -by,
          short: "cap",
          reference,
          reasonText: "Delivery record changed",
        }).pipe(Effect.catchTag("InsufficientStock", Effect.die));
      }
    }
  });
