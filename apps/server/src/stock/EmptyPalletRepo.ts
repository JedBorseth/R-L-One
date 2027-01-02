import {
  type AddReusedPalletsInput,
  AlreadyExists,
  type CountEmptyPalletsInput,
  EmptyPalletChange,
  EmptyPalletSize,
  PalletCountChange,
  PalletOrderJob,
  PalletOrderLine,
  PalletOrderProposal,
  palletsToOrderQty,
  type RaisePalletOrderInput,
  type TakeOffEmptyPalletsInput,
  type UpsertPalletSizeInput,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf } from "../customers/sqlHelpers.ts";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { requireAccount } from "../purchasing/sqlParts.ts";
import { actorId } from "../shared/Actor.ts";
import { takeOldestFirst } from "../shared/EmptyPalletUse.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";

/**
 * Empty pallets (Trello card 110, docs/empty-pallets.md). Pallet sizes are `pallet_type` codes;
 * a stocked size also has a part (kind `other`) with an `empty_pallet_sizes` row, so its stock
 * is ordinary lots and every change is a stock movement with who and when.
 */

/** The stock movement reference of a count typed on Empty pallets. */
export const COUNT_REFERENCE = "Empty pallet count";
const REUSE_REFERENCE = "Reused pallets";
const TAKE_OFF_REFERENCE = "Empty pallets taken off";

/**
 * Open jobs `jw` that will still put goods on pallets: open or in progress, not a sample, with
 * some of their quantity not yet booked to stock. `pallets` is what is left over the item's
 * pallet quantity, rounded up (1 when the item has no pallet quantity).
 */
const JOB_PALLETS = `
  SELECT jw.wo_no, jw.due_on, jp.part_no, jp.customer_code, jv.pallet_type_code,
         (CASE WHEN jv.pallet_qty > 0 THEN ceil(jl.left_qty / jv.pallet_qty) ELSE 1 END)::float8
           AS pallets
  FROM works_orders jw
  JOIN parts jp ON jp.id = jw.part_id
  JOIN LATERAL job_design(jp.spec_version_id, jw.kept_design) jv ON true
  CROSS JOIN LATERAL (
    SELECT jw.quantity - coalesce((SELECT sum(jr.quantity) FROM job_receipts jr
                                   WHERE jr.wo_no = jw.wo_no), 0) AS left_qty
  ) jl
  WHERE jw.status IN ('open', 'in_progress') AND jw.spec_sample_id IS NULL
    AND jl.left_qty > 0 AND jv.pallet_type_code IS NOT NULL`;

/** Every pallet size `c` with its stock part `p` (if stocked) and figures. */
const SIZE_SELECT = `
  SELECT c.code, c.description, c.active,
         CASE WHEN jsonb_typeof(c.attributes -> 'weightKg') = 'number'
              THEN (c.attributes ->> 'weightKg')::float8 END AS "weightKg",
         (p.id IS NOT NULL AND p.active) AS stocked,
         p.id AS "partId", p.part_no AS "partNo",
         e.supplier_code AS "supplierCode", s.name AS "supplierName",
         spp.price::float8 AS price,
         coalesce(p.min_stock, 0)::float8 AS "minStock",
         coalesce(e.order_qty, 0)::float8 AS "orderQty",
         coalesce(fs.on_hand, 0)::float8 AS "onHand",
         coalesce(fo.on_order, 0)::float8 AS "onOrder",
         fj.jobs, fj.demand,
         (SELECT count(*)::int FROM parts ip JOIN spec_versions iv ON iv.id = ip.spec_version_id
          WHERE ip.active AND iv.pallet_type_code = c.code) AS items,
         lc.at AS "lastCountAt", lc.by_name AS "lastCountBy",
         lc.before::float8 AS "lastCountBefore", lc.after::float8 AS "lastCountAfter"
  FROM reference_codes c
  LEFT JOIN empty_pallet_sizes e ON e.pallet_type_code = c.code
  LEFT JOIN parts p ON p.id = e.part_id
  LEFT JOIN suppliers s ON s.code = e.supplier_code
  LEFT JOIN supplier_part_prices spp
    ON spp.part_id = e.part_id AND spp.supplier_code = e.supplier_code
  LEFT JOIN LATERAL (
    SELECT sum(pl.quantity) AS on_hand FROM pallets pl
    WHERE pl.part_id = e.part_id AND pl.quantity > 0
  ) fs ON true
  LEFT JOIN LATERAL (
    SELECT sum(greatest(ol.quantity - ol.received_qty, 0)) AS on_order
    FROM purchase_order_lines ol
    WHERE ol.part_id = e.part_id AND ol.status IN ('open', 'part_received')
  ) fo ON true
  CROSS JOIN LATERAL (
    SELECT count(*)::int AS jobs, coalesce(sum(j.pallets), 0)::float8 AS demand
    FROM (${JOB_PALLETS}) j WHERE j.pallet_type_code = c.code
  ) fj
  LEFT JOIN LATERAL (
    SELECT m.occurred_at AS at, said_by(u.name, m.via_ai) AS by_name,
           (array_agg(m.stock_after ORDER BY m.id DESC))[1] - sum(m.quantity_delta) AS before,
           (array_agg(m.stock_after ORDER BY m.id DESC))[1] AS after
    FROM stock_movements m LEFT JOIN auth_user u ON u.id = m.created_by
    WHERE m.part_id = e.part_id AND m.reference = '${COUNT_REFERENCE}'
    GROUP BY m.occurred_at, m.created_by, u.name, m.via_ai
    ORDER BY m.occurred_at DESC LIMIT 1
  ) lc ON true
  WHERE c.kind = 'pallet_type'`;

const SIZE_ORDER = `ORDER BY NOT (p.id IS NOT NULL AND p.active), c.sort_order, c.code`;

const readSizeRows = rowsOf({
  ...Struct.omit(EmptyPalletSize.fields, ["belowMin", "lastCount"]),
  lastCountAt: Schema.NullOr(Schema.Date),
  lastCountBy: Schema.NullOr(Schema.String),
  lastCountBefore: Schema.NullOr(Schema.Number),
  lastCountAfter: Schema.NullOr(Schema.Number),
});
const readSizes = <E, R>(query: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  Effect.map(readSizeRows(query), (rows) =>
    rows.map(
      (row) =>
        new EmptyPalletSize({
          ...row,
          belowMin: row.stocked && row.minStock > 0 && row.onHand + row.onOrder < row.minStock,
          lastCount:
            row.lastCountAt === null
              ? null
              : new PalletCountChange({
                  at: row.lastCountAt,
                  byName: row.lastCountBy ?? "",
                  before: row.lastCountBefore ?? 0,
                  after: row.lastCountAfter ?? 0,
                }),
        }),
    ),
  );
const readStocked = rowsOf({
  partId: Schema.Int,
  partNo: Schema.String,
  active: Schema.Boolean,
  price: Schema.NullOr(Schema.Number),
});
const readCodes = rowsOf({ code: Schema.String });
const readIds = rowsOf({ id: Schema.Int });
const readChanges = rowsAs(EmptyPalletChange);
const readOrderJobs = rowsOf({ code: Schema.String, ...PalletOrderJob.fields });
/** "PALLET " and the size, in capitals, as a part number (at most 30 characters). */
export const palletPartNo = (description: string) =>
  `PALLET ${description
    .toUpperCase()
    .replace(/[^A-Z0-9 .x×-]+/gi, " ")
    .replace(/\s+/g, " ")
    .trim()}`
    .slice(0, 30)
    .trim();

export class EmptyPalletRepo extends Context.Service<EmptyPalletRepo>()(
  "rl-one/stock/EmptyPalletRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const ledger = yield* StockLedger;
      const purchasing = yield* PurchasingRepo;

      const sizeByCode = (code: string) =>
        sql`${sql.literal(SIZE_SELECT)} AND c.code = ${code}`.pipe(
          readSizes,
          Effect.map(([size]) => size!),
        );

      const list = (includeInactive = false) =>
        sql`
          ${sql.literal(SIZE_SELECT)} ${includeInactive ? sql`` : sql`AND c.active`}
          ${sql.literal(SIZE_ORDER)}
        `.pipe(readSizes);

      /** A stocked, active size, locked for the rest of the transaction. */
      const lockStocked = Effect.fn("EmptyPalletRepo.lockStocked")(function* (code: string) {
        const [row] = yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.active, spp.price::float8 AS price
          FROM empty_pallet_sizes e
          JOIN parts p ON p.id = e.part_id
          JOIN reference_codes c ON c.kind = 'pallet_type' AND c.code = e.pallet_type_code
          LEFT JOIN supplier_part_prices spp
            ON spp.part_id = e.part_id AND spp.supplier_code = e.supplier_code
          WHERE e.pallet_type_code = ${code} AND c.active
          FOR UPDATE OF e
        `.pipe(readStocked);
        if (!row) return yield* notFound("PalletSize", code);
        if (!row.active) {
          return yield* invalid(`Pallet size ${code} is not stocked: tick Stocked on it first`);
        }
        return row;
      });

      const upsert = Effect.fn("EmptyPalletRepo.upsert")(function* (
        input: UpsertPalletSizeInput,
        mayPrice: boolean,
      ) {
        const code = input.code.trim();
        const description = input.description.trim();
        if (code === "") return yield* invalid("Give the size a code");
        if (input.price != null && !mayPrice) {
          return yield* invalid("Only staff who can see costs can set a pallet's price");
        }
        yield* requireAccount(sql, "supplierCode", input.supplierCode);
        // One writer of pallet sizes at a time, so two people can't add the same size twice.
        yield* sql`SELECT pg_advisory_xact_lock(hashtext('pallet_type.sizes'))`;
        const [existing] = yield* sql`
            SELECT code FROM reference_codes WHERE kind = 'pallet_type' AND code = ${code}
          `.pipe(readCodes);
        // Another active code for the same size ("4048" beside "40 x 48") would split its stock.
        const twins = yield* sql`
            SELECT code FROM reference_codes
            WHERE kind = 'pallet_type' AND active AND code <> ${code}
              AND lower(regexp_replace(replace(description, '×', 'x'), '\\s+', '', 'g'))
                = lower(regexp_replace(replace(${description}, '×', 'x'), '\\s+', '', 'g'))
          `.pipe(readCodes);
        if (twins[0] && input.active !== false) {
          return yield* new AlreadyExists({ entity: "PalletSize", key: twins[0].code });
        }

        if (input.create && existing) {
          return yield* new AlreadyExists({ entity: "PalletSize", key: code });
        }

        const weight =
          input.weightKg === undefined
            ? sql`attributes`
            : input.weightKg === null
              ? sql`attributes - 'weightKg'`
              : sql`attributes || ${JSON.stringify({ weightKg: input.weightKg })}::jsonb`;
        if (existing) {
          yield* sql`
              UPDATE reference_codes
              SET description = ${description}, attributes = ${weight},
                  active = ${input.active ?? sql`active`}, updated_at = now()
              WHERE kind = 'pallet_type' AND code = ${code}
            `;
        } else {
          yield* sql`
              INSERT INTO reference_codes (kind, code, description, attributes, active, sort_order)
              SELECT 'pallet_type', ${code}, ${description},
                     ${JSON.stringify(input.weightKg == null ? {} : { weightKg: input.weightKg })}::jsonb,
                     ${input.active ?? true},
                     coalesce(max(sort_order), 0) + 1
              FROM reference_codes WHERE kind = 'pallet_type'
            `;
        }

        const active = input.active ?? true;
        const stocked = input.stocked && active;
        const [row] = yield* sql`
            SELECT e.part_id AS id FROM empty_pallet_sizes e
            WHERE e.pallet_type_code = ${code} FOR UPDATE
          `.pipe(readIds);
        let partId = row?.id;
        if (partId !== undefined && !stocked) {
          // No longer stocked (or retired): only once nothing is on hand or on order.
          const [figures] = yield* sql<{ onHand: number; onOrder: number }>`
              SELECT coalesce((SELECT sum(quantity) FROM pallets
                               WHERE part_id = ${partId} AND quantity > 0), 0)::float8 AS "onHand",
                     coalesce((SELECT sum(greatest(quantity - received_qty, 0))
                               FROM purchase_order_lines
                               WHERE part_id = ${partId}
                                 AND status IN ('open', 'part_received')), 0)::float8 AS "onOrder"
            `;
          const { onHand, onOrder } = figures!;
          if (onHand > 0 || onOrder > 0) {
            return yield* invalidState(
              "PalletSize",
              code,
              onHand > 0
                ? `${onHand} are on hand: count them to 0 first`
                : `${onOrder} are on order: receive or cancel the PO first`,
            );
          }
        }
        if (partId === undefined && stocked) {
          const partNo = palletPartNo(description);
          const [clash] = yield* sql`
              SELECT id FROM parts WHERE upper(part_no) = upper(${partNo})
            `.pipe(readIds);
          if (clash) return yield* new AlreadyExists({ entity: "Part", key: partNo });
          const [made] = yield* sql`
              INSERT INTO parts ${sql.insert({
                part_no: partNo,
                kind: "other",
                description: `Empty pallet ${description}`,
                unit_code: "EAC",
                min_stock: input.minStock ?? 0,
              })}
              RETURNING id
            `.pipe(readIds);
          partId = made!.id;
          yield* sql`
              INSERT INTO empty_pallet_sizes ${sql.insert({
                part_id: partId,
                pallet_type_code: code,
                supplier_code: input.supplierCode ?? null,
                order_qty: input.orderQty ?? 0,
              })}
            `;
        } else if (partId !== undefined) {
          yield* sql`
              UPDATE parts SET ${sql.update(
                columnsOf({
                  description: `Empty pallet ${description}`,
                  active: stocked,
                  minStock: input.minStock,
                }),
              )}
              WHERE id = ${partId}
            `;
          const changes = columnsOf(Struct.pick(input, ["supplierCode", "orderQty"]));
          yield* sql`
              UPDATE empty_pallet_sizes SET ${sql.update(changes)}, updated_at = now()
              WHERE part_id = ${partId}
            `;
        }

        // The price on file, per pallet, for its supplier.
        if (partId !== undefined && input.price !== undefined) {
          const [supplier] = yield* sql`
              SELECT supplier_code AS code FROM empty_pallet_sizes
              WHERE part_id = ${partId} AND supplier_code IS NOT NULL
            `.pipe(readCodes);
          if (!supplier) {
            if (input.price !== null) {
              return yield* invalid("Name the supplier before giving the pallet's price");
            }
          } else if (input.price === null) {
            yield* sql`
                DELETE FROM supplier_part_prices
                WHERE supplier_code = ${supplier.code} AND part_id = ${partId}
              `;
          } else {
            yield* sql`
                INSERT INTO supplier_part_prices ${sql.insert({
                  supplier_code: supplier.code,
                  part_id: partId,
                  price: input.price,
                  unit_code: "EAC",
                  updated_by: yield* actorId,
                })}
                ON CONFLICT (supplier_code, part_id) DO UPDATE
                SET price = EXCLUDED.price, unit_code = EXCLUDED.unit_code,
                    updated_by = EXCLUDED.updated_by, updated_at = now()
              `;
          }
        }
        return yield* sizeByCode(code);
      }, atomic(sql));

      const count = Effect.fn("EmptyPalletRepo.count")(function* (input: CountEmptyPalletsInput) {
        const size = yield* lockStocked(input.code);
        const [figures] = yield* sql<{ onHand: number }>`
            SELECT coalesce(sum(quantity), 0)::float8 AS "onHand"
            FROM pallets WHERE part_id = ${size.partId} AND quantity > 0
          `;
        const { onHand } = figures!;
        if (input.was !== undefined && Math.abs(input.was - onHand) > 0.001) {
          return yield* invalidState(
            "PalletSize",
            input.code,
            `${onHand} are on hand now, not ${input.was}: pallets were used or counted since. Check the count and type it again`,
          );
        }
        const delta = input.count - onHand;
        const change = {
          type: "adjustment",
          reference: COUNT_REFERENCE,
          reasonText: "",
          partId: size.partId,
        } as const;
        if (delta > 0) {
          yield* ledger.receive({
            ...change,
            quantity: delta,
            unitCost: size.price ?? 0,
          });
        } else if (delta < 0) {
          yield* takeOldestFirst(sql, ledger, {
            ...change,
            partNo: size.partNo,
            quantity: -delta,
            short: "cap",
          }).pipe(Effect.catchTag("InsufficientStock", Effect.die));
        }
        return yield* sizeByCode(input.code);
      }, atomic(sql));

      const addReused = Effect.fn("EmptyPalletRepo.addReused")(function* (
        input: AddReusedPalletsInput,
      ) {
        const size = yield* lockStocked(input.code);
        yield* ledger.receive({
          type: "pallet_reuse",
          partId: size.partId,
          quantity: input.quantity,
          unitCost: 0,
          reference: REUSE_REFERENCE,
          reasonText: input.note?.trim() ?? "",
        });
        return yield* sizeByCode(input.code);
      }, atomic(sql));

      const takeOff = Effect.fn("EmptyPalletRepo.takeOff")(function* (
        input: TakeOffEmptyPalletsInput,
      ) {
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* invalid("Say why the pallets come off");
        }
        const size = yield* lockStocked(input.code);
        yield* takeOldestFirst(sql, ledger, {
          type: "adjustment",
          partId: size.partId,
          partNo: size.partNo,
          quantity: input.quantity,
          short: "fail",
          reference: TAKE_OFF_REFERENCE,
          reasonText: reason,
        });
        return yield* sizeByCode(input.code);
      }, atomic(sql));

      const history = Effect.fn("EmptyPalletRepo.history")(function* (code: string, limit: number) {
        const [size] = yield* sql`
          SELECT part_id AS id FROM empty_pallet_sizes WHERE pallet_type_code = ${code}
        `.pipe(readIds);
        if (!size) return yield* notFound("PalletSize", code);
        // One row per change: a change over several lots is one save (one transaction).
        return yield* sql`
          SELECT m.occurred_at AS at, m.type, m.reference, max(m.reason_text) AS reason,
                 said_by(u.name, m.via_ai) AS "byName",
                 ((array_agg(m.stock_after ORDER BY m.id DESC))[1]
                  - sum(m.quantity_delta))::float8 AS before,
                 (array_agg(m.stock_after ORDER BY m.id DESC))[1]::float8 AS after
          FROM stock_movements m LEFT JOIN auth_user u ON u.id = m.created_by
          WHERE m.part_id = ${size.id}
            AND m.type NOT IN ('allocation', 'transfer_out', 'transfer_in')
          GROUP BY m.occurred_at, m.type, m.reference, m.created_by, u.name, m.via_ai
          ORDER BY m.occurred_at DESC, max(m.id) DESC
          LIMIT ${limit}
        `.pipe(readChanges);
      });

      /** Stocked sizes in use with a suggested order above 0, and the quantity suggested. */
      const sizesToOrder = () =>
        sql`
          ${sql.literal(SIZE_SELECT)} AND c.active AND p.active
          ${sql.literal(SIZE_ORDER)}
        `.pipe(
          readSizes,
          Effect.map((rows) =>
            rows
              .map((size) => ({ ...size, quantity: palletsToOrderQty(size) }))
              .filter((size) => size.quantity > 0),
          ),
        );
      /** How many sizes Pallets to order suggests ordering: the To order page's Empty pallets tab. */
      const countToOrder = Effect.fn("EmptyPalletRepo.countToOrder")(function* () {
        return (yield* sizesToOrder()).length;
      });

      const toOrder = Effect.fn("EmptyPalletRepo.toOrder")(function* () {
        const short = yield* sizesToOrder();
        if (short.length === 0) return [];
        const jobs = yield* sql`
          SELECT j.pallet_type_code AS code, j.wo_no AS "woNo", jc.name AS "customerName",
                 j.part_no AS "partNo", j.due_on::text AS "dueOn", j.pallets
          FROM (${sql.literal(JOB_PALLETS)}) j
          LEFT JOIN customers jc ON jc.code = j.customer_code
          WHERE j.pallet_type_code IN ${sql.in(short.map((size) => size.code))}
          ORDER BY j.due_on, j.wo_no
        `.pipe(readOrderJobs);
        const suppliers = new Map(short.map((size) => [size.supplierCode, size.supplierName]));
        // Suppliers by name; sizes with no supplier on file last.
        return [...suppliers]
          .sort(([a, aName], [b, bName]) =>
            a === null ? 1 : b === null ? -1 : (aName ?? "").localeCompare(bName ?? ""),
          )
          .map(
            ([supplierCode, supplierName]) =>
              new PalletOrderProposal({
                supplierCode,
                supplierName,
                lines: short
                  .filter((size) => size.supplierCode === supplierCode)
                  .map(
                    (size) =>
                      new PalletOrderLine({
                        ...size,
                        partId: size.partId!,
                        shortForJobs: Math.max(size.onHand, 0) + size.onOrder < size.demand,
                        jobs: jobs
                          .filter((job) => job.code === size.code)
                          .map((job) => new PalletOrderJob(job)),
                      }),
                  ),
              }),
          );
      });

      const raise = Effect.fn("EmptyPalletRepo.raise")(function* (input: RaisePalletOrderInput) {
        yield* holdNumbers(sql, "purchase");
        const ids = input.lines.map((l) => l.partId);
        if (new Set(ids).size !== ids.length) {
          return yield* invalid("Each pallet size goes on one line");
        }
        const parts = yield* sql`
            SELECT p.id
            FROM empty_pallet_sizes e
            JOIN parts p ON p.id = e.part_id
            JOIN reference_codes c ON c.kind = 'pallet_type' AND c.code = e.pallet_type_code
            WHERE p.id IN ${sql.in(ids)} AND p.active
          `.pipe(readIds);
        const missing = ids.find((id) => !parts.some((part) => part.id === id));
        if (missing !== undefined) return yield* notFound("PalletSize", missing);
        return yield* purchasing
          .createPurchaseOrder({
            type: "sundry",
            supplierCode: input.supplierCode,
            notes: [
              `Pallet order: ${ids.length} ${ids.length === 1 ? "size" : "sizes"}, to stock.`,
              input.notes?.trim(),
            ]
              .filter(Boolean)
              .join("\n"),
            lines: input.lines.map((line) => ({
              ...line,
              ...Struct.pick(input, ["dueOn"]),
              unitCode: "EAC",
            })),
          })
          .pipe(Effect.catchTag("NotLatestSpecVersion", Effect.die));
      }, atomic(sql));

      return {
        list,
        upsert,
        count,
        addReused,
        takeOff,
        history,
        toOrder,
        countToOrder,
        raise,
      };
    }),
  },
) {
  static readonly layer = Layer.effect(EmptyPalletRepo, EmptyPalletRepo.make);
}
