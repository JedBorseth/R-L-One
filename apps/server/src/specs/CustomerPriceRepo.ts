import {
  CustomerPrice,
  CustomerPriceChange,
  DeliverToPricing,
  type SpecRpcs,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern, containsSized } from "../customers/sqlHelpers.ts";
import { columnsOf, insertRows, pageOf, toColumns } from "../estimating/sqlSupport.ts";
import { accountCurrency, isForeign } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/index.ts";
import { beforeIncreaseSql } from "../shared/PriceToCome.ts";
import type { Payloads } from "../shared/payload.ts";
import { invalid, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { given, oneOr, requireRecord } from "../shared/sqlParts.ts";

type Sent = Payloads<typeof SpecRpcs>;

const listColumns = columnsOf(
  Struct.pick(CustomerPrice.fields, ["description", "currencyCode", "live"]),
);
const readPrices = rowsAs(CustomerPrice);
const readChanges = rowsAs(CustomerPriceChange);
const readBands = rowsOf({
  fromQty: Schema.Int,
  priceEach: Schema.Number,
  approvedCostEach: Schema.NullOr(Schema.Number),
});
const readIds = rowsOf({ id: Schema.Int });
const readId = rowAs(Schema.Struct({ id: Schema.Int }));
const readOwners = rowsOf({ customerCode: Schema.String });
const readCosts = rowsOf({ fromQty: Schema.Int, costEach: Schema.NullOr(Schema.Number) });
const readPricings = rowsOf({
  ...DeliverToPricing.fields,
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressName: Schema.NullOr(Schema.String),
});

/**
 * Cost per piece of spec version `v` at quantity `q`: of the largest costed break at or below it,
 * else the smallest. Null with no costed break.
 */
const COST_AT = (v: string, q: string) => `
  (SELECT (sb.total_cost_per_1000 / 1000)::float8 FROM spec_qty_breaks sb
   WHERE sb.spec_version_id = ${v} AND sb.total_cost_per_1000 IS NOT NULL
   ORDER BY (sb.quantity <= ${q}) DESC,
            CASE WHEN sb.quantity <= ${q} THEN -sb.quantity ELSE sb.quantity END
   LIMIT 1)`;

/** How many a price on a part's (`p`) list covers, by the unit of its item, else its own. */
const PRICE_UNIT_PER = `unit_per(coalesce((SELECT uv.price_unit_code FROM spec_versions uv
                                           WHERE uv.id = p.spec_version_id), p.unit_code))::float8`;

/**
 * Per-customer price lists for a part, with a history row for every band changed. A list with a
 * delivery address is that address's deliver-to price.
 */
export class CustomerPriceRepo extends Context.Service<CustomerPriceRepo>()(
  "rl-one/specs/CustomerPriceRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const priceSelect = sql`
        SELECT cp.id, cp.customer_code AS "customerCode", c.name AS "customerName",
               cp.part_id AS "partId",
               p.part_no AS "partNo", cp.customer_part_no AS "customerPartNo",
               cp.delivery_address_id AS "deliveryAddressId",
               da.number AS "deliveryAddressNumber", da.name AS "deliveryAddressName",
               cp.description,
               cp.currency_code AS "currencyCode", cp.live,
               cp.started_by_order AS "startedByOrder",
               ${sql.literal(PRICE_UNIT_PER)} AS "priceUnitPer",
               coalesce((
                 SELECT json_agg(json_build_object('fromQty', b.from_qty,
                                                   'priceEach', b.price_each::float8,
                                                   'beforeIncrease', ${sql.literal(
                                                     beforeIncreaseSql(
                                                       "customer_band",
                                                       "cp.id",
                                                       "b.from_qty",
                                                       "b.price_each",
                                                     ),
                                                   )})
                                 ORDER BY b.from_qty)
                 FROM customer_price_bands b WHERE b.customer_price_id = cp.id
               ), '[]'::json) AS bands
        FROM customer_prices cp JOIN parts p ON p.id = cp.part_id
        JOIN customers c ON c.code = cp.customer_code
        LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
      `;

      const found = (search: string | undefined) => {
        const text = search?.trim() ?? "";
        if (text === "") return undefined;
        const pattern = containsPattern(text);
        return sql.or([
          sql`cp.customer_code ILIKE ${pattern}`,
          sql`c.name ILIKE ${pattern}`,
          sql`p.part_no ILIKE ${pattern}`,
          sql`cp.customer_part_no ILIKE ${pattern}`,
          containsSized(sql, "cp.description", text),
          containsSized(sql, "p.description", text),
        ]);
      };

      const list = Effect.fn("CustomerPriceRepo.list")((query: Sent["listCustomerPrices"]) => {
        const page = pageOf(query);
        const where = given(
          query.customerCode !== undefined && sql`cp.customer_code = ${query.customerCode}`,
          query.partId !== undefined && sql`cp.part_id = ${query.partId}`,
          query.deliveryAddressId !== undefined &&
            sql`cp.delivery_address_id = ${query.deliveryAddressId}`,
          !query.includeInactive && sql`cp.live`,
          found(query.search),
        );
        return sql`
          ${priceSelect} WHERE ${sql.and(where)}
          ORDER BY cp.customer_code, p.part_no, cp.customer_part_no,
                   da.number NULLS FIRST, cp.id
          LIMIT ${page.limit} OFFSET ${page.offset}
        `.pipe(readPrices);
      });

      const get = (id: number) =>
        sql`${priceSelect} WHERE cp.id = ${id}`.pipe(
          readPrices,
          Effect.map(([price]) => price!),
        );

      const setBands = Effect.fn("CustomerPriceRepo.setBands")(function* (
        input: Sent["setCustomerPriceBands"],
        /** Approving deliver-to prices: the cost per piece each band is set against. */
        approvedCosts?: ReadonlyMap<number, number | null>,
      ) {
        const bands = [...input.bands].sort((a, b) => a.fromQty - b.fromQty);
        if (new Set(bands.map((b) => b.fromQty)).size !== bands.length) {
          return yield* invalid("Price band quantities must be unique");
        }
        return yield* Effect.gen(function* () {
          yield* requireRecord(sql, "Customer", ["customers", "code"], input.customerCode);
          yield* requireRecord(sql, "Part", ["parts", "id"], input.partId);
          yield* references.check("currencyCode", "currency", input.currencyCode);
          const deliveryAddressId = input.deliveryAddressId ?? null;
          if (deliveryAddressId !== null) {
            const address = yield* sql`
                  SELECT customer_code AS "customerCode" FROM delivery_addresses
                  WHERE id = ${deliveryAddressId}
                `.pipe(readOwners, oneOr(notFound("DeliveryAddress", deliveryAddressId)));
            if (address.customerCode !== input.customerCode) {
              return yield* invalid(
                `Delivery address ${deliveryAddressId} is not an address of ${input.customerCode}`,
              );
            }
          }

          const customerPartNo = input.customerPartNo ?? "";
          const patch = {
            ...toColumns(input, listColumns),
            // Set by staff, so agreed: no longer only what the first order paid.
            started_by_order: false,
          };
          const [existing] = yield* sql`
                SELECT id FROM customer_prices
                WHERE customer_code = ${input.customerCode} AND part_id = ${input.partId}
                  AND customer_part_no = ${customerPartNo}
                  AND delivery_address_id IS NOT DISTINCT FROM ${deliveryAddressId}::int
                FOR UPDATE
              `.pipe(readIds);
          if (existing) {
            yield* sql`UPDATE customer_prices SET ${sql.update(patch)} WHERE id = ${existing.id}`;
          }
          const { id } =
            existing ??
            (yield* sql`
                  INSERT INTO customer_prices ${sql.insert({
                    customer_code: input.customerCode,
                    part_id: input.partId,
                    customer_part_no: customerPartNo,
                    delivery_address_id: deliveryAddressId,
                    ...patch,
                  })}
                  RETURNING id
                `.pipe(readId));

          const old = yield* sql`
                SELECT from_qty AS "fromQty", price_each::float8 AS "priceEach",
                       approved_cost_each::float8 AS "approvedCostEach"
                FROM customer_price_bands WHERE customer_price_id = ${id}
              `.pipe(readBands);
          const oldBands = new Map(old.map((b) => [b.fromQty, b]));
          const newPrices = new Map(bands.map((b) => [b.fromQty, b.priceEach]));
          const quantities = [...new Set([...oldBands.keys(), ...newPrices.keys()])].sort(
            (a, b) => a - b,
          );
          const createdBy = yield* actorId;
          const changes: Array<Record<string, unknown>> = [];
          for (const fromQty of quantities) {
            const oldPrice = oldBands.get(fromQty)?.priceEach ?? null;
            const newPrice = newPrices.get(fromQty) ?? null;
            if (oldPrice === newPrice) continue;
            changes.push({
              customer_price_id: id,
              from_qty: fromQty,
              old_price: oldPrice,
              new_price: newPrice,
              reason: input.reason,
              created_by: createdBy,
            });
          }

          yield* sql`DELETE FROM customer_price_bands WHERE customer_price_id = ${id}`;
          // A band keeps the cost it was approved against until its price changes.
          const rows = bands.map((b) => {
            const was = oldBands.get(b.fromQty);
            return {
              customer_price_id: id,
              from_qty: b.fromQty,
              price_each: b.priceEach,
              approved_cost_each: approvedCosts
                ? (approvedCosts.get(b.fromQty) ?? null)
                : was?.priceEach === b.priceEach
                  ? was.approvedCostEach
                  : null,
            };
          });
          yield* insertRows(sql, "customer_price_bands", rows);
          yield* insertRows(sql, "customer_price_history", changes);
          if (approvedCosts) {
            yield* sql`
                  UPDATE customer_prices
                  SET prices_approved_at = now(), prices_approved_by = ${createdBy}
                  WHERE id = ${id}
                `;
          } else if (changes.length > 0) {
            yield* sql`
                  UPDATE customer_prices SET prices_approved_at = NULL, prices_approved_by = NULL
                  WHERE id = ${id}
                `;
          }
          return id;
        }).pipe(atomic(sql), Effect.flatMap(get));
      });

      const deliverToPricing = Effect.fn("CustomerPriceRepo.deliverToPricing")(function* (
        customerPriceId: number,
      ) {
        const row = yield* sql`
          SELECT cp.id AS "customerPriceId", cp.customer_code AS "customerCode",
                 p.part_no AS "partNo", s.item_no AS "specNo", v.version_no AS "versionNo",
                 da.number AS "deliveryAddressNumber", da.name AS "deliveryAddressName",
                 cp.currency_code AS "currencyCode",
                 cp.prices_approved_at AS "approvedAt", u.name AS "approvedBy",
                 ${sql.literal(PRICE_UNIT_PER)} AS "priceUnitPer",
                 coalesce((
                   SELECT json_agg(json_build_object(
                            'fromQty', b.from_qty, 'priceEach', b.price_each::float8,
                            'costEach', ${sql.literal(COST_AT("p.spec_version_id", "greatest(b.from_qty, 1)"))},
                            'approvedCostEach', b.approved_cost_each::float8)
                          ORDER BY b.from_qty)
                   FROM customer_price_bands b WHERE b.customer_price_id = cp.id
                 ), '[]'::json) AS bands
          FROM customer_prices cp
          JOIN parts p ON p.id = cp.part_id
          LEFT JOIN spec_versions v ON v.id = p.spec_version_id
          LEFT JOIN specs s ON s.id = v.spec_id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          LEFT JOIN auth_user u ON u.id = cp.prices_approved_by
          WHERE cp.id = ${customerPriceId}
        `.pipe(readPricings, oneOr(notFound("CustomerPrice", customerPriceId)));
        if (row.deliveryAddressNumber === null) {
          return yield* invalid("Only a deliver-to price list is priced against cost here");
        }
        // Costs are kept in Canadian dollars; a margin needs both sides in the list's currency.
        const currency = yield* accountCurrency(sql, row.currencyCode);
        const inCurrency = (cost: number | null) =>
          cost !== null && isForeign(currency) ? cost / currency.rate : cost;
        return DeliverToPricing.make({
          ...row,
          deliveryAddressNumber: row.deliveryAddressNumber,
          deliveryAddressName: row.deliveryAddressName ?? "",
          bands: row.bands.map((b) => ({
            ...b,
            costEach: inCurrency(b.costEach),
            approvedCostEach: inCurrency(b.approvedCostEach),
          })),
        });
      });

      const approveDeliverTo = Effect.fn("CustomerPriceRepo.approveDeliverTo")(function* (
        input: Sent["approveDeliverToPrices"],
      ) {
        const current = yield* deliverToPricing(input.customerPriceId);
        const list = yield* get(input.customerPriceId);
        const costs = yield* sql`
          SELECT q.from_qty AS "fromQty",
                 ${sql.literal(COST_AT("p.spec_version_id", "greatest(q.from_qty, 1)"))} AS "costEach"
          FROM unnest(${input.bands.map((b) => b.fromQty)}::int[]) AS q(from_qty)
          CROSS JOIN customer_prices cp JOIN parts p ON p.id = cp.part_id
          WHERE cp.id = ${input.customerPriceId}
        `.pipe(readCosts);
        yield* setBands(
          {
            customerCode: current.customerCode,
            partId: list.partId,
            customerPartNo: list.customerPartNo,
            deliveryAddressId: list.deliveryAddressId,
            bands: input.bands,
            reason: input.reason ?? "Deliver-to prices approved",
          },
          new Map(costs.map((c) => [c.fromQty, c.costEach])),
        );
        return yield* deliverToPricing(input.customerPriceId);
      });

      const history = Effect.fn("CustomerPriceRepo.history")(
        (query: Sent["listCustomerPriceHistory"]) => {
          const page = pageOf(query);
          const where = given(
            query.customerPriceId !== undefined &&
              sql`h.customer_price_id = ${query.customerPriceId}`,
            query.customerCode !== undefined && sql`cp.customer_code = ${query.customerCode}`,
            query.partId !== undefined && sql`cp.part_id = ${query.partId}`,
            found(query.search),
          );
          return sql`
          SELECT h.id, h.customer_price_id AS "customerPriceId", cp.customer_code AS "customerCode",
                 c.name AS "customerName",
                 p.part_no AS "partNo", cp.customer_part_no AS "customerPartNo",
                 da.number AS "deliveryAddressNumber", h.changed_at AS "changedAt", h.from_qty AS "fromQty",
                 cp.currency_code AS "currencyCode", h.old_price::float8 AS "oldPrice", h.new_price::float8 AS "newPrice",
                 ${sql.literal(PRICE_UNIT_PER)} AS "priceUnitPer", h.reason
          FROM customer_price_history h
          JOIN customer_prices cp ON cp.id = h.customer_price_id
          JOIN customers c ON c.code = cp.customer_code
          JOIN parts p ON p.id = cp.part_id
          LEFT JOIN delivery_addresses da ON da.id = cp.delivery_address_id
          WHERE ${sql.and(where)}
          ORDER BY h.changed_at DESC, h.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `.pipe(readChanges);
        },
      );

      return { deliverToPricing, approveDeliverTo, list, setBands, history };
    }),
  },
) {
  static readonly layer = Layer.effect(CustomerPriceRepo, CustomerPriceRepo.make);
}
