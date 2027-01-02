import {
  businessDate,
  dateText,
  type EnterSalesOrderInput,
  Forbidden,
  type ItemChangePrice,
  ItemNo,
  itemNumber,
  OrderLineItemChanged,
  OrderLineItemChangePreview,
  OrderLinePriceChange,
  OrderLinePriceCut,
  OrderPrepayment,
  OrderWithPo,
  OutdatedOrderLine,
  PriceSource,
  roundLinePrice,
  SalesOrder,
  SalesOrderCharge,
  SalesOrderLine,
  SalesOrderLineAmendment,
  SalesOrderLineCreated,
  type SalesOrderRpcs,
  SalesOrderSummary,
  type SalesOrderType,
  type salesOrderSorts,
} from "@rl-one/domain";
import { LINE_INSTRUCTION_LABELS } from "@rl-one/domain/literals";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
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
import { LINE_VALUE, OUTSTANDING_VALUE } from "../shared/LineValue.ts";
import { ADDRESS_COUNTRY, LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { keysetPage, type SortKey, wordKeys } from "../shared/Paging.ts";
import type { Payloads } from "../shared/payload.ts";
import { References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowAs, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { given, oneOr, onlyGiven } from "../shared/sqlParts.ts";
import { ORDER_STAGE } from "../summaries/orderStageSql.ts";
import { orderUndelivered } from "../transport/deliveryProblems.ts";
import { ACK_CHANGED } from "./ackChanged.ts";
import { closeLineJob } from "./closeLineJob.ts";
import {
  currencyOf,
  isForeign,
  palletChargeIn,
  type SaleCurrency,
  saleCurrencyFor,
} from "./currency.ts";
import { DATE_MOVE_JSON } from "./dateMoves.ts";
import { nextDueOn } from "./deliveries.ts";
import {
  minimumColumns,
  NOT_ROLLED_BACK,
  priceColumns,
  recordAmendment,
  touchOrder,
} from "./lineSaves.ts";
import { cancelBoughtInLines, linkedPurchaseLines } from "./linkedPurchases.ts";
import { OrderLineAmendments, repriceNote } from "./OrderLineAmendments.ts";
import { OrderPriceCuts } from "./OrderPriceCuts.ts";
import {
  type LinePricing,
  manualPrice,
  OrderPricing,
  type PriceOnFile,
  type PriceQuery,
} from "./OrderPricing.ts";
import { ORDER_QUOTES } from "./orderQuotes.ts";
import { orderTaken } from "./orderTaken.ts";
import { PART_PAID, PREPAYMENT_DUE, PREPAYMENT_JSON } from "./prepayment.ts";
import { asPieceUnit, typedLinePrice } from "./priceUnits.ts";

type Sent = Payloads<typeof SalesOrderRpcs>;

/** Who member of staff `id` is: their name, else their email. */
const STAFF_NAME = (id: string) =>
  `(SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u WHERE u.id = ${id})`;

/** The name of customer price increase `id`. */
const INCREASE_NAME = (id: string) =>
  `(SELECT pi.name FROM price_increases pi WHERE pi.id = ${id})`;

/** Line `l`'s own job. */
const JOB_NO = "(SELECT w.wo_no FROM works_orders w WHERE w.sales_order_line_id = l.id)";

/** Any of line `l` has shipped, or is on a BOL. */
const SHIPPED = `(l.despatched_qty > 0 OR EXISTS (
  SELECT 1 FROM despatch_lines dl
  JOIN despatch_notes d ON d.despatch_no = dl.despatch_no
  WHERE dl.sales_order_line_id = l.id AND d.status <> 'cancelled'))`;

/** Spec version `versionId` has a sample its customer approved. */
const SAMPLE_APPROVED = (versionId: string) => `EXISTS (
  SELECT 1 FROM spec_versions sv
  JOIN spec_samples sa ON sa.spec_id = sv.spec_id AND sa.version_no = sv.version_no
  WHERE sv.id = ${versionId} AND sa.status = 'approved')`;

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
  ${LINE_VALUE()}::float8 AS "lineValue",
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
  l.status, ${JOB_NO} AS "worksOrderNo",
  ${PLANNED_TRIP} AS "plannedTrip",
  l.price_source AS "priceSource", l.price_increase_id AS "priceIncreaseId",
  ${INCREASE_NAME("l.price_increase_id")} AS "priceIncreaseName",
  l.pre_increase_price::float8 AS "preIncreasePrice",
  l.rolled_back_at AS "rolledBackAt",
  ${STAFF_NAME("l.rolled_back_by")} AS "rolledBackBy",
  l.rollback_reason AS "rollbackReason",
  ${INCREASE_NAME("l.rolled_back_increase_id")} AS "rolledBackIncreaseName",
  l.rolled_back_from::float8 AS "rolledBackFrom",
  l.below_min_order_value::float8 AS "belowMinOrderValue",
  l.exact_qty AS "exactQty", l.disposable_pallets AS "disposablePallets",
  l.v_on_flats AS "vOnFlats", l.rush, ${DATE_MOVE_JSON("l")} AS "dateMove",
  ${STAFF_NAME("l.below_min_accepted_by")} AS "belowMinAcceptedBy",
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

const readLines = rowsAs(SalesOrderLine);
const readSummaries = rowsAs(SalesOrderSummary);
const readCharges = rowsAs(SalesOrderCharge);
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
          ${STAFF_NAME("pc.requested_by")} AS "requestedBy"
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
          ${STAFF_NAME("pc.requested_by")} AS by, ${STAFF_NAME("pc.decided_by")} AS "decidedBy"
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

/** What a line `l` of part `p` is priced from. */
const PRICED_COLUMNS = `
  l.id, l.part_id AS "partId", p.spec_version_id AS "specVersionId",
  l.quantity::float8 AS quantity, l.due_on::text AS "dueOn", l.price::float8 AS price,
  l.price_unit_code AS "priceUnitCode", l.cost_price::float8 AS "costPrice"`;
const pricedFields = {
  id: Schema.Int,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  quantity: Schema.Number,
  dueOn: Schema.String,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  costPrice: Schema.Number,
};
const currencyFields = {
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
};

/** An order's lines as `changeCustomer` checks and re-prices them. */
const readMovingLines = rowsOf({
  ...pricedFields,
  lineNo: Schema.Int,
  status: Schema.String,
  partNo: Schema.String,
  owner: Schema.NullOr(Schema.String),
  house: Schema.Boolean,
  priceSource: Schema.NullOr(Schema.String),
  woNo: Schema.NullOr(Schema.Int),
  shipped: Schema.Boolean,
  drafted: Schema.Boolean,
});
const readRedatedLines = rowsOf({
  ...pricedFields,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
});
/** A line as putting it on another item reads it. */
const readSwappedLine = rowAs(
  Schema.Struct({
    ...pricedFields,
    ...currencyFields,
    partNo: Schema.String,
    partDescription: Schema.String,
    description: Schema.String,
    orderType: Schema.String,
    customerCode: Schema.String,
    palletPrice: Schema.NullOr(Schema.Number),
    unitPer: Schema.Number,
    orderDate: Schema.String,
    deliveryAddressId: Schema.NullOr(Schema.Int),
    sampleApproved: Schema.Boolean,
  }),
);
const readIds = rowsOf({ id: Schema.Int });
const readNumber = rowAs(Schema.Struct({ value: Schema.Number }));
const readFlag = rowAs(Schema.Struct({ value: Schema.Boolean }));

const readRollbackLocks = rowsOf({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  priceIncreaseId: Schema.NullOr(Schema.Int),
  preIncreasePrice: Schema.NullOr(Schema.Number),
});

const SpecVersionRow = Schema.Struct({
  specVersionId: Schema.Int,
  specNo: ItemNo,
  versionNo: Schema.Int,
  status: Schema.String,
  customerCode: Schema.String,
  description: Schema.String,
  boughtIn: Schema.Boolean,
  priceUnitCode: Schema.String,
  /** In Canadian dollars. */
  palletPrice: Schema.NullOr(Schema.Number),
  deliveryAddressId: Schema.NullOr(Schema.Int),
  customerRef: Schema.String,
  archived: Schema.Boolean,
  /** The spec's customer is the house account: a stock item any customer may order. */
  house: Schema.Boolean,
});
type SpecVersion = typeof SpecVersionRow.Type;
const readSpecVersions = rowsAs(SpecVersionRow);

const readOutdated = rowsOf({
  ...Struct.omit(OutdatedOrderLine.fields, ["latestPartNo", "lockedReason"]),
  jobStatus: Schema.NullOr(Schema.String),
  despatchedQty: Schema.Number,
  boughtIn: Schema.Boolean,
  kit: Schema.Boolean,
  jobStarted: Schema.Boolean,
});

const readPriceChangeLocks = rowsOf({
  ...pricedFields,
  ...currencyFields,
  changeId: Schema.Int,
  status: Schema.String,
  kind: Schema.Literals(["item", "cut"]),
  reason: Schema.String,
  requestedBy: Schema.NullOr(Schema.String),
  toPartId: Schema.Int,
  toPartNo: Schema.String,
  fromPartNo: Schema.String,
  newPrice: Schema.Number,
  newPalletPrice: Schema.NullOr(Schema.Number),
  priceSource: PriceSource,
  priceIncreaseId: Schema.NullOr(Schema.Int),
  preIncreasePrice: Schema.NullOr(Schema.Number),
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  lineStatus: Schema.String,
  palletPrice: Schema.NullOr(Schema.Number),
});

/** What a line took from its new item, for the order's line changes. */
const newPriceTaken = (unitPrice: boolean, palletPrice: boolean) =>
  unitPrice && palletPrice
    ? "the new item's price and price per pallet"
    : palletPrice
      ? "the new item's price per pallet"
      : "the new item's price";

/** Ends a preview's transaction, so it rolls back, carrying what the change would do. */
class DryRun extends Data.TaggedError("DryRun")<{ readonly would: OrderLineItemChangePreview }> {}

const readCustomers = rowsOf({
  code: Schema.String,
  accountType: Schema.String,
  creditStatus: Schema.String,
  currencyCode: Schema.String,
  houseAccount: Schema.Boolean,
});

const OrderHeader = Schema.Struct({
  ...currencyFields,
  orderNo: Schema.Int,
  customerCode: Schema.String,
  status: Schema.String,
  customerPo: Schema.String,
  orderDate: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
});
export type OrderHeader = typeof OrderHeader.Type;
const readHeaders = rowsAs(OrderHeader);

const readParts = rowsOf({
  id: Schema.Int,
  kind: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  specVersionId: Schema.NullOr(Schema.Int),
  description: Schema.String,
  /** Owned by the house account: a stock item any customer may order. */
  house: Schema.Boolean,
});

const readLineLocks = rowsOf({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  status: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  partId: Schema.Int,
  specVersionId: Schema.NullOr(Schema.Int),
  woNo: Schema.NullOr(Schema.Int),
  outworkPoNos: Schema.Array(Schema.Int),
});

/** An order holds lines 1..99: works orders are numbered order x 100 + line. */
const MAX_LINES = 99;

/** Refuses an order that is complete or cancelled, and says `so` what that stops. */
export const requireOpenOrder = (order: OrderHeader, so: string) =>
  order.status === "open"
    ? Effect.void
    : Effect.fail(
        invalidState(
          "SalesOrder",
          order.orderNo,
          `Order ${order.orderNo} is ${order.status}, so ${so}`,
        ),
      );

/** `requireOpenOrder` for what a complete order still takes. */
const requireNotCancelled = (order: OrderHeader, so: string) =>
  order.status === "cancelled" ? requireOpenOrder(order, so) : Effect.void;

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

/** An item as its refusals name it: with its version when one was asked for. */
const itemKey = ({
  specNo,
  versionNo,
}: Pick<Sent["previewOrderLineItemChange"], "specNo" | "versionNo">) =>
  versionNo === undefined ? String(specNo) : itemNumber(specNo, versionNo);

/** What a new line is, beyond what was asked for it. */
interface NewLine {
  readonly orderNo: number;
  readonly spec: SpecVersion;
  readonly orderType: SalesOrderType;
  readonly description: string;
  /** What it was priced from, in the order's currency. */
  readonly query: PriceQuery & {
    readonly specVersionId: number;
    readonly partId: number;
    readonly currency: SaleCurrency;
  };
  /** The price asked for. */
  readonly asked: LinePricing;
  /** The price on file a typed one is held against; omitted looks it up, null asks nothing. */
  readonly onFile?: PriceOnFile | null | undefined;
  /** As `ChosenPrice`'s. */
  readonly finalPrice?: number | undefined;
  readonly palletPrice?: number | null | undefined;
  /** A ship-to of its own (null inside is the account's address); omitted follows the order. */
  readonly shipTo?: { readonly deliveryAddressId: number | null } | undefined;
}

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
export class SalesOrderRepo extends Context.Service<SalesOrderRepo>()(
  "rl-one/sales/SalesOrderRepo",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const references = yield* References;
      const jobs = yield* JobFactory;
      const amendments = yield* OrderLineAmendments;
      const kits = yield* KitJobs;
      const prices = yield* OrderPricing;
      const cuts = yield* OrderPriceCuts;
      const ledger = yield* StockLedger;

      const linesWhere = (which: Statement.Fragment) =>
        sql`
          SELECT ${sql.literal(LINE_COLUMNS)} FROM ${sql.literal(LINE_FROM)} WHERE ${which}
        `.pipe(readLines);
      const line = (id: number) => Effect.map(linesWhere(sql`l.id = ${id}`), ([row]) => row!);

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
                 ${sql.literal(STAFF_NAME("h.price_hold_by"))} AS "heldBy",
                 ${sql.literal(PREPAYMENT_JSON("h"))} AS prepayment
          FROM sales_orders h JOIN customers c ON c.code = h.customer_code
          LEFT JOIN auth_user u ON u.id = h.ack_sent_by
          LEFT JOIN contacts ct ON ct.id = h.contact_id
          WHERE h.order_no = ${orderNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* notFound("SalesOrder", orderNo);
        const charges = yield* decodeJsonCharges(row.charges);
        return yield* decodeOrder({
          ...row,
          lines: yield* decodeJsonLines(row.lines),
          charges,
          amendments: yield* decodeJsonAmendments(row.amendments),
          priceChanges: yield* decodeJsonPriceChanges(row.priceChanges),
          priceCuts: yield* decodeJsonPriceCuts(row.priceCuts),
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

      /** An order that is there, as it stands after a save. */
      const saved = (orderNo: number) => Effect.orDie(get(orderNo));

      /** The conditions both `list` and `page` take, on the `so` of `orderSummaries`. */
      const orderFilters = (input: Sent["listSalesOrders"] | Sent["pageSalesOrders"]) =>
        given(
          input.customerCode !== undefined && sql`so.customer_code = ${input.customerCode}`,
          input.status !== undefined && sql`so.status = ${input.status}`,
          input.fromDate !== undefined && sql`so.order_date >= ${input.fromDate}::date`,
          input.toDate !== undefined && sql`so.order_date <= ${input.toDate}::date`,
          input.awaitingAcknowledgement && sql`so.status = 'open' AND so.acknowledgement <> 'sent'`,
        );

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
                   coalesce(sum(${sql.literal(LINE_VALUE())})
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
        `.pipe(readSummaries);

      const list = Effect.fn("SalesOrderRepo.list")(function* (input: Sent["listSalesOrders"]) {
        return yield* orderSummaries(
          orderFilters(input),
          sql.literal("so.order_date DESC, so.order_no DESC"),
          listLimit(input.limit),
          input.offset ?? 0,
        );
      });

      const page = Effect.fn("SalesOrderRepo.page")(function* (
        input: Sent["pageSalesOrders"] & Followed,
      ) {
        const pattern = input.search?.trim() && containsPattern(input.search);
        const priceFlags = {
          typed: sql`EXISTS (SELECT 1 FROM sales_order_lines l
                             WHERE l.order_no = so.order_no
                               AND ${sql.literal(TYPED_PRICE("l"))})`,
          held: sql`so.price_hold_at IS NOT NULL`,
          unpaid: sql.literal(PREPAYMENT_DUE("so")),
        };
        const sort = input.sort ?? { by: "orderDate", desc: true };
        const paging = keysetPage(sql, orderSortKeys[sort.by], {
          after: input.after,
          limit: input.limit,
          flip: sort.desc,
        });
        const where = given(
          ...orderFilters(input),
          ...followFilters(sql, input, { customer: "so.customer_code", order: "so.order_no" }),
          // A PO given for one line counts too: the order may have none of its own.
          pattern &&
            sql`(so.order_no::text ILIKE ${pattern} OR so.customer_po ILIKE ${pattern}
                 OR EXISTS (SELECT 1 FROM sales_order_lines l
                            WHERE l.order_no = so.order_no AND l.customer_po ILIKE ${pattern})
                 OR ${customerMatches(sql, "so.customer_code", pattern)})`,
          input.taken && sql.literal(orderTaken()),
          input.statuses?.length && sql`so.status IN ${sql.in(input.statuses)}`,
          input.acknowledgements?.length &&
            sql`so.acknowledgement IN ${sql.in(input.acknowledgements)}`,
          input.repCodes?.length && sql`coalesce(so.rep_code, '') IN ${sql.in(input.repCodes)}`,
          input.dueBy !== undefined &&
            sql`so.status = 'open' AND EXISTS (
                  SELECT 1 FROM sales_order_lines l
                  WHERE l.order_no = so.order_no AND l.status = 'open'
                    AND ${sql.literal(NEXT_DUE)} <= ${input.dueBy}::date)`,
          input.stages?.length &&
            sql`so.status = 'open'
                AND ${sql.literal(ORDER_STAGE("so.order_no"))} IN ${sql.in(input.stages)}`,
          input.priceFlags?.length &&
            sql`(${sql.or(input.priceFlags.map((flag) => priceFlags[flag]))})`,
          paging.where,
        );
        const rows = yield* orderSummaries(where, paging.orderBy, paging.limit);
        return paging.page(rows);
      });

      const listLines = Effect.fn("SalesOrderRepo.listLines")(function* (
        input: Sent["listOrderLines"] & Followed,
      ) {
        const where = given(
          ...followFilters(sql, input, { customer: "so.customer_code", order: "l.order_no" }),
          input.customerCode !== undefined && sql`so.customer_code = ${input.customerCode}`,
          input.partId !== undefined && sql`l.part_id = ${input.partId}`,
          input.specNo !== undefined && sql`s.item_no = ${input.specNo}`,
          input.status !== undefined && sql`l.status = ${input.status}`,
          input.outstandingOnly && sql`l.status = 'open' AND l.quantity > l.despatched_qty`,
          input.dueFrom !== undefined && sql`${sql.literal(NEXT_DUE)} >= ${input.dueFrom}::date`,
          input.dueTo !== undefined && sql`${sql.literal(NEXT_DUE)} <= ${input.dueTo}::date`,
          input.orderedFrom !== undefined && sql`so.order_date >= ${input.orderedFrom}::date`,
          input.orderedTo !== undefined && sql`so.order_date <= ${input.orderedTo}::date`,
          input.priceIncreaseId !== undefined &&
            sql`(l.price_increase_id = ${input.priceIncreaseId} OR l.rolled_back_increase_id = ${input.priceIncreaseId})`,
          input.convertedQuotesOnly && sql.literal(CONVERTED_QUOTE),
        );
        return yield* linesWhere(sql`${sql.and(where)}
          ORDER BY "nextDueOn", l.order_no, l.line_no
          LIMIT ${listLimit(input.limit)} OFFSET ${input.offset ?? 0}`);
      });

      /**
       * Prospects never order; an account on stop only with a credit override (PCKs017) that
       * lets this order through: `orderNo` for one already let through, else a new order
       * claims one and `insertOrder` records its number.
       */
      const customerCanOrder = Effect.fn("SalesOrderRepo.customerCanOrder")(function* (
        code: string,
        orderNo?: number,
      ) {
        const refuse = (message: string) => invalidState("Customer", code, message);
        const customer = yield* sql`
          SELECT code, account_type AS "accountType", credit_status AS "creditStatus",
                 currency_code AS "currencyCode", house_account AS "houseAccount"
          FROM customers WHERE code = ${code}
        `.pipe(readCustomers, oneOr(notFound("Customer", code)));
        if (customer.accountType === "prospect") {
          return yield* refuse(
            `Customer ${code} is a prospect and cannot order; convert it to a customer first`,
          );
        }
        if (customer.houseAccount) {
          return yield* refuse(
            "The house account holds stock items and does not order; order them for a customer, or raise a stock job",
          );
        }
        if (
          customer.creditStatus === "on_stop" &&
          !(yield* claimCreditOverride(sql, customer.code, "order", orderNo))
        ) {
          return yield* refuse(`Customer ${code}'s account is on stop`);
        }
        return customer;
      });

      /** Lock an order header for a write. */
      const lockOrder = (orderNo: number) =>
        sql`
          SELECT order_no AS "orderNo", customer_code AS "customerCode", status,
                 customer_po AS "customerPo", order_date::text AS "orderDate",
                 delivery_address_id AS "deliveryAddressId", currency_code AS "currencyCode",
                 exchange_rate::float8 AS "exchangeRate"
          FROM sales_orders WHERE order_no = ${orderNo} FOR UPDATE
        `.pipe(readHeaders, oneOr(notFound("SalesOrder", orderNo)));

      /** Refuses a delivery address or contact that is not the customer's; none is fine. */
      const requireTheirs = Effect.fn("SalesOrderRepo.requireTheirs")(function* (
        entity: "DeliveryAddress" | "Contact",
        id: number | null | undefined,
        customerCode: string,
      ) {
        if (id == null) return;
        const [table, name] =
          entity === "Contact"
            ? ["contacts", "contact"]
            : ["delivery_addresses", "delivery address"];
        const row = yield* sql<{ customerCode: string }>`
          SELECT customer_code AS "customerCode" FROM ${sql(table)} WHERE id = ${id}
        `.pipe(Effect.orDie, oneOr(notFound(entity, id)));
        if (row.customerCode !== customerCode) {
          return yield* invalid(`That ${name} belongs to another customer`);
        }
      });

      /** The version of an item a line is to take, locked; none when there is no such item. */
      const lockVersion = (which: Statement.Fragment) =>
        sql`
          SELECT v.id AS "specVersionId", s.item_no AS "specNo", v.version_no AS "versionNo",
                 v.status, s.customer_code AS "customerCode", v.description,
                 v.bought_in AS "boughtIn", v.price_unit_code AS "priceUnitCode",
                 v.pallet_price::float8 AS "palletPrice",
                 v.delivery_address_id AS "deliveryAddressId", v.customer_ref AS "customerRef",
                 s.archived, ${sql.literal(HOUSE_SPEC)} AS house
          FROM specs s JOIN spec_versions v ON v.spec_id = s.id
          WHERE ${which}
          -- The spec row as well as the version: changing a spec's status or archiving it locks
          -- both (SpecRepo.findVersion), spec first, so neither slips past the other.
          FOR SHARE OF s FOR UPDATE OF v
        `.pipe(readSpecVersions);
      const lockItem = (item: Parameters<typeof itemKey>[0]) =>
        lockVersion(
          sql`s.item_no = ${item.specNo}
              AND v.version_no = coalesce(${item.versionNo ?? null}::int, s.latest_version)`,
        ).pipe(oneOr(notFound("Spec", itemKey(item))));

      /** Only an approved or live spec that is not archived can be ordered (questionnaire Q5). */
      const requireOrderable = (spec: SpecVersion) => {
        if (!spec.archived && (spec.status === "approved" || spec.status === "live")) {
          return Effect.void;
        }
        const name = itemNumber(spec.specNo, spec.versionNo);
        return Effect.fail(
          invalidState(
            "SpecVersion",
            name,
            `${name} is ${spec.archived ? "archived" : spec.status}; only an approved or live item can be ordered`,
          ),
        );
      };

      /** An approved version goes live with its first order. */
      const putLive = (spec: SpecVersion) =>
        spec.status === "approved"
          ? sql`
              UPDATE spec_versions SET status = 'live', updated_at = now()
              WHERE id = ${spec.specVersionId}
            `.pipe(Effect.orDie)
          : Effect.void;

      /** How many of a part an order's lines take, `except` one, cancelled lines left out. */
      const onOrder = (orderNo: number, partId: number, except = 0) =>
        sql`
          SELECT coalesce(sum(quantity), 0)::float8 AS value FROM sales_order_lines
          WHERE order_no = ${orderNo} AND part_id = ${partId} AND id <> ${except}
            AND status <> 'cancelled'
        `.pipe(
          readNumber,
          Effect.map(({ value }) => value),
        );

      /** Inserts a line on a locked open order and raises its job. */
      const insertLine = Effect.fn("SalesOrderRepo.insertLine")(function* (
        input: Sent["createOrderFromSpec"] | Sent["addOrderLine"],
        { orderNo, spec, orderType, description, query, shipTo, palletPrice }: NewLine,
        pricing: LinePricing,
        below: Parameters<typeof minimumColumns>[0],
      ) {
        const { partId, currency } = query;
        const { quantity, dueOn } = input;
        const costPrice = (yield* prices.cost(spec.specVersionId, quantity)) ?? 0;
        const { value: lineNo } = yield* sql`
          SELECT coalesce(max(line_no), 0) + 1 AS value FROM sales_order_lines
          WHERE order_no = ${orderNo}
        `.pipe(readNumber);
        if (lineNo > MAX_LINES) {
          return yield* invalid(
            `Order ${orderNo} already has ${MAX_LINES} lines, the most an order holds`,
          );
        }
        const [inserted] = yield* sql`
          INSERT INTO sales_order_lines ${sql.insert({
            order_no: orderNo,
            line_no: lineNo,
            part_id: partId,
            description,
            order_type: orderType,
            quantity,
            ...priceColumns(pricing),
            ...minimumColumns(below),
            price_unit_code: query.priceUnitCode,
            cost_price: costPrice,
            due_on: dueOn,
            plan_on: input.planOn ?? (orderType === "sales_only" ? null : dueOn),
            customer_po: input.customerPo ?? "",
            delivery_ref: input.deliveryRef ?? "",
            own_ship_to: shipTo !== undefined,
            delivery_address_id: shipTo?.deliveryAddressId ?? null,
            exact_qty: input.exactQty ?? false,
            disposable_pallets: input.disposablePallets ?? false,
            v_on_flats: input.vOnFlats ?? false,
            rush: input.rush ?? false,
            // The one given, else the item's price per pallet (or the standard US$ one) as it
            // is now, in the order's currency: later changes leave it be.
            pallet_price:
              palletPrice !== undefined
                ? palletPrice
                : (yield* palletChargeIn(sql, spec.palletPrice, currency)).price,
            created_by: yield* actorId,
          })}
          RETURNING id
        `.pipe(readIds);
        const lineId = inserted!.id;
        if (orderType === "sales_and_works" || orderType === "works_only") {
          const woNo = yield* sequences.next("job");
          yield* jobs.create({ woNo, salesOrderLineId: lineId, partId, quantity, dueOn });
          // A kit's components: held from stock or raised as jobs of their own.
          yield* kits.raise({
            kitWoNo: woNo,
            specVersionId: spec.specVersionId,
            quantity,
            dueOn,
            useComponentStock: input.useComponentStock,
          });
        }
        yield* touchOrder(sql, orderNo);
        return lineId;
      });

      /** The price typed for a line, else the one on file. */
      const askedPrice = Effect.fn("SalesOrderRepo.askedPrice")(function* (
        query: PriceQuery,
        typed: number | undefined,
      ) {
        const asked = yield* typed === undefined ? prices.price(query) : prices.given(query, typed);
        return asked ?? (yield* invalid("Price required: the item has no price on file"));
      });

      /**
       * Puts a line on a locked open order, in the caller's transaction, and answers the price it
       * is saved at: the one asked for, unless it is below the one on file by more than its taker
       * may decide. Then the line starts at the price on file and an approver is asked
       * (`OrderPriceCuts`).
       */
      const sellLine = Effect.fn("SalesOrderRepo.sellLine")(function* (
        input: Sent["createOrderFromSpec"] | Sent["addOrderLine"],
        line: NewLine,
      ) {
        const { query, asked } = line;
        const onFile =
          asked.source !== "manual"
            ? null
            : line.onFile === undefined
              ? yield* prices.price(query)
              : line.onFile;
        const cut = yield* cuts.judge({ ...query, pricing: asked, onFile: onFile?.price ?? null });
        const why = cut && (yield* cuts.reasonFor(input.priceReason));
        // Held against the price asked for, so nobody approves one under it unawares.
        const valued = { ...query, accept: input.acceptBelowMinimum ?? false };
        const accepted = yield* prices.checkMinimum({
          ...valued,
          price: line.finalPrice ?? asked.price,
        });
        const waits = onFile !== null && cut !== null && cut.needsApproval !== null;
        const priced = waits ? onFile : asked;
        const below = waits
          ? yield* prices.checkMinimum({ ...valued, price: onFile.price })
          : accepted;
        yield* putLive(line.spec);
        const lineId = yield* insertLine(input, line, priced, below);
        if (cut !== null && why !== null) yield* cuts.record(lineId, cut, why);
        return { lineId, priced };
      });

      const created = Effect.fn("SalesOrderRepo.created")(function* (
        orderNo: number,
        lineId: number,
      ) {
        const order = yield* saved(orderNo);
        return new SalesOrderLineCreated({
          order,
          line: order.lines.find((l) => l.id === lineId)!,
        });
      });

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
            ...onlyGiven({ order_date: input.orderDate }),
          })}
        `.pipe(Effect.orDie);
        yield* bindCreditOverrides(sql, input.customerCode, "order", orderNo);
        return orderNo;
      });

      /** Starts an order for a customer who may order, without lines; returns its number. */
      const openOrder = Effect.fn("SalesOrderRepo.openOrder")(function* (
        input: Omit<EnterSalesOrderInput, "lines" | "charges">,
      ) {
        const customer = yield* customerCanOrder(input.customerCode);
        yield* requireTheirs("DeliveryAddress", input.deliveryAddressId, input.customerCode);
        yield* requireTheirs("Contact", input.contactId, input.customerCode);
        return yield* insertOrder(input, customer.currencyCode);
      });

      /**
       * The finished part for a spec version, created with its first order. It belongs to the
       * spec's customer, so a stock item's part stays the house account's.
       */
      const finishedPart = Effect.fn("SalesOrderRepo.finishedPart")(function* (spec: SpecVersion) {
        const [part] = yield* sql`
          SELECT id FROM parts WHERE spec_version_id = ${spec.specVersionId}
        `.pipe(readIds);
        if (part) return part.id;
        const [made] = yield* sql`
          INSERT INTO parts ${sql.insert({
            part_no: itemNumber(spec.specNo, spec.versionNo),
            kind: "finished",
            description: spec.description,
            spec_version_id: spec.specVersionId,
            customer_code: spec.customerCode,
          })}
          RETURNING id
        `.pipe(readIds);
        return made!.id;
      });

      /**
       * Starts the customer's price list for a part at its first order's price: the ordering
       * customer's, a stock item's too, so each customer has their own. Until staff set it, it
       * prices repeats only when the item has no break (`OrderPricing.price`).
       */
      const startPriceList = Effect.fn("SalesOrderRepo.startPriceList")(function* (
        spec: SpecVersion,
        { customerCode, partId, priceUnitCode, quantity, currency, asOf }: NewLine["query"],
        priced: LinePricing,
      ) {
        const lists = yield* sql`
          SELECT id FROM customer_prices
          WHERE customer_code = ${customerCode} AND part_id = ${partId}
            AND delivery_address_id IS NULL
        `.pipe(readIds);
        if (lists.length > 0) return;
        // Priced from the break before an approved increase takes effect: the list starts at
        // today's break price and carries that increase's change, so repeats dated before its
        // effective date still get the old price and undo still works. In another currency it
        // starts at the converted price as it stands on the order date, without that change.
        const fromBreak = priced.source === "break" ? priced.row : null;
        const pending =
          fromBreak !== null && fromBreak.current !== fromBreak.price && !isForeign(currency);
        const listPrice = pending
          ? fromBreak.current
          : yield* prices.piecePrice(priced, priceUnitCode, quantity);
        // A $0 price (a free sample, a price nobody filled in) never starts the list: every
        // later order at any quantity would be proposed at $0.
        if (listPrice <= 0) return;
        const [list] = yield* sql`
          INSERT INTO customer_prices ${sql.insert({
            customer_code: customerCode,
            part_id: partId,
            // A stock item's reference is RL's, not the customer's part number.
            customer_part_no: spec.house ? "" : spec.customerRef,
            description: spec.description,
            currency_code: currency.code,
            started_by_order: true,
          })}
          RETURNING id
        `.pipe(readIds);
        const priceId = list!.id;
        yield* sql`
          INSERT INTO customer_price_bands (customer_price_id, from_qty, price_each)
          VALUES (${priceId}, 0, ${listPrice})
        `.pipe(Effect.orDie);
        yield* sql`
          INSERT INTO customer_price_history (customer_price_id, from_qty, old_price,
                                              new_price, reason, created_by)
          VALUES (${priceId}, 0, NULL, ${listPrice}, 'first order', ${yield* actorId})
        `.pipe(Effect.orDie);
        if (!pending) return;
        yield* sql`
          INSERT INTO price_increase_changes (increase_id, target, customer_code,
                                              customer_price_id, from_qty, old_price, new_price)
          SELECT ch.increase_id, 'customer_band', ${customerCode}, ${priceId}, 0,
                 ch.old_price, ch.new_price
          FROM price_increase_changes ch
          JOIN price_increases pi ON pi.id = ch.increase_id
          WHERE ch.target = 'spec_break' AND ch.spec_version_id = ${fromBreak.key}
            AND ch.seq = ${fromBreak.sub} AND pi.status = 'applied'
            AND pi.effective_date > ${asOf}::date
          ORDER BY pi.effective_date, ch.id
        `.pipe(Effect.orDie);
      });

      /**
       * `createFromSpec` without its own transaction or the order read back: puts a line for a
       * spec on an open order (or a new one) and raises its job. Without `chosen`, the line is
       * priced here. `lineAddressId` is the line's own ship-to.
       */
      const placeLine = Effect.fn("SalesOrderRepo.placeLine")(function* (
        input: Sent["createOrderFromSpec"],
        chosen?: ChosenPrice,
        sellingRate?: number,
        lineAddressId?: number | null,
        palletPrice?: number,
        agreed = false,
      ) {
        const specKey = itemKey(input);
        const spec = yield* lockItem(input);
        yield* requireOrderable(spec);
        // Who orders it: the spec's customer, or for a stock item (a house account spec) the
        // order's customer or the one named.
        const existing = input.orderNo === undefined ? null : yield* lockOrder(input.orderNo);
        const orderedBy = spec.house
          ? (existing?.customerCode ?? input.customerCode)
          : spec.customerCode;
        if (orderedBy === undefined) {
          return yield* invalid(`${specKey} is a stock item: name the customer who orders it`);
        }
        if (!spec.house && input.customerCode !== undefined && input.customerCode !== orderedBy) {
          return yield* invalid(
            `${specKey} is an item of ${spec.customerCode}, not ${input.customerCode}`,
          );
        }
        const customer = yield* customerCanOrder(orderedBy, input.orderNo);
        yield* references.check("priceUnitCode", "unit", input.priceUnitCode);

        let order = existing;
        if (order !== null) {
          yield* requireOpenOrder(order, "nothing can be added to it");
          if (order.customerCode !== customer.code) {
            return yield* invalid(`Order ${order.orderNo} belongs to another customer`);
          }
        } else {
          yield* requireTheirs("DeliveryAddress", input.deliveryAddressId, customer.code);
          yield* requireTheirs("Contact", input.contactId, customer.code);
          const orderNo = yield* insertOrder(
            {
              ...input,
              customerCode: customer.code,
              // A stock item's delivery address is the house account's, never the customer's.
              deliveryAddressId:
                input.deliveryAddressId ?? (spec.house ? null : spec.deliveryAddressId),
            },
            customer.currencyCode,
            sellingRate,
          );
          order = yield* lockOrder(orderNo);
        }
        const { orderNo } = order;
        // The line's own ship-to, unless it is the order's: then the line follows the order.
        const shipTo =
          lineAddressId === undefined || lineAddressId === order.deliveryAddressId
            ? undefined
            : { deliveryAddressId: lineAddressId };
        yield* requireTheirs("DeliveryAddress", shipTo?.deliveryAddressId, customer.code);
        const partId = yield* finishedPart(spec);
        // A typed price per area, weight or pallet becomes one per 1,000 pieces.
        const givenUnit = input.priceUnitCode ?? spec.priceUnitCode;
        const pieceUnit = yield* asPieceUnit(sql, givenUnit);
        const typed =
          chosen === undefined && input.price !== undefined && pieceUnit !== givenUnit
            ? yield* typedLinePrice(sql, {
                price: input.price,
                priceUnitCode: givenUnit,
                partId,
                partNo: specKey,
                where: "Price",
              })
            : { price: input.price, priceUnitCode: pieceUnit };
        const query = {
          specVersionId: spec.specVersionId,
          customerCode: customer.code,
          partId,
          quantity: input.quantity,
          orderQuantity:
            chosen?.orderQuantity ??
            input.quantity + (existing === null ? 0 : yield* onOrder(orderNo, partId)),
          // The spec's break and the customer's bands as they stood on the order date.
          asOf: order.orderDate,
          deliveryAddressId: (shipTo ?? order).deliveryAddressId,
          priceUnitCode: typed.priceUnitCode,
          currency: currencyOf(order),
        };
        const { lineId, priced } = yield* sellLine(input, {
          orderNo,
          spec,
          orderType: spec.boughtIn ? "bought_in" : (input.orderType ?? "sales_and_works"),
          description: input.description ?? spec.description,
          query,
          asked: chosen?.pricing ?? (yield* askedPrice(query, typed.price)),
          onFile: agreed ? null : chosen && (chosen.onFile ?? null),
          finalPrice: chosen?.finalPrice,
          palletPrice: chosen === undefined ? palletPrice : chosen.palletPrice,
          shipTo,
        });
        yield* startPriceList(spec, query, priced);
        return { orderNo, lineId };
      });

      /**
       * `sellingRate`: the rate of a new order in US dollars when it is not today's (a quote's
       * own US$ selling divisor). `palletPrice`: what the quote said a pallet costs, in the
       * order's currency; omitted takes the item's. `agreed`: the price is a quote's, so it is
       * taken as it is, whatever the item's own prices say.
       */
      const createFromSpec = Effect.fn("SalesOrderRepo.createFromSpec")(function* (
        input: Sent["createOrderFromSpec"],
        sellingRate?: number,
        palletPrice?: number,
        agreed?: boolean,
      ) {
        const numbers =
          input.orderNo === undefined ? (["sales_order", "job"] as const) : (["job"] as const);
        const { orderNo, lineId } = yield* holdNumbers(sql, ...numbers).pipe(
          Effect.andThen(placeLine(input, undefined, sellingRate, undefined, palletPrice, agreed)),
          atomic(sql),
        );
        return yield* created(orderNo, lineId);
      });

      const placeRepeat = Effect.fn("SalesOrderRepo.placeRepeat")(function* (
        input: Sent["addOrderLine"],
      ) {
        yield* holdNumbers(sql, "job");
        const order = yield* lockOrder(input.orderNo);
        yield* requireOpenOrder(order, "nothing can be added to it");
        yield* customerCanOrder(order.customerCode, order.orderNo);
        const part = yield* sql`
          SELECT id, kind, customer_code AS "customerCode",
                 spec_version_id AS "specVersionId", description,
                 ${sql.literal(isHouseAccount("parts.customer_code"))} AS house
          FROM parts WHERE id = ${input.partId}
        `.pipe(readParts, oneOr(notFound("Part", input.partId)));
        if (
          part.kind !== "finished" ||
          part.specVersionId === null ||
          (part.customerCode !== order.customerCode && !part.house)
        ) {
          return yield* invalid(
            "A repeat order needs a finished part of the order's customer, or a stock item",
          );
        }
        const [version] = yield* lockVersion(sql`v.id = ${part.specVersionId}`);
        const spec = version!;
        yield* requireOrderable(spec);
        const query = {
          specVersionId: spec.specVersionId,
          customerCode: order.customerCode,
          partId: part.id,
          quantity: input.quantity,
          orderQuantity: input.quantity + (yield* onOrder(order.orderNo, part.id)),
          asOf: order.orderDate,
          deliveryAddressId: order.deliveryAddressId,
          priceUnitCode: spec.priceUnitCode,
          currency: currencyOf(order),
        };
        const makes = input.createWorksOrder ? "sales_and_works" : "sales_only";
        const { lineId } = yield* sellLine(input, {
          orderNo: order.orderNo,
          spec,
          orderType: spec.boughtIn ? "bought_in" : makes,
          description: input.description ?? (part.description || spec.description),
          query,
          asked: yield* askedPrice(
            query,
            input.price === undefined ? undefined : roundLinePrice(input.price),
          ),
        });
        return lineId;
      }, atomic(sql));

      const addLine = (input: Sent["addOrderLine"]) =>
        Effect.flatMap(placeRepeat(input), (lineId) => created(input.orderNo, lineId));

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
        `.pipe(readIds);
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

      /** Takes back the prices still awaiting approval on `lines`, a list or select of line ids. */
      const withdrawAsked = Effect.fn("SalesOrderRepo.withdrawAsked")(function* (
        lines: Statement.Fragment,
      ) {
        yield* sql`
          UPDATE order_line_price_changes
          SET status = 'withdrawn', decided_at = now(), decided_by = ${yield* actorId}
          WHERE status = 'pending' AND sales_order_line_id IN (${lines})
        `.pipe(Effect.orDie);
      });

      /**
       * Puts an open line on the price on file for the customer, date and address given, its
       * minimum accepted. A line nothing on file prices keeps its price: as a `typed` one, or as
       * it is (`leave`). Nobody sees the price before a `typed` line takes it, so there only one
       * quoted for the quantity counts.
       */
      const repriceLine = Effect.fn("SalesOrderRepo.repriceLine")(function* (
        line: Parameters<typeof amendments.takePrice>[0] & {
          readonly partId: number;
          readonly woNo: number | null;
        },
        to: {
          /** What the whole order takes of the item: its lines share a break. */
          readonly orderQuantity: number;
          readonly customerCode: string;
          readonly asOf: string;
          readonly deliveryAddressId: number | null;
          readonly currency: SaleCurrency;
          readonly unpriced: "typed" | "leave";
          readonly note: string;
        },
      ) {
        const typed = to.unpriced === "typed";
        const onFile = yield* prices.price({ ...line, ...to, quotedOnly: typed });
        if (!onFile && !typed) return;
        yield* amendments.takePrice(line, onFile ?? manualPrice(line.price), {
          ...to,
          woNo: line.woNo,
        });
      });

      /**
       * The open lines of an order whose date moves to `orderDate` take the prices on file then.
       * A price typed, rolled back or waiting for approval was agreed for the order and stays, and
       * so does a lot price.
       */
      const repriceFor = Effect.fn("SalesOrderRepo.repriceFor")(function* (
        order: OrderHeader,
        orderDate: string,
      ) {
        const billed = yield* billedOn(order.orderNo);
        if (billed !== undefined) {
          return yield* invalidState(
            "SalesOrder",
            order.orderNo,
            `Invoice ${billed} bills order ${order.orderNo}, so its lines can't be re-priced`,
          );
        }
        const lines = yield* sql`
          SELECT ${sql.literal(PRICED_COLUMNS)}, ${sql.literal(JOB_NO)} AS "woNo",
                 ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId"
          FROM sales_order_lines l
          JOIN sales_orders so ON so.order_no = l.order_no
          JOIN parts p ON p.id = l.part_id
          WHERE l.order_no = ${order.orderNo} AND l.status = 'open'
            AND l.price_source IS DISTINCT FROM 'manual' AND l.rolled_back_at IS NULL
            AND NOT EXISTS (SELECT 1 FROM order_line_price_changes ch
                            WHERE ch.sales_order_line_id = l.id AND ch.status = 'pending')
            AND unit_per(l.price_unit_code) <> 0
          ORDER BY l.line_no
        `.pipe(readRedatedLines);
        for (const line of lines) {
          yield* repriceLine(line, {
            orderQuantity: line.quantity + (yield* onOrder(order.orderNo, line.partId, line.id)),
            customerCode: order.customerCode,
            asOf: orderDate,
            deliveryAddressId: line.deliveryAddressId,
            currency: currencyOf(order),
            unpriced: "leave",
            note: `Order date changed from ${dateText(order.orderDate)} to ${dateText(orderDate)}`,
          });
        }
      });

      const updateOrder = Effect.fn("SalesOrderRepo.updateOrder")(function* (
        input: Sent["updateSalesOrder"],
      ) {
        const { orderNo } = input;
        yield* Effect.gen(function* () {
          // A new date may re-price the lines, which are locked before their order.
          const order = yield* input.orderDate === undefined
            ? lockOrder(orderNo)
            : lockWithLines(orderNo);
          yield* requireNotCancelled(order, "it can't be changed");
          if (input.opened !== undefined) {
            yield* refuseChanged(
              { entity: "SalesOrder", key: String(orderNo) },
              input,
              yield* saved(orderNo),
            );
          }
          const orderDate = input.orderDate ?? order.orderDate;
          const redated = orderDate !== order.orderDate;
          if (redated) {
            const [shipped] = yield* sql`
              SELECT l.id FROM sales_order_lines l
              WHERE l.order_no = ${orderNo} AND ${sql.literal(SHIPPED)} LIMIT 1
            `;
            if (shipped) {
              return yield* invalidState(
                "SalesOrder",
                orderNo,
                `Part of order ${orderNo} has shipped, so its date can't change`,
              );
            }
          }
          yield* requireTheirs("DeliveryAddress", input.deliveryAddressId, order.customerCode);
          yield* requireTheirs("Contact", input.contactId, order.customerCode);
          const patch = onlyGiven({
            customer_po: input.customerPo,
            special_instructions: input.specialInstructions,
            order_date: redated ? orderDate : undefined,
            delivery_address_id: input.deliveryAddressId,
            contact_id: input.contactId,
          });
          if (Object.keys(patch).length === 0) return;
          yield* sql`
            UPDATE sales_orders SET ${sql.update(patch)}, updated_at = now()
            WHERE order_no = ${orderNo}
          `;
          if (redated && input.repriceLines) yield* repriceFor(order, orderDate);
          if (input.customerPo !== undefined) {
            yield* sql`
              UPDATE sales_order_lines SET customer_po = ${input.customerPo}
              WHERE order_no = ${orderNo} AND status = 'open'
            `;
            if (input.updatePendingInvoices) {
              yield* invoicePo(orderNo, order.customerPo, input.customerPo);
            }
          }
        }).pipe(atomic(sql));
        return yield* saved(orderNo);
      });

      const lockLine = (lineId: number) =>
        sql`
          SELECT l.id, l.order_no AS "orderNo", l.line_no AS "lineNo", l.status,
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty", l.part_id AS "partId",
                 p.spec_version_id AS "specVersionId", w.wo_no AS "woNo",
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
        `.pipe(readLineLocks, oneOr(notFound("SalesOrderLine", lineId)));

      const lineState = (id: number, message: string) =>
        invalidState("SalesOrderLine", id, message);

      /**
       * The line's instructions to the floor print on its jobs' sheets: before they change, voids
       * the copies printed without them, and tells Production.
       */
      const flagsToJobs = Effect.fn("SalesOrderRepo.flagsToJobs")(function* (
        lineId: number,
        to: Sent["updateOrderLine"],
      ) {
        const flags = ["exactQty", "disposablePallets", "vOnFlats"] as const;
        const [was] = yield* sql<Readonly<Record<(typeof flags)[number], boolean>>>`
          SELECT exact_qty AS "exactQty", disposable_pallets AS "disposablePallets",
                 v_on_flats AS "vOnFlats"
          FROM sales_order_lines WHERE id = ${lineId}
        `.pipe(Effect.orDie);
        const changed = flags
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
        input: Sent["updateOrderLine"],
      ) {
        const { lineId, quantity, dueOn, price } = input;
        yield* Effect.gen(function* () {
          const current = yield* lockLine(lineId);
          if (current.status !== "open") {
            return yield* lineState(
              lineId,
              `Line ${current.lineNo} of order ${current.orderNo} is ${current.status}, so it can't be changed`,
            );
          }
          if (input.opened !== undefined) {
            yield* refuseChanged(
              { entity: "SalesOrderLine", key: String(lineId) },
              input,
              yield* line(lineId),
            );
          }
          if (quantity !== undefined) {
            if (quantity < current.despatchedQty) {
              return yield* invalid(
                `The quantity cannot go below the ${current.despatchedQty} shipped`,
              );
            }
            yield* amendments.requireScheduled(lineId, quantity);
          }
          const { deliveryAddressId } = input;
          let shipTo = {};
          if (deliveryAddressId !== undefined) {
            const order = yield* lockOrder(current.orderNo);
            const follows = deliveryAddressId === order.deliveryAddressId;
            if (!follows) {
              yield* requireTheirs("DeliveryAddress", deliveryAddressId, order.customerCode);
            }
            shipTo = {
              own_ship_to: !follows,
              delivery_address_id: follows ? null : deliveryAddressId,
            };
          }
          const patch = onlyGiven({
            ...shipTo,
            plan_on: input.planOn,
            customer_po: input.customerPo,
            delivery_ref: input.deliveryRef,
            description: input.description,
            rush: input.rush,
            exact_qty: input.exactQty,
            disposable_pallets: input.disposablePallets,
            v_on_flats: input.vOnFlats,
            pallet_price: input.palletPrice,
          });
          if (Object.keys(patch).length > 0) {
            yield* flagsToJobs(lineId, input);
            yield* sql`UPDATE sales_order_lines SET ${sql.update(patch)} WHERE id = ${lineId}`;
          }
          // Quantity, due date and price are amendments: recorded, with the cost price
          // following the quantity and the job following when nobody has started it.
          if (quantity !== undefined || dueOn !== undefined || price !== undefined) {
            yield* amendments
              .apply(lineId, {
                quantity,
                dueOn,
                priceOption: price === undefined ? "keep" : "set",
                price,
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
          yield* touchOrder(sql, current.orderNo);
        }).pipe(atomic(sql));
        return yield* line(lineId);
      });

      /** `cancelLine` in the caller's transaction. */
      const cancelLineIn = Effect.fn("SalesOrderRepo.cancelLineIn")(
        function* (
          lineId: number,
          { boardPo, boughtInPo, madeStock }: Omit<Sent["cancelSalesOrder"], "orderNo">,
        ) {
          const current = yield* lockLine(lineId);
          if (current.status !== "open") {
            return yield* lineState(
              lineId,
              current.status === "cancelled"
                ? `Line ${current.lineNo} of order ${current.orderNo} is already cancelled`
                : `Line ${current.lineNo} of order ${current.orderNo} is ${current.status}, so it can't be cancelled`,
            );
          }
          if (current.despatchedQty > 0) {
            return yield* lineState(
              lineId,
              "Part of the line has been shipped: amend its quantity down to what was shipped instead",
            );
          }
          // The job first, as bookings, issues, receipts and timers lock it.
          yield* jobs.progressOfLine(lineId);
          if (current.outworkPoNos.length > 0) {
            return yield* lineState(
              lineId,
              `A supplier is doing it on PO ${current.outworkPoNos.join(", ")}: cancel its line on the PO first`,
            );
          }
          // An item bought in whole is cancelled on its PO with the line, when asked to.
          const linked = yield* linkedPurchaseLines(sql, {
            lineId,
            woNo: current.woNo,
            lock: true,
          });
          yield* cancelBoughtInLines(sql, lineId, linked, boughtInPo);
          yield* sql`UPDATE sales_order_lines SET status = 'cancelled' WHERE id = ${lineId}`;
          yield* closeLineJob(
            { sql, ledger, jobs, kits },
            { lineId, reason: "Order line cancelled", boardPo, madeStock },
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
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const cancelLine = Effect.fn("SalesOrderRepo.cancelLine")(function* ({
        lineId,
        repriceOtherLines,
        ...choices
      }: Sent["cancelOrderLine"]) {
        yield* Effect.gen(function* () {
          if (!repriceOtherLines) return yield* cancelLineIn(lineId, choices);
          const [item] = yield* sql<{ orderNo: number }>`
            SELECT order_no AS "orderNo" FROM sales_order_lines WHERE id = ${lineId}
          `;
          if (item) yield* amendments.lockOrderLines(item.orderNo);
          const { orderNo, partId, quantity } = yield* lockLine(lineId);
          yield* cancelLineIn(lineId, choices);
          const left = yield* onOrder(orderNo, partId);
          yield* amendments.repriceOthers({ orderNo, partId, from: left + quantity, to: left });
        }).pipe(atomic(sql));
        return yield* line(lineId);
      });

      /** Cancels every open line as `cancelLine` does, all or none. */
      const cancelOrder = Effect.fn("SalesOrderRepo.cancelOrder")(function* ({
        orderNo,
        ...choices
      }: Sent["cancelSalesOrder"]) {
        yield* Effect.gen(function* () {
          const order = yield* lockWithLines(orderNo);
          // Said as it is, so a screen can tell that nothing needed doing.
          if (order.status === "cancelled") {
            return yield* invalidState(
              "SalesOrder",
              orderNo,
              `Order ${orderNo} is already cancelled`,
            );
          }
          yield* requireOpenOrder(order, "it can't be cancelled");
          const open = yield* sql<{ id: number; lineNo: number }>`
            SELECT id, line_no AS "lineNo" FROM sales_order_lines
            WHERE order_no = ${orderNo} AND status = 'open' ORDER BY line_no
          `;
          for (const { id, lineNo } of open) {
            // A refusal says which line stopped it: nothing is cancelled then.
            yield* cancelLineIn(id, choices).pipe(
              Effect.mapError((error) =>
                error._tag === "InvalidState"
                  ? invalidState(error.entity, error.key, `Line ${lineNo}: ${error.message}`)
                  : error._tag === "ValidationFailed"
                    ? invalid(`Line ${lineNo}: ${error.message}`)
                    : error,
              ),
            );
          }
        }).pipe(atomic(sql));
        return yield* saved(orderNo);
      });

      /** Moves an order nothing has shipped or been invoiced on to another customer. */
      const changeCustomer = Effect.fn("SalesOrderRepo.changeCustomer")(function* (
        input: Sent["changeOrderCustomer"],
      ) {
        const { orderNo, customerCode } = input;
        const refuse = (message: string) => invalidState("SalesOrder", orderNo, message);
        yield* Effect.gen(function* () {
          const order = yield* lockWithLines(orderNo);
          yield* requireOpenOrder(order, "its customer can't change");
          if (order.customerCode === customerCode) {
            return yield* invalid(`Order ${orderNo} is already for ${customerCode}`);
          }
          const lines = yield* sql`
            SELECT ${sql.literal(PRICED_COLUMNS)}, ${sql.literal(JOB_NO)} AS "woNo",
                   l.line_no AS "lineNo", l.status, p.part_no AS "partNo",
                   l.price_source AS "priceSource",
                   coalesce(s.customer_code, p.customer_code) AS owner,
                   coalesce(${sql.literal(isHouseAccount("coalesce(s.customer_code, p.customer_code)"))},
                            false) AS house,
                   ${sql.literal(SHIPPED)} AS shipped,
                   EXISTS (SELECT 1 FROM draft_despatch_lines dd
                           JOIN draft_despatches df ON df.draft_no = dd.draft_no
                           WHERE dd.sales_order_line_id = l.id AND df.status = 'open') AS drafted
            FROM sales_order_lines l
            JOIN parts p ON p.id = l.part_id
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN specs s ON s.id = v.spec_id
            WHERE l.order_no = ${orderNo} AND l.status <> 'cancelled'
            ORDER BY l.line_no
          `.pipe(readMovingLines);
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
            return yield* invalid(
              `Order ${orderNo} is in ${order.currencyCode} and ${customerCode} buys in ${customer.currencyCode}: cancel it and enter it again for them`,
            );
          }
          const theirs = lines.find((l) => !l.house && l.owner !== customerCode);
          if (theirs) {
            return yield* invalid(
              `Line ${theirs.lineNo} is for ${theirs.partNo}, an item of ${theirs.owner ?? "nobody"}: put the line on an item of ${customerCode} or a stock item`,
            );
          }
          const deliveryAddressId = input.deliveryAddressId ?? null;
          yield* requireTheirs("DeliveryAddress", deliveryAddressId, customerCode);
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
          yield* withdrawAsked(sql`SELECT id FROM sales_order_lines WHERE order_no = ${orderNo}`);
          for (const line of lines) {
            // A typed price was agreed for this order. One on file was the old customer's: the
            // line takes the new customer's, or keeps it as a typed price when they have none.
            if (line.status !== "open" || line.priceSource === "manual") continue;
            yield* repriceLine(line, {
              orderQuantity: lines
                .filter((other) => other.partId === line.partId)
                .reduce((sum, other) => sum + other.quantity, 0),
              customerCode,
              asOf: order.orderDate,
              deliveryAddressId,
              currency: currencyOf(order),
              unpriced: "typed",
              note: `Order moved from ${order.customerCode} to ${customerCode}`,
            });
          }
        }).pipe(atomic(sql));
        return yield* saved(orderNo);
      });

      /** The customer's other orders with the same PO, newest first. */
      const withPo = Effect.fn("SalesOrderRepo.withPo")(function* (
        input: Sent["listOrdersWithPo"],
      ) {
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
        `.pipe(rowsAs(OrderWithPo));
      });

      const recordPayment = Effect.fn("SalesOrderRepo.recordPayment")(function* (
        input: Sent["recordOrderPayment"],
      ) {
        const note = input.note?.trim() ?? "";
        if (input.receivedOn > businessDate()) {
          return yield* invalid("The payment date can't be in the future");
        }
        // Nothing paid can only be recorded to let it ship.
        const releases = input.shipAnyway === true || input.amount === 0;
        if (releases && note === "") {
          return yield* invalid(
            input.amount === 0
              ? "Enter what was paid, or say why the order ships without a payment"
              : "Say why the order ships before it is all paid",
          );
        }
        const order = yield* lockOrder(input.orderNo);
        yield* requireNotCancelled(order, "no payment can be recorded on it");
        yield* sql`
            INSERT INTO order_payments (order_no, received_on, amount, releases, reference, note,
                                        created_by)
            VALUES (${input.orderNo}, ${input.receivedOn}::date, ${input.amount}, ${releases},
                    ${input.reference?.trim() ?? ""}, ${note}, ${yield* actorId})
          `;
        return yield* saved(input.orderNo);
      }, atomic(sql));

      const removePayment = Effect.fn("SalesOrderRepo.removePayment")(function* (
        paymentId: number,
        reason: string,
      ) {
        const removed = yield* sql<{ orderNo: number }>`
            UPDATE order_payments
            SET removed_at = now(), removed_by = ${yield* actorId}, removed_reason = ${reason}
            WHERE id = ${paymentId} AND removed_at IS NULL
            RETURNING order_no AS "orderNo"
          `.pipe(oneOr(notFound("OrderPayment", paymentId)));
        return yield* saved(removed.orderNo);
      }, atomic(sql));

      /** Sets or, with null, clears the order's price-dispute hold. */
      const setPriceHold = Effect.fn("SalesOrderRepo.setPriceHold")(function* (
        orderNo: number,
        reason: string | null,
      ) {
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(orderNo);
          if (reason !== null) {
            yield* requireNotCancelled(order, "it can't be put on a price hold");
          }
          yield* sql`
            UPDATE sales_orders SET ${sql.update({
              price_hold_reason: reason ?? "",
              price_hold_by: reason === null ? null : yield* actorId,
            })}, price_hold_at = ${reason === null ? null : sql`now()`}, updated_at = now()
            WHERE order_no = ${orderNo}
          `;
        }).pipe(atomic(sql));
        return yield* saved(orderNo);
      });

      /**
       * Puts the line on another item, in the caller's transaction: `changeItem` commits it,
       * `previewItemChange` rolls it back. `priceMode` says what to do when the new item's price
       * differs from the line's: keep the line's, apply the new one, or ask for it.
       */
      const changeItemIn = Effect.fn("SalesOrderRepo.changeItemIn")(function* (
        input: Sent["previewOrderLineItemChange"],
        priceMode: "keep" | "apply" | "request",
      ) {
        // The line alone is locked, as amending and cancelling it lock it: an open line is on
        // an open order, whose customer changes only with its lines locked (`changeCustomer`).
        const { lineId } = input;
        const current = yield* lockLine(lineId);
        const refuse = (message: string) => lineState(lineId, message);
        if (current.status !== "open") {
          return yield* refuse(
            `line ${current.lineNo} of order ${current.orderNo} is ${current.status}`,
          );
        }
        const old = yield* sql`
          SELECT ${sql.literal(PRICED_COLUMNS)}, p.part_no AS "partNo",
                 p.description AS "partDescription", l.description, l.order_type AS "orderType",
                 so.customer_code AS "customerCode", l.pallet_price::float8 AS "palletPrice",
                 unit_per(l.price_unit_code)::float8 AS "unitPer",
                 so.order_date::text AS "orderDate",
                 ${sql.literal(LINE_SHIP_TO("l"))} AS "deliveryAddressId",
                 so.currency_code AS "currencyCode",
                 so.exchange_rate::float8 AS "exchangeRate",
                 ${sql.literal(SAMPLE_APPROVED("p.spec_version_id"))} AS "sampleApproved"
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
          JOIN sales_orders so ON so.order_no = l.order_no
          WHERE l.id = ${lineId}
        `.pipe(readSwappedLine);
        const was = old.partNo;
        const spec = yield* lockItem(input);
        const to = itemNumber(spec.specNo, spec.versionNo);
        if (spec.specVersionId === current.specVersionId) {
          return yield* invalid(`the line is already for ${to}`);
        }
        yield* requireOrderable(spec);
        if (!spec.house && spec.customerCode !== old.customerCode) {
          return yield* invalid(
            `${to} is an item of ${spec.customerCode}, not of the order's customer ${old.customerCode}`,
          );
        }
        const instead = `cancel the line and add ${to} as a new line`;
        if (current.despatchedQty > 0) {
          return yield* refuse(
            `part of the line has been shipped as ${was}: amend its quantity down to what was shipped and add ${to} as a new line`,
          );
        }
        if (old.orderType === "bought_in" || spec.boughtIn) {
          return yield* refuse(`a bought-in item can't be swapped: ${instead}`);
        }
        const kit = yield* sql`
          SELECT EXISTS (SELECT 1 FROM spec_components c
                         WHERE c.spec_version_id IN (${current.specVersionId ?? 0},
                                                     ${spec.specVersionId})) AS value
        `.pipe(readFlag);
        if (kit.value) return yield* refuse(`a kit's components can't be swapped: ${instead}`);

        const notes: Array<string> = [];
        const job = yield* jobs.progressOfLine(current.id);
        const live = job !== undefined && (job.status === "open" || job.status === "in_progress");
        if (job?.status === "complete") {
          return yield* refuse(`job ${job.woNo} is complete, so it stays on ${was}: ${instead}`);
        }
        if (live) {
          if (job.bookings + job.receipts + job.issues > 0) {
            return yield* refuse(
              `job ${job.woNo} has started (bookings, material issued or stock received), so it stays on ${was}: ${instead}; cancelling completes the job as it stands`,
            );
          }
          if (job.splits.length > 0) {
            return yield* refuse(
              `job ${job.woNo} is split (job ${job.splits.join(", ")}), so it stays on ${was}: merge the jobs first`,
            );
          }
          yield* requireNoTimer(sql, { woNo: job.woNo });
          if (job.outworkPoNos.length > 0) {
            return yield* refuse(
              `a supplier is doing work for job ${job.woNo} on PO ${job.outworkPoNos.join(", ")}: cancel its line on the PO first`,
            );
          }
        }

        const partId = yield* finishedPart(spec);
        yield* putLive(spec);
        // The line keeps its price unless asked otherwise: it is what the customer agreed. Its
        // cost follows the item. The new item's price is what order entry would give it.
        const costPrice = (yield* prices.cost(spec.specVersionId, old.quantity)) ?? 0;
        const orderQuantity = old.quantity + (yield* onOrder(current.orderNo, partId, lineId));
        const currency = currencyOf(old);
        const offered =
          old.unitPer === 0
            ? null
            : yield* prices.price({
                ...old,
                specVersionId: spec.specVersionId,
                partId,
                orderQuantity,
                asOf: old.orderDate,
                currency,
              });
        const newPriceNote =
          old.unitPer === 0
            ? "A lot price is a fixed sum: the line keeps it."
            : offered
              ? repriceNote(offered, orderQuantity)
              : `${to} has no price on file.`;
        /** The new item's price, when it is another than the line's. */
        const repriced =
          offered !== null && Math.abs(offered.price - old.price) >= 0.00005 ? offered : null;
        const newPrice = repriced?.price ?? old.price;
        // The price per pallet is the item's as well: a larger item goes on a dearer pallet.
        const { price: newPalletPrice } = yield* palletChargeIn(sql, spec.palletPrice, currency);
        const palletPriceDiffers = newPalletPrice !== old.palletPrice;
        const priceDiffers = repriced !== null || palletPriceDiffers;
        // A price asked for the item the line was on no longer applies.
        yield* withdrawAsked(sql`${lineId}`);
        let taken: ItemChangePrice = "kept";
        let newPrices = {};
        if (priceDiffers && priceMode === "apply") {
          taken = "changed";
          newPrices = {
            pallet_price: newPalletPrice,
            ...(repriced && { ...priceColumns(repriced), ...NOT_ROLLED_BACK }),
          };
          yield* recordAmendment(sql, old, {
            price: newPrice,
            priceOption: repriced ? "reprice" : "keep",
            costPrice,
            note: `Item changed from ${was} to ${to}: ${newPriceTaken(repriced !== null, palletPriceDiffers)}`,
          });
        } else if (priceDiffers && priceMode === "request") {
          taken = "awaiting_approval";
          yield* sql`
            INSERT INTO order_line_price_changes ${sql.insert({
              sales_order_line_id: lineId,
              line_no: current.lineNo,
              from_part_no: was,
              to_part_id: partId,
              old_price: old.price,
              // Only the price per pallet differs: approving leaves the unit price, and where
              // it came from, as they are.
              new_price: newPrice,
              price_source: offered?.source ?? "break",
              price_increase_id: offered?.increaseId ?? null,
              pre_increase_price: offered?.beforePrice ?? null,
              requested_by: yield* actorId,
            })}
          `.pipe(Effect.orDie);
        }
        // A description that was the old item's own follows the item; one typed stays, and a
        // blank one already prints the item's.
        const describedAsItem = old.description !== "" && old.description === old.partDescription;
        yield* sql`
          UPDATE sales_order_lines
          SET ${sql.update({
            part_id: partId,
            cost_price: costPrice,
            ...(describedAsItem && { description: spec.description }),
            ...newPrices,
          })}
          WHERE id = ${lineId}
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
        if (old.sampleApproved) {
          const sample = yield* sql`
            SELECT ${sql.literal(SAMPLE_APPROVED("x.id"))} AS value
            FROM (SELECT ${spec.specVersionId}::int AS id) x
          `.pipe(readFlag);
          if (!sample.value) {
            notes.push(
              `The customer approved a sample of ${was}; ${to} has no approved sample: check the change with them.`,
            );
          }
        }
        yield* touchOrder(sql, current.orderNo);
        const would = new OrderLineItemChangePreview({
          fromPartNo: was,
          toPartNo: to,
          refusal: null,
          jobFollows: live,
          notes,
          priceUnitCode: old.priceUnitCode,
          price: old.price,
          newPrice: offered?.price ?? null,
          newPriceNote,
          palletPrice: old.palletPrice,
          newPalletPrice,
          priceDiffers,
          costPrice: old.costPrice,
          newCostPrice: costPrice,
        });
        return { would, taken };
      });

      /** With `mayChangePrice` (`prices.edit`), `useNewPrice` applies the price; else asks. */
      const changeItem = Effect.fn("SalesOrderRepo.changeItem")(function* (
        input: Sent["changeOrderLineItem"],
        mayChangePrice: boolean,
      ) {
        const priceMode = !input.useNewPrice ? "keep" : mayChangePrice ? "apply" : "request";
        const { would, taken } = yield* changeItemIn(input, priceMode).pipe(atomic(sql));
        return new OrderLineItemChanged({
          line: yield* line(input.lineId),
          jobFollowed: would.jobFollows,
          notes: would.notes,
          price: taken,
        });
      });

      /**
       * `changeItem` done and rolled back: what it would refuse, what staff would need to check,
       * and the prices and costs either side, exactly as the change would work them out.
       *
       * It really writes, and only the transaction here undoes that: the call counts as a lookup
       * (`READS_ON_WRITE_PERMISSION`), so `Authentication` opens none around it. Keep `atomic`
       * and the `DryRun` failure that rolls it back, or a preview saves.
       */
      const previewItemChange = Effect.fn("SalesOrderRepo.previewItemChange")(function* (
        input: Sent["previewOrderLineItemChange"],
      ) {
        const names = yield* sql<{ partNo: string; priceUnitCode: string }>`
          SELECT p.part_no AS "partNo", l.price_unit_code AS "priceUnitCode"
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id WHERE l.id = ${input.lineId}
        `.pipe(Effect.orDie, oneOr(notFound("SalesOrderLine", input.lineId)));
        const refused = (message: string) =>
          new OrderLineItemChangePreview({
            fromPartNo: names.partNo,
            toPartNo: itemKey(input),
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
          Effect.flatMap(({ would }) => Effect.fail(new DryRun({ would }))),
          atomic(sql),
          Effect.catchTag("DryRun", ({ would }) => Effect.succeed(would)),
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
        input: Sent["setOrderCharges"],
      ) {
        const { orderNo } = input;
        yield* Effect.gen(function* () {
          const order = yield* lockOrder(orderNo);
          yield* requireNotCancelled(order, "its charges can't be changed");
          const refuse = (message: string) => invalidState("SalesOrder", orderNo, message);
          // The charges a despatch has not billed yet; the order lock keeps despatches out.
          const unbilled = yield* sql`
            ${sql.literal(CHARGE_SELECT)} WHERE ch.order_no = ${orderNo} AND NOT ch.invoiced
            ORDER BY ch.id FOR UPDATE
          `.pipe(readCharges);
          if (input.basedOn !== undefined) {
            const seen = new Set(input.basedOn);
            if (seen.size !== unbilled.length || unbilled.some((c) => !seen.has(c.id))) {
              return yield* refuse(
                `The charges on order ${orderNo} changed since you opened them (one may have been invoiced); reopen them and check`,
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
          const billable = yield* sql`
            SELECT EXISTS (SELECT 1 FROM sales_order_lines
                           WHERE order_no = ${orderNo} AND status = 'open'
                             AND order_type <> 'works_only') AS value
          `.pipe(readFlag);
          if (!billable.value) {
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
                  `Order ${orderNo} has no open line left to ship, so "${charge.description}" would never be invoiced: put it on a manual invoice instead`,
                );
              }
              left.splice(i, 1);
            }
          }
          yield* sql`DELETE FROM sales_order_charges WHERE order_no = ${orderNo} AND NOT invoiced`;
          for (const charge of input.charges) {
            yield* sql`
              INSERT INTO sales_order_charges ${sql.insert({
                order_no: orderNo,
                description: charge.description,
                value: charge.value,
                charge_type: charge.chargeType ?? null,
                recurring: charge.recurring ?? false,
              })}
            `;
          }
          yield* touchOrder(sql, orderNo);
        }).pipe(atomic(sql));
        return yield* sql`
          ${sql.literal(CHARGE_SELECT)} WHERE ch.order_no = ${orderNo} ORDER BY ch.id
        `.pipe(readCharges);
      });

      /**
       * Open lines on an older version of their item than its latest approved or live one, and
       * why any of them must stay (`OutdatedOrderLine`). `changeItem` has the last word.
       */
      const listOutdated = Effect.fn("SalesOrderRepo.listOutdated")(function* (
        input: Sent["listOutdatedOrderLines"],
      ) {
        const where = given(
          sql`l.status = 'open' AND NOT s.archived`,
          input.orderNo !== undefined && sql`l.order_no = ${input.orderNo}`,
          input.woNo !== undefined && sql`w.wo_no = ${input.woNo}`,
          input.specNo !== undefined && sql`s.item_no = ${input.specNo}`,
        );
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
        `.pipe(readOutdated);
        return rows.map(({ jobStatus, jobStarted, despatchedQty, boughtIn, kit, ...row }) => {
          const { partNo, woNo } = row;
          const lockedReason =
            jobStatus === "complete"
              ? `Job ${woNo} is complete, so the line stays on ${partNo}.`
              : jobStarted && jobStatus !== "cancelled"
                ? `Job ${woNo} has started (production booked, board issued or stock received), so it stays on ${partNo}.`
                : despatchedQty > 0
                  ? `Part of the line has shipped as ${partNo}, so it stays on it.`
                  : boughtIn
                    ? "A bought-in line stays on its item."
                    : kit
                      ? "A kit line stays on its item."
                      : null;
          const latestPartNo = itemNumber(row.specNo, row.latestVersionNo);
          return new OutdatedOrderLine({ ...row, latestPartNo, lockedReason });
        });
      });

      /**
       * Approves or rejects a new item's price awaiting approval: approved, the line takes it
       * (recorded as an amendment); rejected, it keeps its own.
       */
      const decidePriceChange = Effect.fn("SalesOrderRepo.decidePriceChange")(function* (
        input: Sent["decideOrderLinePriceChange"],
      ) {
        const lineId = yield* Effect.gen(function* () {
          const change = yield* sql`
            SELECT ${sql.literal(PRICED_COLUMNS)}, pc.id AS "changeId", pc.status,
                   pc.to_part_id AS "toPartId", p.part_no AS "toPartNo",
                   pc.from_part_no AS "fromPartNo",
                   pc.new_price::float8 AS "newPrice", pc.price_source AS "priceSource",
                   (${sql.literal(PALLET_PRICE_IN("tv", "so"))})::float8 AS "newPalletPrice",
                   l.pallet_price::float8 AS "palletPrice",
                   pc.price_increase_id AS "priceIncreaseId",
                   pc.pre_increase_price::float8 AS "preIncreasePrice",
                   pc.kind, pc.reason, pc.requested_by AS "requestedBy",
                   so.currency_code AS "currencyCode",
                   so.exchange_rate::float8 AS "exchangeRate",
                   l.order_no AS "orderNo", l.line_no AS "lineNo", l.status AS "lineStatus"
            FROM order_line_price_changes pc
            JOIN sales_order_lines l ON l.id = pc.sales_order_line_id
            JOIN sales_orders so ON so.order_no = l.order_no
            JOIN parts p ON p.id = pc.to_part_id
            LEFT JOIN spec_versions tv ON tv.id = p.spec_version_id
            WHERE pc.id = ${input.id}
            FOR UPDATE OF pc, l
          `.pipe(readPriceChangeLocks, oneOr(notFound("OrderLinePriceChange", input.id)));
          const refuse = (message: string) =>
            invalidState("OrderLinePriceChange", change.changeId, message);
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
            if (change.partId !== change.toPartId) {
              return yield* refuse(`Line ${change.lineNo} is no longer for ${change.toPartNo}`);
            }
            const { price, newPrice: taken } = change;
            const repriced = Math.abs(taken - price) >= 0.00005;
            const newPalletPrice = cut ? change.palletPrice : change.newPalletPrice;
            // Whoever typed it accepted a line under its minimum order value.
            const minimum = cut
              ? minimumColumns(
                  yield* prices.acceptedMinimum({
                    ...change,
                    orderQuantity:
                      change.quantity + (yield* onOrder(change.orderNo, change.partId, change.id)),
                    price: taken,
                    currency: currencyOf(change),
                  }),
                )
              : {};
            yield* sql`
              UPDATE sales_order_lines
              SET ${sql.update({
                pallet_price: newPalletPrice,
                ...minimum,
                ...(repriced && {
                  ...priceColumns({
                    price: taken,
                    source: change.priceSource,
                    increaseId: change.priceIncreaseId,
                    beforePrice: change.preIncreasePrice,
                  }),
                  ...NOT_ROLLED_BACK,
                }),
              })}
              WHERE id = ${change.id}
            `.pipe(Effect.orDie);
            yield* recordAmendment(sql, change, {
              price: taken,
              priceOption: repriced ? (cut ? "set" : "reprice") : "keep",
              note: cut
                ? `Price below the one on file, approved. Reason: ${change.reason}`
                : `Item changed from ${change.fromPartNo} to ${change.toPartNo}: ${newPriceTaken(repriced, newPalletPrice !== change.palletPrice)}, approved`,
            });
          }
          yield* sql`
            UPDATE order_line_price_changes
            SET status = ${input.approve ? "approved" : "rejected"}, decided_at = now(),
                decided_by = ${by}
            WHERE id = ${change.changeId}
          `.pipe(Effect.orDie);
          yield* touchOrder(sql, change.orderNo);
          if (cut) yield* cuts.answered(change, change.requestedBy, input.approve);
          return change.id;
        }).pipe(atomic(sql));
        return yield* line(lineId);
      });

      const rollBackPrices = Effect.fn("SalesOrderRepo.rollBackPrices")(function* (
        input: Sent["rollBackOrderLinePrices"],
      ) {
        const reason = input.reason.trim();
        if (reason === "") return yield* invalid("Give the reason for the exception");
        const ids = [...new Set(input.lineIds)];
        const by = yield* actorId;
        yield* Effect.gen(function* () {
          const locked = yield* sql`
            SELECT id, order_no AS "orderNo", line_no AS "lineNo", status,
                   price_increase_id AS "priceIncreaseId",
                   pre_increase_price::float8 AS "preIncreasePrice"
            FROM sales_order_lines WHERE ${sql.in("id", ids)}
            ORDER BY id FOR UPDATE
          `.pipe(readRollbackLocks);
          const missing = ids.find((id) => !locked.some((l) => l.id === id));
          if (missing !== undefined) return yield* notFound("SalesOrderLine", missing);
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
        }).pipe(atomic(sql));
        return yield* linesWhere(sql`${sql.in("l.id", ids)} ORDER BY l.order_no, l.line_no`);
      });

      return {
        rollBackPrices,
        list,
        page,
        listLines,
        get,
        createFromSpec,
        placeLine,
        openOrder,
        lockOrder,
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
      };
    }),
  },
) {
  static readonly layer = Layer.effect(SalesOrderRepo, SalesOrderRepo.make);
}
