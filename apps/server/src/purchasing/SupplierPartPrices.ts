import {
  type CurrentUser,
  type InvalidState,
  NotFound,
  PurchasablePart,
  SupplierPartPrice,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { partFound } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { References } from "../shared/References.ts";

const decodePurchasable = Schema.decodeUnknownEffect(Schema.Array(PurchasablePart));
const decodePrices = Schema.decodeUnknownEffect(Schema.Array(SupplierPartPrice));
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeUnits = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ unitCode: Schema.String })),
);

type Page = { readonly limit?: number; readonly offset?: number };
const pageOf = (input: Page, fallback = 100) => ({
  limit: Math.min(input.limit ?? fallback, 500),
  offset: input.offset ?? 0,
});

export interface UpsertSupplierPartPriceInput {
  readonly supplierCode: string;
  readonly partId: number;
  readonly price: number;
  readonly unitCode?: string;
  readonly packSize?: number | null;
  readonly supplierRef?: string;
  readonly opened?: Readonly<Record<string, unknown>>;
}

/**
 * Bought-in products (finished parts whose spec version is bought in to receive to stock, and
 * stocked "Other" parts: tape, wrap and the like) and what each supplier charges for them. A stocked-product PO line defaults its price,
 * unit, pack size and supplier ref from here.
 */
export class SupplierPartPrices extends Context.Service<
  SupplierPartPrices,
  {
    readonly purchasable: (
      input: { readonly supplierCode: string; readonly search?: string } & Page,
    ) => Effect.Effect<ReadonlyArray<PurchasablePart>, NotFound>;
    readonly list: (
      input: { readonly supplierCode?: string; readonly partId?: number } & Page,
    ) => Effect.Effect<ReadonlyArray<SupplierPartPrice>>;
    readonly upsert: (
      input: UpsertSupplierPartPriceInput,
    ) => Effect.Effect<
      SupplierPartPrice,
      NotFound | UnknownReference | ValidationFailed | InvalidState,
      CurrentUser
    >;
    readonly remove: (id: number) => Effect.Effect<void, NotFound>;
  }
>()("rl-one/purchasing/SupplierPartPrices") {
  static readonly layer = Layer.effect(
    SupplierPartPrices,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      /** What is bought into stock: finished parts bought in to receive to it, and "Other" parts. */
      const boughtInFrom = sql`
        FROM parts p
        LEFT JOIN spec_versions v ON v.id = p.spec_version_id
        LEFT JOIN specs sp ON sp.id = v.spec_id
      `;
      const boughtInWhere = sql`
        p.active AND (p.kind = 'other'
                      OR (p.kind = 'finished' AND v.bought_in
                          AND v.bought_in_type = 'receive_to_stock'))
      `;

      const selectPrice = sql`
        SELECT spp.id, spp.supplier_code AS "supplierCode", spp.part_id AS "partId",
               p.part_no AS "partNo", p.description, spp.price::float8 AS price,
               spp.unit_code AS "unitCode", spp.pack_size::float8 AS "packSize",
               spp.supplier_ref AS "supplierRef", spp.updated_at AS "updatedAt"
        FROM supplier_part_prices spp
        JOIN parts p ON p.id = spp.part_id
      `;

      const ensureSupplier = Effect.fn("SupplierPartPrices.ensureSupplier")(function* (
        code: string,
      ) {
        const rows = yield* sql`SELECT code FROM suppliers WHERE code = ${code}`.pipe(Effect.orDie);
        if (rows.length === 0) return yield* new NotFound({ entity: "Supplier", key: code });
      });

      const purchasable = Effect.fn("SupplierPartPrices.purchasable")(function* (
        input: { readonly supplierCode: string; readonly search?: string } & Page,
      ) {
        yield* ensureSupplier(input.supplierCode);
        const { limit, offset } = pageOf(input, 50);
        const search = input.search?.trim();
        return yield* sql`
          SELECT p.id AS "partId", p.part_no AS "partNo", p.description,
                 p.customer_code AS "customerCode", sp.item_no AS "specNo",
                 v.version_no AS "versionNo", sp.latest_version AS "latestVersionNo",
                 p.unit_code AS "unitCode", spp.price::float8 AS "supplierPrice",
                 (spp.id IS NOT NULL) AS "hasSupplierPrice",
                 spp.unit_code AS "supplierUnitCode", spp.pack_size::float8 AS "packSize",
                 coalesce(spp.supplier_ref, '') AS "supplierRef"
          ${boughtInFrom}
          LEFT JOIN supplier_part_prices spp
            ON spp.part_id = p.id AND spp.supplier_code = ${input.supplierCode}
          WHERE ${boughtInWhere}
            AND ${search ? partFound(sql, search, ["spp.supplier_ref"]) : sql`true`}
          ORDER BY (spp.id IS NULL), p.part_no
          LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodePurchasable), Effect.orDie);
      });

      const list = Effect.fn("SupplierPartPrices.list")(function* (
        input: { readonly supplierCode?: string; readonly partId?: number } & Page,
      ) {
        const { limit, offset } = pageOf(input);
        const where = [
          ...(input.supplierCode ? [sql`spp.supplier_code = ${input.supplierCode}`] : []),
          ...(input.partId !== undefined ? [sql`spp.part_id = ${input.partId}`] : []),
        ];
        return yield* sql`
          ${selectPrice} WHERE ${sql.and(where)}
          ORDER BY p.part_no, spp.supplier_code LIMIT ${limit} OFFSET ${offset}
        `.pipe(Effect.flatMap(decodePrices), Effect.orDie);
      });

      const findPrice = (id: number) =>
        sql`${selectPrice} WHERE spp.id = ${id}`.pipe(
          Effect.flatMap(decodePrices),
          Effect.map((rows) => rows[0]),
          Effect.orDie,
        );

      const upsert = Effect.fn("SupplierPartPrices.upsert")(function* (
        input: UpsertSupplierPartPriceInput,
      ) {
        yield* ensureSupplier(input.supplierCode);
        const [part] = yield* sql`
          SELECT p.unit_code AS "unitCode" ${boughtInFrom}
          WHERE ${boughtInWhere} AND p.id = ${input.partId}
        `.pipe(Effect.flatMap(decodeUnits), Effect.orDie);
        if (!part) {
          const exists = yield* sql`SELECT id FROM parts WHERE id = ${input.partId}`.pipe(
            Effect.orDie,
          );
          if (exists.length === 0) {
            return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          }
          return yield* new ValidationFailed({
            message:
              "Only bought-in products (bought in to receive to stock) and other stocked parts take a supplier price",
          });
        }
        if (input.opened !== undefined) {
          const [held] = yield* sql`
            SELECT id FROM supplier_part_prices
            WHERE supplier_code = ${input.supplierCode} AND part_id = ${input.partId} FOR UPDATE
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const now = held && (yield* findPrice(held.id));
          if (now) {
            yield* refuseChanged({ entity: "SupplierPartPrice", key: now.partNo }, input, now);
          }
        }
        const unitCode = input.unitCode ?? part.unitCode;
        yield* references.check("unitCode", "unit", unitCode);
        const row = {
          supplier_code: input.supplierCode,
          part_id: input.partId,
          price: input.price,
          unit_code: unitCode,
          updated_by: yield* actorId,
          ...(input.packSize === undefined ? {} : { pack_size: input.packSize }),
          ...(input.supplierRef === undefined ? {} : { supplier_ref: input.supplierRef.trim() }),
        };
        const { supplier_code: _s, part_id: _p, ...changes } = row;
        const [saved] = yield* sql`
          INSERT INTO supplier_part_prices ${sql.insert(row)}
          ON CONFLICT (supplier_code, part_id)
          DO UPDATE SET ${sql.update(changes)}, updated_at = now()
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return (yield* findPrice(saved!.id))!;
      });

      const remove = Effect.fn("SupplierPartPrices.remove")(function* (id: number) {
        const rows =
          yield* sql`DELETE FROM supplier_part_prices WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
        if (rows.length === 0) {
          return yield* new NotFound({ entity: "SupplierPartPrice", key: String(id) });
        }
      });

      return SupplierPartPrices.of({ purchasable, list, upsert, remove });
    }),
  );
}
