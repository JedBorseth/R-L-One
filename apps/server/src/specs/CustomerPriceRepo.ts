import {
  type ApproveDeliverToPricesInput,
  type CurrentUser,
  CustomerPrice,
  CustomerPriceChange,
  DeliverToPricing,
  NotFound,
  type UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern, containsSized } from "../customers/sqlHelpers.ts";
import { decodeRows, pageOf, toColumns } from "../estimating/sqlSupport.ts";
import { accountCurrency, isForeign } from "../sales/currency.ts";
import { actorId } from "../shared/Actor.ts";
import { References } from "../shared/index.ts";
import { beforeIncreaseSql } from "../shared/PriceToCome.ts";

export interface CustomerPriceQuery {
  readonly customerCode?: string;
  readonly partId?: number;
  readonly deliveryAddressId?: number;
  readonly includeInactive?: boolean;
  readonly search?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface CustomerPriceHistoryQuery {
  readonly customerPriceId?: number;
  readonly customerCode?: string;
  readonly partId?: number;
  readonly search?: string;
  readonly limit?: number;
  readonly offset?: number;
}

export interface SetCustomerPriceBands {
  readonly customerCode: string;
  readonly partId: number;
  readonly customerPartNo?: string;
  readonly deliveryAddressId?: number | null;
  readonly description?: string;
  readonly currencyCode?: string;
  readonly live?: boolean;
  readonly bands: ReadonlyArray<{ readonly fromQty: number; readonly priceEach: number }>;
  readonly reason: string;
}

const Band = Schema.Struct({
  fromQty: Schema.Int,
  priceEach: Schema.Number,
  approvedCostEach: Schema.NullOr(Schema.Number),
});

const PricingRow = Schema.Struct({
  customerPriceId: Schema.Int,
  customerCode: Schema.String,
  partNo: Schema.String,
  specNo: Schema.NullOr(Schema.String),
  versionNo: Schema.NullOr(Schema.Int),
  deliveryAddressNumber: Schema.NullOr(Schema.Int),
  deliveryAddressName: Schema.NullOr(Schema.String),
  currencyCode: Schema.String,
  approvedAt: Schema.NullOr(Schema.Date),
  approvedBy: Schema.NullOr(Schema.String),
  priceUnitPer: Schema.Number,
  bands: Schema.Unknown,
});

/**
 * Cost per piece of spec version `v` at quantity `q`: the costed break it falls in (the
 * largest at or below it), else the smallest, from the costs the costing engine wrote
 * (`costSpec`). Null with no costed break.
 */
const COST_AT = (v: string, q: string) => `
  (SELECT (sb.total_cost_per_1000 / 1000)::float8 FROM spec_qty_breaks sb
   WHERE sb.spec_version_id = ${v} AND sb.total_cost_per_1000 IS NOT NULL
   ORDER BY (sb.quantity <= ${q}) DESC,
            CASE WHEN sb.quantity <= ${q} THEN -sb.quantity ELSE sb.quantity END
   LIMIT 1)`;

/** The `perValue` of the unit a price list's part (`p`) is priced in: its item's, else its own. */
const PRICE_UNIT_PER = `coalesce((SELECT (u.attributes->>'perValue')::float8 FROM reference_codes u
                         WHERE u.kind = 'unit'
                           AND u.code = coalesce((SELECT uv.price_unit_code FROM spec_versions uv
                                                  WHERE uv.id = p.spec_version_id), p.unit_code)), 1)`;

/**
 * Per-customer price lists for a part (repeat orders take their price from here), with a
 * history row for every band that is added, changed or removed. A list with a delivery
 * address is that address's deliver-to price (go-live questionnaire S6, 2026-12-14).
 */
export class CustomerPriceRepo extends Context.Service<
  CustomerPriceRepo,
  {
    readonly list: (query: CustomerPriceQuery) => Effect.Effect<ReadonlyArray<CustomerPrice>>;
    readonly setBands: (
      input: SetCustomerPriceBands,
    ) => Effect.Effect<CustomerPrice, NotFound | UnknownReference | ValidationFailed, CurrentUser>;
    readonly history: (
      query: CustomerPriceHistoryQuery,
    ) => Effect.Effect<ReadonlyArray<CustomerPriceChange>>;
    readonly deliverToPricing: (
      customerPriceId: number,
    ) => Effect.Effect<DeliverToPricing, NotFound | ValidationFailed>;
    readonly approveDeliverTo: (
      input: ApproveDeliverToPricesInput,
    ) => Effect.Effect<
      DeliverToPricing,
      NotFound | UnknownReference | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/specs/CustomerPriceRepo") {
  static readonly layer = Layer.effect(
    CustomerPriceRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const references = yield* References;

      const decodePrices = decodeRows(CustomerPrice);
      const decodeChanges = decodeRows(CustomerPriceChange);
      const decodeBands = decodeRows(Band);
      const decodeIds = decodeRows(Schema.Struct({ id: Schema.Int }));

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

      /** Whether a list (`cp`, its part `p`, its customer `c`) is what was typed. */
      const found = (search: string | undefined) => {
        const text = search?.trim() ?? "";
        if (text === "") return sql`true`;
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

      const list = Effect.fn("CustomerPriceRepo.list")(function* (query: CustomerPriceQuery) {
        const page = pageOf(query);
        const where = sql.and([
          query.customerCode === undefined
            ? sql`true`
            : sql`cp.customer_code = ${query.customerCode}`,
          query.partId === undefined ? sql`true` : sql`cp.part_id = ${query.partId}`,
          query.deliveryAddressId === undefined
            ? sql`true`
            : sql`cp.delivery_address_id = ${query.deliveryAddressId}`,
          query.includeInactive ? sql`true` : sql`cp.live`,
          found(query.search),
        ]);
        return yield* decodePrices(sql`
          ${priceSelect} WHERE ${where}
          ORDER BY cp.customer_code, p.part_no, cp.customer_part_no,
                   da.number NULLS FIRST, cp.id
          LIMIT ${page.limit} OFFSET ${page.offset}
        `);
      });

      const setBands = Effect.fn("CustomerPriceRepo.setBands")(function* (
        input: SetCustomerPriceBands,
        /** Approving deliver-to prices: the cost per piece each band is set against. */
        approvedCosts?: ReadonlyMap<number, number | null>,
      ) {
        const bands = [...input.bands].sort((a, b) => a.fromQty - b.fromQty);
        if (new Set(bands.map((b) => b.fromQty)).size !== bands.length) {
          return yield* new ValidationFailed({ message: "Price band quantities must be unique" });
        }
        const id = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              const customer =
                yield* sql`SELECT 1 FROM customers WHERE code = ${input.customerCode}`.pipe(
                  Effect.orDie,
                );
              if (customer.length === 0) {
                return yield* new NotFound({ entity: "Customer", key: input.customerCode });
              }
              const part = yield* sql`SELECT 1 FROM parts WHERE id = ${input.partId}`.pipe(
                Effect.orDie,
              );
              if (part.length === 0) {
                return yield* new NotFound({ entity: "Part", key: String(input.partId) });
              }
              yield* references.check("currencyCode", "currency", input.currencyCode);
              const deliveryAddressId = input.deliveryAddressId ?? null;
              if (deliveryAddressId !== null) {
                const address = yield* sql<{ customerCode: string }>`
                  SELECT customer_code AS "customerCode" FROM delivery_addresses
                  WHERE id = ${deliveryAddressId}
                `.pipe(Effect.orDie);
                if (address.length === 0) {
                  return yield* new NotFound({
                    entity: "DeliveryAddress",
                    key: String(deliveryAddressId),
                  });
                }
                if (address[0]!.customerCode !== input.customerCode) {
                  return yield* new ValidationFailed({
                    message: `Delivery address ${deliveryAddressId} is not an address of ${input.customerCode}`,
                  });
                }
              }

              const customerPartNo = input.customerPartNo ?? "";
              const patch = {
                ...toColumns(input, {
                  description: "description",
                  currencyCode: "currency_code",
                  live: "live",
                }),
                // Set by staff, so agreed: no longer only what the first order paid.
                started_by_order: false,
              };
              const [existing] = yield* decodeIds(sql`
                SELECT id FROM customer_prices
                WHERE customer_code = ${input.customerCode} AND part_id = ${input.partId}
                  AND customer_part_no = ${customerPartNo}
                  AND delivery_address_id IS NOT DISTINCT FROM ${deliveryAddressId}::int
                FOR UPDATE
              `);
              let id: number;
              if (existing) {
                id = existing.id;
                yield* sql`UPDATE customer_prices SET ${sql.update(patch)} WHERE id = ${id}`.pipe(
                  Effect.orDie,
                );
              } else {
                const [row] = yield* decodeIds(sql`
                  INSERT INTO customer_prices ${sql.insert({
                    customer_code: input.customerCode,
                    part_id: input.partId,
                    customer_part_no: customerPartNo,
                    delivery_address_id: deliveryAddressId,
                    ...patch,
                  })}
                  RETURNING id
                `);
                id = row!.id;
              }

              const old = yield* decodeBands(sql`
                SELECT from_qty AS "fromQty", price_each::float8 AS "priceEach",
                       approved_cost_each::float8 AS "approvedCostEach"
                FROM customer_price_bands WHERE customer_price_id = ${id}
              `);
              const oldCosts = new Map(old.map((b) => [b.fromQty, b.approvedCostEach]));
              const oldPrices = new Map(old.map((b) => [b.fromQty, b.priceEach]));
              const newPrices = new Map(bands.map((b) => [b.fromQty, b.priceEach]));
              const quantities = [...new Set([...oldPrices.keys(), ...newPrices.keys()])].sort(
                (a, b) => a - b,
              );
              const createdBy = yield* actorId;
              const changes: Array<Record<string, unknown>> = [];
              for (const fromQty of quantities) {
                const oldPrice = oldPrices.get(fromQty) ?? null;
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

              yield* sql`DELETE FROM customer_price_bands WHERE customer_price_id = ${id}`.pipe(
                Effect.orDie,
              );
              // A band keeps the cost it was approved against until its price changes.
              const rows: Array<Record<string, unknown>> = bands.map((b) => ({
                customer_price_id: id,
                from_qty: b.fromQty,
                price_each: b.priceEach,
                approved_cost_each: approvedCosts
                  ? (approvedCosts.get(b.fromQty) ?? null)
                  : oldPrices.get(b.fromQty) === b.priceEach
                    ? (oldCosts.get(b.fromQty) ?? null)
                    : null,
              }));
              if (Arr.isReadonlyArrayNonEmpty(rows)) {
                yield* sql`INSERT INTO customer_price_bands ${sql.insert(rows)}`.pipe(Effect.orDie);
              }
              if (Arr.isReadonlyArrayNonEmpty(changes)) {
                yield* sql`INSERT INTO customer_price_history ${sql.insert(changes)}`.pipe(
                  Effect.orDie,
                );
              }
              if (approvedCosts) {
                yield* sql`
                  UPDATE customer_prices
                  SET prices_approved_at = now(), prices_approved_by = ${createdBy}
                  WHERE id = ${id}
                `.pipe(Effect.orDie);
              } else if (changes.length > 0) {
                yield* sql`
                  UPDATE customer_prices SET prices_approved_at = NULL, prices_approved_by = NULL
                  WHERE id = ${id}
                `.pipe(Effect.orDie);
              }
              return id;
            }),
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
        const [price] = yield* decodePrices(sql`${priceSelect} WHERE cp.id = ${id}`);
        return price!;
      });

      const decodePricing = decodeRows(PricingRow);
      const decodePricingBands = Schema.decodeUnknownEffect(
        Schema.Array(
          Schema.Struct({
            fromQty: Schema.Int,
            priceEach: Schema.Number,
            costEach: Schema.NullOr(Schema.Number),
            approvedCostEach: Schema.NullOr(Schema.Number),
          }),
        ),
      );

      const deliverToPricing = Effect.fn("CustomerPriceRepo.deliverToPricing")(function* (
        customerPriceId: number,
      ) {
        const [row] = yield* decodePricing(sql`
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
        `);
        if (!row) {
          return yield* new NotFound({ entity: "CustomerPrice", key: String(customerPriceId) });
        }
        if (row.deliveryAddressNumber === null) {
          return yield* new ValidationFailed({
            message: "Only a deliver-to price list is priced against cost here",
          });
        }
        const bands = yield* decodePricingBands(row.bands).pipe(Effect.orDie);
        // Costs are kept in Canadian dollars; a margin needs both sides in the list's currency.
        const currency = yield* accountCurrency(sql, row.currencyCode);
        const inCurrency = (cost: number | null) =>
          cost !== null && isForeign(currency) ? cost / currency.rate : cost;
        return DeliverToPricing.make({
          customerPriceId: row.customerPriceId,
          customerCode: row.customerCode as DeliverToPricing["customerCode"],
          partNo: row.partNo,
          specNo: row.specNo as DeliverToPricing["specNo"],
          versionNo: row.versionNo,
          deliveryAddressNumber: row.deliveryAddressNumber,
          deliveryAddressName: row.deliveryAddressName ?? "",
          currencyCode: row.currencyCode,
          approvedAt: row.approvedAt,
          approvedBy: row.approvedBy,
          priceUnitPer: row.priceUnitPer,
          bands: bands.map((b) => ({
            ...b,
            costEach: inCurrency(b.costEach),
            approvedCostEach: inCurrency(b.approvedCostEach),
          })) as DeliverToPricing["bands"],
        });
      });

      const approveDeliverTo = Effect.fn("CustomerPriceRepo.approveDeliverTo")(function* (
        input: ApproveDeliverToPricesInput,
      ) {
        const current = yield* deliverToPricing(input.customerPriceId);
        const [list] = yield* decodePrices(
          sql`${priceSelect} WHERE cp.id = ${input.customerPriceId}`,
        );
        const costs = yield* decodeRows(
          Schema.Struct({ fromQty: Schema.Int, costEach: Schema.NullOr(Schema.Number) }),
        )(sql`
          SELECT q.from_qty AS "fromQty",
                 ${sql.literal(COST_AT("p.spec_version_id", "greatest(q.from_qty, 1)"))} AS "costEach"
          FROM unnest(${input.bands.map((b) => b.fromQty)}::int[]) AS q(from_qty)
          CROSS JOIN customer_prices cp JOIN parts p ON p.id = cp.part_id
          WHERE cp.id = ${input.customerPriceId}
        `);
        yield* setBands(
          {
            customerCode: current.customerCode,
            partId: list!.partId,
            customerPartNo: list!.customerPartNo,
            deliveryAddressId: list!.deliveryAddressId,
            bands: input.bands,
            reason: input.reason ?? "Deliver-to prices approved",
          },
          new Map(costs.map((c) => [c.fromQty, c.costEach])),
        );
        return yield* deliverToPricing(input.customerPriceId);
      });

      const history = Effect.fn("CustomerPriceRepo.history")(function* (
        query: CustomerPriceHistoryQuery,
      ) {
        const page = pageOf(query);
        const where = sql.and([
          query.customerPriceId === undefined
            ? sql`true`
            : sql`h.customer_price_id = ${query.customerPriceId}`,
          query.customerCode === undefined
            ? sql`true`
            : sql`cp.customer_code = ${query.customerCode}`,
          query.partId === undefined ? sql`true` : sql`cp.part_id = ${query.partId}`,
          found(query.search),
        ]);
        return yield* decodeChanges(sql`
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
          WHERE ${where}
          ORDER BY h.changed_at DESC, h.id DESC
          LIMIT ${page.limit} OFFSET ${page.offset}
        `);
      });

      return CustomerPriceRepo.of({
        deliverToPricing,
        approveDeliverTo,
        list,
        setBands,
        history,
      });
    }),
  );
}
