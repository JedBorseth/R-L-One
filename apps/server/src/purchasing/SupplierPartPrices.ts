import { PurchasablePart, type PurchasingRpcs, SupplierPartPrice } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { columnsOf, pageOf, partFound } from "../customers/sqlHelpers.ts";
import { actorId } from "../shared/Actor.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import type { Payloads } from "../shared/payload.ts";
import { References } from "../shared/References.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { given, requireRecord } from "../shared/sqlParts.ts";

const readPurchasable = rowsAs(PurchasablePart);
const readPrices = rowsAs(SupplierPartPrice);
const readIds = rowsOf({ id: Schema.Int });
const readUnits = rowsOf({ unitCode: Schema.String });

type Sent = Payloads<typeof PurchasingRpcs>;
/**
 * What each supplier charges for a bought-in product: what a stocked-product PO line starts from.
 */
export class SupplierPartPrices extends Context.Service<SupplierPartPrices>()(
  "rl-one/purchasing/SupplierPartPrices",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      /**
       * What is bought into stock: finished parts bought in to receive to it, and "Other" parts.
       */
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

      const requireSupplier = (code: string) =>
        requireRecord(sql, "Supplier", ["suppliers", "code"], code);
      const purchasable = Effect.fn("SupplierPartPrices.purchasable")(function* (
        input: Sent["listPurchasableParts"],
      ) {
        yield* requireSupplier(input.supplierCode);
        const { limit, offset } = pageOf({ limit: 50, ...input });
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
        `.pipe(readPurchasable);
      });

      const list = Effect.fn("SupplierPartPrices.list")(function* (
        input: Sent["listSupplierPartPrices"],
      ) {
        const { limit, offset } = pageOf(input);
        const where = given(
          input.supplierCode && sql`spp.supplier_code = ${input.supplierCode}`,
          input.partId !== undefined && sql`spp.part_id = ${input.partId}`,
        );
        return yield* sql`
          ${selectPrice} WHERE ${sql.and(where)}
          ORDER BY p.part_no, spp.supplier_code LIMIT ${limit} OFFSET ${offset}
        `.pipe(readPrices);
      });

      const findPrice = (id: number) =>
        sql`${selectPrice} WHERE spp.id = ${id}`.pipe(
          readPrices,
          Effect.map((rows) => rows[0]),
        );

      const upsert = Effect.fn("SupplierPartPrices.upsert")(function* (
        input: Sent["upsertSupplierPartPrice"],
      ) {
        yield* requireSupplier(input.supplierCode);
        const [part] = yield* sql`
          SELECT p.unit_code AS "unitCode" ${boughtInFrom}
          WHERE ${boughtInWhere} AND p.id = ${input.partId}
        `.pipe(readUnits);
        if (!part) {
          yield* requireRecord(sql, "Part", ["parts", "id"], input.partId);
          return yield* invalid(
            "Only bought-in products (bought in to receive to stock) and other stocked parts take a supplier price",
          );
        }
        if (input.opened !== undefined) {
          const [held] = yield* sql`
            SELECT id FROM supplier_part_prices
            WHERE supplier_code = ${input.supplierCode} AND part_id = ${input.partId} FOR UPDATE
          `.pipe(readIds);
          const now = held && (yield* findPrice(held.id));
          if (now) {
            yield* refuseChanged({ entity: "SupplierPartPrice", key: now.partNo }, input, now);
          }
        }
        const unitCode = input.unitCode ?? part.unitCode;
        yield* references.check("unitCode", "unit", unitCode);
        const changes = {
          price: input.price,
          unit_code: unitCode,
          updated_by: yield* actorId,
          ...columnsOf({ packSize: input.packSize, supplierRef: input.supplierRef?.trim() }),
        };
        const [saved] = yield* sql`
          INSERT INTO supplier_part_prices
            ${sql.insert({ supplier_code: input.supplierCode, part_id: input.partId, ...changes })}
          ON CONFLICT (supplier_code, part_id)
          DO UPDATE SET ${sql.update(changes)}, updated_at = now()
          RETURNING id
        `.pipe(readIds);
        return (yield* findPrice(saved!.id))!;
      });

      const remove = Effect.fn("SupplierPartPrices.remove")(function* (id: number) {
        const rows =
          yield* sql`DELETE FROM supplier_part_prices WHERE id = ${id} RETURNING id`.pipe(
            Effect.orDie,
          );
        if (rows.length === 0) {
          return yield* notFound("SupplierPartPrice", id);
        }
      });

      return { purchasable, list, upsert, remove };
    }),
  },
) {
  static readonly layer = Layer.effect(SupplierPartPrices, SupplierPartPrices.make);
}
