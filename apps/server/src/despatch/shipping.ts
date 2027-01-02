import {
  CarrierDefaults,
  type CreateDespatchPayload,
  DeliveryTerms,
  isWholeEnough,
  OverShipment,
  partBoxText,
  ShippingRules,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { DROP_SHIP_PO } from "../shared/freeStock.ts";
import { LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { rowsAs, rowsOf } from "../shared/rows.ts";
import { oneOr } from "../shared/sqlParts.ts";
import { cents } from "./palletGroups.ts";

/** What shipping goods, drafting a shipment and taking goods back read and check alike. */

/** What a customer and a delivery address both say of how goods ship. */
const SHIPPING_COLUMNS = `
  carrier_name AS "carrierName", freight_bill_to AS "freightBillTo",
  freight_class AS "freightClass", notify_before_shipping AS "notifyBeforeShipping",
  invoice_before_shipping AS "invoiceBeforeShipping", driver_note AS "driverNote"`;
const shippingFields = {
  taxCode: Schema.NullOr(Schema.String),
  ...CarrierDefaults.fields,
  ...ShippingRules.fields,
};
const readCustomers = rowsOf({
  code: Schema.String,
  creditStatus: Schema.String,
  currencyCode: Schema.String,
  ...DeliveryTerms.fields,
  ...shippingFields,
});
const readAddresses = rowsOf({
  customerCode: Schema.String,
  name: Schema.String,
  alwaysBlind: Schema.Boolean,
  ...shippingFields,
});

/** Delivery address `da` as a `DespatchAddress`; null for none. */
export const SHIP_TO_JSON = `
  CASE WHEN da.id IS NOT NULL
       THEN json_build_object('id', da.id, 'number', da.number, 'name', da.name,
                              'addressLines', da.address_lines, 'city', da.city,
                              'region', da.region, 'postcode', da.postcode,
                              'country', da.country, 'phone', da.phone,
                              'contactName', da.contact_name) END`;
/** Account `c`'s own address, as a `PrintedAddress`. */
export const ACCOUNT_ADDRESS_JSON = `
  json_build_object('name', c.name, 'lines', c.address_lines, 'city', c.city, 'region', c.region,
                    'postcode', c.postcode, 'country', c.country, 'phone', c.phone)`;

const OrderLineRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  customerCode: Schema.String,
  orderCustomerPo: Schema.String,
  /** The line's own PO, else its order's. */
  customerPo: Schema.String,
  orderType: Schema.String,
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  costPrice: Schema.Number,
  /** What each pallet costs the customer; null for no pallet charge. */
  palletPrice: Schema.NullOr(Schema.Number),
  status: Schema.String,
  worksOrderNo: Schema.NullOr(Schema.Int),
  deliveryAddressId: Schema.NullOr(Schema.Int),
  /** The address is the line's own, not its order's. */
  ownShipTo: Schema.Boolean,
  /** Exact Qty?: no over/under allowance. */
  exactQty: Schema.Boolean,
  /** The order's currency and rate: the line's price is in it. */
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** The PO whose supplier delivers it straight to the customer. */
  dropShipPoNo: Schema.NullOr(Schema.Int),
});
export type OrderLineRow = typeof OrderLineRow.Type;
const readOrderLines = rowsAs(OrderLineRow);
const readSettings = rowsOf({ value: Schema.Unknown });

/** An order line as refusals name it. */
export const lineName = (line: { readonly orderNo: number; readonly lineNo: number }) =>
  `Order line ${line.orderNo}/${line.lineNo}`;

export const shippingCustomer = (sql: SqlClient.SqlClient, code: string) =>
  sql`
    SELECT code, credit_status AS "creditStatus", tax_code AS "taxCode",
           currency_code AS "currencyCode", delivery_method AS "deliveryMethod",
           delivery_window AS "deliveryWindow", freight_terms AS "freightTerms",
           call_ahead AS "callAhead", call_ahead_note AS "callAheadNote",
           ${sql.literal(SHIPPING_COLUMNS)}
    FROM customers WHERE code = ${code}
  `.pipe(readCustomers, oneOr(notFound("Customer", code)));

export const accountOnStop = (code: string) =>
  invalidState("Customer", code, "The account is on stop: nothing can be shipped to it");

/** The order lines asked for, locked, in the order of their ids. */
export const lockOrderLines = Effect.fn("lockOrderLines")(function* (
  sql: SqlClient.SqlClient,
  ids: ReadonlyArray<number>,
) {
  if (new Set(ids).size !== ids.length) {
    return yield* invalid("An order line is listed more than once");
  }
  return yield* sql`
    SELECT sol.id, sol.order_no AS "orderNo", sol.line_no AS "lineNo",
           so.customer_code AS "customerCode", so.customer_po AS "orderCustomerPo",
           coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
           sol.order_type AS "orderType", sol.part_id AS "partId", p.part_no AS "partNo",
           coalesce(nullif(sol.description, ''), p.description) AS description,
           sol.quantity::float8 AS quantity, sol.despatched_qty::float8 AS "despatchedQty",
           sol.price::float8 AS price, sol.price_unit_code AS "priceUnitCode",
           sol.cost_price::float8 AS "costPrice", sol.pallet_price::float8 AS "palletPrice",
           sol.status, wo.wo_no AS "worksOrderNo",
           ${sql.literal(LINE_SHIP_TO())} AS "deliveryAddressId",
           sol.own_ship_to AS "ownShipTo", sol.exact_qty AS "exactQty",
           so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
           (${sql.literal(DROP_SHIP_PO("sol.id"))}) AS "dropShipPoNo"
    FROM sales_order_lines sol
    JOIN sales_orders so ON so.order_no = sol.order_no
    JOIN parts p ON p.id = sol.part_id
    LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id
    WHERE sol.id IN ${sql.in(ids)}
    ORDER BY sol.id
    FOR UPDATE OF sol
  `.pipe(readOrderLines);
});

/**
 * Where the lines go: the address named, else the one they all deliver to (null for the account's
 * own). `mixed` refuses two lines that go to different ones, unless their orders are `moving` to
 * the address named, whatever they delivered to before.
 */
export const destinationOf = Effect.fn("destinationOf")(function* (
  input: Pick<CreateDespatchPayload, "deliveryAddressId" | "moveOrdersToAddress">,
  lines: ReadonlyArray<OrderLineRow>,
  mixed: (a: OrderLineRow, b: OrderLineRow) => string,
) {
  const named = input.deliveryAddressId;
  const moving = input.moveOrdersToAddress === true;
  if (moving && named === undefined) {
    return yield* invalid("Name the delivery address to move the orders to");
  }
  const [first] = lines;
  const other = lines.find((l) => l.deliveryAddressId !== first!.deliveryAddressId);
  if (other && !moving) return yield* invalid(mixed(first!, other));
  const usual = first?.deliveryAddressId ?? null;
  if (!moving && named !== undefined && usual !== null && named !== usual) {
    return yield* invalid(`The order lines go to delivery address ${usual}, not ${named}`);
  }
  return { moving, deliveryAddressId: named ?? usual };
});

/** Delivery address `id`, which must be the customer's; null for none. */
export const shipToAddress = Effect.fn("shipToAddress")(function* (
  sql: SqlClient.SqlClient,
  id: number | null,
  customerCode: string,
) {
  if (id === null) return null;
  const [address] = yield* sql`
    SELECT customer_code AS "customerCode", ship_to_tax_code(customer_code, id) AS "taxCode", name,
           always_blind AS "alwaysBlind", ${sql.literal(SHIPPING_COLUMNS)}
    FROM delivery_addresses WHERE id = ${id}
  `.pipe(readAddresses);
  if (address?.customerCode !== customerCode) {
    return yield* invalid(`Delivery address ${id} is not an address of ${customerCode}`);
  }
  return address;
});

/** The over/under % from the quoting settings (10 unless changed). */
export const overUnderPct = (sql: SqlClient.SqlClient) =>
  sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
    readSettings,
    Effect.map(([row]) => quotingSettings(row?.value ?? {}).overUnderPct),
  );

/**
 * What may still ship against a line, never below 0: its quantity plus the over/under allowance
 * (go-live questionnaire D4: "up to the over/under %"), rounded down (to a whole box when whole
 * boxes were ordered), less what has shipped.
 */
export const maxQuantityFor = (quantity: number, despatchedQty: number, pct: number) => {
  const step = cents(quantity) % 100 === 0 ? 100 : 1;
  const limit = (cents(quantity) * (100 + Math.max(0, pct))) / 100;
  return Math.max(0, Math.floor(limit / step + 1e-6) * step - cents(despatchedQty)) / 100;
};

/**
 * The line, refused when it isn't the customer's to ship, or not that many of it. Usually someone
 * else has just shipped it, so it goes by its order number, as staff know it; only a line that
 * isn't there at all is named by the id that was sent.
 */
export const checkLine = Effect.fn("checkLine")(function* (
  line: OrderLineRow | undefined,
  request: { readonly salesOrderLineId: number; readonly quantity: number },
  customerCode: string,
  pct: number,
) {
  if (!line || line.customerCode !== customerCode) {
    return yield* invalid(
      `Order line ${request.salesOrderLineId} is not an open order line of ${customerCode}`,
    );
  }
  if (line.status === "complete")
    return yield* invalid(`${lineName(line)} has already been shipped`);
  if (line.status !== "open") {
    return yield* invalid(`${lineName(line)} is ${line.status}: it can't be shipped`);
  }
  const { orderNo, lineNo, quantity, despatchedQty } = line;
  const left = (cents(quantity) - cents(despatchedQty)) / 100;
  if (!isWholeEnough(request.quantity, left)) {
    return yield* invalid(partBoxText(`${orderNo}/${lineNo}`, request.quantity));
  }
  const overUnderPct = line.exactQty ? 0 : pct;
  const allowed = maxQuantityFor(quantity, despatchedQty, overUnderPct);
  if (cents(request.quantity) > cents(allowed)) {
    return yield* new OverShipment({
      orderNo,
      lineNo,
      requested: request.quantity,
      allowed,
      orderedQty: quantity,
      overUnderPct,
    });
  }
  return line;
});

/** Why a line on no back-to-back PO delivered to the customer can't ship direct. */
export const notDropShip = (line: OrderLineRow) =>
  invalid(
    `${lineName(line)} is not on a back-to-back PO delivered to the customer, so the supplier can't ship it direct`,
  );

/** Completes each of the open orders with no line left open. */
export const completeOrders = (sql: SqlClient.SqlClient, orderNos: ReadonlyArray<number>) =>
  sql`
    UPDATE sales_orders so SET status = 'complete', updated_at = now()
    WHERE so.order_no IN ${sql.in([...new Set(orderNos)])} AND so.status = 'open'
      AND NOT EXISTS (SELECT 1 FROM sales_order_lines sol
                      WHERE sol.order_no = so.order_no AND sol.status = 'open')
  `.pipe(Effect.orDie);

/** Opens again each of the complete orders with a line open again. */
export const reopenOrders = (sql: SqlClient.SqlClient, orderNos: ReadonlyArray<number>) =>
  sql`
    UPDATE sales_orders so SET status = 'open', updated_at = now()
    WHERE so.order_no IN ${sql.in([...new Set(orderNos)])} AND so.status = 'complete'
      AND EXISTS (SELECT 1 FROM sales_order_lines sol
                  WHERE sol.order_no = so.order_no AND sol.status = 'open')
  `.pipe(Effect.orDie);

type GivenOnly<T> = { [K in keyof T as undefined extends T[K] ? never : K]: T[K] } & {
  [K in keyof T as undefined extends T[K] ? K : never]?: Exclude<T[K], undefined>;
};
/** `fields` without those that are undefined: a setting nobody gave stays as it is. */
export const withoutUndefined = <T extends object>(fields: T) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as GivenOnly<T>;
