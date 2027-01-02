import type { AmendPriceOption, SalesOrderChargeInput } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import type { LinePricing } from "./OrderPricing.ts";

/*
 * The columns an order line's price is saved in, and its history: the same wherever a line is
 * entered, amended, re-priced or put on another item.
 */

/** What a line `l` of part `p` is priced from. */
export const PRICED_COLUMNS = `
  l.id, l.part_id AS "partId", p.spec_version_id AS "specVersionId",
  l.quantity::float8 AS quantity, l.due_on::text AS "dueOn", l.price::float8 AS price,
  l.price_unit_code AS "priceUnitCode", l.cost_price::float8 AS "costPrice"`;
export const pricedFields = {
  id: Schema.Int,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  dueOn: Schema.String,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  costPrice: Schema.Number,
};
export type PricedLine = Schema.Struct<typeof pricedFields>["Type"];

/** The currency of order `so`, with the rate it was entered at. */
export const ORDER_CURRENCY = `
  so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate"`;
export const currencyFields = {
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
};

/** A line's price and where it came from. */
export const priceColumns = (pricing: Omit<LinePricing, "toCome" | "row">) => ({
  price: pricing.price,
  price_source: pricing.source,
  price_increase_id: pricing.increaseId,
  pre_increase_price: pricing.beforePrice,
});

/** A line at a new price is no longer rolled back. */
export const NOT_ROLLED_BACK = {
  rolled_back_increase_id: null,
  rolled_back_from: null,
  rolled_back_at: null,
  rolled_back_by: null,
  rollback_reason: "",
};

/** The minimum order value a line is below and who accepted that (`OrderPricing.checkMinimum`). */
export const minimumColumns = (
  below: { readonly minOrderValue: number; readonly acceptedBy: string } | null,
) => ({
  below_min_order_value: below?.minOrderValue ?? null,
  below_min_accepted_by: below?.acceptedBy ?? null,
});

/** Puts a charge on an order. */
export const insertCharge = (
  sql: SqlClient.SqlClient,
  orderNo: number,
  charge: SalesOrderChargeInput,
) =>
  sql`
    INSERT INTO sales_order_charges ${sql.insert({
      order_no: orderNo,
      description: charge.description,
      value: charge.value,
      charge_type: charge.chargeType ?? null,
      recurring: charge.recurring ?? false,
    })}
  `.pipe(Effect.orDie);

/** Notes that an order changed. */
export const touchOrder = (sql: SqlClient.SqlClient, orderNo: number) =>
  sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${orderNo}`.pipe(Effect.orDie);

/** Keeps a change of a line in its history, from what it was; what `to` leaves out stayed. */
export const recordAmendment = Effect.fn("recordAmendment")(function* (
  sql: SqlClient.SqlClient,
  was: PricedLine,
  to: {
    readonly quantity?: number;
    readonly dueOn?: string;
    readonly price?: number;
    readonly priceOption: AmendPriceOption;
    readonly costPrice?: number;
    readonly woNo?: number | null;
    readonly jobQuantity?: { readonly from: number; readonly to: number } | null;
    readonly jobDue?: { readonly from: string; readonly to: string } | null;
    readonly note: string;
  },
) {
  const [kept] = yield* sql<{ id: number }>`
    INSERT INTO sales_order_line_amendments ${sql.insert({
      sales_order_line_id: was.id,
      amended_by: yield* actorId,
      old_quantity: was.quantity,
      new_quantity: to.quantity ?? was.quantity,
      old_due_on: was.dueOn,
      new_due_on: to.dueOn ?? was.dueOn,
      old_price: was.price,
      new_price: to.price ?? was.price,
      price_option: to.priceOption,
      old_cost_price: was.costPrice,
      new_cost_price: to.costPrice ?? was.costPrice,
      wo_no: to.woNo ?? null,
      job_quantity_from: to.jobQuantity?.from ?? null,
      job_quantity_to: to.jobQuantity?.to ?? null,
      job_due_from: to.jobDue?.from ?? null,
      job_due_to: to.jobDue?.to ?? null,
      note: to.note,
    })}
    RETURNING id
  `.pipe(Effect.orDie);
  return kept!.id;
});
