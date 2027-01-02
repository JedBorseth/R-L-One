import {
  type AddOrderLineInput,
  type BelowMinimumOrderValue,
  type BoardOnOrder,
  businessDate,
  type CancelLineBoardPo,
  type CancelLineBoughtInPo,
  type CancelLineMadeStock,
  type CancelSalesOrderInput,
  type ChangeOrderCustomerInput,
  type ChangeOrderLineItemInput,
  type CreateOrderFromSpecInput,
  type CurrentUser,
  type DecideOrderLinePriceChangeInput,
  dateText,
  type EnterSalesOrderInput,
  Forbidden,
  InvalidState,
  IsoDate,
  type ItemChangePrice,
  ItemNo,
  itemNumber,
  type ListOrderLinesInput,
  type ListOrdersWithPoInput,
  type ListOutdatedOrderLinesInput,
  type ListSalesOrdersInput,
  NotFound,
  OrderLineItemChanged,
  OrderLineItemChangePreview,
  OrderLinePriceChange,
  OrderLinePriceCut,
  OrderPrepayment,
  OrderWithPo,
  OutdatedOrderLine,
  type PageSalesOrdersInput,
  type PreviewOrderLineItemChangeInput,
  type RecordOrderPaymentPayload,
  type RollBackOrderLinePricesInput,
  roundLinePrice,
  SalesOrder,
  SalesOrderCharge,
  SalesOrderLine,
  SalesOrderLineAmendment,
  SalesOrderLineCreated,
  SalesOrderSummary,
  type SalesOrderType,
  type SetOrderChargesInput,
  type salesOrderSorts,
  type UnknownReference,
  type UpdateOrderLineInput,
  type UpdateSalesOrderInput,
  ValidationFailed,
} from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { containsPattern, customerMatches } from "../customers/sqlHelpers.ts";
import { bindCreditOverrides, claimCreditOverride } from "../finance/CreditOverrides.ts";
import { JobFactory } from "../production/JobFactory.ts";
import { noteJobChange, REPRINT, voidJobSheet } from "../production/jobChanges.ts";
import { KitJobs } from "../production/KitJobs.ts";
import { settleMadeStock } from "../production/madeStock.ts";
import { requireNoTimer } from "../production/runningTimers.ts";
import { unbilledToolingOf } from "../quoting/paidTooling.ts";
import { actorId } from "../shared/Actor.ts";
import { BILLED_AHEAD_LEFT } from "../shared/BilledAhead.ts";
import { CONTACT_NAME } from "../shared/contactName.ts";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import { HOUSE_SPEC, isHouseAccount } from "../shared/houseAccount.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { OUTSTANDING_VALUE } from "../shared/LineValue.ts";
import { ADDRESS_COUNTRY, LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { keysetPage, type ListPageOf, type SortKey, wordKeys } from "../shared/Paging.ts";
import { References } from "../shared/References.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { ORDER_STAGE } from "../summaries/orderStageSql.ts";
import { orderUndelivered } from "../transport/deliveryProblems.ts";
import { ACK_CHANGED } from "./ackChanged.ts";
import { closeLineJob } from "./closeLineJob.ts";
import {
  isForeign,
  orderCurrency,
  palletChargeIn,
  type SaleCurrency,
  saleCurrencyFor,
} from "./currency.ts";
import { DATE_MOVE_JSON } from "./dateMoves.ts";
import { nextDueOn } from "./deliveries.ts";
import { cancelBoughtInLines, linkedPurchaseLines } from "./linkedPurchases.ts";
import { OrderLineAmendments, repriceNote } from "./OrderLineAmendments.ts";
import { OrderPriceCuts } from "./OrderPriceCuts.ts";
import { type LinePricing, OrderPricing, type PriceOnFile } from "./OrderPricing.ts";
import { ORDER_QUOTES } from "./orderQuotes.ts";
import { orderTaken } from "./orderTaken.ts";
import { PART_PAID, PREPAYMENT_DUE, PREPAYMENT_JSON } from "./prepayment.ts";
import { asPieceUnit, typedLinePrice } from "./priceUnits.ts";

/**
 * Value of a sales order line `l`: the same `priced_value` rule the invoice uses, so a lot
 * price is a fixed sum on both (docs/departures.md, "Lot prices").
 */
const LINE_VALUE = `round(priced_value(l.quantity, l.price, l.price_unit_code), 2)`;

/** An open line `l` at a price somebody typed rather than one on file. */
const TYPED_PRICE = (l: string) => `(${l}.status = 'open' AND ${l}.price_source = 'manual')`;

/** When a line `l` is next due: an open line's next unshipped call-off, else its due date. */
const NEXT_DUE = `(CASE WHEN l.status = 'open' THEN ${nextDueOn("l")} ELSE l.due_on END)`;

/**
 * The trip an open line `l` with something left to ship is planned on (docs/transport.md,
 * "Planned order lines"); a line despatched in full has dropped off it.
 */
const PLANNED_TRIP = `(
  SELECT json_build_object('tripNo', tr.trip_no, 'tripDate', tr.trip_date::text,
                           'status', tr.status)
  FROM trip_order_lines tol JOIN trips tr ON tr.trip_no = tol.trip_no
  WHERE tol.sales_order_line_id = l.id AND tr.status <> 'done'
    AND l.status = 'open' AND l.quantity > l.despatched_qty)`;

/** A line's own ship-to (`LineShipTo`); null when it goes where its order goes. */
const OWN_SHIP_TO = `
  CASE WHEN l.own_ship_to THEN
    (SELECT json_build_object('deliveryAddressId', l.delivery_address_id, 'number', sa.number,
                              'name', coalesce(nullif(sa.short_name, ''), sa.name, ''))
     FROM (SELECT 1) one LEFT JOIN delivery_addresses sa ON sa.id = l.delivery_address_id) END`;

/** The country line `l` of order `so` ships to: its ship-to's, else the account's. */
const SHIP_TO_COUNTRY = `
  coalesce((SELECT ${ADDRESS_COUNTRY("sa")} FROM delivery_addresses sa WHERE sa.id = ${LINE_SHIP_TO("l")}),
           (SELECT ${ADDRESS_COUNTRY("sc")} FROM customers sc WHERE sc.code = so.customer_code))`;

const LINE_COLUMNS = `
  l.id, l.order_no AS "orderNo", l.line_no AS "lineNo", so.customer_code AS "customerCode",
  (SELECT cn.name FROM customers cn WHERE cn.code = so.customer_code) AS "customerName",
  l.part_id AS "partId", p.part_no AS "partNo", s.item_no AS "specNo",
  v.version_no AS "versionNo", l.description, coalesce(v.customer_ref, '') AS "customerRef",
  l.order_type AS "orderType",
  l.quantity::float8 AS quantity, so.currency_code AS "currencyCode",
  so.exchange_rate::float8 AS "exchangeRate", l.price::float8 AS price,
  l.price_unit_code AS "priceUnitCode", l.cost_price::float8 AS "costPrice",
  ${LINE_VALUE}::float8 AS "lineValue",
  (CASE WHEN l.status = 'open' THEN round(${OUTSTANDING_VALUE()}, 2) ELSE 0 END)::float8
    AS "outstandingValue", l.due_on::text AS "dueOn", l.plan_on::text AS "planOn",
  ${NEXT_DUE}::text AS "nextDueOn",
  so.order_date::text AS "orderDate", l.customer_po AS "customerPo",
  l.delivery_ref AS "deliveryRef", ${OWN_SHIP_TO} AS "shipTo",
  ${SHIP_TO_COUNTRY} AS "shipToCountry", l.despatched_qty::float8 AS "despatchedQty",
  (CASE WHEN EXISTS (SELECT 1 FROM invoice_lines ba0
                     WHERE ba0.sales_order_line_id = l.id AND ba0.bills_ahead)
        THEN greatest(${BILLED_AHEAD_LEFT("l.id")}, 0) ELSE 0 END)::float8 AS "billedAheadQty",
  (CASE WHEN l.status = 'open' THEN greatest(l.quantity - l.despatched_qty, 0) ELSE 0 END)::float8
    AS "outstandingQty",
  l.status, (SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = l.id)
    AS "worksOrderNo",
  ${PLANNED_TRIP} AS "plannedTrip",
  l.price_source AS "priceSource", l.price_increase_id AS "priceIncreaseId",
  (SELECT pi.name FROM price_increases pi WHERE pi.id = l.price_increase_id) AS "priceIncreaseName",
  l.pre_increase_price::float8 AS "preIncreasePrice",
  l.rolled_back_at AS "rolledBackAt",
  (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u WHERE u.id = l.rolled_back_by)
    AS "rolledBackBy",
  l.rollback_reason AS "rollbackReason",
  (SELECT pi.name FROM price_increases pi WHERE pi.id = l.rolled_back_increase_id)
    AS "rolledBackIncreaseName",
  l.rolled_back_from::float8 AS "rolledBackFrom",
  l.below_min_order_value::float8 AS "belowMinOrderValue",
  l.exact_qty AS "exactQty", l.disposable_pallets AS "disposablePallets",
  l.v_on_flats AS "vOnFlats", l.rush, ${DATE_MOVE_JSON("l")} AS "dateMove",
  (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u WHERE u.id = l.below_min_accepted_by)
    AS "belowMinAcceptedBy",
  l.pallet_price::float8 AS "palletPrice", nullif(v.pallet_qty, 0) AS "palletQty",
  l.created_at AS "createdAt", item_flag_ids(s.id) AS "flagIds"`;

/**
 * A line `l` (of spec `s`) that a converted quote placed: its order was raised by converting a
 * quote for the spec, or the quote was converted without an order and this is the spec's first
 * order line.
 */
const CONVERTED_QUOTE = `EXISTS (
  SELECT 1 FROM quotes q
  WHERE q.spec_id = s.id
    AND (q.sales_order_no = l.order_no
         OR (q.sales_order_no IS NULL
             AND l.id = (SELECT min(fl.id) FROM sales_order_lines fl
                         JOIN parts fp ON fp.id = fl.part_id
                         JOIN spec_versions fv ON fv.id = fp.spec_version_id
                         WHERE fv.spec_id = s.id))))`;

const LINE_FROM = `
  sales_order_lines l
  JOIN sales_orders so ON so.order_no = l.order_no
  JOIN parts p ON p.id = l.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN specs s ON s.id = v.spec_id`;

const decodeLines = Schema.decodeUnknownEffect(Schema.Array(SalesOrderLine));
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(SalesOrderSummary));
const decodeCharges = Schema.decodeUnknownEffect(Schema.Array(SalesOrderCharge));
const decodeOpenFlag = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ open: Schema.Boolean })),
);
const decodeOrder = Schema.decodeUnknownEffect(SalesOrder);
const decodeJsonLines = decodeJsonRows(SalesOrderLine);
const decodeJsonPrepayment = Schema.decodeUnknownEffect(
  Schema.NullOr(Schema.toCodecJson(OrderPrepayment)),
);
const decodeJsonCharges = decodeJsonRows(SalesOrderCharge);
const decodeJsonAmendments = decodeJsonRows(SalesOrderLineAmendment);
const decodeJsonPriceChanges = decodeJsonRows(OrderLinePriceChange);
const decodeJsonPriceCuts = decodeJsonRows(OrderLinePriceCut);

/**
 * The price per pallet of item version `v` on order `so`, as `palletChargeIn` works it out: the
 * standard US$ one, else the item's in the order's currency at its rate.
 */
const PALLET_PRICE_IN = (v: string, so: string) => `
  CASE WHEN ${so}.currency_code = 'USD' AND ${v}.pallet_price > 0
            AND (SELECT jsonb_typeof(qs.value -> 'usdPalletPrice') = 'number'
                 FROM quoting_settings qs WHERE qs.id = 1)
       THEN (SELECT round((qs.value ->> 'usdPalletPrice')::numeric, 2)
             FROM quoting_settings qs WHERE qs.id = 1)
       WHEN ${so}.currency_code <> 'CAD' AND ${so}.exchange_rate > 0
       THEN round(${v}.pallet_price / ${so}.exchange_rate, 2) ELSE ${v}.pallet_price END`;

/** An order's new item prices awaiting approval, for `sales_orders h`, oldest first. */
const PRICE_CHANGES = jsonRows(
  `SELECT pc.id, pc.sales_order_line_id AS "lineId", l.line_no AS "lineNo",
          pc.from_part_no AS "fromPartNo", tp.part_no AS "toPartNo",
          l.price_unit_code AS "priceUnitCode",
          pc.kind, pc.reason, pc.approval_why AS "approvalWhy",
          pc.old_price::float8 AS "oldPrice", pc.new_price::float8 AS "newPrice",
          l.pallet_price::float8 AS "oldPalletPrice",
          CASE WHEN pc.kind = 'cut' THEN l.pallet_price::float8
               ELSE (${PALLET_PRICE_IN("tv", "h")})::float8 END AS "newPalletPrice",
          pc.requested_at AS "requestedAt",
          (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u
           WHERE u.id = pc.requested_by) AS "requestedBy"
   FROM order_line_price_changes pc
   JOIN sales_order_lines l ON l.id = pc.sales_order_line_id
   JOIN parts tp ON tp.id = pc.to_part_id
   LEFT JOIN spec_versions tv ON tv.id = tp.spec_version_id
   WHERE l.order_no = h.order_no AND pc.status = 'pending'
     AND (pc.kind = 'item' OR l.status = 'open')`,
  "x.id",
);

/**
 * The last price cut decided on each of an order's lines, for `sales_orders h`: one refused, or
 * one whose price the line is still at.
 */
const PRICE_CUTS = jsonRows(
  `SELECT DISTINCT ON (l.id) pc.id, l.id AS "lineId", l.line_no AS "lineNo",
          pc.from_part_no AS "partNo", l.price_unit_code AS "priceUnitCode",
          pc.old_price::float8 AS "fromPrice", pc.new_price::float8 AS price, pc.reason,
          pc.status, pc.requested_at AS at,
          (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u
           WHERE u.id = pc.requested_by) AS by,
          (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u
           WHERE u.id = pc.decided_by) AS "decidedBy"
   FROM order_line_price_changes pc
   JOIN sales_order_lines l ON l.id = pc.sales_order_line_id
   WHERE l.order_no = h.order_no AND l.status <> 'cancelled' AND pc.kind = 'cut'
     AND (pc.status = 'rejected'
          OR (pc.status IN ('applied', 'approved') AND l.price = pc.new_price
              AND l.price_source = 'manual'))
   ORDER BY l.id, pc.id DESC`,
  'x."lineNo"',
);

/** An order's line amendments, for `sales_orders h`, newest first. */
const AMENDMENTS = jsonRows(
  `SELECT a.id, a.sales_order_line_id AS "lineId", l.line_no AS "lineNo",
          a.amended_at AS "amendedAt",
          said_by(coalesce(nullif(u.name, ''), u.email), a.via_ai) AS "amendedBy",
          a.old_quantity::float8 AS "oldQuantity", a.new_quantity::float8 AS "newQuantity",
          a.old_due_on::text AS "oldDueOn", a.new_due_on::text AS "newDueOn",
          a.old_price::float8 AS "oldPrice", a.new_price::float8 AS "newPrice",
          l.price_unit_code AS "priceUnitCode", a.price_option AS "priceOption",
          a.old_cost_price::float8 AS "oldCostPrice", a.new_cost_price::float8 AS "newCostPrice",
          a.wo_no AS "worksOrderNo",
          a.job_quantity_from::float8 AS "jobQuantityFrom",
          a.job_quantity_to::float8 AS "jobQuantityTo",
          a.job_due_from::text AS "jobDueFrom", a.job_due_to::text AS "jobDueTo", a.note,
          coalesce((SELECT json_agg(json_build_object(
                      'kind', c.kind, 'partNo', cp.part_no,
                      'description', coalesce(nullif(cp.description, ''), cpv.description, ''),
                      'worksOrderNo', c.wo_no, 'quantityFrom', c.quantity_from::float8,
                      'quantityTo', c.quantity_to::float8, 'dueFrom', c.due_from::text,
                      'dueTo', c.due_to::text) ORDER BY c.seq)
                    FROM sales_order_line_amendment_components c
                    JOIN parts cp ON cp.id = c.part_id
                    LEFT JOIN spec_versions cpv ON cpv.id = cp.spec_version_id
                    WHERE c.amendment_id = a.id), '[]'::json) AS "kitChanges"
   FROM sales_order_line_amendments a
   JOIN sales_order_lines l ON l.id = a.sales_order_line_id
   LEFT JOIN auth_user u ON u.id = a.amended_by
   WHERE l.order_no = h.order_no`,
  `x."amendedAt" DESC, x.id DESC`,
);
/** An order's invoices not issued yet, for `sales_orders h`, by its lines or their header. */
const PENDING_INVOICES = `
  coalesce((SELECT json_agg(i.invoice_no ORDER BY i.invoice_no) FROM invoices i
            WHERE i.status = 'pending' AND i.type <> 'credit_note'
              AND i.id IN (SELECT id FROM invoices WHERE sales_order_no = h.order_no
                           UNION
                           SELECT il.invoice_id FROM sales_order_lines sl
                           JOIN invoice_lines il ON il.sales_order_line_id = sl.id
                           WHERE sl.order_no = h.order_no)), '[]'::json)`;

const decodeOrdersWithPo = Schema.decodeUnknownEffect(Schema.Array(OrderWithPo));

/** An order's lines as `changeCustomer` checks and re-prices them. */
const decodeMovingLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      lineNo: Schema.Int,
      status: Schema.String,
      partId: Schema.Int,
      partNo: Schema.String,
      specVersionId: Schema.NullOr(Schema.Int),
      owner: Schema.NullOr(Schema.String),
      house: Schema.Boolean,
      quantity: Schema.Number,
      dueOn: Schema.String,
      price: Schema.Number,
      priceSource: Schema.NullOr(Schema.String),
      priceUnitCode: Schema.String,
      costPrice: Schema.Number,
      woNo: Schema.NullOr(Schema.Int),
      shipped: Schema.Boolean,
      drafted: Schema.Boolean,
    }),
  ),
);
const decodeRedatedLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      partId: Schema.Int,
      specVersionId: Schema.NullOr(Schema.Int),
      quantity: Schema.Number,
      dueOn: Schema.String,
      price: Schema.Number,
      priceUnitCode: Schema.String,
      costPrice: Schema.Number,
      deliveryAddressId: Schema.NullOr(Schema.Int),
      woNo: Schema.NullOr(Schema.Int),
    }),
  ),
);
const decodeCreated = Schema.decodeUnknownEffect(SalesOrderLineCreated);
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeNumbers = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.NullOr(Schema.Number) })),
);
const decodeTexts = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.String })),
);

const RollbackLockRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  priceIncreaseId: Schema.NullOr(Schema.Int),
  preIncreasePrice: Schema.NullOr(Schema.Number),
});
const decodeRollbackLocks = Schema.decodeUnknownEffect(Schema.Array(RollbackLockRow));

const SpecVersionRow = Schema.Struct({
  specVersionId: Schema.Int,
  specNo: ItemNo,
  versionNo: Schema.Int,
  status: Schema.String,
  customerCode: Schema.String,
  description: Schema.String,
  boughtIn: Schema.Boolean,
  priceUnitCode: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  customerRef: Schema.String,
  archived: Schema.Boolean,
  /** The spec's customer is the house account: a stock item any customer may order. */
  house: Schema.Boolean,
});
const decodeSpecVersions = Schema.decodeUnknownEffect(Schema.Array(SpecVersionRow));

const decodeOutdated = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      lineId: Schema.Int,
      orderNo: Schema.Int,
      lineNo: Schema.Int,
      customerCode: Schema.String,
      customerName: Schema.String,
      partNo: Schema.String,
      specNo: ItemNo,
      versionNo: Schema.Int,
      currencyCode: Schema.String,
      exchangeRate: Schema.NullOr(Schema.Number),
      latestVersionNo: Schema.Int,
      outstandingQty: Schema.Number,
      dueOn: IsoDate,
      woNo: Schema.NullOr(Schema.Int),
      jobStatus: Schema.NullOr(Schema.String),
      despatchedQty: Schema.Number,
      boughtIn: Schema.Boolean,
      kit: Schema.Boolean,
      jobStarted: Schema.Boolean,
    }),
  ),
);

const decodePriceChangeLocks = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      status: Schema.String,
      kind: Schema.Literals(["item", "cut"]),
      reason: Schema.String,
      requestedBy: Schema.NullOr(Schema.String),
      priceUnitCode: Schema.String,
      currencyCode: Schema.String,
      exchangeRate: Schema.NullOr(Schema.Number),
      specVersionId: Schema.NullOr(Schema.Int),
      lineId: Schema.Int,
      toPartId: Schema.Int,
      toPartNo: Schema.String,
      fromPartNo: Schema.String,
      newPrice: Schema.Number,
      newPalletPrice: Schema.NullOr(Schema.Number),
      priceSource: Schema.String,
      priceIncreaseId: Schema.NullOr(Schema.Int),
      preIncreasePrice: Schema.NullOr(Schema.Number),
      orderNo: Schema.Int,
      lineNo: Schema.Int,
      lineStatus: Schema.String,
      linePartId: Schema.Int,
      price: Schema.Number,
      palletPrice: Schema.NullOr(Schema.Number),
      costPrice: Schema.Number,
      quantity: Schema.Number,
      dueOn: Schema.String,
    }),
  ),
);

/** What a line took from its new item, for the order's line changes. */
const newPriceTaken = (unitPrice: boolean, palletPrice: boolean) =>
  unitPrice && palletPrice
    ? "the new item's price and price per pallet"
    : palletPrice
      ? "the new item's price per pallet"
      : "the new item's price";

/** What putting a line on another item did (or, previewed, would do). */
interface ItemChangeOutcome {
  readonly jobFollowed: boolean;
  readonly notes: ReadonlyArray<string>;
  readonly price: ItemChangePrice;
  readonly from: string;
  readonly to: string;
  readonly priceUnitCode: string;
  readonly oldPrice: number;
  readonly newPrice: number | null;
  readonly newPriceNote: string;
  readonly oldPalletPrice: number | null;
  readonly newPalletPrice: number | null;
  readonly priceDiffers: boolean;
  readonly oldCost: number;
  readonly newCost: number;
}

/** Ends a preview's transaction, so it rolls back, carrying what the change would do. */
class DryRun extends Data.TaggedError("DryRun")<{ readonly result: ItemChangeOutcome }> {}

const CustomerRow = Schema.Struct({
  code: Schema.String,
  accountType: Schema.String,
  creditStatus: Schema.String,
  currencyCode: Schema.String,
  houseAccount: Schema.Boolean,
});
const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(CustomerRow));

const OrderHeaderRow = Schema.Struct({
  orderNo: Schema.Int,
  customerCode: Schema.String,
  status: Schema.String,
  customerPo: Schema.String,
  orderDate: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
const decodeHeaders = Schema.decodeUnknownEffect(Schema.Array(OrderHeaderRow));

const PartRow = Schema.Struct({
  id: Schema.Int,
  kind: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  specVersionId: Schema.NullOr(Schema.Int),
  description: Schema.String,
  /** Owned by the house account: a stock item any customer may order. */
  house: Schema.Boolean,
});
const decodeParts = Schema.decodeUnknownEffect(Schema.Array(PartRow));

const LineLockRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
  woStatus: Schema.NullOr(Schema.String),
  outworkPoNos: Schema.Array(Schema.Int),
});
const decodeLineLocks = Schema.decodeUnknownEffect(Schema.Array(LineLockRow));

/** An order holds lines 1..99: works orders are numbered order x 100 + line. */
const MAX_LINES = 99;

/** An order that is complete or cancelled, and what that stops: "nothing can be added to it". */
export const orderNotOpen = (
  order: { readonly orderNo: number; readonly status: string },
  so: string,
) =>
  new InvalidState({
    entity: "SalesOrder",
    key: String(order.orderNo),
    message: `Order ${order.orderNo} is ${order.status}, so ${so}`,
  });

const listLimit = (limit: number | undefined) => Math.min(limit ?? 100, 500);

/** How `pageSalesOrders` orders each sort; the order number makes every order unique. */
const orderNoKey: SortKey<SalesOrderSummary> = {
  sql: "so.order_no",
  type: "int",
  value: (o) => o.orderNo,
};
const orderSortKeys: Record<
  (typeof salesOrderSorts)[number],
  ReadonlyArray<SortKey<SalesOrderSummary>>
> = {
  orderDate: [{ sql: "so.order_date", type: "date", value: (o) => o.orderDate }, orderNoKey],
  orderNo: [orderNoKey],
  customer: [...wordKeys<SalesOrderSummary>("so.customer_name", (o) => o.customerName), orderNoKey],
  customerPo: [
    ...wordKeys<SalesOrderSummary>("coalesce(so.customer_po, '')", (o) => o.customerPo),
    orderNoKey,
  ],
};

/** Spec version statuses that can be ordered. */
const ORDERABLE = new Set(["approved", "live"]);

interface NewLine {
  readonly orderNo: number;
  readonly customerCode: string;
  readonly partId: number;
  readonly specVersionId: number;
  readonly orderType: SalesOrderType;
  readonly description: string;
  readonly quantity: number;
  readonly pricing: LinePricing;
  /** The order's currency: the price is in it, and the item's pallet price is converted to it. */
  readonly currency: SaleCurrency;
  readonly priceUnitCode: string;
  readonly costPrice: number;
  readonly belowMinimum: { readonly minOrderValue: number; readonly acceptedBy: string } | null;
  readonly dueOn: IsoDate;
  readonly planOn: IsoDate | null;
  readonly customerPo: string;
  readonly deliveryRef: string;
  /** A ship-to of its own (null inside is the account's address); omitted follows the order. */
  readonly shipTo?: { readonly deliveryAddressId: number | null } | undefined;
  readonly flags: LineFlags;
  /** As `ChosenPrice.palletPrice`. */
  readonly palletPrice?: number | null | undefined;
  /** A kit: hold free component stock for it before raising component jobs. */
  readonly useComponentStock?: boolean | undefined;
}

/** The line flags an input sets, each false unless given. */
interface LineFlags {
  readonly exactQty: boolean;
  readonly disposablePallets: boolean;
  readonly vOnFlats: boolean;
  readonly rush: boolean;
}

const flagsOf = (input: {
  readonly exactQty?: boolean | undefined;
  readonly disposablePallets?: boolean | undefined;
  readonly vOnFlats?: boolean | undefined;
  readonly rush?: boolean | undefined;
}): LineFlags => ({
  exactQty: input.exactQty ?? false,
  disposablePallets: input.disposablePallets ?? false,
  vOnFlats: input.vOnFlats ?? false,
  rush: input.rush ?? false,
});

/** A price order entry already worked out for a line (`OrderEntry`). */
export interface ChosenPrice {
  readonly pricing: LinePricing;
  /** The price on file it was typed over; null when nothing prices the line. */
  readonly onFile?: PriceOnFile | null | undefined;
  /** What the minimum order value is checked at, when the line is then rolled back to it. */
  readonly finalPrice?: number | undefined;
  /**
   * The line's price per pallet, in the order's currency, null for no pallet charge; omitted
   * takes the item's.
   */
  readonly palletPrice?: number | null | undefined;
  /** How many of the item the whole order takes, when its other lines are not all placed yet. */
  readonly orderQuantity?: number | undefined;
}

type LineError =
  | NotFound
  | InvalidState
  | ValidationFailed
  | UnknownReference
  | BelowMinimumOrderValue;

/**
 * Sales orders and their lines and charges. Converting a quote (`createFromSpec`) and adding
 * a repeat line (`addLine`) price the line, create the part and customer price on the first
 * order, and raise the works order, all in one transaction.
 *
 * Selling prices (go-live questionnaire Q1-Q3, Q6, Q7, 2026-12-14):
 * - A line takes the spec's quantity break for its exact quantity, else the customer's price
 *   bands (`OrderPricing.price`). Both as they stood on the order date (`price_on`): a customer
 *   price increase raises both, and orders dated before its effective date keep the old
 *   price. Nothing recosts a spec: its prices are the won quote's plus increases.
 * - A price keyed on a line (at entry or later) never changes the price bands or breaks.
 * - A line below the minimum order value of the break it falls in is refused
 *   (`BelowMinimumOrderValue`) unless entered with `acceptBelowMinimum`, which is recorded.
 * - `rollBackPrices` puts lines back to their price before the increase they carry, as an
 *   exception, recorded on the line.
 */
export class SalesOrderRepo extends Context.Service<
  SalesOrderRepo,
  {
    readonly list: (input: ListSalesOrdersInput) => Effect.Effect<ReadonlyArray<SalesOrderSummary>>;
    readonly page: (
      input: PageSalesOrdersInput & Followed,
    ) => Effect.Effect<ListPageOf<SalesOrderSummary>>;
    readonly listLines: (
      input: ListOrderLinesInput & Followed,
    ) => Effect.Effect<ReadonlyArray<SalesOrderLine>>;
    readonly get: (orderNo: number) => Effect.Effect<SalesOrder, NotFound>;
    /**
     * `sellingRate`: the rate of a new order in US dollars when it is not today's (a quote's
     * own US$ selling divisor). `palletPrice`: what the quote said a pallet costs, in the
     * order's currency; omitted takes the item's. `agreed`: the price is a quote's, so it is
     * taken as it is, whatever the item's own prices say.
     */
    readonly createFromSpec: (
      input: CreateOrderFromSpecInput,
      sellingRate?: number,
      palletPrice?: number,
      agreed?: boolean,
    ) => Effect.Effect<SalesOrderLineCreated, LineError, CurrentUser>;
    /**
     * `createFromSpec` without its own transaction or the order read back: one line of an
     * order being entered, at the price `OrderEntry` chose.
     */
    readonly placeLine: (
      input: CreateOrderFromSpecInput,
      chosen?: ChosenPrice,
      sellingRate?: number,
      /** The line's ship-to when not its order's; null for the account's own address. */
      lineAddressId?: number | null,
      palletPrice?: number,
      agreed?: boolean,
    ) => Effect.Effect<
      { readonly orderNo: number; readonly lineId: number },
      LineError,
      CurrentUser
    >;
    /** Starts an order for a customer who may order, without lines; returns its number. */
    readonly openOrder: (
      input: Omit<EnterSalesOrderInput, "lines" | "charges">,
    ) => Effect.Effect<number, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly addLine: (
      input: AddOrderLineInput,
    ) => Effect.Effect<SalesOrderLineCreated, LineError, CurrentUser>;
    readonly updateOrder: (
      input: UpdateSalesOrderInput,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly updateLine: (
      input: UpdateOrderLineInput,
    ) => Effect.Effect<
      SalesOrderLine,
      NotFound | InvalidState | ValidationFailed | BelowMinimumOrderValue,
      CurrentUser
    >;
    readonly cancelLine: (
      lineId: number,
      boardPo?: CancelLineBoardPo,
      boughtInPo?: CancelLineBoughtInPo,
      madeStock?: CancelLineMadeStock,
      /** Re-price the order's other lines for the item (`OtherLinePrice`). */
      repriceOtherLines?: boolean,
    ) => Effect.Effect<
      SalesOrderLine,
      Forbidden | NotFound | InvalidState | ValidationFailed | BoardOnOrder,
      CurrentUser
    >;
    /** Cancels every open line as `cancelLine` does, all or none. */
    readonly cancelOrder: (
      input: CancelSalesOrderInput,
    ) => Effect.Effect<
      SalesOrder,
      Forbidden | NotFound | InvalidState | ValidationFailed | BoardOnOrder,
      CurrentUser
    >;
    /** Moves an order nothing has shipped or been invoiced on to another customer. */
    readonly changeCustomer: (
      input: ChangeOrderCustomerInput,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    /** The customer's other orders with the same PO, newest first. */
    readonly withPo: (input: ListOrdersWithPoInput) => Effect.Effect<ReadonlyArray<OrderWithPo>>;
    /** Sets or, with null, clears the order's price-dispute hold. */
    readonly recordPayment: (
      input: RecordOrderPaymentPayload,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly removePayment: (
      paymentId: number,
      reason: string,
    ) => Effect.Effect<SalesOrder, NotFound, CurrentUser>;
    readonly setPriceHold: (
      orderNo: number,
      reason: string | null,
    ) => Effect.Effect<SalesOrder, NotFound | InvalidState, CurrentUser>;
    /** With `mayChangePrice` (`prices.edit`), `useNewPrice` applies the price; else asks. */
    readonly changeItem: (
      input: ChangeOrderLineItemInput,
      mayChangePrice: boolean,
    ) => Effect.Effect<
      OrderLineItemChanged,
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
    readonly previewItemChange: (
      input: PreviewOrderLineItemChangeInput,
    ) => Effect.Effect<OrderLineItemChangePreview, NotFound, CurrentUser>;
    readonly listOutdated: (
      input: ListOutdatedOrderLinesInput,
    ) => Effect.Effect<ReadonlyArray<OutdatedOrderLine>>;
    readonly decidePriceChange: (
      input: DecideOrderLinePriceChangeInput,
    ) => Effect.Effect<SalesOrderLine, NotFound | InvalidState | Forbidden, CurrentUser>;
    readonly setCharges: (
      input: SetOrderChargesInput,
    ) => Effect.Effect<ReadonlyArray<SalesOrderCharge>, NotFound | InvalidState | UnknownReference>;
    readonly rollBackPrices: (
      input: RollBackOrderLinePricesInput,
    ) => Effect.Effect<
      ReadonlyArray<SalesOrderLine>,
      NotFound | InvalidState | ValidationFailed,
      CurrentUser
    >;
  }
>()("rl-one/sales/SalesOrderRepo") {
  static readonly layer = Layer.effect(
    SalesOrderRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const jobs = yield* JobFactory;
      const amendments = yield* OrderLineAmendments;
      const kits = yield* KitJobs;
      const pricing = yield* OrderPricing;
      const cuts = yield* OrderPriceCuts;
      const ledger = yield* StockLedger;

      // ---- reads ---------------------------------------------------------------------

      const line = (id: number) =>
        sql`SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)} WHERE l.id = ${id}`.pipe(
          Effect.flatMap(decodeLines),
          Effect.map((rows) => rows[0]!),
          Effect.orDie,
        );

      const CHARGE_SELECT = `
        SELECT ch.id, ch.description, ch.value::float8 AS value, ch.charge_type AS "chargeType",
               ch.recurring, ch.invoiced
        FROM sales_order_charges ch`;

      /** The order with its lines and charges, in one statement. */
      const get = Effect.fn("SalesOrderRepo.get")(function* (orderNo: number) {
        const [row] = yield* sql`
          SELECT h.order_no AS "orderNo", h.customer_code AS "customerCode",
                 c.name AS "customerName", c.cash_account AS "customerCashAccount",
                 c.po_required AS "customerPoRequired",
                 h.order_date::text AS "orderDate",
                 h.customer_po AS "customerPo", h.delivery_address_id AS "deliveryAddressId",
                 h.special_instructions AS "specialInstructions",
                 h.contact_id AS "contactId",
                 coalesce(${sql.literal(CONTACT_NAME("ct"))}, '') AS "contactName",
                 (SELECT coalesce(json_agg(oq ORDER BY oq."quoteNo"), '[]'::json)
                  FROM (${sql.literal(ORDER_QUOTES("h.order_no"))}) oq) AS quotes,
                 h.status,
                 h.currency_code AS "currencyCode", h.exchange_rate::float8 AS "exchangeRate",
                 h.created_at AS "createdAt", h.updated_at AS "updatedAt",
                 h.ack_sent_at AS "ackSentAt",
                 coalesce(nullif(u.name, ''), u.email) AS "ackSentBy",
                 ${sql.literal(ACK_CHANGED("h"))} AS "ackChangedSinceSent",
                 ${sql.literal(
                   jsonRows(
                     `SELECT ${LINE_COLUMNS} FROM ${LINE_FROM} WHERE l.order_no = h.order_no`,
                     `x."lineNo"`,
                   ),
                 )} AS lines,
                 ${sql.literal(
                   jsonRows(`${CHARGE_SELECT} WHERE ch.order_no = h.order_no`, "x.id"),
                 )} AS charges,
                 ${sql.literal(AMENDMENTS)} AS amendments,
                 ${sql.literal(PRICE_CHANGES)} AS "priceChanges",
                 ${sql.literal(PRICE_CUTS)} AS "priceCuts",
                 ${sql.literal(PENDING_INVOICES)} AS "pendingInvoiceNos",
                 ${sql.literal(
                   jsonRows(orderUndelivered("h.order_no"), 'x."despatchNo", x."salesOrderLineId"'),
                 )} AS undelivered,
                 h.price_hold_reason AS "holdReason", h.price_hold_at AS "heldAt",
                 (SELECT coalesce(nullif(hu.name, ''), hu.email) FROM auth_user hu
                  WHERE hu.id = h.price_hold_by) AS "heldBy",
                 ${sql.literal(PREPAYMENT_JSON("h"))} AS prepayment
          FROM sales_orders h JOIN customers c ON c.code = h.customer_code
          LEFT JOIN auth_user u ON u.id = h.ack_sent_by
          LEFT JOIN contacts ct ON ct.id = h.contact_id
          WHERE h.order_no = ${orderNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        const lines = yield* decodeJsonLines(row.lines);
        const charges = yield* decodeJsonCharges(row.charges);
        const lineAmendments = yield* decodeJsonAmendments(row.amendments);
        const priceChanges = yield* decodeJsonPriceChanges(row.priceChanges);
        const priceCuts = yield* decodeJsonPriceCuts(row.priceCuts);
        return yield* decodeOrder({
          ...row,
          lines,
          charges,
          amendments: lineAmendments,
          priceChanges,
          priceCuts,
          unbilledTooling:
            row.status === "cancelled" && charges.some((c) => !c.recurring && !c.invoiced)
              ? yield* unbilledToolingOf(sql, orderNo)
              : [],
          prepayment: yield* decodeJsonPrepayment(row.prepayment).pipe(Effect.orDie),
          priceHold:
            row.heldAt === null
              ? null
              : { reason: row.holdReason, heldAt: row.heldAt, heldBy: row.heldBy },
        }).pipe(Effect.orDie);
      });

      /** The conditions both `list` and `page` take, on the `so` of `orderSummaries`. */
      const orderFilters = (input: ListSalesOrdersInput | PageSalesOrdersInput) => {
        const where: Array<Statement.Fragment> = [];
        if (input.customerCode !== undefined) {
          where.push(sql`so.customer_code = ${input.customerCode}`);
        }
        if (input.status !== undefined) where.push(sql`so.status = ${input.status}`);
        if (input.fromDate !== undefined) where.push(sql`so.order_date >= ${input.fromDate}::date`);
        if (input.toDate !== undefined) where.push(sql`so.order_date <= ${input.toDate}::date`);
        if (input.awaitingAcknowledgement) {
          where.push(sql`so.status = 'open'`);
          where.push(sql`so.acknowledgement <> 'sent'`);
        }
        return where;
      };

      /**
       * A page of orders with their line totals. The page is cut first, so the lines are
       * read (one index scan) only for the orders returned. `so` holds the order with its
       * customer's name and acknowledgement state, so filters and sort keys can use them.
       */
      const orderSummaries = (
        where: ReadonlyArray<Statement.Fragment>,
        orderBy: Statement.Fragment,
        limit: number,
        offset = 0,
      ) =>
        sql`
          SELECT so.order_no AS "orderNo", so.customer_code AS "customerCode",
                 so.customer_name AS "customerName", so.order_date::text AS "orderDate",
                 so.customer_po AS "customerPo", so.status, so.currency_code AS "currencyCode",
                 so.exchange_rate::float8 AS "exchangeRate",
                 t.line_count AS "lineCount", t.order_value AS "orderValue",
                 t.outstanding_value AS "outstandingValue", t.next_due_on AS "nextDueOn",
                 so.created_at AS "createdAt", so.acknowledgement, so.rep_code AS "repCode",
                 t.typed_price_lines AS "typedPriceLines",
                 so.price_hold_at IS NOT NULL AS "priceHeld",
                 ${sql.literal(PREPAYMENT_DUE("so"))} AS "prepaymentDue",
                 ${sql.literal(PART_PAID("so"))} AS "partPaid", t.cross_border AS "crossBorder",
                 so.status = 'complete'
                   AND EXISTS (${sql.literal(orderUndelivered("so.order_no"))}) AS undelivered,
                 so.status = 'complete' AND t.closed_short AS "closedShort",
                 CASE WHEN so.status = 'open' THEN ${sql.literal(ORDER_STAGE("so.order_no"))} END
                   AS stage
          FROM (
            SELECT * FROM (
              SELECT so.*, c.name AS customer_name, c.rep_code,
                     CASE WHEN so.ack_sent_at IS NULL THEN 'not_sent'
                          WHEN ${sql.literal(ACK_CHANGED("so"))} THEN 'changed'
                          ELSE 'sent' END AS acknowledgement
              FROM sales_orders so JOIN customers c ON c.code = so.customer_code
            ) so
            WHERE ${sql.and(where)}
            ORDER BY ${orderBy}
            LIMIT ${limit} OFFSET ${offset}
          ) so
          CROSS JOIN LATERAL (
            SELECT count(*)::int AS line_count,
                   (count(*) FILTER (WHERE ${sql.literal(TYPED_PRICE("l"))}))::int
                     AS typed_price_lines,
                   coalesce(sum(${sql.literal(LINE_VALUE)})
                              FILTER (WHERE l.status <> 'cancelled'), 0)::float8 AS order_value,
                   coalesce(sum(${sql.literal(OUTSTANDING_VALUE())})
                              FILTER (WHERE l.status = 'open'), 0)::float8 AS outstanding_value,
                   (min(${sql.literal(NEXT_DUE)}) FILTER (WHERE l.status = 'open'))::text
                     AS next_due_on,
                   coalesce(bool_or(${sql.literal(SHIP_TO_COUNTRY)} <> 'CA')
                              FILTER (WHERE l.status <> 'cancelled'), false) AS cross_border,
                   coalesce(bool_or(l.status = 'complete' AND l.despatched_qty < l.quantity), false)
                     AS closed_short
            FROM sales_order_lines l WHERE l.order_no = so.order_no
          ) t
          ORDER BY ${orderBy}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie);

      const list = Effect.fn("SalesOrderRepo.list")(function* (input: ListSalesOrdersInput) {
        return yield* orderSummaries(
          orderFilters(input),
          sql.literal("so.order_date DESC, so.order_no DESC"),
          listLimit(input.limit),
          input.offset ?? 0,
        );
      });

      const page = Effect.fn("SalesOrderRepo.page")(function* (
        input: PageSalesOrdersInput & Followed,
      ) {
        const where = orderFilters(input);
        where.push(
          ...followFilters(sql, input, { customer: "so.customer_code", order: "so.order_no" }),
        );
        if (input.search?.trim()) {
          const pattern = containsPattern(input.search);
          where.push(
            // A PO given for one line counts too: the order may have none of its own.
            sql`(so.order_no::text ILIKE ${pattern} OR so.customer_po ILIKE ${pattern}
                 OR EXISTS (SELECT 1 FROM sales_order_lines l
                            WHERE l.order_no = so.order_no AND l.customer_po ILIKE ${pattern})
                 OR ${customerMatches(sql, "so.customer_code", pattern)})`,
          );
        }
        if (input.taken) where.push(sql.literal(orderTaken()));
        if (input.statuses?.length) where.push(sql`so.status IN ${sql.in(input.statuses)}`);
        if (input.acknowledgements?.length) {
          where.push(sql`so.acknowledgement IN ${sql.in(input.acknowledgements)}`);
        }
        if (input.repCodes?.length) {
          where.push(sql`coalesce(so.rep_code, '') IN ${sql.in(input.repCodes)}`);
        }
        if (input.dueBy !== undefined) {
          where.push(sql`so.status = 'open'`);
          where.push(sql`EXISTS (
            SELECT 1 FROM sales_order_lines l
            WHERE l.order_no = so.order_no AND l.status = 'open'
              AND ${sql.literal(NEXT_DUE)} <= ${input.dueBy}::date)`);
        }
        if (input.stages?.length) {
          where.push(sql`so.status = 'open'`);
          where.push(sql`${sql.literal(ORDER_STAGE("so.order_no"))} IN ${sql.in(input.stages)}`);
        }
        if (input.priceFlags?.length) {
          const flags = {
            typed: sql`EXISTS (SELECT 1 FROM sales_order_lines l
                               WHERE l.order_no = so.order_no
                                 AND ${sql.literal(TYPED_PRICE("l"))})`,
            held: sql`so.price_hold_at IS NOT NULL`,
            unpaid: sql.literal(PREPAYMENT_DUE("so")),
          };
          where.push(sql`(${sql.or(input.priceFlags.map((flag) => flags[flag]))})`);
        }
        const sort = input.sort ?? { by: "orderDate", desc: true };
        const paging = keysetPage(sql, orderSortKeys[sort.by], {
          after: input.after,
          limit: input.limit,
          flip: sort.desc,
        });
        if (paging.where) where.push(paging.where);
        const rows = yield* orderSummaries(where, paging.orderBy, paging.limit);
        return paging.page(rows);
      });

      const listLines = Effect.fn("SalesOrderRepo.listLines")(function* (
        input: ListOrderLinesInput & Followed,
      ) {
        const where = [
          ...followFilters(sql, input, { customer: "so.customer_code", order: "l.order_no" }),
        ];
        if (input.customerCode !== undefined) {
          where.push(sql`so.customer_code = ${input.customerCode}`);
        }
        if (input.partId !== undefined) where.push(sql`l.part_id = ${input.partId}`);
        if (input.specNo !== undefined) where.push(sql`s.item_no = ${input.specNo}`);
        if (input.status !== undefined) where.push(sql`l.status = ${input.status}`);
        if (input.outstandingOnly) {
          where.push(sql`l.status = 'open' AND l.quantity > l.despatched_qty`);
        }
        if (input.dueFrom !== undefined) {
          where.push(sql`${sql.literal(NEXT_DUE)} >= ${input.dueFrom}::date`);
        }
        if (input.dueTo !== undefined) {
          where.push(sql`${sql.literal(NEXT_DUE)} <= ${input.dueTo}::date`);
        }
        if (input.orderedFrom !== undefined) {
          where.push(sql`so.order_date >= ${input.orderedFrom}::date`);
        }
        if (input.orderedTo !== undefined) {
          where.push(sql`so.order_date <= ${input.orderedTo}::date`);
        }
        if (input.priceIncreaseId !== undefined) {
          where.push(
            sql`(l.price_increase_id = ${input.priceIncreaseId} OR l.rolled_back_increase_id = ${input.priceIncreaseId})`,
          );
        }
        if (input.convertedQuotesOnly) where.push(sql.literal(CONVERTED_QUOTE));
        return yield* sql`
          SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)}
          WHERE ${sql.and(where)}
          ORDER BY "nextDueOn", l.order_no, l.line_no
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
      });

      const chargesOf = (orderNo: number) =>
        sql`${sql.literal(CHARGE_SELECT)} WHERE ch.order_no = ${orderNo} ORDER BY ch.id`.pipe(
          Effect.flatMap(decodeCharges),
          Effect.orDie,
        );

      // ---- write helpers -------------------------------------------------------------

      /**
       * Prospects never order; an account on stop only with a credit override (PCKs017) that
       * lets this order through: `orderNo` for one already let through, else a new order
       * claims one and `insertOrder` records its number.
       */
      const customerCanOrder = Effect.fn("SalesOrderRepo.customerCanOrder")(function* (
        code: string,
        orderNo?: number,
      ) {
        const rows = yield* sql`
          SELECT code, account_type AS "accountType", credit_status AS "creditStatus",
                 currency_code AS "currencyCode", house_account AS "houseAccount"
          FROM customers WHERE code = ${code}
        `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
        const [customer] = rows;
        if (!customer) return yield* new NotFound({ entity: "Customer", key: code });
        if (customer.accountType === "prospect") {
          return yield* new InvalidState({
            entity: "Customer",
            key: code,
            message: `Customer ${code} is a prospect and cannot order; convert it to a customer first`,
          });
        }
        if (customer.houseAccount) {
          return yield* new InvalidState({
            entity: "Customer",
            key: code,
            message:
              "The house account holds stock items and does not order; order them for a customer, or raise a stock job",
          });
        }
        if (
          customer.creditStatus === "on_stop" &&
          !(yield* claimCreditOverride(sql, customer.code, "order", orderNo))
        ) {
          return yield* new InvalidState({
            entity: "Customer",
            key: code,
            message: `Customer ${code}'s account is on stop`,
          });
        }
        return customer;
      });

      /** Lock an order header for a write. */
      const lockOrder = Effect.fn("SalesOrderRepo.lockOrder")(function* (orderNo: number) {
        const rows = yield* sql`
          SELECT order_no AS "orderNo", customer_code AS "customerCode", status,
                 customer_po AS "customerPo", order_date::text AS "orderDate",
                 delivery_address_id AS "deliveryAddressId", currency_code AS "currencyCode",
                 exchange_rate::float8 AS "exchangeRate"
          FROM sales_orders WHERE order_no = ${orderNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeHeaders), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "SalesOrder", key: String(orderNo) });
        return row;
      });

      const requireOpenOrder = (order: { orderNo: number; status: string }, so: string) =>
        order.status === "open" ? Effect.void : Effect.fail(orderNotOpen(order, so));

      const checkDeliveryAddress = Effect.fn("SalesOrderRepo.checkDeliveryAddress")(function* (
        id: number,
        customerCode: string,
      ) {
        const rows = yield* sql<{ customerCode: string }>`
          SELECT customer_code AS "customerCode" FROM delivery_addresses WHERE id = ${id}
        `.pipe(Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "DeliveryAddress", key: String(id) });
        if (row.customerCode !== customerCode) {
          return yield* new ValidationFailed({
            message: "That delivery address belongs to another customer",
          });
        }
      });

      const checkContact = Effect.fn("SalesOrderRepo.checkContact")(function* (
        id: number,
        customerCode: string,
      ) {
        const [row] = yield* sql<{ customerCode: string }>`
          SELECT customer_code AS "customerCode" FROM contacts WHERE id = ${id}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Contact", key: String(id) });
        if (row.customerCode !== customerCode) {
          return yield* new ValidationFailed({
            message: "That contact belongs to another customer",
          });
        }
      });

      const orderDateOf = (orderNo: number) =>
        sql`SELECT order_date::text AS value FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
          Effect.flatMap(decodeTexts),
          Effect.map((rows) => rows[0]!.value),
          Effect.orDie,
        );

      /** Only an approved or live spec that is not archived can be ordered (questionnaire Q5). */
      const requireOrderable = (spec: {
        readonly specNo: string;
        readonly versionNo: number;
        readonly status: string;
        readonly archived: boolean;
      }) => {
        const state = spec.archived ? "archived" : spec.status;
        return !spec.archived && ORDERABLE.has(spec.status)
          ? Effect.void
          : Effect.fail(
              new InvalidState({
                entity: "SpecVersion",
                key: itemNumber(spec.specNo, spec.versionNo),
                message: `${itemNumber(spec.specNo, spec.versionNo)} is ${state}; only an approved or live item can be ordered`,
              }),
            );
      };

      /** How many of a part an order's lines take, `except` one, cancelled lines left out. */
      const onOrder = (orderNo: number, partId: number, except = 0) =>
        sql`
          SELECT coalesce(sum(quantity), 0)::float8 AS value FROM sales_order_lines
          WHERE order_no = ${orderNo} AND part_id = ${partId} AND id <> ${except}
            AND status <> 'cancelled'
        `.pipe(
          Effect.flatMap(decodeNumbers),
          Effect.map((rows) => rows[0]?.value ?? 0),
          Effect.orDie,
        );

      /** Insert a line on a locked open order and raise its works order. */
      const insertLine = Effect.fn("SalesOrderRepo.insertLine")(function* (input: NewLine) {
        const [next, [item]] = yield* Effect.all(
          [
            sql`
              SELECT coalesce(max(line_no), 0) + 1 AS value FROM sales_order_lines
              WHERE order_no = ${input.orderNo}
            `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie),
            sql<{ palletPrice: number | null }>`
              SELECT pallet_price::float8 AS "palletPrice" FROM spec_versions
              WHERE id = ${input.specVersionId}
            `.pipe(Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        const lineNo = next[0]?.value ?? 1;
        if (lineNo > MAX_LINES) {
          return yield* new ValidationFailed({
            message: `Order ${input.orderNo} already has ${MAX_LINES} lines, the most an order holds`,
          });
        }
        const insert = sql`
          INSERT INTO sales_order_lines ${sql.insert({
            order_no: input.orderNo,
            line_no: lineNo,
            part_id: input.partId,
            description: input.description,
            order_type: input.orderType,
            quantity: input.quantity,
            price: input.pricing.price,
            price_source: input.pricing.source,
            price_increase_id: input.pricing.increaseId,
            pre_increase_price: input.pricing.beforePrice,
            price_unit_code: input.priceUnitCode,
            cost_price: input.costPrice,
            below_min_order_value: input.belowMinimum?.minOrderValue ?? null,
            below_min_accepted_by: input.belowMinimum?.acceptedBy ?? null,
            due_on: input.dueOn,
            plan_on: input.planOn,
            customer_po: input.customerPo,
            delivery_ref: input.deliveryRef,
            own_ship_to: input.shipTo !== undefined,
            delivery_address_id: input.shipTo?.deliveryAddressId ?? null,
            exact_qty: input.flags.exactQty,
            disposable_pallets: input.flags.disposablePallets,
            v_on_flats: input.flags.vOnFlats,
            rush: input.flags.rush,
            // The one given, else the item's price per pallet (or the standard US$ one) as it
            // is now, in the order's currency: later changes leave it be.
            pallet_price:
              input.palletPrice !== undefined
                ? input.palletPrice
                : (yield* palletChargeIn(sql, item?.palletPrice ?? null, input.currency)).price,
            created_by: yield* actorId,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        const makes = input.orderType === "sales_and_works" || input.orderType === "works_only";
        const [inserted, woNo] = yield* Effect.all(
          [insert, makes ? sequences.next("job") : Effect.succeed(null)],
          { concurrency: "unbounded" },
        );
        const lineId = inserted[0]!.id;
        if (woNo !== null) {
          yield* jobs.create({
            woNo,
            salesOrderLineId: lineId,
            partId: input.partId,
            quantity: input.quantity,
            dueOn: input.dueOn,
          });
          // A kit's components: held from stock or raised as jobs of their own.
          yield* kits.raise({
            kitWoNo: woNo,
            specVersionId: input.specVersionId,
            quantity: input.quantity,
            dueOn: input.dueOn,
            useComponentStock: input.useComponentStock,
          });
        }
        yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${input.orderNo}`.pipe(
          Effect.orDie,
        );
        return lineId;
      });

      const created = Effect.fn("SalesOrderRepo.created")(function* (
        orderNo: number,
        lineId: number,
      ) {
        const order = yield* Effect.orDie(get(orderNo));
        const newLine = order.lines.find((l) => l.id === lineId)!;
        return yield* decodeCreated({ order, line: newLine }).pipe(Effect.orDie);
      });

      // ---- writes --------------------------------------------------------------------

      /**
       * A new order, in the customer's currency (`currencyCode`) at today's selling rate, or
       * at `sellingRate` for a foreign one: both fixed for the life of the order
       * (docs/sales.md, "Orders in US dollars").
       */
      const insertOrder = Effect.fn("SalesOrderRepo.insertOrder")(function* (
        input: Omit<EnterSalesOrderInput, "lines" | "charges">,
        currencyCode: string,
        sellingRate?: number,
      ) {
        const todays = yield* saleCurrencyFor(sql, currencyCode);
        const currency =
          isForeign(todays) && sellingRate !== undefined
            ? { ...todays, rate: sellingRate }
            : todays;
        const orderNo = yield* sequences.next("sales_order");
        yield* sql`
          INSERT INTO sales_orders ${sql.insert({
            order_no: orderNo,
            customer_code: input.customerCode,
            currency_code: currency.code,
            exchange_rate: currency.rate,
            customer_po: input.customerPo ?? "",
            delivery_address_id: input.deliveryAddressId ?? null,
            special_instructions: input.specialInstructions ?? "",
            contact_id: input.contactId ?? null,
            created_by: yield* actorId,
            ...(input.orderDate === undefined ? {} : { order_date: input.orderDate }),
          })}
        `.pipe(Effect.orDie);
        yield* bindCreditOverrides(sql, input.customerCode, "order", orderNo);
        return orderNo;
      });

      const openOrder = Effect.fn("SalesOrderRepo.openOrder")(function* (
        input: Omit<EnterSalesOrderInput, "lines" | "charges">,
      ) {
        const customer = yield* customerCanOrder(input.customerCode);
        if (input.deliveryAddressId != null) {
          yield* checkDeliveryAddress(input.deliveryAddressId, input.customerCode);
        }
        if (input.contactId != null) yield* checkContact(input.contactId, input.customerCode);
        return yield* insertOrder(input, customer.currencyCode);
      });

      /**
       * The finished part for a spec version, created with its first order. It belongs to the
       * spec's customer, so a stock item's part stays the house account's.
       */
      const finishedPart = Effect.fn("SalesOrderRepo.finishedPart")(function* (spec: {
        readonly specVersionId: number;
        readonly specNo: string;
        readonly versionNo: number;
        readonly description: string;
        readonly customerCode: string;
      }) {
        const parts = yield* sql`
          SELECT id FROM parts WHERE spec_version_id = ${spec.specVersionId}
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (parts[0]) return parts[0].id;
        const inserted = yield* sql`
          INSERT INTO parts ${sql.insert({
            part_no: itemNumber(spec.specNo, spec.versionNo),
            kind: "finished",
            description: spec.description,
            spec_version_id: spec.specVersionId,
            customer_code: spec.customerCode,
          })}
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return inserted[0]!.id;
      });

      /**
       * Puts a line for a spec on an open order (or a new one) and raises its job, inside the
       * caller's transaction. Without `chosen`, the line is priced here: a typed price, else
       * the spec's break, else the customer's bands.
       */
      /**
       * What a new line is saved at: the price asked for, unless it is below the one on file
       * (`onFile`) by more than its taker may decide. Then the line starts at the price on file and
       * `record`, once the line exists, asks an approver (`OrderPriceCuts`).
       */
      const settlePrice = Effect.fn("SalesOrderRepo.settlePrice")(function* (
        line: {
          readonly specVersionId: number;
          readonly quantity: number;
          readonly orderQuantity: number;
          readonly priceUnitCode: string;
          readonly currency: SaleCurrency;
          readonly accept: boolean;
        },
        asked: LinePricing,
        onFile: PriceOnFile | null,
        reason: string | undefined,
        /** What it is then rolled back to, for the minimum order value. */
        finalPrice?: number,
      ) {
        const cut = yield* cuts.judge({ ...line, pricing: asked, onFile: onFile?.price ?? null });
        const why = cut === null ? null : yield* cuts.reasonFor(reason);
        // Held against the price asked for, so nobody approves one under it unawares.
        const accepted = yield* pricing.checkMinimum({ ...line, price: finalPrice ?? asked.price });
        const waits = onFile !== null && cut !== null && cut.needsApproval !== null;
        return {
          priced: waits ? onFile : asked,
          belowMinimum: waits
            ? yield* pricing.checkMinimum({ ...line, price: onFile.price })
            : accepted,
          record: (lineId: number) =>
            cut === null || why === null ? Effect.void : cuts.record(lineId, cut, why),
        };
      });

      const placeLine = Effect.fn("SalesOrderRepo.placeLine")(function* (
        input: CreateOrderFromSpecInput,
        chosen?: ChosenPrice,
        sellingRate?: number,
        lineAddressId?: number | null,
        palletPrice?: number,
        agreed = false,
      ) {
        const versions = yield* sql`
            SELECT v.id AS "specVersionId", s.item_no AS "specNo", v.version_no AS "versionNo",
                   v.status, s.customer_code AS "customerCode", v.description,
                   v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                   v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef",
                   s.archived, ${sql.literal(HOUSE_SPEC)} AS house
            FROM specs s
            JOIN spec_versions v ON v.spec_id = s.id
              AND v.version_no = coalesce(${input.versionNo ?? null}::int, s.latest_version)
            WHERE s.item_no = ${input.specNo}
            -- The spec row as well as the version: changing a spec's status or archiving it locks
            -- both (SpecRepo.findVersion), spec first, so neither slips past the other.
            FOR SHARE OF s FOR UPDATE OF v
          `.pipe(Effect.flatMap(decodeSpecVersions), Effect.orDie);
        const [spec] = versions;
        const specKey =
          input.versionNo === undefined
            ? String(input.specNo)
            : itemNumber(input.specNo, input.versionNo);
        if (!spec) return yield* new NotFound({ entity: "Spec", key: specKey });
        yield* requireOrderable(spec);
        // Who orders it: the spec's customer, or for a stock item (a house account spec) the
        // order's customer or the one named.
        const existing = input.orderNo === undefined ? null : yield* lockOrder(input.orderNo);
        const orderedBy = spec.house
          ? (existing?.customerCode ?? input.customerCode)
          : spec.customerCode;
        if (orderedBy === undefined) {
          return yield* new ValidationFailed({
            message: `${specKey} is a stock item: name the customer who orders it`,
          });
        }
        if (!spec.house && input.customerCode !== undefined && input.customerCode !== orderedBy) {
          return yield* new ValidationFailed({
            message: `${specKey} is an item of ${spec.customerCode}, not ${input.customerCode}`,
          });
        }
        const customer = yield* customerCanOrder(orderedBy, input.orderNo);
        yield* references.check("priceUnitCode", "unit", input.priceUnitCode);

        // The order: an existing open one of this customer, or a new one.
        let orderNo: number;
        let orderDeliveryAddressId: number | null;
        if (existing !== null) {
          const order = existing;
          yield* requireOpenOrder(order, "nothing can be added to it");
          if (order.customerCode !== customer.code) {
            return yield* new ValidationFailed({
              message: `Order ${order.orderNo} belongs to another customer`,
            });
          }
          orderNo = order.orderNo;
          orderDeliveryAddressId = order.deliveryAddressId;
        } else {
          // A stock item's delivery address is the house account's, never the customer's.
          const deliveryAddressId =
            input.deliveryAddressId ?? (spec.house ? null : spec.deliveryAddressId);
          orderDeliveryAddressId = deliveryAddressId;
          if (input.deliveryAddressId !== undefined) {
            yield* checkDeliveryAddress(input.deliveryAddressId, customer.code);
          }
          if (input.contactId != null) yield* checkContact(input.contactId, customer.code);
          orderNo = yield* insertOrder(
            {
              ...input,
              customerCode: customer.code,
              deliveryAddressId,
            },
            customer.currencyCode,
            sellingRate,
          );
        }
        // The line's own ship-to, unless it is the order's: then the line follows the order.
        const shipTo =
          lineAddressId === undefined || lineAddressId === orderDeliveryAddressId
            ? undefined
            : { deliveryAddressId: lineAddressId };
        if (shipTo !== undefined && shipTo.deliveryAddressId !== null) {
          yield* checkDeliveryAddress(shipTo.deliveryAddressId, customer.code);
        }
        // Priced as the spec's break and the customer's bands stood on the order date (`asOf`).
        const [currency, partId, asOf] = yield* Effect.all(
          [
            existing === null
              ? orderCurrency(sql, orderNo)
              : Effect.succeed<SaleCurrency>({
                  code: existing.currencyCode,
                  rate: existing.exchangeRate,
                }),
            finishedPart(spec),
            orderDateOf(orderNo),
          ],
          { concurrency: "unbounded" },
        );
        // A typed price per area, weight or pallet becomes one per 1,000 pieces.
        const givenUnit = input.priceUnitCode ?? spec.priceUnitCode;
        const pieceUnit = yield* asPieceUnit(sql, givenUnit);
        const converted =
          chosen === undefined && input.price !== undefined && pieceUnit !== givenUnit
            ? yield* typedLinePrice(sql, {
                price: input.price,
                priceUnitCode: givenUnit,
                partId,
                partNo: specKey,
                where: "Price",
              })
            : null;
        const priceUnitCode = converted?.priceUnitCode ?? pieceUnit;
        const typedPrice = converted?.price ?? input.price;
        // A new order has none of it yet.
        const orderQuantity =
          chosen?.orderQuantity ??
          input.quantity + (existing === null ? 0 : yield* onOrder(orderNo, partId));
        const query = {
          specVersionId: spec.specVersionId,
          customerCode: customer.code,
          partId,
          quantity: input.quantity,
          orderQuantity,
          asOf,
          deliveryAddressId:
            shipTo === undefined ? orderDeliveryAddressId : shipTo.deliveryAddressId,
          priceUnitCode,
          currency,
        };
        const asked =
          chosen?.pricing ??
          (typedPrice !== undefined
            ? yield* pricing.given(query, typedPrice)
            : yield* pricing.price(query));
        if (asked === null) {
          return yield* new ValidationFailed({
            message: "Price required: the item has no price on file",
          });
        }
        const settled = yield* settlePrice(
          {
            specVersionId: spec.specVersionId,
            quantity: input.quantity,
            orderQuantity,
            priceUnitCode,
            currency,
            accept: input.acceptBelowMinimum ?? false,
          },
          asked,
          agreed || asked.source !== "manual"
            ? null
            : chosen === undefined
              ? yield* pricing.price(query)
              : (chosen.onFile ?? null),
          input.priceReason,
          chosen?.finalPrice,
        );
        const { priced, belowMinimum } = settled;
        // The customer's price list for the part starts at the first order's price: the
        // ordering customer's, a stock item's too, so each customer has their own. Until staff
        // set it, it prices repeats only when the item has no break (`OrderPricing.price`).
        const [cost, prices] = yield* Effect.all(
          [
            pricing.cost(spec.specVersionId, input.quantity),
            sql`
              SELECT id FROM customer_prices
              WHERE customer_code = ${customer.code} AND part_id = ${partId}
                AND delivery_address_id IS NULL
            `.pipe(Effect.flatMap(decodeIds), Effect.orDie),
          ],
          { concurrency: "unbounded" },
        );
        const costPrice = cost ?? 0;
        if (prices.length === 0) {
          // Priced from the break before an approved increase takes effect: the price list
          // starts at today's break price and carries that increase's change, so repeats
          // dated before its effective date still get the old price and undo still works.
          // The list holds a price per piece, the line one per its price unit.
          // In another currency the list starts at the converted price as it stands on the
          // order date, without the increase's Canadian dollar change.
          const fromBreak = priced.source === "break" ? priced.row : null;
          const pending =
            fromBreak !== null && fromBreak.current !== fromBreak.price && !isForeign(currency);
          const listPrice = pending
            ? fromBreak.current
            : yield* pricing.piecePrice(priced, priceUnitCode, input.quantity);
          // A $0 price (a free sample, a price nobody filled in) never starts the list:
          // every later order at any quantity would be proposed at $0.
          if (listPrice > 0) {
            const priceId = yield* sql`
              INSERT INTO customer_prices ${sql.insert({
                customer_code: customer.code,
                part_id: partId,
                // A stock item's reference is RL's, not the customer's part number.
                customer_part_no: spec.house ? "" : spec.customerRef,
                description: spec.description,
                // In the order's currency, as the price that starts it.
                currency_code: currency.code,
                started_by_order: true,
              })}
              RETURNING id
            `.pipe(
              Effect.flatMap(decodeIds),
              Effect.map((rows) => rows[0]!.id),
              Effect.orDie,
            );
            yield* sql`
              INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
              VALUES (${priceId}, 0, ${listPrice})
            `.pipe(Effect.orDie);
            yield* sql`
              INSERT INTO customer_price_history (customer_price_id, from_qty, old_price,
                                                  new_price, reason, created_by)
              VALUES (${priceId}, 0, NULL, ${listPrice}, 'first order', ${yield* actorId})
            `.pipe(Effect.orDie);
            if (pending) {
              yield* sql`
                INSERT INTO price_increase_changes (increase_id, target, customer_code,
                                                    customer_price_id, from_qty, old_price,
                                                    new_price)
                SELECT ch.increase_id, 'customer_band', ${customer.code}, ${priceId}, 0,
                       ch.old_price, ch.new_price
                FROM price_increase_changes ch
                JOIN price_increases pi ON pi.id = ch.increase_id
                WHERE ch.target = 'spec_break' AND ch.spec_version_id = ${fromBreak.key}
                  AND ch.seq = ${fromBreak.sub} AND pi.status = 'applied'
                  AND pi.effective_date > ${asOf}::date
                ORDER BY pi.effective_date, ch.id
              `.pipe(Effect.orDie);
            }
          }
        }

        if (spec.status === "approved") {
          yield* sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${spec.specVersionId}
            `.pipe(Effect.orDie);
        }

        const orderType: SalesOrderType = spec.boughtIn
          ? "bought_in"
          : (input.orderType ?? "sales_and_works");
        const lineId = yield* insertLine({
          orderNo,
          customerCode: customer.code,
          partId,
          specVersionId: spec.specVersionId,
          orderType,
          description: input.description ?? spec.description,
          quantity: input.quantity,
          pricing: priced,
          currency,
          priceUnitCode,
          costPrice,
          belowMinimum,
          dueOn: input.dueOn,
          planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
          customerPo: input.customerPo ?? "",
          deliveryRef: input.deliveryRef ?? "",
          shipTo,
          palletPrice: chosen === undefined ? palletPrice : chosen.palletPrice,
          flags: flagsOf(input),
          useComponentStock: input.useComponentStock,
        });
        yield* settled.record(lineId);
        return { orderNo, lineId };
      });

      const createFromSpec = Effect.fn("SalesOrderRepo.createFromSpec")(function* (
        input: CreateOrderFromSpecInput,
        sellingRate?: number,
        palletPrice?: number,
        agreed?: boolean,
      ) {
        const result = yield* holdNumbers(
          sql,
          ...(input.orderNo === undefined ? (["sales_order"] as const) : []),
          "job",
        ).pipe(
          Effect.andThen(placeLine(input, undefined, sellingRate, undefined, palletPrice, agreed)),
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
        );
        return yield* created(result.orderNo, result.lineId);
      });

      const addLine = Effect.fn("SalesOrderRepo.addLine")(function* (input: AddOrderLineInput) {
        const lineId = yield* Effect.gen(function* () {
          yield* holdNumbers(sql, "job");
          const order = yield* lockOrder(input.orderNo);
          yield* requireOpenOrder(order, "nothing can be added to it");
          yield* customerCanOrder(order.customerCode, order.orderNo);
          const parts = yield* sql`
            SELECT id, kind, customer_code AS "customerCode",
                   spec_version_id AS "specVersionId", description,
                   ${sql.literal(isHouseAccount("parts.customer_code"))} AS house
            FROM parts WHERE id = ${input.partId}
          `.pipe(Effect.flatMap(decodeParts), Effect.orDie);
          const [part] = parts;
          if (!part) return yield* new NotFound({ entity: "Part", key: String(input.partId) });
          if (
            part.kind !== "finished" ||
            part.specVersionId === null ||
            (part.customerCode !== order.customerCode && !part.house)
          ) {
            return yield* new ValidationFailed({
              message:
                "A repeat order needs a finished part of the order's customer, or a stock item",
            });
          }
          const versions = yield* sql`
            SELECT v.id AS "specVersionId", s.item_no AS "specNo", v.version_no AS "versionNo",
                   v.status, s.customer_code AS "customerCode", v.description,
                   v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                   v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef",
                   s.archived, ${sql.literal(HOUSE_SPEC)} AS house
            FROM spec_versions v JOIN specs s ON s.id = v.spec_id
            WHERE v.id = ${part.specVersionId}
            FOR SHARE OF s FOR UPDATE OF v
          `.pipe(Effect.flatMap(decodeSpecVersions), Effect.orDie);
          const spec = versions[0]!;
          yield* requireOrderable(spec);
          const asOf = yield* orderDateOf(order.orderNo);
          const orderQuantity = input.quantity + (yield* onOrder(order.orderNo, part.id));
          const query = {
            specVersionId: spec.specVersionId,
            customerCode: order.customerCode,
            partId: part.id,
            quantity: input.quantity,
            orderQuantity,
            asOf,
            deliveryAddressId: order.deliveryAddressId,
            priceUnitCode: spec.priceUnitCode,
            currency: { code: order.currencyCode, rate: order.exchangeRate },
          };
          const asked =
            input.price !== undefined
              ? yield* pricing.given(query, roundLinePrice(input.price))
              : yield* pricing.price(query);
          if (asked === null) {
            return yield* new ValidationFailed({
              message: "Price required: the item has no price on file",
            });
          }
          const settled = yield* settlePrice(
            {
              specVersionId: spec.specVersionId,
              quantity: input.quantity,
              orderQuantity,
              priceUnitCode: spec.priceUnitCode,
              currency: query.currency,
              accept: input.acceptBelowMinimum ?? false,
            },
            asked,
            asked.source === "manual" ? yield* pricing.price(query) : null,
            input.priceReason,
          );
          const { priced, belowMinimum } = settled;
          if (spec.status === "approved") {
            yield* sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${spec.specVersionId}
            `.pipe(Effect.orDie);
          }
          const orderType: SalesOrderType = spec.boughtIn
            ? "bought_in"
            : input.createWorksOrder
              ? "sales_and_works"
              : "sales_only";
          const lineId = yield* insertLine({
            orderNo: order.orderNo,
            customerCode: order.customerCode,
            partId: part.id,
            specVersionId: spec.specVersionId,
            orderType,
            description: input.description ?? (part.description || spec.description),
            quantity: input.quantity,
            pricing: priced,
            currency: { code: order.currencyCode, rate: order.exchangeRate },
            priceUnitCode: spec.priceUnitCode,
            costPrice: (yield* pricing.cost(spec.specVersionId, input.quantity)) ?? 0,
            belowMinimum,
            dueOn: input.dueOn,
            planOn: input.planOn ?? (orderType === "sales_only" ? null : input.dueOn),
            customerPo: input.customerPo ?? "",
            deliveryRef: input.deliveryRef ?? "",
            flags: flagsOf(input),
            useComponentStock: input.useComponentStock,
          });
          yield* settled.record(lineId);
          return lineId;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* created(input.orderNo, lineId);
      });

      /**
       * The order's new PO on its invoices not issued yet, and on its shipped lines, wherever
       * they have none or the order's old one (`from`). An invoice of several orders keeps a PO in
       * its header only while its goods share it, as when it was raised.
       */
      const invoicePo = Effect.fn("SalesOrderRepo.invoicePo")(function* (
        orderNo: number,
        from: string,
        to: string,
      ) {
        const old = [...new Set(["", from.trim()])];
        yield* sql`
          UPDATE sales_order_lines SET customer_po = ${to}
          WHERE order_no = ${orderNo} AND status = 'complete'
            AND btrim(customer_po) IN ${sql.in(old)}
        `;
        const invoices = yield* sql`
          SELECT id FROM invoices
          WHERE status = 'pending' AND type <> 'credit_note'
            AND id IN (SELECT id FROM invoices
                           WHERE sales_order_no = ${orderNo} OR deposit_order_no = ${orderNo}
                       UNION
                       SELECT il.invoice_id FROM sales_order_lines sl
                       JOIN invoice_lines il ON il.sales_order_line_id = sl.id
                       WHERE sl.order_no = ${orderNo})
          ORDER BY id FOR UPDATE
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (invoices.length === 0) return;
        const ids = invoices.map((i) => i.id);
        yield* sql`
          UPDATE invoice_lines SET customer_po = ${to}
          WHERE ${sql.in("invoice_id", ids)} AND sales_order_no = ${orderNo}
            AND btrim(customer_po) IN ${sql.in(old)}
        `;
        yield* sql`
          UPDATE invoices i
          SET customer_po = CASE
                WHEN i.sales_order_no IS NOT NULL THEN ${to}
                ELSE coalesce((SELECT min(il.customer_po) FROM invoice_lines il
                               WHERE il.invoice_id = i.id AND NOT il.is_charge
                               HAVING count(DISTINCT il.customer_po) = 1), '') END
          WHERE ${sql.in("id", ids)} AND btrim(i.customer_po) IN ${sql.in(old)}
        `;
      });

      /**
       * Locks an order's lines, then the order: the order a line's own changes take them in, so
       * nothing amends, cancels or swaps a line meanwhile.
       */
      const lockWithLines = Effect.fn("SalesOrderRepo.lockWithLines")(function* (orderNo: number) {
        yield* sql`
          SELECT id FROM sales_order_lines WHERE order_no = ${orderNo} ORDER BY id FOR UPDATE
        `.pipe(Effect.orDie);
        return yield* lockOrder(orderNo);
      });

      /** The first invoice billing any of an order. */
      const billedOn = (orderNo: number) =>
        sql<{ invoiceNo: number }>`
          SELECT i.invoice_no AS "invoiceNo" FROM invoices i
          WHERE i.status <> 'void'
            AND i.id IN (SELECT id FROM invoices WHERE sales_order_no = ${orderNo}
                         UNION
                         SELECT invoice_id FROM invoice_lines WHERE sales_order_no = ${orderNo})
          ORDER BY i.invoice_no LIMIT 1
        `.pipe(
          Effect.map((rows) => rows[0]?.invoiceNo),
          Effect.orDie,
        );

      /**
       * Puts an open line on the price on file for the customer, date and address given, its
       * minimum accepted, and keeps the move on the line's history. A line nothing on file
       * prices keeps its price: as a `typed` one, or as it is (`leave`). Nobody sees the price
       * before a `typed` line takes it, so there only one quoted for the quantity counts.
       */
      const repriceLine = Effect.fn("SalesOrderRepo.repriceLine")(function* (
        l: {
          readonly id: number;
          readonly partId: number;
          readonly specVersionId: number | null;
          readonly quantity: number;
          /** What the whole order takes of the item: its lines share a break. */
          readonly orderQuantity: number;
          readonly dueOn: string;
          readonly price: number;
          readonly priceUnitCode: string;
          readonly costPrice: number;
          readonly woNo: number | null;
        },
        to: {
          readonly customerCode: string;
          readonly asOf: string;
          readonly deliveryAddressId: number | null;
          readonly currency: SaleCurrency;
          readonly unpriced: "typed" | "leave";
          readonly note: string;
        },
      ) {
        const priced = yield* pricing.price({
          specVersionId: l.specVersionId,
          customerCode: to.customerCode,
          partId: l.partId,
          quantity: l.quantity,
          orderQuantity: l.orderQuantity,
          asOf: to.asOf,
          deliveryAddressId: to.deliveryAddressId,
          priceUnitCode: l.priceUnitCode,
          currency: to.currency,
          quotedOnly: to.unpriced === "typed",
        });
        if (!priced && to.unpriced === "leave") return;
        const price = priced?.price ?? l.price;
        const below =
          l.specVersionId === null
            ? null
            : yield* pricing
                .checkMinimum({
                  specVersionId: l.specVersionId,
                  quantity: l.quantity,
                  orderQuantity: l.orderQuantity,
                  price,
                  priceUnitCode: l.priceUnitCode,
                  currency: to.currency,
                  accept: true,
                })
                .pipe(Effect.catchTag("BelowMinimumOrderValue", Effect.die));
        yield* sql`
          UPDATE sales_order_lines SET ${sql.update({
            price,
            price_source: priced?.source ?? "manual",
            price_increase_id: priced?.increaseId ?? null,
            pre_increase_price: priced?.beforePrice ?? null,
            below_min_order_value: below?.minOrderValue ?? null,
            below_min_accepted_by: below?.acceptedBy ?? null,
            rolled_back_increase_id: null,
            rolled_back_from: null,
            rolled_back_at: null,
            rolled_back_by: null,
            rollback_reason: "",
          })}
          WHERE id = ${l.id}
        `;
        if (price === l.price) return;
        yield* sql`
          INSERT INTO sales_order_line_amendments ${sql.insert({
            sales_order_line_id: l.id,
            amended_by: yield* actorId,
            old_quantity: l.quantity,
            new_quantity: l.quantity,
            old_due_on: l.dueOn,
            new_due_on: l.dueOn,
            old_price: l.price,
            new_price: price,
            price_option: "reprice",
            old_cost_price: l.costPrice,
            new_cost_price: l.costPrice,
            wo_no: l.woNo,
            note: to.note,
          })}
        `;
      });

      /**
       * The open lines of an order whose date moves to `orderDate` take the prices on file then.
       * A price typed, rolled back or waiting for approval was agreed for the order and stays, and
       * so does a lot price.
       */
      const repriceFor = Effect.fn("SalesOrderRepo.repriceFor")(function* (
        order: {
          readonly orderNo: number;
          readonly customerCode: string;
          readonly orderDate: string;
          readonly currencyCode: string;
          readonly exchangeRate: number | null;
        },
        orderDate: string,
      ) {
        const billed = yield* billedOn(order.orderNo);
        if (billed !== undefined) {
          return yield* new InvalidState({
            entity: "SalesOrder",
            key: String(order.orderNo),
            message: `Invoice ${billed} bills order ${order.orderNo}, so its lines can't be re-priced`,
          });
        }
        const lines = yield* sql`
          SELECT l.id, l.part_id AS "partId", p.spec_version_id AS "specVersionId",
                 l.quantity::float8 AS quantity, l.due_on::text AS "dueOn",
                 l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                 l.cost_price::float8 AS "costPrice",
                 ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId",
                 (SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = l.id) AS "woNo"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          WHERE l.order_no = ${order.orderNo} AND l.status = 'open'
            AND l.price_source IS DISTINCT FROM 'manual' AND l.rolled_back_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM order_line_price_changes ch
                            WHERE ch.sales_order_line_id = l.id AND ch.status = 'pending')
            AND unit_per(l.price_unit_code) <> 0
          ORDER BY l.line_no
        `.pipe(Effect.flatMap(decodeRedatedLines), Effect.orDie);
        for (const { deliveryAddressId, ...l } of lines) {
          const orderQuantity = l.quantity + (yield* onOrder(order.orderNo, l.partId, l.id));
          yield* repriceLine(
            { ...l, orderQuantity },
            {
              customerCode: order.customerCode,
              asOf: orderDate,
              deliveryAddressId,
              currency: { code: order.currencyCode, rate: order.exchangeRate },
              unpriced: "leave",
              note: `Order date changed from ${dateText(order.orderDate)} to ${dateText(orderDate)}`,
            },
          );
        }
      });

      const updateOrder = Effect.fn("SalesOrderRepo.updateOrder")(function* (
        input: UpdateSalesOrderInput,
      ) {
        yield* Effect.gen(function* () {
          // A new date may re-price the lines, which are locked before their order.
          const order = yield* input.orderDate === undefined
            ? lockOrder(input.orderNo)
            : lockWithLines(input.orderNo);
          if (order.status === "cancelled") yield* requireOpenOrder(order, "it can't be changed");
          if (input.opened !== undefined) {
            yield* refuseChanged(
              { entity: "SalesOrder", key: String(order.orderNo) },
              input,
              yield* Effect.orDie(get(order.orderNo)),
            );
          }
          const patch: Record<string, unknown> = {};
          if (input.customerPo !== undefined) patch.customer_po = input.customerPo;
          if (input.specialInstructions !== undefined) {
            patch.special_instructions = input.specialInstructions;
          }
          const orderDate = input.orderDate ?? order.orderDate;
          const redated = orderDate !== order.orderDate;
          if (redated) {
            const [shipped] = yield* sql<{ id: number }>`
              SELECT l.id FROM sales_order_lines l
              WHERE l.order_no = ${order.orderNo}
                AND (l.despatched_qty > 0 OR EXISTS (
                       SELECT 1 FROM despatch_lines dl
                       JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
                       WHERE dl.sales_order_line_id = l.id AND d.status <> 'cancelled'))
              LIMIT 1
            `;
            if (shipped) {
              return yield* new InvalidState({
                entity: "SalesOrder",
                key: String(order.orderNo),
                message: `Part of order ${order.orderNo} has shipped, so its date can't change`,
              });
            }
            patch.order_date = orderDate;
          }
          if (input.deliveryAddressId !== undefined) {
            if (input.deliveryAddressId !== null) {
              yield* checkDeliveryAddress(input.deliveryAddressId, order.customerCode);
            }
            patch.delivery_address_id = input.deliveryAddressId;
          }
          if (input.contactId !== undefined) {
            if (input.contactId !== null) {
              yield* checkContact(input.contactId, order.customerCode);
            }
            patch.contact_id = input.contactId;
          }
          if (Object.keys(patch).length === 0) return;
          yield* sql`
            UPDATE sales_orders SET ${sql.update(patch)}, updated_at = now()
            WHERE order_no = ${order.orderNo}
          `;
          if (redated && input.repriceLines) yield* repriceFor(order, orderDate);
          if (input.customerPo !== undefined) {
            yield* sql`
              UPDATE sales_order_lines SET customer_po = ${input.customerPo}
              WHERE order_no = ${order.orderNo} AND status = 'open'
            `;
            if (input.updatePendingInvoices) {
              yield* invoicePo(order.orderNo, order.customerPo, input.customerPo);
            }
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.orderNo));
      });

      const lockLine = Effect.fn("SalesOrderRepo.lockLine")(function* (lineId: number) {
        const rows = yield* sql`
          SELECT l.id, l.order_no AS "orderNo", l.line_no AS "lineNo", l.status,
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty", l.part_id AS "partId",
                 p.spec_version_id AS "specVersionId", w.wo_no AS "woNo", w.status AS "woStatus",
                 -- Outwork for its job, unless cancelled or closed unused. An item bought in
                 -- whole is dealt with on cancelling (cancelBoughtInLines).
                 ARRAY(SELECT DISTINCT ol.po_no FROM purchase_order_lines ol
                       WHERE (ol.works_order_no = w.wo_no OR ol.sales_order_line_id = l.id)
                         AND ol.job_operation_id IS NOT NULL
                         AND ol.status <> 'cancelled'
                         AND (ol.status <> 'complete' OR ol.received_qty > 0)
                       ORDER BY ol.po_no) AS "outworkPoNos"
          FROM sales_order_lines l
          JOIN parts p ON p.id = l.part_id
          LEFT JOIN works_orders w ON w.sales_order_line_id = l.id
          WHERE l.id = ${lineId}
          FOR UPDATE OF l
        `.pipe(Effect.flatMap(decodeLineLocks), Effect.orDie);
        const [row] = rows;
        if (!row) return yield* new NotFound({ entity: "SalesOrderLine", key: String(lineId) });
        return row;
      });

      const lineState = (id: number, message: string) =>
        new InvalidState({ entity: "SalesOrderLine", key: String(id), message });

      /**
       * The line's instructions to the floor (exact quantity, disposable pallets, V on flats)
       * print on its jobs' sheets: before they change, voids the copies printed without them, and
       * tells Production.
       */
      const flagsToJobs = Effect.fn("SalesOrderRepo.flagsToJobs")(function* (
        lineId: number,
        to: Pick<UpdateOrderLineInput, "exactQty" | "disposablePallets" | "vOnFlats">,
      ) {
        const [was] = yield* sql<{
          exactQty: boolean;
          disposablePallets: boolean;
          vOnFlats: boolean;
        }>`
          SELECT exact_qty AS "exactQty", disposable_pallets AS "disposablePallets",
                 v_on_flats AS "vOnFlats"
          FROM sales_order_lines WHERE id = ${lineId}
        `.pipe(Effect.orDie);
        const changed = (["exactQty", "disposablePallets", "vOnFlats"] as const)
          .filter((flag) => to[flag] !== undefined && to[flag] !== was?.[flag])
          .map((flag) => `${LINE_INSTRUCTION_LABELS[flag]} ${to[flag] ? "added" : "taken off"}`);
        if (changed.length === 0) return;
        const open = yield* sql<{ woNo: number }>`
          SELECT w.wo_no AS "woNo" FROM works_orders w
          WHERE job_line_id(w.sales_order_line_id, w.split_from_wo_no) = ${lineId}
            AND w.status IN ('open', 'in_progress')
          ORDER BY w.wo_no FOR UPDATE OF w
        `.pipe(Effect.orDie);
        for (const { woNo } of open) {
          const voided = yield* voidJobSheet(sql, woNo, changed.join(", "));
          yield* noteJobChange(sql, woNo, `${changed.join(", ")}.${voided ? REPRINT : ""}`);
        }
      });

      const updateLine = Effect.fn("SalesOrderRepo.updateLine")(function* (
        input: UpdateOrderLineInput,
      ) {
        yield* Effect.gen(function* () {
          const current = yield* lockLine(input.lineId);
          if (current.status !== "open") {
            return yield* lineState(
              current.id,
              `Line ${current.lineNo} of order ${current.orderNo} is ${current.status}, so it can't be changed`,
            );
          }
          if (input.opened !== undefined) {
            yield* refuseChanged(
              { entity: "SalesOrderLine", key: String(current.id) },
              input,
              yield* line(current.id),
            );
          }
          if (input.quantity !== undefined && input.quantity < current.despatchedQty) {
            return yield* new ValidationFailed({
              message: `The quantity cannot go below the ${current.despatchedQty} shipped`,
            });
          }
          if (input.quantity !== undefined) {
            // A call-off schedule calls off the line's quantity; it cannot drop below it.
            const [scheduled] = yield* sql`
              SELECT sum(quantity)::float8 AS value FROM sales_order_call_offs
              WHERE sales_order_line_id = ${current.id}
            `.pipe(Effect.flatMap(decodeNumbers), Effect.orDie);
            if (scheduled?.value != null && input.quantity < scheduled.value) {
              return yield* new ValidationFailed({
                message: `The quantity cannot go below the ${scheduled.value} in its call-off schedule`,
              });
            }
          }
          const patch: Record<string, unknown> = {};
          if (input.planOn !== undefined) patch.plan_on = input.planOn;
          if (input.customerPo !== undefined) patch.customer_po = input.customerPo;
          if (input.deliveryRef !== undefined) patch.delivery_ref = input.deliveryRef;
          if (input.deliveryAddressId !== undefined) {
            const order = yield* lockOrder(current.orderNo);
            const follows = input.deliveryAddressId === order.deliveryAddressId;
            if (!follows && input.deliveryAddressId !== null) {
              yield* checkDeliveryAddress(input.deliveryAddressId, order.customerCode);
            }
            patch.own_ship_to = !follows;
            patch.delivery_address_id = follows ? null : input.deliveryAddressId;
          }
          if (input.description !== undefined) patch.description = input.description;
          if (input.rush !== undefined) patch.rush = input.rush;
          if (input.exactQty !== undefined) patch.exact_qty = input.exactQty;
          if (input.disposablePallets !== undefined) {
            patch.disposable_pallets = input.disposablePallets;
          }
          if (input.vOnFlats !== undefined) patch.v_on_flats = input.vOnFlats;
          if (input.palletPrice !== undefined) patch.pallet_price = input.palletPrice;
          if (Object.keys(patch).length > 0) {
            yield* flagsToJobs(current.id, input);
            yield* sql`UPDATE sales_order_lines SET ${sql.update(patch)} WHERE id = ${current.id}`;
          }
          // Quantity, due date and price are amendments: recorded, with the cost price
          // following the quantity and the job following when nobody has started it.
          if (
            input.quantity !== undefined ||
            input.dueOn !== undefined ||
            input.price !== undefined
          ) {
            yield* amendments
              .apply(current.id, {
                quantity: input.quantity,
                dueOn: input.dueOn,
                priceOption: input.price === undefined ? "keep" : "set",
                price: input.price,
                note: input.priceReason,
                acceptBelowMinimum: input.acceptBelowMinimum,
                lenient: true,
              })
              .pipe(
                // Only changing PO lines needs a permission, and only closing the job asks about
                // its board: a plain edit does neither.
                Effect.catchTags({ Forbidden: Effect.die, BoardOnOrder: Effect.die }),
              );
          }
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${current.orderNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* line(input.lineId);
      });

      /** `cancelLine` in the caller's transaction. */
      const cancelLineIn = Effect.fn("SalesOrderRepo.cancelLineIn")(function* (
        lineId: number,
        boardPo?: CancelLineBoardPo,
        boughtInPo?: CancelLineBoughtInPo,
        madeStock?: CancelLineMadeStock,
      ) {
        yield* Effect.gen(function* () {
          const current = yield* lockLine(lineId);
          if (current.status !== "open") {
            return yield* lineState(
              current.id,
              current.status === "cancelled"
                ? `Line ${current.lineNo} of order ${current.orderNo} is already cancelled`
                : `Line ${current.lineNo} of order ${current.orderNo} is ${current.status}, so it can't be cancelled`,
            );
          }
          if (current.despatchedQty > 0) {
            return yield* lineState(
              current.id,
              "Part of the line has been shipped: amend its quantity down to what was shipped instead",
            );
          }
          // The job first, as bookings, issues, receipts and timers lock it.
          yield* jobs.progressOfLine(current.id);
          if (current.outworkPoNos.length > 0) {
            return yield* lineState(
              current.id,
              `A supplier is doing it on PO ${current.outworkPoNos.join(", ")}: cancel its line on the PO first`,
            );
          }
          // An item bought in whole is cancelled on its PO with the line, when asked to.
          const linked = yield* linkedPurchaseLines(sql, {
            lineId: current.id,
            woNo: current.woNo,
            lock: true,
          });
          yield* cancelBoughtInLines(sql, current.id, linked, boughtInPo);
          yield* sql`UPDATE sales_order_lines SET status = 'cancelled' WHERE id = ${current.id}`;
          yield* closeLineJob(
            { sql, ledger, jobs, kits },
            { lineId: current.id, reason: "Order line cancelled", boardPo, madeStock },
          );
          // The order closes once no line is open.
          yield* sql`
            UPDATE sales_orders so
            SET status = CASE WHEN EXISTS (SELECT 1 FROM sales_order_lines l
                                           WHERE l.order_no = so.order_no
                                             AND l.status = 'complete')
                              THEN 'complete' ELSE 'cancelled' END,
                updated_at = now()
            WHERE so.order_no = ${current.orderNo}
              AND NOT EXISTS (SELECT 1 FROM sales_order_lines l
                              WHERE l.order_no = so.order_no AND l.status = 'open')
          `;
        }).pipe(Effect.catchTag("SqlError", Effect.die));
      });

      const cancelLine = Effect.fn("SalesOrderRepo.cancelLine")(function* (
        lineId: number,
        boardPo?: CancelLineBoardPo,
        boughtInPo?: CancelLineBoughtInPo,
        madeStock?: CancelLineMadeStock,
        repriceOtherLines?: boolean,
      ) {
        yield* Effect.gen(function* () {
          if (!repriceOtherLines) {
            return yield* cancelLineIn(lineId, boardPo, boughtInPo, madeStock);
          }
          const [item] = yield* sql<{ orderNo: number }>`
            SELECT order_no AS "orderNo" FROM sales_order_lines WHERE id = ${lineId}
          `;
          if (item) yield* amendments.lockOrderLines(item.orderNo);
          const { orderNo, partId, quantity } = yield* lockLine(lineId);
          yield* cancelLineIn(lineId, boardPo, boughtInPo, madeStock);
          const left = yield* onOrder(orderNo, partId);
          yield* amendments.repriceOthers({ orderNo, partId, from: left + quantity, to: left });
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* line(lineId);
      });

      const cancelOrder = Effect.fn("SalesOrderRepo.cancelOrder")(function* (
        input: CancelSalesOrderInput,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockWithLines(input.orderNo);
          // Said as it is, so a screen can tell that nothing needed doing.
          if (order.status === "cancelled") {
            return yield* new InvalidState({
              entity: "SalesOrder",
              key: String(order.orderNo),
              message: `Order ${order.orderNo} is already cancelled`,
            });
          }
          yield* requireOpenOrder(order, "it can't be cancelled");
          const open = yield* sql<{ id: number; lineNo: number }>`
            SELECT id, line_no AS "lineNo" FROM sales_order_lines
            WHERE order_no = ${order.orderNo} AND status = 'open' ORDER BY line_no
          `;
          for (const { id, lineNo } of open) {
            // A refusal says which line stopped it: nothing is cancelled then.
            yield* cancelLineIn(id, input.boardPo, input.boughtInPo, input.madeStock).pipe(
              Effect.mapError((error) =>
                error._tag === "InvalidState"
                  ? new InvalidState({
                      entity: error.entity,
                      key: error.key,
                      message: `Line ${lineNo}: ${error.message}`,
                    })
                  : error._tag === "ValidationFailed"
                    ? new ValidationFailed({ message: `Line ${lineNo}: ${error.message}` })
                    : error,
              ),
            );
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(input.orderNo));
      });

      const changeCustomer = Effect.fn("SalesOrderRepo.changeCustomer")(function* (
        input: ChangeOrderCustomerInput,
      ) {
        const { orderNo, customerCode } = input;
        const refuse = (message: string) =>
          new InvalidState({ entity: "SalesOrder", key: String(orderNo), message });
        yield* Effect.gen(function* () {
          const order = yield* lockWithLines(orderNo);
          yield* requireOpenOrder(order, "its customer can't change");
          if (order.customerCode === customerCode) {
            return yield* new ValidationFailed({
              message: `Order ${orderNo} is already for ${customerCode}`,
            });
          }
          const lines = yield* sql`
            SELECT l.id, l.line_no AS "lineNo", l.status, l.part_id AS "partId",
                   p.part_no AS "partNo", p.spec_version_id AS "specVersionId",
                   coalesce(s.customer_code, p.customer_code) AS owner,
                   coalesce(${sql.literal(isHouseAccount("coalesce(s.customer_code, p.customer_code)"))},
                            false) AS house,
                   l.quantity::float8 AS quantity, l.due_on::text AS "dueOn",
                   l.price::float8 AS price, l.price_source AS "priceSource",
                   l.price_unit_code AS "priceUnitCode", l.cost_price::float8 AS "costPrice",
                   (SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = l.id)
                     AS "woNo",
                   (l.despatched_qty > 0 OR EXISTS (
                      SELECT 1 FROM despatch_lines dl
                      JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
                      WHERE dl.sales_order_line_id = l.id AND d.status <> 'cancelled')) AS shipped,
                   EXISTS (SELECT 1 FROM draft_despatch_lines dd
                           JOIN draft_despatches df ON df.draft_no = dd.draft_no
                           WHERE dd.sales_order_line_id = l.id AND df.status = 'open') AS drafted
            FROM sales_order_lines l
            JOIN parts p ON p.id = l.part_id
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN specs s ON s.id = v.spec_id
            WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled'
            ORDER BY l.line_no
          `.pipe(Effect.flatMap(decodeMovingLines), Effect.orDie);
          if (lines.some((l) => l.shipped)) {
            return yield* refuse(
              `Part of order ${orderNo} has shipped, so its customer can't change`,
            );
          }
          const drafted = lines.find((l) => l.drafted);
          if (drafted) {
            return yield* refuse(
              `Line ${drafted.lineNo} is on a draft BOL: cancel the draft first`,
            );
          }
          const billed = yield* billedOn(orderNo);
          if (billed !== undefined) {
            return yield* refuse(
              `Invoice ${billed} bills order ${orderNo}, so its customer can't change`,
            );
          }
          // A complaint and the order it names are the same customer's (`ComplaintRepo`).
          const [complaint] = yield* sql<{ complaintNo: number }>`
            SELECT id AS "complaintNo" FROM complaints WHERE order_no = ${orderNo}
            UNION
            SELECT complaint_id FROM complaint_links
            WHERE order_no = ${orderNo} OR wo_no IN (
              SELECT w.wo_no FROM works_orders w
              JOIN sales_order_lines l ON l.id = job_line_id(w.sales_order_line_id, w.split_from_wo_no)
              WHERE l.order_no = ${orderNo})
            ORDER BY 1 LIMIT 1
          `;
          if (complaint) {
            return yield* refuse(
              `Complaint ${complaint.complaintNo} names order ${orderNo}, so its customer can't change`,
            );
          }
          const customer = yield* customerCanOrder(customerCode, orderNo);
          if (customer.currencyCode !== order.currencyCode) {
            return yield* new ValidationFailed({
              message: `Order ${orderNo} is in ${order.currencyCode} and ${customerCode} buys in ${customer.currencyCode}: cancel it and enter it again for them`,
            });
          }
          const theirs = lines.find((l) => !l.house && l.owner !== customerCode);
          if (theirs) {
            return yield* new ValidationFailed({
              message: `Line ${theirs.lineNo} is for ${theirs.partNo}, an item of ${theirs.owner ?? "nobody"}: put the line on an item of ${customerCode} or a stock item`,
            });
          }
          const deliveryAddressId = input.deliveryAddressId ?? null;
          if (deliveryAddressId !== null) {
            yield* checkDeliveryAddress(deliveryAddressId, customerCode);
          }
          const by = yield* actorId;
          // The acknowledgement went to the wrong customer: theirs is still to send. Whoever
          // ordered is the old customer's contact.
          yield* sql`
            UPDATE sales_orders
            SET customer_code = ${customerCode}, delivery_address_id = ${deliveryAddressId},
                contact_id = NULL, ack_sent_at = NULL, ack_sent_by = NULL, ack_sent_digest = NULL,
                ack_sent_snapshot = NULL,
                updated_at = now()
            WHERE order_no = ${orderNo}
          `;
          // The lines' own ship-tos are the old customer's addresses: they follow the order now.
          yield* sql`
            UPDATE sales_order_lines SET own_ship_to = false, delivery_address_id = NULL
            WHERE order_no = ${orderNo} AND own_ship_to
          `;
          // The old customer's links would show them another customer's order.
          yield* sql`
            UPDATE status_links SET revoked_at = now(), revoked_by = ${by}
            WHERE order_no = ${orderNo} AND revoked_at IS NULL
          `;
          // A price asked for the old customer is not the new one's.
          yield* sql`
            UPDATE order_line_price_changes
            SET status = 'withdrawn', decided_at = now(), decided_by = ${by}
            WHERE status = 'pending' AND sales_order_line_id IN
              (SELECT id FROM sales_order_lines WHERE order_no = ${orderNo})
          `;
          const currency = { code: order.currencyCode, rate: order.exchangeRate };
          for (const l of lines) {
            // A typed price was agreed for this order. One on file was the old customer's: the
            // line takes the new customer's, or keeps it as a typed price when they have none.
            if (l.status !== "open" || l.priceSource === "manual") continue;
            const orderQuantity = lines
              .filter((other) => other.partId === l.partId)
              .reduce((sum, other) => sum + other.quantity, 0);
            yield* repriceLine(
              { ...l, orderQuantity },
              {
                customerCode,
                asOf: order.orderDate,
                deliveryAddressId,
                currency,
                unpriced: "typed",
                note: `Order moved from ${order.customerCode} to ${customerCode}`,
              },
            );
          }
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(orderNo));
      });

      const withPo = Effect.fn("SalesOrderRepo.withPo")(function* (input: ListOrdersWithPoInput) {
        const po = input.customerPo.trim().toLowerCase();
        if (po === "") return [];
        return yield* sql`
          SELECT so.order_no AS "orderNo", so.order_date::text AS "orderDate", so.status
          FROM sales_orders so
          WHERE so.customer_code = ${input.customerCode} AND so.status <> 'cancelled'
            AND so.order_no <> ${input.exceptOrderNo ?? 0}
            AND (lower(btrim(so.customer_po)) = ${po}
                 OR EXISTS (SELECT 1 FROM sales_order_lines l
                            WHERE l.order_no = so.order_no AND l.status <> 'cancelled'
                              AND lower(btrim(l.customer_po)) = ${po}))
          ORDER BY so.order_no DESC LIMIT 5
        `.pipe(Effect.flatMap(decodeOrdersWithPo), Effect.orDie);
      });

      const recordPayment = Effect.fn("SalesOrderRepo.recordPayment")(
        function* (input: RecordOrderPaymentPayload) {
          const note = input.note?.trim() ?? "";
          if (input.receivedOn > businessDate()) {
            return yield* new ValidationFailed({
              message: "The payment date can't be in the future",
            });
          }
          // Nothing paid can only be recorded to let it ship.
          const releases = input.shipAnyway === true || input.amount === 0;
          if (releases && note === "") {
            return yield* new ValidationFailed({
              message:
                input.amount === 0
                  ? "Enter what was paid, or say why the order ships without a payment"
                  : "Say why the order ships before it is all paid",
            });
          }
          const order = yield* lockOrder(input.orderNo);
          if (order.status === "cancelled")
            yield* requireOpenOrder(order, "no payment can be recorded on it");
          yield* sql`
            INSERT INTO order_payments (order_no, received_on, amount, releases, reference, note,
                                        created_by)
            VALUES (${input.orderNo}, ${input.receivedOn}::date, ${input.amount}, ${releases},
                    ${input.reference?.trim() ?? ""}, ${note}, ${yield* actorId})
          `;
          return yield* Effect.orDie(get(input.orderNo));
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const removePayment = Effect.fn("SalesOrderRepo.removePayment")(
        function* (paymentId: number, reason: string) {
          const [removed] = yield* sql<{ orderNo: number }>`
            UPDATE order_payments
            SET removed_at = now(), removed_by = ${yield* actorId}, removed_reason = ${reason}
            WHERE id = ${paymentId} AND removed_at IS NULL
            RETURNING order_no AS "orderNo"
          `;
          if (!removed) {
            return yield* new NotFound({ entity: "OrderPayment", key: String(paymentId) });
          }
          return yield* Effect.orDie(get(removed.orderNo));
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setPriceHold = Effect.fn("SalesOrderRepo.setPriceHold")(function* (
        orderNo: number,
        reason: string | null,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(orderNo);
          if (reason !== null && order.status === "cancelled")
            yield* requireOpenOrder(order, "it can't be put on a price hold");
          yield* sql`
            UPDATE sales_orders SET ${sql.update({
              price_hold_reason: reason ?? "",
              price_hold_by: reason === null ? null : yield* actorId,
            })}, price_hold_at = ${reason === null ? null : sql`now()`}, updated_at = now()
            WHERE order_no = ${orderNo}
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* Effect.orDie(get(orderNo));
      });

      /**
       * Puts the line on another item, in the caller's transaction: `changeItem` commits it,
       * `previewItemChange` rolls it back. `priceMode` says what to do when the new item's price
       * differs from the line's: keep the line's, apply the new one, or ask for it.
       */
      const changeItemIn = Effect.fn("SalesOrderRepo.changeItemIn")(function* (
        input: PreviewOrderLineItemChangeInput,
        priceMode: "keep" | "apply" | "request",
      ) {
        // The line alone is locked, as amending and cancelling it lock it: an open line is on
        // an open order, whose customer changes only with its lines locked (`changeCustomer`).
        const current = yield* lockLine(input.lineId);
        if (current.status !== "open") {
          return yield* lineState(
            current.id,
            `line ${current.lineNo} of order ${current.orderNo} is ${current.status}`,
          );
        }
        const [old] = yield* sql<{
          partNo: string;
          partDescription: string;
          lineDescription: string;
          orderType: string;
          quantity: number;
          customerCode: string;
          lineNo: number;
          price: number;
          palletPrice: number | null;
          costPrice: number;
          priceUnitCode: string;
          unitPer: number;
          dueOn: string;
          orderDate: string;
          deliveryAddressId: number | null;
          currencyCode: string;
          exchangeRate: number | null;
          sampleApproved: boolean;
        }>`
          SELECT p.part_no AS "partNo", p.description AS "partDescription",
                 l.description AS "lineDescription", l.order_type AS "orderType",
                 l.quantity::float8 AS quantity, so.customer_code AS "customerCode",
                 l.line_no AS "lineNo", l.price::float8 AS price,
                 l.pallet_price::float8 AS "palletPrice",
                 l.cost_price::float8 AS "costPrice", l.price_unit_code AS "priceUnitCode",
                 unit_per(l.price_unit_code)::float8 AS "unitPer",
                 l.due_on::text AS "dueOn", so.order_date::text AS "orderDate",
                 ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId",
                 so.currency_code AS "currencyCode",
                 so.exchange_rate::float8 AS "exchangeRate",
                 EXISTS (SELECT 1 FROM spec_versions sv
                         JOIN spec_samples sa ON sa.spec_id = sv.spec_id
                           AND sa.version_no = sv.version_no
                         WHERE sv.id = p.spec_version_id AND sa.status = 'approved')
                   AS "sampleApproved"
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
          JOIN sales_orders so ON so.order_no = l.order_no
          WHERE l.id = ${current.id}
        `.pipe(Effect.orDie);
        const order = { customerCode: old!.customerCode };
        const was = old!.partNo;
        const versions = yield* sql`
          SELECT v.id AS "specVersionId", s.item_no AS "specNo", v.version_no AS "versionNo",
                 v.status, s.customer_code AS "customerCode", v.description,
                 v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                 v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef",
                 s.archived, ${sql.literal(HOUSE_SPEC)} AS house
          FROM specs s
          JOIN spec_versions v ON v.spec_id = s.id
            AND v.version_no = coalesce(${input.versionNo ?? null}::int, s.latest_version)
          WHERE s.item_no = ${input.specNo}
          FOR SHARE OF s FOR UPDATE OF v
        `.pipe(Effect.flatMap(decodeSpecVersions), Effect.orDie);
        const [spec] = versions;
        const key =
          input.versionNo === undefined
            ? String(input.specNo)
            : itemNumber(input.specNo, input.versionNo);
        if (!spec) return yield* new NotFound({ entity: "Spec", key });
        const to = itemNumber(spec.specNo, spec.versionNo);
        if (spec.specVersionId === current.specVersionId) {
          return yield* new ValidationFailed({ message: `the line is already for ${to}` });
        }
        yield* requireOrderable(spec);
        if (!spec.house && spec.customerCode !== order.customerCode) {
          return yield* new ValidationFailed({
            message: `${to} is an item of ${spec.customerCode}, not of the order's customer ${order.customerCode}`,
          });
        }
        const instead = `cancel the line and add ${to} as a new line`;
        if (current.despatchedQty > 0) {
          return yield* lineState(
            current.id,
            `part of the line has been shipped as ${was}: amend its quantity down to what was shipped and add ${to} as a new line`,
          );
        }
        if (old!.orderType === "bought_in" || spec.boughtIn) {
          return yield* lineState(current.id, `a bought-in item can't be swapped: ${instead}`);
        }
        const [kit] = yield* sql<{ value: boolean }>`
          SELECT EXISTS (SELECT 1 FROM spec_components c
                         WHERE c.spec_version_id IN (${current.specVersionId ?? 0},
                                                     ${spec.specVersionId})) AS value
        `.pipe(Effect.orDie);
        if (kit?.value) {
          return yield* lineState(current.id, `a kit's components can't be swapped: ${instead}`);
        }

        const notes: Array<string> = [];
        const job = yield* jobs.progressOfLine(current.id);
        const live = job !== undefined && (job.status === "open" || job.status === "in_progress");
        if (job !== undefined && job.status === "complete") {
          return yield* lineState(
            current.id,
            `job ${job.woNo} is complete, so it stays on ${was}: ${instead}`,
          );
        }
        if (live) {
          if (job.bookings + job.receipts + job.issues > 0) {
            return yield* lineState(
              current.id,
              `job ${job.woNo} has started (bookings, material issued or stock received), so it stays on ${was}: ${instead}; cancelling completes the job as it stands`,
            );
          }
          if (job.splits.length > 0) {
            return yield* lineState(
              current.id,
              `job ${job.woNo} is split (job ${job.splits.join(", ")}), so it stays on ${was}: merge the jobs first`,
            );
          }
          yield* requireNoTimer(sql, { woNo: job.woNo });
          if (job.outworkPoNos.length > 0) {
            return yield* lineState(
              current.id,
              `a supplier is doing work for job ${job.woNo} on PO ${job.outworkPoNos.join(", ")}: cancel its line on the PO first`,
            );
          }
        }

        const partId = yield* finishedPart(spec);
        if (spec.status === "approved") {
          yield* sql`
            UPDATE spec_versions SET status = 'live', updated_at = now()
            WHERE id = ${spec.specVersionId}
          `.pipe(Effect.orDie);
        }
        // The line keeps its price unless asked otherwise: it is what the customer agreed. Its
        // cost follows the item. The new item's price is what order entry would give it.
        const costPrice = (yield* pricing.cost(spec.specVersionId, old!.quantity)) ?? 0;
        const orderQuantity = old!.quantity + (yield* onOrder(current.orderNo, partId, current.id));
        const offered =
          old!.unitPer === 0
            ? null
            : yield* pricing.price({
                specVersionId: spec.specVersionId,
                customerCode: order.customerCode,
                partId,
                quantity: old!.quantity,
                orderQuantity,
                asOf: old!.orderDate,
                deliveryAddressId: old!.deliveryAddressId,
                priceUnitCode: old!.priceUnitCode,
                currency: { code: old!.currencyCode, rate: old!.exchangeRate },
              });
        const newPriceNote =
          old!.unitPer === 0
            ? "A lot price is a fixed sum: the line keeps it."
            : offered
              ? repriceNote(offered, orderQuantity)
              : `${to} has no price on file.`;
        const unitPriceDiffers =
          offered !== null && Math.abs(offered.price - old!.price) >= 0.00005;
        // The price per pallet is the item's as well: a larger item goes on a dearer pallet.
        const [packed] = yield* sql<{ palletPrice: number | null }>`
          SELECT pallet_price::float8 AS "palletPrice" FROM spec_versions
          WHERE id = ${spec.specVersionId}
        `.pipe(Effect.orDie);
        const { price: newPalletPrice } = yield* palletChargeIn(sql, packed?.palletPrice ?? null, {
          code: old!.currencyCode,
          rate: old!.exchangeRate,
        });
        const palletPriceDiffers = newPalletPrice !== old!.palletPrice;
        const priceDiffers = unitPriceDiffers || palletPriceDiffers;
        // A price asked for the item the line was on no longer applies.
        yield* sql`
          UPDATE order_line_price_changes
          SET status = 'withdrawn', decided_at = now(), decided_by = ${yield* actorId}
          WHERE sales_order_line_id = ${current.id} AND status = 'pending'
        `.pipe(Effect.orDie);
        let price: ItemChangePrice = "kept";
        let priceColumns: Record<string, unknown> = {};
        if (priceDiffers && priceMode === "apply") {
          price = "changed";
          priceColumns = {
            pallet_price: newPalletPrice,
            ...(offered !== null && unitPriceDiffers
              ? {
                  price: offered.price,
                  price_source: offered.source,
                  price_increase_id: offered.increaseId,
                  pre_increase_price: offered.beforePrice,
                  rolled_back_increase_id: null,
                  rolled_back_from: null,
                  rolled_back_at: null,
                  rolled_back_by: null,
                  rollback_reason: "",
                }
              : {}),
          };
          yield* sql`
            INSERT INTO sales_order_line_amendments ${sql.insert({
              sales_order_line_id: current.id,
              amended_by: yield* actorId,
              old_quantity: old!.quantity,
              new_quantity: old!.quantity,
              old_due_on: old!.dueOn,
              new_due_on: old!.dueOn,
              old_price: old!.price,
              new_price: unitPriceDiffers ? offered!.price : old!.price,
              price_option: unitPriceDiffers ? "reprice" : "keep",
              old_cost_price: old!.costPrice,
              new_cost_price: costPrice,
              note: `Item changed from ${was} to ${to}: ${newPriceTaken(unitPriceDiffers, palletPriceDiffers)}`,
            })}
          `.pipe(Effect.orDie);
        } else if (priceDiffers && priceMode === "request") {
          price = "awaiting_approval";
          yield* sql`
            INSERT INTO order_line_price_changes ${sql.insert({
              sales_order_line_id: current.id,
              line_no: old!.lineNo,
              from_part_no: was,
              to_part_id: partId,
              old_price: old!.price,
              // Only the price per pallet differs: approving leaves the unit price, and where
              // it came from, as they are.
              new_price: unitPriceDiffers ? offered!.price : old!.price,
              price_source: offered?.source ?? "break",
              price_increase_id: offered?.increaseId ?? null,
              pre_increase_price: offered?.beforePrice ?? null,
              requested_by: yield* actorId,
            })}
          `.pipe(Effect.orDie);
        }
        // A description that was the old item's own follows the item; one typed stays, and a
        // blank one already prints the item's.
        const describedAsItem =
          old!.lineDescription !== "" && old!.lineDescription === old!.partDescription;
        yield* sql`
          UPDATE sales_order_lines
          SET ${sql.update({
            part_id: partId,
            cost_price: costPrice,
            ...(describedAsItem ? { description: spec.description } : {}),
            ...priceColumns,
          })}
          WHERE id = ${current.id}
        `.pipe(Effect.orDie);

        if (live) {
          // The board chosen for the job was for the old item: say so when the sheet differs.
          const [board] = yield* sql<{ sameSheet: boolean; poNos: ReadonlyArray<number> }>`
            SELECT (ov.sheet_deckle_16ths, ov.sheet_chop_16ths, ov.supplier_material_id,
                    ov.stock_board_part_id, ov.inner_supplier_material_id,
                    ov.inner_stock_board_part_id, ov.inner_blank_width_16ths,
                    ov.inner_blank_length_16ths, ov.inner_pieces)
                   IS NOT DISTINCT FROM
                   (nv.sheet_deckle_16ths, nv.sheet_chop_16ths, nv.supplier_material_id,
                    nv.stock_board_part_id, nv.inner_supplier_material_id,
                    nv.inner_stock_board_part_id, nv.inner_blank_width_16ths,
                    nv.inner_blank_length_16ths, nv.inner_pieces) AS "sameSheet",
                   ARRAY(SELECT DISTINCT ol.po_no FROM purchase_order_lines ol
                         JOIN purchase_orders po ON po.po_no = ol.po_no
                         WHERE ol.works_order_no = ${job.woNo} AND po.type = 'board'
                           AND ol.job_operation_id IS NULL
                           AND ol.status IN ('open', 'part_received')
                         ORDER BY ol.po_no) AS "poNos"
            FROM spec_versions ov, spec_versions nv
            WHERE ov.id = ${current.specVersionId ?? 0} AND nv.id = ${spec.specVersionId}
          `.pipe(Effect.orDie);
          // Finished stock of the old item held for the job is not what the job now makes. Freed
          // while the job is still the old item's: it is found by the job's item.
          yield* settleMadeStock(sql, ledger, {
            woNo: job.woNo,
            disposition: "stock",
            reference: `WO ${job.woNo} changed to ${to}`,
          }).pipe(Effect.catchTag("ValidationFailed", Effect.die));
          const moved = yield* jobs.moveToPart({ woNo: job.woNo, partId, partNo: to });
          yield* noteJobChange(
            sql,
            job.woNo,
            `Item ${was} → ${to}.${moved.sheetPrintedAt === null ? "" : REPRINT}`,
          );
          notes.push(
            moved.sheetPrintedAt !== null
              ? `Job ${job.woNo} is now for ${to}: reprint its job sheet. The copy printed ${dateText(businessDate(moved.sheetPrintedAt))} shows ${was} and is void: take it off the floor.`
              : `Job ${job.woNo} is now for ${to}: print its job sheet.`,
          );
          if (moved.stepsReplaced) {
            notes.push(
              `${to} has a different route, so job ${job.woNo}'s steps were replaced with it and planned again: check the planning board.`,
            );
          }
          if (board && !board.sameSheet && board.poNos.length > 0) {
            notes.push(
              `Board for job ${job.woNo} is on order on PO ${board.poNos.join(", ")} for ${was}'s sheet: check it still suits ${to}.`,
            );
          }
        }
        if (old!.sampleApproved) {
          const [sample] = yield* sql<{ approved: boolean }>`
            SELECT EXISTS (SELECT 1 FROM spec_versions sv
                           JOIN spec_samples sa ON sa.spec_id = sv.spec_id
                             AND sa.version_no = sv.version_no
                           WHERE sv.id = ${spec.specVersionId} AND sa.status = 'approved')
                     AS approved
          `.pipe(Effect.orDie);
          if (!sample?.approved) {
            notes.push(
              `The customer approved a sample of ${was}; ${to} has no approved sample: check the change with them.`,
            );
          }
        }
        yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${current.orderNo}`;
        return {
          jobFollowed: live,
          notes,
          price,
          from: was,
          to,
          priceUnitCode: old!.priceUnitCode,
          oldPrice: old!.price,
          newPrice: offered?.price ?? null,
          newPriceNote,
          oldPalletPrice: old!.palletPrice,
          newPalletPrice,
          priceDiffers,
          oldCost: old!.costPrice,
          newCost: costPrice,
        } satisfies ItemChangeOutcome;
      });

      const changeItem = Effect.fn("SalesOrderRepo.changeItem")(function* (
        input: ChangeOrderLineItemInput,
        mayChangePrice: boolean,
      ) {
        const priceMode = !input.useNewPrice ? "keep" : mayChangePrice ? "apply" : "request";
        const result = yield* changeItemIn(input, priceMode).pipe(
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
        );
        return new OrderLineItemChanged({
          line: yield* line(input.lineId),
          jobFollowed: result.jobFollowed,
          notes: result.notes,
          price: result.price,
        });
      });

      /**
       * `changeItem` done and rolled back: what it would refuse, what staff would need to check,
       * and the prices and costs either side, exactly as the change would work them out.
       *
       * It really writes, and only the transaction here undoes that: the call counts as a lookup
       * (`READS_ON_WRITE_PERMISSION`), so `Authentication` opens none around it. Keep
       * `sql.withTransaction` and the `DryRun` failure that rolls it back, or a preview saves.
       */
      const previewItemChange = Effect.fn("SalesOrderRepo.previewItemChange")(function* (
        input: PreviewOrderLineItemChangeInput,
      ) {
        const [names] = yield* sql<{ partNo: string; priceUnitCode: string }>`
          SELECT p.part_no AS "partNo", l.price_unit_code AS "priceUnitCode"
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id WHERE l.id = ${input.lineId}
        `.pipe(Effect.orDie);
        if (!names)
          return yield* new NotFound({ entity: "SalesOrderLine", key: String(input.lineId) });
        const toPartNo =
          input.versionNo === undefined
            ? String(input.specNo)
            : itemNumber(input.specNo, input.versionNo);
        const refused = (message: string) =>
          new OrderLineItemChangePreview({
            fromPartNo: names.partNo,
            toPartNo,
            refusal: message,
            jobFollows: false,
            notes: [],
            priceUnitCode: names.priceUnitCode,
            price: null,
            newPrice: null,
            newPriceNote: "",
            palletPrice: null,
            newPalletPrice: null,
            priceDiffers: false,
            costPrice: null,
            newCostPrice: null,
          });
        return yield* changeItemIn(input, "keep").pipe(
          Effect.flatMap((result) => Effect.fail(new DryRun({ result }))),
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.catchTag("DryRun", ({ result: r }) =>
            Effect.succeed(
              new OrderLineItemChangePreview({
                fromPartNo: r.from,
                toPartNo: r.to,
                refusal: null,
                jobFollows: r.jobFollowed,
                notes: r.notes,
                priceUnitCode: r.priceUnitCode,
                price: r.oldPrice,
                newPrice: r.newPrice,
                newPriceNote: r.newPriceNote,
                palletPrice: r.oldPalletPrice,
                newPalletPrice: r.newPalletPrice,
                priceDiffers: r.priceDiffers,
                costPrice: r.oldCost,
                newCostPrice: r.newCost,
              }),
            ),
          ),
          Effect.catchTag("InvalidState", (e) => Effect.succeed(refused(e.message))),
          Effect.catchTag("ValidationFailed", (e) => Effect.succeed(refused(e.message))),
          Effect.catchTag("NotFound", (e) =>
            e.entity === "SalesOrderLine"
              ? Effect.fail(e)
              : Effect.succeed(refused(`No item ${e.key}.`)),
          ),
        );
      });

      const setCharges = Effect.fn("SalesOrderRepo.setCharges")(function* (
        input: SetOrderChargesInput,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(input.orderNo);
          if (order.status === "cancelled")
            yield* requireOpenOrder(order, "its charges can't be changed");
          const refuse = (message: string) =>
            new InvalidState({ entity: "SalesOrder", key: String(order.orderNo), message });
          // The charges a despatch has not billed yet; the order lock keeps despatches out.
          const unbilled = yield* sql`
            SELECT id, description, value::float8 AS value, charge_type AS "chargeType",
                   recurring, invoiced
            FROM sales_order_charges WHERE order_no = ${order.orderNo} AND NOT invoiced
            ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeCharges), Effect.orDie);
          if (input.basedOn !== undefined) {
            const seen = new Set(input.basedOn);
            if (seen.size !== unbilled.length || unbilled.some((c) => !seen.has(c.id))) {
              return yield* refuse(
                `The charges on order ${order.orderNo} changed since you opened them (one may have been invoiced); reopen them and check`,
              );
            }
          }
          for (const charge of input.charges) {
            // One the order has already may be a charge item retired since.
            if (!unbilled.some((c) => c.chargeType === (charge.chargeType ?? null))) {
              yield* references.check("chargeType", "charge_type", charge.chargeType);
            }
          }
          // Charges bill with the order's despatches, and only a line that is still open and
          // not make-only gets despatched and invoiced. Without one a new or changed charge
          // would never be billed: it goes on a manual invoice instead.
          const [billable] = yield* sql`
            SELECT EXISTS (SELECT 1 FROM sales_order_lines
                           WHERE order_no = ${order.orderNo} AND status = 'open'
                             AND order_type <> 'works_only') AS open
          `.pipe(Effect.flatMap(decodeOpenFlag), Effect.orDie);
          if (!billable?.open) {
            const cents = (v: number) => Math.round(v * 100);
            const left = [...unbilled];
            for (const charge of input.charges) {
              const i = left.findIndex(
                (c) =>
                  c.description === charge.description &&
                  c.value !== null &&
                  cents(c.value) === cents(charge.value) &&
                  c.chargeType === (charge.chargeType ?? null) &&
                  c.recurring === (charge.recurring ?? false),
              );
              if (i < 0) {
                return yield* refuse(
                  `Order ${order.orderNo} has no open line left to ship, so "${charge.description}" would never be invoiced: put it on a manual invoice instead`,
                );
              }
              left.splice(i, 1);
            }
          }
          yield* sql`DELETE FROM sales_order_charges WHERE order_no = ${order.orderNo} AND NOT invoiced`;
          for (const charge of input.charges) {
            yield* sql`
              INSERT INTO sales_order_charges ${sql.insert({
                order_no: order.orderNo,
                description: charge.description,
                value: charge.value,
                charge_type: charge.chargeType ?? null,
                recurring: charge.recurring ?? false,
              })}
            `;
          }
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${order.orderNo}`;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* chargesOf(input.orderNo);
      });

      /**
       * Open lines on an older version of their item than its latest approved or live one, and
       * why any of them must stay (`OutdatedOrderLine`). `changeItem` has the last word.
       */
      const listOutdated = Effect.fn("SalesOrderRepo.listOutdated")(function* (
        input: ListOutdatedOrderLinesInput,
      ) {
        const where = [sql`l.status = 'open'`, sql`NOT s.archived`];
        if (input.orderNo !== undefined) where.push(sql`l.order_no = ${input.orderNo}`);
        if (input.woNo !== undefined) where.push(sql`w.wo_no = ${input.woNo}`);
        if (input.specNo !== undefined) where.push(sql`s.item_no = ${input.specNo}`);
        const rows = yield* sql`
          SELECT l.id AS "lineId", l.order_no AS "orderNo", l.line_no AS "lineNo",
                 so.customer_code AS "customerCode", c.name AS "customerName",
                 p.part_no AS "partNo", s.item_no AS "specNo", v.version_no AS "versionNo",
                 so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
                 lt.version_no AS "latestVersionNo",
                 greatest(l.quantity - l.despatched_qty, 0)::float8 AS "outstandingQty",
                 l.due_on::text AS "dueOn", w.wo_no AS "woNo", w.status AS "jobStatus",
                 l.despatched_qty::float8 AS "despatchedQty",
                 (l.order_type = 'bought_in' OR v.bought_in OR lv.bought_in) AS "boughtIn",
                 EXISTS (SELECT 1 FROM spec_components k
                         WHERE k.spec_version_id IN (v.id, lv.id)) AS kit,
                 (w.wo_no IS NOT NULL AND (
                    EXISTS (SELECT 1 FROM production_bookings b
                            JOIN job_operations o ON o.id = b.job_operation_id
                            WHERE o.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM job_receipts r WHERE r.wo_no = w.wo_no)
                    OR EXISTS (SELECT 1 FROM material_issues i WHERE i.wo_no = w.wo_no)))
                   AS "jobStarted"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN customers c ON c.code = so.customer_code
          JOIN parts p ON p.id = l.part_id
          JOIN spec_versions v ON v.id = p.spec_version_id
          JOIN specs s ON s.id = v.spec_id
          JOIN LATERAL (SELECT max(x.version_no) AS version_no FROM spec_versions x
                        WHERE x.spec_id = v.spec_id AND x.status IN ('approved', 'live')) lt
            ON lt.version_no > v.version_no
          JOIN spec_versions lv ON lv.spec_id = v.spec_id AND lv.version_no = lt.version_no
          LEFT JOIN works_orders w ON w.sales_order_line_id = l.id
          WHERE ${sql.and(where)}
          ORDER BY l.order_no, l.line_no
          LIMIT 500
        `.pipe(Effect.flatMap(decodeOutdated), Effect.orDie);
        return rows.map((row) => {
          const partNo = row.partNo;
          const lockedReason =
            row.jobStatus === "complete"
              ? `Job ${row.woNo} is complete, so the line stays on ${partNo}.`
              : row.jobStarted && row.jobStatus !== "cancelled"
                ? `Job ${row.woNo} has started (production booked, board issued or stock received), so it stays on ${partNo}.`
                : row.despatchedQty > 0
                  ? `Part of the line has shipped as ${partNo}, so it stays on it.`
                  : row.boughtIn
                    ? "A bought-in line stays on its item."
                    : row.kit
                      ? "A kit line stays on its item."
                      : null;
          return new OutdatedOrderLine({
            lineId: row.lineId,
            orderNo: row.orderNo,
            lineNo: row.lineNo,
            customerCode: row.customerCode,
            customerName: row.customerName,
            partNo,
            specNo: row.specNo,
            versionNo: row.versionNo,
            currencyCode: row.currencyCode,
            exchangeRate: row.exchangeRate,
            latestVersionNo: row.latestVersionNo,
            latestPartNo: itemNumber(row.specNo, row.latestVersionNo),
            outstandingQty: row.outstandingQty,
            dueOn: row.dueOn,
            woNo: row.woNo,
            lockedReason,
          });
        });
      });

      /**
       * Approves or rejects a new item's price awaiting approval: approved, the line takes it
       * (recorded as an amendment); rejected, it keeps its own.
       */
      const decidePriceChange = Effect.fn("SalesOrderRepo.decidePriceChange")(function* (
        input: DecideOrderLinePriceChangeInput,
      ) {
        const lineId = yield* Effect.gen(function* () {
          const [change] = yield* sql`
            SELECT pc.id, pc.status, pc.sales_order_line_id AS "lineId",
                   pc.to_part_id AS "toPartId", tp.part_no AS "toPartNo",
                   pc.from_part_no AS "fromPartNo",
                   pc.new_price::float8 AS "newPrice", pc.price_source AS "priceSource",
                   (${sql.literal(PALLET_PRICE_IN("tv", "so"))})::float8 AS "newPalletPrice",
                   l.pallet_price::float8 AS "palletPrice",
                   pc.price_increase_id AS "priceIncreaseId",
                   pc.pre_increase_price::float8 AS "preIncreasePrice",
                   pc.kind, pc.reason, pc.requested_by AS "requestedBy",
                   l.price_unit_code AS "priceUnitCode", so.currency_code AS "currencyCode",
                   so.exchange_rate::float8 AS "exchangeRate",
                   tp.spec_version_id AS "specVersionId",
                   l.order_no AS "orderNo", l.line_no AS "lineNo", l.status AS "lineStatus",
                   l.part_id AS "linePartId", l.price::float8 AS price,
                   l.cost_price::float8 AS "costPrice", l.quantity::float8 AS quantity,
                   l.due_on::text AS "dueOn"
            FROM order_line_price_changes pc
            JOIN sales_order_lines l ON l.id = pc.sales_order_line_id
            JOIN sales_orders so ON so.order_no = l.order_no
            JOIN parts tp ON tp.id = pc.to_part_id
            LEFT JOIN spec_versions tv ON tv.id = tp.spec_version_id
            WHERE pc.id = ${input.id}
            FOR UPDATE OF pc, l
          `.pipe(Effect.flatMap(decodePriceChangeLocks), Effect.orDie);
          if (!change) {
            return yield* new NotFound({ entity: "OrderLinePriceChange", key: String(input.id) });
          }
          const refuse = (message: string) =>
            new InvalidState({ entity: "OrderLinePriceChange", key: String(change.id), message });
          if (change.status !== "pending") {
            return yield* refuse(
              `The price change for line ${change.lineNo} was already ${change.status}`,
            );
          }
          const cut = change.kind === "cut";
          // Whoever may approve a quote at that price, not everyone who may set prices.
          if (cut && !(yield* cuts.mayDecide)) {
            return yield* new Forbidden({ permission: "quotes.approve" });
          }
          const by = yield* actorId;
          if (input.approve) {
            if (change.lineStatus !== "open") {
              return yield* refuse(`Line ${change.lineNo} is ${change.lineStatus}`);
            }
            if (change.linePartId !== change.toPartId) {
              return yield* refuse(`Line ${change.lineNo} is no longer for ${change.toPartNo}`);
            }
            const repriced = Math.abs(change.newPrice - change.price) >= 0.00005;
            const newPalletPrice = cut ? change.palletPrice : change.newPalletPrice;
            // Whoever typed it accepted a line under its minimum order value.
            const below =
              cut && change.specVersionId !== null
                ? yield* pricing
                    .checkMinimum({
                      specVersionId: change.specVersionId,
                      quantity: change.quantity,
                      orderQuantity:
                        change.quantity +
                        (yield* onOrder(change.orderNo, change.linePartId, change.lineId)),
                      price: change.newPrice,
                      priceUnitCode: change.priceUnitCode,
                      currency: { code: change.currencyCode, rate: change.exchangeRate },
                      accept: true,
                    })
                    .pipe(Effect.orDie)
                : null;
            yield* sql`
              UPDATE sales_order_lines
              SET ${sql.update({
                pallet_price: newPalletPrice,
                ...(cut
                  ? {
                      below_min_order_value: below?.minOrderValue ?? null,
                      below_min_accepted_by: below?.acceptedBy ?? null,
                    }
                  : {}),
                ...(repriced
                  ? {
                      price: change.newPrice,
                      price_source: change.priceSource,
                      price_increase_id: change.priceIncreaseId,
                      pre_increase_price: change.preIncreasePrice,
                      rolled_back_increase_id: null,
                      rolled_back_from: null,
                      rolled_back_at: null,
                      rolled_back_by: null,
                      rollback_reason: "",
                    }
                  : {}),
              })}
              WHERE id = ${change.lineId}
            `.pipe(Effect.orDie);
            yield* sql`
              INSERT INTO sales_order_line_amendments ${sql.insert({
                sales_order_line_id: change.lineId,
                amended_by: by,
                old_quantity: change.quantity,
                new_quantity: change.quantity,
                old_due_on: change.dueOn,
                new_due_on: change.dueOn,
                old_price: change.price,
                new_price: change.newPrice,
                price_option: repriced ? (cut ? "set" : "reprice") : "keep",
                old_cost_price: change.costPrice,
                new_cost_price: change.costPrice,
                note: cut
                  ? `Price below the one on file, approved. Reason: ${change.reason}`
                  : `Item changed from ${change.fromPartNo} to ${change.toPartNo}: ${newPriceTaken(repriced, newPalletPrice !== change.palletPrice)}, approved`,
              })}
            `.pipe(Effect.orDie);
          }
          yield* sql`
            UPDATE order_line_price_changes
            SET status = ${input.approve ? "approved" : "rejected"}, decided_at = now(),
                decided_by = ${by}
            WHERE id = ${change.id}
          `.pipe(Effect.orDie);
          yield* sql`UPDATE sales_orders SET updated_at = now() WHERE order_no = ${change.orderNo}`;
          if (cut) yield* cuts.answered(change, change.requestedBy, input.approve);
          return change.lineId;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* line(lineId);
      });

      const rollBackPrices = Effect.fn("SalesOrderRepo.rollBackPrices")(function* (
        input: RollBackOrderLinePricesInput,
      ) {
        const reason = input.reason.trim();
        if (reason === "") {
          return yield* new ValidationFailed({ message: "Give the reason for the exception" });
        }
        const ids = [...new Set(input.lineIds)];
        const by = yield* actorId;
        yield* Effect.gen(function* () {
          const locked = yield* sql`
            SELECT id, order_no AS "orderNo", line_no AS "lineNo", status,
                   price_increase_id AS "priceIncreaseId",
                   pre_increase_price::float8 AS "preIncreasePrice"
            FROM sales_order_lines WHERE ${sql.in("id", ids)}
            ORDER BY id FOR UPDATE
          `.pipe(Effect.flatMap(decodeRollbackLocks), Effect.orDie);
          const missing = ids.find((id) => !locked.some((l) => l.id === id));
          if (missing !== undefined) {
            return yield* new NotFound({ entity: "SalesOrderLine", key: String(missing) });
          }
          for (const l of locked) {
            const name = `Order ${l.orderNo} line ${l.lineNo}`;
            if (l.status !== "open") return yield* lineState(l.id, `${name} is ${l.status}`);
            if (l.priceIncreaseId === null || l.preIncreasePrice === null) {
              return yield* lineState(l.id, `${name} is not priced at a price increase`);
            }
          }
          yield* sql`
            UPDATE sales_order_lines
            SET rolled_back_increase_id = price_increase_id, rolled_back_from = price,
                price = pre_increase_price, rolled_back_at = now(), rolled_back_by = ${by},
                rollback_reason = ${reason}, price_increase_id = NULL, pre_increase_price = NULL
            WHERE ${sql.in("id", ids)}
          `;
          yield* sql`
            UPDATE sales_orders SET updated_at = now()
            WHERE order_no IN (SELECT order_no FROM sales_order_lines WHERE ${sql.in("id", ids)})
          `;
        }).pipe(sql.withTransaction, Effect.catchTag("SqlError", Effect.die));
        return yield* sql`
          SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)}
          WHERE ${sql.in("l.id", ids)} ORDER BY l.order_no, l.line_no
        `.pipe(Effect.flatMap(decodeLines), Effect.orDie);
      });

      return SalesOrderRepo.of({
        rollBackPrices,
        list,
        page,
        listLines,
        get,
        createFromSpec,
        placeLine,
        openOrder,
        addLine,
        updateOrder,
        updateLine,
        cancelLine,
        cancelOrder,
        changeCustomer,
        withPo,
        recordPayment,
        removePayment,
        setPriceHold,
        changeItem,
        previewItemChange,
        listOutdated,
        decidePriceChange,
        setCharges,
      });
    }),
  );
}
