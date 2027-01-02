import {
  businessDate,
  CarrierDefaults,
  CarrierDetails,
  type CorrectDespatchPayload,
  type CreateDespatchPayload,
  type CurrentUser,
  CustomsLine,
  carrierDefaultsFor,
  DeliveryAppointment,
  DeliveryProblem,
  DeliveryTerms,
  DespatchAddress,
  DespatchableLine,
  type DespatchDetail,
  DespatchInvoicePreview,
  DespatchLine,
  DespatchSummary,
  DropShipSupply,
  dateText,
  type despatchSorts,
  type FreightLineInput,
  FreightLineMethod,
  InsufficientStock,
  InvalidState,
  type IsoDate,
  isWholeEnough,
  LinePallet,
  type ListDespatchableLinesPayload,
  type ListDespatchesPayload,
  laterDate,
  lotUnitValue,
  NotFound,
  OrderInstructions,
  type OrderLinePallets,
  OverShipment,
  originOf,
  othersPayFreight,
  othersPayFreightText,
  type PageDespatchesPayload,
  PalletGroup,
  PrintedAddress,
  ProofContentType,
  palletsToBill,
  palletTotal,
  partBoxText,
  type SetDespatchDeliveryPayload,
  ShippingRules,
  shippingRulesFor,
  shippingStop,
  supplierNotSentText,
  ValidationFailed,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { containsPattern, customerMatches } from "../customers/sqlHelpers.ts";
import {
  bindCreditOverrides,
  claimCreditOverride,
  OPEN_OVERRIDE_BY,
} from "../finance/CreditOverrides.ts";
import { closedMessage, openPeriodStart, requireOpenDay } from "../finance/periods.ts";
import { FreightService } from "../freight/FreightService.ts";
import { billArrived } from "../invoicing/billArrived.ts";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { freeOvers, holdOversAgain } from "../production/madeStock.ts";
import { pieceMeasures } from "../production/pieceMeasures.ts";
import { CALL_OFF_DESPATCHED } from "../sales/CallOffRepo.ts";
import { hasSchedule, outstandingDeliveries, shipmentDueOn } from "../sales/deliveries.ts";
import { REST_JOB, REST_PO } from "../sales/lineRest.ts";
import { OpenOrderIncreases } from "../sales/OpenOrderIncreases.ts";
import { PART_PAID, PREPAYMENT_DUE } from "../sales/prepayment.ts";
import { recordClosedShort } from "../sales/recordClosedShort.ts";
import { actorId } from "../shared/Actor.ts";
import { holdAfterCommit } from "../shared/afterCommit.ts";
import { BILLED_AHEAD_LEFT } from "../shared/BilledAhead.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { type Followed, followFilters } from "../shared/followFilters.ts";
import {
  DROP_SHIP_PO,
  DROP_SHIP_SUPPLY,
  FREE_STOCK,
  FREE_STOCK_CLAIMS,
} from "../shared/freeStock.ts";
import { BACK_ON_CREDITS } from "../shared/GoodsBack.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { IS_LOT_UNIT, KEPT_QTY, VALUE_TO_SHIP } from "../shared/LineValue.ts";
import { ADDRESS_COUNTRY, LINE_SHIP_TO } from "../shared/lineShipTo.ts";
import { refuseChanged } from "../shared/openedWith.ts";
import { orderInstructionsSql, ordersOnBol } from "../shared/orderInstructions.ts";
import { keysetPage, type ListPageOf, type SortKey, wordKeys } from "../shared/Paging.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import {
  appointmentFor,
  appointmentJson,
  BLIND_NEEDS_ADDRESS,
  BOARD_MARKS,
  blindOf,
  boardPlan,
} from "../transport/boardMarks.ts";
import { IS_DRIVERS_RECEIPT } from "../transport/DeliveryRecords.ts";
import { DELIVERY_PROBLEM_JSON, OPEN_PROBLEM } from "../transport/deliveryProblems.ts";
import { PICKUP_WAITING } from "../transport/pickups.ts";
import {
  DELIVERY_COLUMNS,
  DELIVERY_JOIN,
  DeliveryFields,
  decodePastDeliveries,
  deliveryOf,
  PAST_DELIVERIES_COLUMN,
} from "../transport/stopDeliveries.ts";
import { fillCustomerPo } from "./fillCustomerPo.ts";
import { LAST_CARRIER, lastCarrierFor } from "./lastCarrierSql.ts";
import { notOpenMessage } from "./notOpenMessage.ts";
import { PROOF_EMAILING_COLUMNS, proofEmailingOf } from "./ProofEmails.ts";
import {
  groupedPallets,
  LINE_PALLET_GROUPS,
  linePalletsProblem,
  totalPalletsProblem,
} from "./palletGroups.ts";
import { PROOF_MISSING, PROOF_STATUS } from "./proofStatus.ts";

/** The country BOL `d` ships to: the address it went to, its delivery address's or its customer's. */
const SHIPS_TO_COUNTRY = `
  coalesce((SELECT ${ADDRESS_COUNTRY("ska")}
            FROM jsonb_to_record(d.kept_address) AS ska(country text, region text)
            WHERE d.kept_address IS NOT NULL),
           (SELECT ${ADDRESS_COUNTRY("sda")} FROM delivery_addresses sda
            WHERE sda.id = d.delivery_address_id), ${ADDRESS_COUNTRY("c")})`;

/**
 * SQL: what one of invoice line `l` is billed at, its surcharge and discount included, with the
 * decimals a commercial invoice has room for. Null for a lot, which has no price each.
 */
const BILLED_EACH = (l: string) => `
  CASE WHEN NOT ${IS_LOT_UNIT(`${l}.price_unit_code`)}
       THEN round(priced_value(1, ${l}.price, ${l}.price_unit_code)
                  * (1 + ${l}.plussage_pct / 100) * (1 - ${l}.discount_pct / 100), 7) END`;

/**
 * The goods of BOL `d` for its commercial invoice (`DespatchCustoms`), at what the customer is
 * billed for them, a line's surcharge and discount included: what its invoice `i` comes to for the
 * line, and for goods billed ahead what that invoice charged for one. Goods no invoice bills (made
 * without invoicing) are at the order's price: they are worth that to customs too. A lot, which is
 * billed whole on the first shipment, counts by the share of it shipped.
 */
const CUSTOMS_LINES = `
  SELECT dl.id AS "despatchLineId",
         coalesce(nullif(sol.description, ''), dl.kept_item ->> 'description', p.description)
           AS description,
         dl.quantity::float8 AS quantity, coalesce(cs.hs_code, '') AS "hsCode",
         cs.origin_country AS "originCountry",
         (sol.order_type = 'bought_in'
          OR coalesce((dl.kept_item ->> 'boughtIn')::boolean, cv.bought_in, true)) AS "boughtIn",
         so.currency_code AS "currencyCode",
         CASE WHEN round(price.each * dl.quantity, 2) = worth.value THEN price.each END::float8
           AS "priceEach",
         worth.value::float8 AS value
  FROM despatch_lines dl
  JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  JOIN parts p ON p.id = dl.part_id
  LEFT JOIN spec_versions cv ON cv.id = p.spec_version_id
  LEFT JOIN specs cs ON cs.id = cv.spec_id
  -- What its invoice bills of it.
  LEFT JOIN LATERAL (
    SELECT l.goods_value, l.quantity, ${BILLED_EACH("l")} AS each
    FROM invoice_lines l
    WHERE l.invoice_id = i.id AND i.status <> 'void' AND l.despatch_line_id = dl.id
      AND NOT l.is_charge AND l.quantity > 0
      AND NOT (${IS_LOT_UNIT("l.price_unit_code")} AND ${IS_LOT_UNIT("sol.price_unit_code")})
    ORDER BY l.id LIMIT 1) il ON true
  -- One of those billed ahead.
  LEFT JOIN LATERAL (
    SELECT sum(l.goods_value) / sum(l.quantity) AS rate, max(${BILLED_EACH("l")}) AS each
    FROM invoice_lines l JOIN invoices ai ON ai.id = l.invoice_id
    WHERE dl.prebilled_qty > 0 AND l.sales_order_line_id = sol.id AND l.bills_ahead
      AND ai.type <> 'credit_note' AND ai.status <> 'void' AND l.quantity > 0
    HAVING sum(l.quantity) > 0) ahead ON true
  CROSS JOIN LATERAL (
    SELECT il.quantity IS NULL AND ${IS_LOT_UNIT("sol.price_unit_code")} AS priced) lot
  CROSS JOIN LATERAL (
    SELECT round(CASE
      -- All of it, when nothing else of the line ships.
      WHEN lot.priced THEN
        coalesce((SELECT l.goods_value FROM invoice_lines l JOIN invoices bi ON bi.id = l.invoice_id
                  WHERE l.sales_order_line_id = sol.id AND bi.type <> 'credit_note'
                    AND bi.status <> 'void' AND NOT l.is_charge AND l.goods_value > 0
                  ORDER BY l.id LIMIT 1), sol.price)
        * CASE WHEN sol.status = 'complete' AND sol.despatched_qty <= dl.quantity THEN 1
               ELSE dl.quantity / greatest(sol.quantity, dl.quantity) END
      ELSE (dl.quantity - dl.prebilled_qty)
             * coalesce(il.goods_value / il.quantity,
                        priced_value(1, sol.price, sol.price_unit_code))
           + dl.prebilled_qty
             * coalesce(ahead.rate, priced_value(1, sol.price, sol.price_unit_code))
      END, 2) AS value) worth
  CROSS JOIN LATERAL (
    SELECT CASE WHEN lot.priced THEN NULL
                WHEN dl.prebilled_qty >= dl.quantity AND ahead.each IS NOT NULL THEN ahead.each
                ELSE coalesce(il.each, priced_value(1, sol.price, sol.price_unit_code))
           END AS each) price
  WHERE dl.despatch_no = d.despatch_no`;

/** A despatch note's summary columns over `SUMMARY_FROM`. */
const SUMMARY_COLUMNS = `
  d.despatch_no AS "despatchNo", d.status, d.customer_code AS "customerCode",
  c.name AS "customerName", d.delivery_address_id AS "deliveryAddressId",
  (SELECT coalesce(json_agg(po ORDER BY po), '[]'::json) FROM (
     SELECT DISTINCT coalesce(nullif(psol.customer_po, ''), pso.customer_po) AS po
     FROM despatch_lines pdl
     JOIN sales_order_lines psol ON psol.id = pdl.sales_order_line_id
     JOIN sales_orders pso ON pso.order_no = psol.order_no
     WHERE pdl.despatch_no = d.despatch_no
   ) pos WHERE po <> '') AS "customerPos",
  d.despatch_date::text AS "despatchDate", d.narrative, d.haulier,
  d.delivery_method AS "deliveryMethod", d.delivery_window AS "deliveryWindow",
  d.freight_terms AS "freightTerms", d.call_ahead AS "callAhead",
  supplier_delivers(d.despatch_no) AS "supplierDelivers",
  d.call_ahead_note AS "callAheadNote",
  d.gross_weight::float8 AS "grossWeight", d.net_weight::float8 AS "netWeight",
  d.volume::float8 AS volume,
  d.pallet_count AS "palletCount", d.pallet_groups AS "palletGroups",
  coalesce(t.qty, 0)::float8 AS "totalQuantity", coalesce(t.lines, 0)::int AS "lineCount",
  i.invoice_no AS "invoiceNo", i.status AS "invoiceStatus",
  i.total::float8 AS "invoiceTotal", i.exchange_rate::float8 AS "invoiceExchangeRate",
  coalesce(i.currency_code, c.currency_code) AS "invoiceCurrencyCode",
  d.created_at AS "createdAt", d.blind, ${SHIPS_TO_COUNTRY} NOT IN ('', 'CA') AS "crossBorder",
  pr.uploaded_at AS "proofUploadedAt", ${PROOF_STATUS} AS "proofStatus",
  ts.trip_no AS "tripNo", tr.trip_date::text AS "tripDate",
  ${DELIVERY_PROBLEM_JSON} AS "deliveryProblem", d.ready_for_pickup_at AS "readyForPickupAt"`;

const SUMMARY_FROM = `
  despatch_notes d
  JOIN customers c ON c.code = d.customer_code
  LEFT JOIN invoices i ON i.despatch_no = d.despatch_no
  LEFT JOIN despatch_proofs pr ON pr.despatch_no = d.despatch_no
  LEFT JOIN trip_stops ts ON ts.despatch_no = d.despatch_no AND ts.not_delivered_id IS NULL
  LEFT JOIN trips tr ON tr.trip_no = ts.trip_no
  LEFT JOIN LATERAL (
    SELECT sum(quantity) AS qty, count(*) AS lines
    FROM despatch_lines WHERE despatch_no = d.despatch_no
  ) t ON true`;

/** How `pageDespatches` orders each sort; the despatch number makes every note unique. */
const despatchNoKey: SortKey<DespatchSummary> = {
  sql: "d.despatch_no",
  type: "int",
  value: (d) => d.despatchNo,
};
const despatchSortKeys: Record<
  (typeof despatchSorts)[number],
  ReadonlyArray<SortKey<DespatchSummary>>
> = {
  despatchNo: [despatchNoKey],
  despatchDate: [
    { sql: "d.despatch_date", type: "date", value: (d) => d.despatchDate },
    despatchNoKey,
  ],
  customer: [...wordKeys<DespatchSummary>("c.name", (d) => d.customerName), despatchNoKey],
};

/**
 * How many deliveries Shipping's "Ready to ship" counts: open order lines, or each call-off of
 * them, with stock left for them by those due first, or that a supplier delivers direct.
 */
export const READY_TO_SHIP_COUNT = `(
  WITH ${FREE_STOCK_CLAIMS()}
  SELECT count(*)::int FROM claims WHERE claims.ready > 0)`;

/** A despatch line with its order line, part and pallets (`dl`). */
const LINE_SELECT = `
  SELECT dl.id, dl.sales_order_line_id AS "salesOrderLineId", sol.order_no AS "orderNo",
         sol.line_no AS "lineNo", wo.wo_no AS "woNo",
         coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
         dl.part_id AS "partId", p.part_no AS "partNo", item_flag_ids(v.spec_id) AS "flagIds",
         (SELECT s.item_no FROM specs s WHERE s.id = v.spec_id) AS "specNo",
         v.version_no AS "versionNo",
         coalesce(dl.kept_item ->> 'customerRef', v.customer_ref, '') AS "customerRef",
         coalesce(nullif(sol.description, ''), dl.kept_item ->> 'description', p.description)
           AS description,
         (${shipmentDueOn("sol", "co")})::text AS "dueOn",
         sol.quantity::float8 AS "orderedQty",
         dl.quantity::float8 AS quantity,
         other.before::float8 AS "shippedBefore",
         -- On a line since closed short, what did follow, not what was once expected.
         (CASE WHEN dl.complete_line THEN 0
               WHEN sol.status <> 'open' THEN other.after
               ELSE greatest(sol.quantity - other.before - other.here, 0) END)::float8 AS "toFollow",
         sol.delivery_ref AS "deliveryRef",
         dl.complete_line AS "completeLine", sol.disposable_pallets AS "disposablePallets",
         CASE WHEN co.id IS NULL THEN NULL
              ELSE json_build_object('id', co.id, 'seq', co.seq, 'dueOn', co.due_on::text,
                                     'reference', co.reference)
         END AS "callOff",
         coalesce((SELECT json_agg(json_build_object('palletId', dp.pallet_id,
                                                     'quantity', dp.quantity::float8,
                                                     'leftOnPallet', dpl.quantity::float8,
                                                     'madeByWoNo', mjr.wo_no)
                                   ORDER BY dp.pallet_id)
                   FROM despatch_pallets dp JOIN pallets dpl ON dpl.id = dp.pallet_id
                   -- A pallet split off one the job booked is the job's too, as on its labels.
                   LEFT JOIN pallets msrc ON msrc.id = coalesce(dpl.split_from, dpl.id)
                   LEFT JOIN job_receipts mjr ON mjr.id = msrc.source_job_receipt_id
                   WHERE dp.despatch_line_id = dl.id),
                  '[]'::json) AS pallets,
         dl.pallet_count AS "palletCount", ${LINE_PALLET_GROUPS("dl")} AS "palletGroups",
         ${BACK_ON_CREDITS("dl")}::float8 AS "backOnCredits",
         dl.drop_ship AS "dropShip",
         CASE WHEN dl.drop_ship THEN (${DROP_SHIP_PO("sol.id")}
           AND pol.status IN ('open', 'part_received')) END AS "openSupplierPoNo",
         CASE WHEN dl.drop_ship THEN (
           SELECT sda.arrived::float8 FROM direct_arrivals(dl.despatch_no) sda
           WHERE sda.despatch_line_id = dl.id) END AS "supplierArrived"
  FROM despatch_lines dl
  JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
  JOIN sales_orders so ON so.order_no = sol.order_no
  JOIN parts p ON p.id = dl.part_id
  LEFT JOIN spec_versions v ON v.id = p.spec_version_id
  LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id AND wo.status <> 'cancelled'
  LEFT JOIN sales_order_call_offs co ON co.id = dl.call_off_id
  CROSS JOIN LATERAL (
    SELECT coalesce(sum(ol.quantity) FILTER (WHERE ol.id < dl.id
                                              AND ol.despatch_no <> dl.despatch_no), 0) AS before,
           coalesce(sum(ol.quantity) FILTER (WHERE ol.despatch_no = dl.despatch_no), 0) AS here,
           coalesce(sum(ol.quantity) FILTER (WHERE ol.id > dl.id
                                              AND ol.despatch_no <> dl.despatch_no), 0) AS after
    FROM despatch_lines ol
    JOIN despatch_notes odn ON odn.despatch_no = ol.despatch_no
    WHERE ol.sales_order_line_id = dl.sales_order_line_id
      AND (odn.status <> 'cancelled' OR odn.despatch_no = dl.despatch_no)
  ) other`;

const decodeDespatchable = Schema.decodeUnknownEffect(
  Schema.Array(DespatchableLine.mapFields(({ maxQuantity, overUnderPct, ...rest }) => rest)),
);
const decodeSummaries = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      ...DespatchSummary.fields,
      deliveryProblem: Schema.NullOr(Schema.toCodecJson(DeliveryProblem)),
    }),
  ),
);
const decodeJsonLines = decodeJsonRows(DespatchLine);
const decodeCustomsLines = decodeJsonRows(
  Schema.Struct({
    ...Struct.omit(CustomsLine.fields, ["unitValue"]),
    value: Schema.Number,
    /** Null when the quantity times one price is not the value, as for a lot. */
    priceEach: Schema.NullOr(Schema.Number),
    boughtIn: Schema.Boolean,
    currencyCode: Schema.String,
  }),
);
const decodePrinted = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      deliveryAddress: Schema.NullOr(DespatchAddress),
      invoiceAddress: PrintedAddress,
      deliveryInstructions: Schema.String,
      orderInstructions: Schema.Array(OrderInstructions),
      ...CarrierDetails.fields,
      proofFileName: Schema.NullOr(Schema.String),
      proofContentType: Schema.NullOr(ProofContentType),
      proofSizeBytes: Schema.NullOr(Schema.Int),
      proofUploadedBy: Schema.NullOr(Schema.String),
      proofCustomerMaySee: Schema.NullOr(Schema.Boolean),
      readyForPickupBy: Schema.NullOr(Schema.String),
      proofOnFileAt: Schema.NullOr(Schema.Date),
      proofOnFileBy: Schema.NullOr(Schema.String),
      driverNote: Schema.String,
      customerNotified: Schema.Boolean,
      invoiceSentFirst: Schema.Boolean,
      appointment: Schema.NullOr(DeliveryAppointment),
      boardTags: Schema.Array(Schema.String),
      palletsBilled: Schema.NullOr(Schema.Number),
      destinationCountry: Schema.String,
      importerTaxNo: Schema.String,
      freightMethod: Schema.NullOr(FreightLineMethod),
      freightDescription: Schema.NullOr(Schema.String),
      freightAmount: Schema.NullOr(Schema.Number),
      freightReason: Schema.String,
      addressChangedSince: Schema.Boolean,
      ...DeliveryFields,
    }),
  ),
);
const decodeSettings = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);
const decodePreviews = Schema.decodeUnknownEffect(Schema.Array(DespatchInvoicePreview));
const NO_PREVIEW: DespatchInvoicePreview = {
  goodsTotal: null,
  palletTotal: 0,
  currencyCode: "CAD",
  exchangeRate: null,
};
/** Carries a preview out of the transaction it was worked out in, which it undoes. */
class PreviewUndone extends Data.TaggedError("PreviewUndone")<{
  readonly preview: DespatchInvoicePreview;
}> {}

const decodeNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ despatchNo: Schema.Int })),
);

const CustomerRow = Schema.Struct({
  code: Schema.String,
  creditStatus: Schema.String,
  taxCode: Schema.NullOr(Schema.String),
  currencyCode: Schema.String,
  ...DeliveryTerms.fields,
  ...CarrierDefaults.fields,
  ...ShippingRules.fields,
});
const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(CustomerRow));
/** The description of the invoice line that bills a despatch's pallets. */
const PALLETS_LINE = "Pallets";

/** Invoice line `il` bills a despatch's pallets (`palletCharges`), not goods or a charge. */
const IS_PALLETS_LINE = `(il.is_charge AND il.description = '${PALLETS_LINE}'
  AND il.sales_order_charge_id IS NULL AND il.despatch_line_id IS NULL)`;

const BillingLine = Schema.Struct({
  despatchLineId: Schema.Int,
  orderNo: Schema.Int,
  orderType: Schema.String,
  palletPrice: Schema.NullOr(Schema.Number),
  palletCount: Schema.NullOr(Schema.Int),
});
const decodeBillingLines = Schema.decodeUnknownEffect(Schema.Array(BillingLine));
const decodeBilledPallets = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      orderNo: Schema.NullOr(Schema.Int),
      price: Schema.Number,
      customerPo: Schema.String,
    }),
  ),
);
const decodeCorrectable = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      status: Schema.String,
      despatchDate: Schema.String,
      narrative: Schema.String,
      palletCount: Schema.NullOr(Schema.Int),
      palletGroups: Schema.Array(PalletGroup),
      freightMethod: Schema.NullOr(FreightLineMethod),
      invoiceNo: Schema.NullOr(Schema.Int),
      taxCode: Schema.NullOr(Schema.String),
    }),
  ),
);

const decodeAddressOwners = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      customerCode: Schema.String,
      taxCode: Schema.NullOr(Schema.String),
      name: Schema.String,
      alwaysBlind: Schema.Boolean,
      ...CarrierDefaults.fields,
      ...ShippingRules.fields,
    }),
  ),
);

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
});
type OrderLineRow = typeof OrderLineRow.Type;
const decodeOrderLines = Schema.decodeUnknownEffect(Schema.Array(OrderLineRow));

const OpenCallOff = Schema.Struct({
  id: Schema.Int,
  lineId: Schema.Int,
  seq: Schema.Int,
  reference: Schema.String,
  outstanding: Schema.Number,
});
const decodeOpenCallOffs = Schema.decodeUnknownEffect(Schema.Array(OpenCallOff));

/** A despatch line just written, with its order line and the call-off it delivers. */
interface ShippedLine {
  readonly despatchLineId: number;
  readonly line: OrderLineRow;
  readonly quantity: number;
  /** Of `quantity`, what a manual invoice billed ahead: the despatch invoice leaves it off. */
  readonly billedAhead: number;
  readonly callOff: typeof OpenCallOff.Type | null;
  /** Pallets typed for the line; null when nobody typed any. */
  readonly palletCount: number | null;
}

const PalletCandidate = Schema.Struct({ id: Schema.Int, quantity: Schema.Number });
/** What an order line could ship from: its job's pallets, and its item's free ones. */
const decodeLineStock = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, own: Schema.Number, free: Schema.Number })),
);
const decodeCandidates = Schema.decodeUnknownEffect(Schema.Array(PalletCandidate));
const decodeLinePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ salesOrderLineId: Schema.Int, ...LinePallet.fields })),
);

const ChargeRow = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  description: Schema.String,
  value: Schema.Number,
  recurring: Schema.Boolean,
});
const decodeCharges = Schema.decodeUnknownEffect(Schema.Array(ChargeRow));

const DespatchHead = Schema.Struct({
  despatchNo: Schema.Int,
  status: Schema.String,
  despatchDate: Schema.String,
});
const decodeHeads = Schema.decodeUnknownEffect(Schema.Array(DespatchHead));

const CancelLine = Schema.Struct({
  id: Schema.Int,
  salesOrderLineId: Schema.Int,
  orderNo: Schema.Int,
  quantity: Schema.Number,
});
const decodeCancelLines = Schema.decodeUnknownEffect(Schema.Array(CancelLine));
const decodeUnpaidOrders = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ orderNo: Schema.Int, partPaid: Schema.Boolean })),
);
const decodeCancelPallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ palletId: Schema.Int, quantity: Schema.Number })),
);

/** Ends an invoice line whose lot price an earlier despatch of the order line billed. */
const LOT_BILLED_NOTE = " (lot price already invoiced)";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeBilledAhead = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, left: Schema.Number })),
);

const decodeDropShip = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, supply: Schema.NullOr(DropShipSupply) })),
);
const decodeTrips = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ status: Schema.String })),
);

/**
 * The order a BOL takes pallets `pa` in for order line `sol` when nobody says which were loaded:
 * the line's job pallets first, then free pallets of the part, oldest first. Of the free ones,
 * those bought for this line go first and those bought for another line last. Pallets named on
 * another open draft's printed pick list (`draftPick`) come after all of these.
 */
const PICK_JOINS = `
  LEFT JOIN goods_receipt_lines gl ON gl.id = pa.source_grn_line_id
  LEFT JOIN purchase_order_lines pol ON pol.id = gl.po_line_id`;
const PICK_ORDER = `
  (pick.draft_no IS NOT NULL),
  (pa.works_order_no IS NULL),
  (CASE WHEN pol.sales_order_line_id = sol.id THEN 0
        WHEN pol.sales_order_line_id IS NULL THEN 1 ELSE 2 END),
  pa.created_at, pa.id`;

/** The other open draft whose printed pick list names pallet `pa`, if one does. */
const draftPick = (own: number | null) => `
  LEFT JOIN LATERAL (
    SELECT min(k.draft_no) AS draft_no FROM draft_despatch_picks k
    JOIN draft_despatches kd ON kd.draft_no = k.draft_no AND kd.status = 'open'
    WHERE k.pallet_id = pa.id AND k.draft_no IS DISTINCT FROM ${own === null ? "NULL" : Number(own)}
  ) pick ON true`;

/** Quantities in integer hundredths (the columns are numeric(14, 2)). */
export const cents = (value: number) => Math.round(value * 100);

/**
 * The most an order line may ship in all, in hundredths: its quantity plus the over/under
 * allowance (go-live questionnaire D4: "up to the over/under %"), rounded down: to a whole box
 * when whole boxes were ordered.
 */
const shipLimitCents = (quantity: number, overUnderPct: number) => {
  const step = cents(quantity) % 100 === 0 ? 100 : 1;
  const limit = (cents(quantity) * (100 + Math.max(0, overUnderPct))) / 100;
  return Math.floor(limit / step + 1e-6) * step;
};

/** On the movement that frees what a job made over, once BOL `despatchNo` closes its line. */
const oversFreedBy = (despatchNo: number) => `BOL ${despatchNo}: made over the order`;

/** What may still ship against a line: its limit less what has shipped, never below 0. */
export const maxQuantityFor = (quantity: number, despatchedQty: number, overUnderPct: number) =>
  Math.max(0, shipLimitCents(quantity, overUnderPct) - cents(despatchedQty)) / 100;
/** Despatch notes: stock off pallets, order lines closed, the invoice raised. */
export class DespatchService extends Context.Service<
  DespatchService,
  {
    readonly listDespatchable: (
      input: ListDespatchableLinesPayload & Followed,
    ) => Effect.Effect<ReadonlyArray<DespatchableLine>>;
    /**
     * The pallets each of these order lines can ship from, in the order they are taken when
     * nobody says which were loaded. `forDraft`: the draft asking, whose own pick list is not
     * another's.
     */
    readonly linePallets: (
      salesOrderLineIds: ReadonlyArray<number>,
      forDraft?: number,
    ) => Effect.Effect<ReadonlyArray<OrderLinePallets>>;
    /**
     * What the invoice of `create(input)` would come to, worked out by making the shipment and
     * undoing it, so it is the figure the invoice will show. Null when it could not be made.
     */
    readonly previewInvoice: (
      input: CreateDespatchPayload,
    ) => Effect.Effect<DespatchInvoicePreview, never, CurrentUser>;
    readonly create: (
      input: CreateDespatchPayload,
    ) => Effect.Effect<
      DespatchDetail,
      NotFound | InvalidState | ValidationFailed | InsufficientStock | OverShipment,
      CurrentUser
    >;
    readonly cancel: (
      despatchNo: number,
      reason: string,
    ) => Effect.Effect<DespatchDetail, NotFound | InvalidState, CurrentUser>;
    readonly list: (input: ListDespatchesPayload) => Effect.Effect<ReadonlyArray<DespatchSummary>>;
    readonly page: (input: PageDespatchesPayload) => Effect.Effect<ListPageOf<DespatchSummary>>;
    readonly get: (despatchNo: number) => Effect.Effect<DespatchDetail, NotFound>;
    readonly setBlind: (
      despatchNo: number,
      blind: boolean,
    ) => Effect.Effect<DespatchDetail, NotFound | InvalidState>;
    /** Fix a confirmed despatch's ship date, pallets, weights, volume or notes. */
    readonly correct: (
      input: CorrectDespatchPayload,
    ) => Effect.Effect<DespatchDetail, NotFound | InvalidState | ValidationFailed>;
    /** Change a confirmed despatch's delivery terms and carrier. */
    readonly setDelivery: (
      input: SetDespatchDeliveryPayload,
    ) => Effect.Effect<DespatchDetail, NotFound | InvalidState | ValidationFailed>;
    /**
     * Change or remove the freight line on a despatch's pending invoice; undefined works it
     * out again from the freight settings.
     */
    readonly setFreight: (
      despatchNo: number,
      freight: FreightLineInput | null | undefined,
      opened?: Readonly<Record<string, unknown>>,
      reason?: string,
    ) => Effect.Effect<DespatchDetail, NotFound | InvalidState | ValidationFailed>;
  }
>()("rl-one/despatch/DespatchService") {
  static readonly layer = Layer.effect(
    DespatchService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const sequences = yield* Sequences;
      const ledger = yield* StockLedger;
      const invoices = yield* InvoiceStore;
      const openOrders = yield* OpenOrderIncreases;
      const freight = yield* FreightService;

      const listDespatchable = (input: ListDespatchableLinesPayload & Followed) => {
        const filters = [
          ...followFilters(sql, input, { customer: "so.customer_code", order: "so.order_no" }),
          sql`sol.status = 'open'`,
          ...(input.customerCode === undefined
            ? []
            : [sql`so.customer_code = ${input.customerCode}`]),
          ...(input.orderNo === undefined ? [] : [sql`so.order_no = ${input.orderNo}`]),
          ...(input.dueFrom === undefined
            ? []
            : [sql`coalesce(d.due_on, sol.due_on) >= ${input.dueFrom}::date`]),
          ...(input.dueTo === undefined
            ? []
            : [sql`coalesce(d.due_on, sol.due_on) <= ${input.dueTo}::date`]),
          ...(input.deliveryAddressId === undefined
            ? []
            : input.deliveryAddressId === null
              ? [sql`${sql.literal(LINE_SHIP_TO())} IS NULL`]
              : [sql`${sql.literal(LINE_SHIP_TO())} = ${input.deliveryAddressId}`]),
          ...(input.tripNo === undefined
            ? []
            : [
                sql`EXISTS (SELECT 1 FROM trip_order_lines tol
                            WHERE tol.sales_order_line_id = sol.id
                              AND tol.trip_no = ${input.tripNo})`,
              ]),
        ];
        // One order's lines need only the claims on their own parts.
        const claims = FREE_STOCK_CLAIMS(
          input.orderNo === undefined
            ? undefined
            : `ol.part_id IN (SELECT own.part_id FROM sales_order_lines own
                              WHERE own.order_no = ${Number(input.orderNo)})`,
        );
        const stockFilter =
          input.includeWithoutStock === true
            ? sql`true`
            : sql`(l."allocatedStock" + l."freeStock" > 0 OR l."dropShipPoNo" IS NOT NULL)`;
        const draftFilter =
          input.onDraft === undefined
            ? sql`true`
            : input.onDraft
              ? sql`l."draftNo" IS NOT NULL`
              : sql`l."draftNo" IS NULL`;
        return sql`
          WITH ${sql.literal(claims)}
          SELECT * FROM (
            SELECT sol.id AS "salesOrderLineId", so.order_no AS "orderNo", sol.line_no AS "lineNo",
                   so.customer_code AS "customerCode", c.name AS "customerName",
                   c.credit_status AS "creditStatus",
                   ${sql.literal(PREPAYMENT_DUE("so"))} AS "prepaymentDue",
                   ${sql.literal(PART_PAID("so"))} AS "partPaid",
                   CASE WHEN c.credit_status = 'on_stop'
                        THEN (${sql.literal(OPEN_OVERRIDE_BY("c.code", "despatch"))})
                   END AS "stopOverriddenBy",
                   coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
                   ${sql.literal(LINE_SHIP_TO())} AS "deliveryAddressId", sol.part_id AS "partId",
                   p.part_no AS "partNo",
                   item_flag_ids(v.spec_id) AS "flagIds",
                   coalesce(nullif(sol.description, ''), p.description) AS description,
                   coalesce(d.due_on, sol.due_on)::text AS "dueOn",
                   sol.quantity::float8 AS quantity,
                   sol.despatched_qty::float8 AS "despatchedQty",
                   greatest(${sql.literal(BILLED_AHEAD_LEFT("sol.id"))}, 0)::float8
                     AS "billedAheadQty",
                   sol.exact_qty AS "exactQty",
                   coalesce(d.quantity, 0)::float8 AS outstanding,
                   wo.wo_no AS "worksOrderNo",
                   coalesce((SELECT sum(pa.quantity) FROM pallets pa
                             WHERE pa.works_order_no = wo.wo_no AND pa.part_id = sol.part_id
                               AND pa.quantity > 0
                               AND NOT ${atCustomerLocation(sql, "pa")}), 0)::float8
                     AS "allocatedStock",
                   (${sql.literal(FREE_STOCK("sol.part_id"))})::float8 AS "freeStock",
                   coalesce(claims.ready, 0)::float8 AS "readyQty",
                   da.name AS "deliveryAddressName", da.number AS "deliveryAddressNumber",
                   da.city AS "deliveryAddressCity",
                   d.call_off_id AS "callOffId", d.seq AS "callOffSeq",
                   d.reference AS "callOffReference",
                   (d.call_off_id IS NULL AND ${sql.literal(hasSchedule("sol"))}) AS unscheduled,
                   coalesce(da.city, c.city, '') AS city,
                   coalesce(da.postcode, c.postcode, '') AS postcode,
                   coalesce(v.customer_ref, '') AS "customerRef",
                   CASE WHEN coalesce(v.pallet_qty, 0) > 0
                        THEN ceil(coalesce(d.quantity, 0) / v.pallet_qty)::int
                   END AS "palletsRequired",
                   v.pallet_type_code AS "palletTypeCode",
                   pm.weight_lb::float8 AS "unitWeightLb", pm.no_weight AS "noWeight",
                   nullif(pm.board, '') AS "board", pm.pallet_qty AS "piecesPerPallet",
                   ${sql.literal(VALUE_TO_SHIP("coalesce(d.quantity, 0)", "sol"))}::float8
                     AS "outstandingValue",
                   so.currency_code AS "currencyCode", so.exchange_rate::float8 AS "exchangeRate",
                   (SELECT count(*) FROM sales_order_notes n
                    WHERE n.order_no = so.order_no)::int AS "orderNoteCount",
                   so.special_instructions AS "specialInstructions",
                   (SELECT min(dd.draft_no) FROM draft_despatch_lines ddl
                    JOIN draft_despatches dd ON dd.draft_no = ddl.draft_no AND dd.status = 'open'
                    WHERE ddl.sales_order_line_id = sol.id
                      AND (NOT ddl.call_off_named
                           OR ddl.call_off_id IS NOT DISTINCT FROM d.call_off_id)) AS "draftNo",
                   (${sql.literal(DROP_SHIP_PO("sol.id"))}) AS "dropShipPoNo",
                   ${sql.literal(DROP_SHIP_SUPPLY("sol.id"))} AS "dropShipSupply",
                   ${sql.literal(REST_JOB("sol"))} AS "restJobNo",
                   ${sql.literal(REST_PO("sol"))} AS "restPoNo",
                   (SELECT tol.trip_no FROM trip_order_lines tol
                    WHERE tol.sales_order_line_id = sol.id) AS "tripNo",
                   ${sql.literal(LAST_CARRIER("sol.order_no", LINE_SHIP_TO()))} AS "lastCarrier",
                   (c.notify_before_shipping OR coalesce(da.notify_before_shipping, false))
                     AS "notifyBeforeShipping",
                   (c.invoice_before_shipping OR coalesce(da.invoice_before_shipping, false))
                     AS "invoiceBeforeShipping",
                   ${sql.literal(BOARD_MARKS("sol.id", "coalesce(d.seq, 0)"))} AS marks
            FROM sales_order_lines sol
            JOIN sales_orders so ON so.order_no = sol.order_no
            JOIN customers c ON c.code = so.customer_code
            JOIN parts p ON p.id = sol.part_id
            LEFT JOIN spec_versions v ON v.id = p.spec_version_id
            LEFT JOIN delivery_addresses da ON da.id = ${sql.literal(LINE_SHIP_TO())}
            LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id
            LEFT JOIN LATERAL (${sql.literal(pieceMeasures("sol.part_id"))}) pm ON true
            LEFT JOIN LATERAL (${sql.literal(outstandingDeliveries("sol"))}) d ON true
            LEFT JOIN claims ON claims.line_id = sol.id AND claims.seq IS NOT DISTINCT FROM d.seq
            WHERE ${sql.and(filters)}
          ) l
          WHERE ${stockFilter} AND ${draftFilter}
          ORDER BY l."dueOn", l."orderNo", l."lineNo", l."callOffSeq"
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(
          Effect.flatMap(decodeDespatchable),
          Effect.orDie,
          Effect.zip(overUnderPct, { concurrent: true }),
          Effect.map(([lines, pct]) =>
            lines.map(
              (line): DespatchableLine => ({
                ...line,
                maxQuantity: maxQuantityFor(
                  line.quantity,
                  line.despatchedQty,
                  line.exactQty ? 0 : pct,
                ),
                overUnderPct: line.exactQty ? 0 : pct,
              }),
            ),
          ),
          Effect.withSpan("DespatchService.listDespatchable"),
        );
      };

      const summarySelect = sql.literal(`SELECT ${SUMMARY_COLUMNS} FROM ${SUMMARY_FROM}`);

      const missingProof = sql.literal(PROOF_MISSING);
      const openProblem = sql.literal(`d.status = 'confirmed' AND ${OPEN_PROBLEM}`);
      const hasOrder = (orderNo: number) =>
        sql`EXISTS (SELECT 1 FROM despatch_lines dl
                    JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
                    WHERE dl.despatch_no = d.despatch_no AND sol.order_no = ${orderNo})`;

      const list = (input: ListDespatchesPayload) => {
        const filters = [
          ...(input.customerCode === undefined
            ? []
            : [sql`d.customer_code = ${input.customerCode}`]),
          ...(input.status === undefined ? [] : [sql`d.status = ${input.status}`]),
          ...(input.from === undefined ? [] : [sql`d.despatch_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`d.despatch_date <= ${input.to}::date`]),
          ...(input.missingProof === true ? [missingProof] : []),
          ...(input.deliveryMethod === undefined
            ? []
            : [sql`d.delivery_method = ${input.deliveryMethod}`]),
          ...(input.orderNo === undefined ? [] : [hasOrder(input.orderNo)]),
        ];
        return sql`
          ${summarySelect}
          WHERE ${sql.and(filters)}
          ORDER BY d.despatch_date DESC, d.despatch_no DESC
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(
          Effect.flatMap(decodeSummaries),
          Effect.orDie,
          Effect.withSpan("DespatchService.list"),
        );
      };

      const page = (input: PageDespatchesPayload) => {
        const search = input.search?.trim();
        const sort = input.sort ?? { by: "despatchDate", desc: true };
        const paging = keysetPage(sql, despatchSortKeys[sort.by], {
          after: input.after,
          limit: input.limit,
          flip: sort.desc,
        });
        const pattern = containsPattern(search ?? "");
        const filters = [
          ...(input.customerCode === undefined
            ? []
            : [sql`d.customer_code = ${input.customerCode}`]),
          ...(input.statuses?.length ? [sql`d.status IN ${sql.in(input.statuses)}`] : []),
          ...(input.from === undefined ? [] : [sql`d.despatch_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`d.despatch_date <= ${input.to}::date`]),
          ...(input.orderNo === undefined ? [] : [hasOrder(input.orderNo)]),
          ...(input.missingProof === true ? [missingProof] : []),
          ...(input.openProblem === true ? [openProblem] : []),
          ...(input.readyForPickup === true ? [sql.literal(PICKUP_WAITING)] : []),
          ...(search
            ? [
                sql`(d.despatch_no::text ILIKE ${pattern} OR i.invoice_no::text ILIKE ${pattern}
                     OR d.pro_number ILIKE ${pattern}
                     OR EXISTS (
                       SELECT 1 FROM despatch_lines fdl
                       JOIN sales_order_lines fsol ON fsol.id = fdl.sales_order_line_id
                       JOIN sales_orders fso ON fso.order_no = fsol.order_no
                       WHERE fdl.despatch_no = d.despatch_no
                         AND coalesce(nullif(fsol.customer_po, ''), fso.customer_po)
                             ILIKE ${pattern})
                     OR ${customerMatches(sql, "d.customer_code", pattern)})`,
              ]
            : []),
          ...(paging.where ? [paging.where] : []),
        ];
        return sql`
          ${summarySelect}
          WHERE ${sql.and(filters)}
          ORDER BY ${paging.orderBy}
          LIMIT ${paging.limit}
        `.pipe(
          Effect.flatMap(decodeSummaries),
          Effect.orDie,
          Effect.map(paging.page),
          Effect.withSpan("DespatchService.page"),
        );
      };

      /** The despatch with its lines and both addresses, in one statement. */
      const get = Effect.fn("DespatchService.get")(function* (despatchNo: number) {
        const [row] = yield* sql`
          SELECT ${sql.literal(SUMMARY_COLUMNS)},
                 CASE WHEN da.id IS NULL THEN NULL
                      WHEN d.kept_address IS NOT NULL
                      THEN json_build_object('id', da.id, 'number', da.number,
                                             'name', d.kept_address -> 'name',
                                             'addressLines', d.kept_address -> 'lines',
                                             'city', d.kept_address -> 'city',
                                             'region', d.kept_address -> 'region',
                                             'postcode', d.kept_address -> 'postcode',
                                             'country', d.kept_address -> 'country',
                                             'phone', d.kept_address -> 'phone',
                                             'contactName', d.kept_address -> 'contactName')
                      ELSE json_build_object('id', da.id, 'number', da.number, 'name', da.name,
                                             'addressLines', da.address_lines, 'city', da.city,
                                             'region', da.region, 'postcode', da.postcode,
                                             'country', da.country, 'phone', da.phone,
                                             'contactName', da.contact_name)
                 END AS "deliveryAddress",
                 -- With no delivery address the goods went to the account's own, so that one is kept.
                 CASE WHEN da.id IS NULL AND d.kept_address IS NOT NULL THEN d.kept_address::json
                      ELSE json_build_object('name', c.name, 'lines', c.address_lines,
                                             'city', c.city, 'region', c.region,
                                             'postcode', c.postcode, 'country', c.country,
                                             'phone', c.phone) END AS "invoiceAddress",
                 d.kept_address IS NOT NULL AS "addressChangedSince",
                 d.freight_reason AS "freightReason",
                 c.delivery_instructions AS "deliveryInstructions",
                 ${sql.literal(orderInstructionsSql(ordersOnBol("d.despatch_no")))}
                   AS "orderInstructions",
                 d.pro_number AS "proNumber", d.freight_bill_to AS "freightBillTo",
                 d.freight_class AS "freightClass", d.declared_value::float8 AS "declaredValue",
                 pr.file_name AS "proofFileName", pr.content_type AS "proofContentType",
                 pr.size_bytes AS "proofSizeBytes", pu.name AS "proofUploadedBy",
                 CASE WHEN ${sql.literal(IS_DRIVERS_RECEIPT("pr"))} THEN NULL
                      ELSE pr.customer_may_see END AS "proofCustomerMaySee",
                 rfp.name AS "readyForPickupBy", d.proof_on_file_at AS "proofOnFileAt",
                 pof.name AS "proofOnFileBy", d.driver_note AS "driverNote",
                 d.appointment, d.board_tags AS "boardTags",
                 d.customer_notified AS "customerNotified",
                 d.invoice_sent_first AS "invoiceSentFirst",
                 CASE WHEN i.type = 'invoice' AND i.status <> 'void' AND EXISTS (
                        SELECT 1 FROM despatch_lines bdl
                        JOIN sales_order_lines bl ON bl.id = bdl.sales_order_line_id
                        WHERE bdl.despatch_no = d.despatch_no AND bl.pallet_price > 0
                          AND bl.order_type <> 'works_only')
                      THEN (SELECT coalesce(sum(il.quantity), 0)::float8 FROM invoice_lines il
                            WHERE il.invoice_id = i.id AND ${sql.literal(IS_PALLETS_LINE)})
                 END AS "palletsBilled",
                 ${sql.literal(SHIPS_TO_COUNTRY)} AS "destinationCountry",
                 c.tax_number AS "importerTaxNo",
                 ${sql.literal(jsonRows(CUSTOMS_LINES, 'x."despatchLineId"'))} AS "customsLines",
                 d.freight_method AS "freightMethod",
                 d.freight_description AS "freightDescription",
                 d.freight_amount::float8 AS "freightAmount",
                 ${sql.literal(DELIVERY_COLUMNS)},
                 ${sql.literal(PAST_DELIVERIES_COLUMN)},
                 ${sql.literal(PROOF_EMAILING_COLUMNS)},
                 ${sql.literal(jsonRows(`${LINE_SELECT} WHERE dl.despatch_no = d.despatch_no`, "x.id"))}
                   AS lines
          FROM ${sql.literal(SUMMARY_FROM)}
          LEFT JOIN delivery_addresses da ON da.id = d.delivery_address_id
          LEFT JOIN auth_user pu ON pu.id = pr.uploaded_by
          LEFT JOIN auth_user rfp ON rfp.id = d.ready_for_pickup_by
          LEFT JOIN auth_user pof ON pof.id = d.proof_on_file_by
          ${sql.literal(DELIVERY_JOIN)}
          WHERE d.despatch_no = ${despatchNo}
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
        const [summary] = yield* decodeSummaries([row]).pipe(Effect.orDie);
        const [printed] = yield* decodePrinted([row]).pipe(Effect.orDie);
        const lines = yield* decodeJsonLines(row.lines);
        const pastDeliveries = yield* decodePastDeliveries(row.pastDeliveries);
        const proofEmailing = yield* proofEmailingOf(row);
        const customsLines = summary!.crossBorder
          ? yield* decodeCustomsLines(row.customsLines)
          : [];
        const proof = printed!;
        const detail: DespatchDetail = {
          ...summary!,
          deliveryAddress: proof.deliveryAddress,
          invoiceAddress: proof.invoiceAddress,
          deliveryInstructions: proof.deliveryInstructions,
          orderInstructions: proof.orderInstructions,
          proNumber: proof.proNumber,
          freightBillTo: proof.freightBillTo,
          freightClass: proof.freightClass,
          declaredValue: proof.declaredValue,
          lines,
          proofOfDelivery:
            summary!.proofUploadedAt !== null &&
            proof.proofFileName !== null &&
            proof.proofContentType !== null &&
            proof.proofSizeBytes !== null
              ? {
                  fileName: proof.proofFileName,
                  contentType: proof.proofContentType,
                  sizeBytes: proof.proofSizeBytes,
                  uploadedBy: proof.proofUploadedBy,
                  uploadedAt: summary!.proofUploadedAt,
                  customerMaySee: proof.proofCustomerMaySee,
                }
              : null,
          delivery: deliveryOf(proof),
          pastDeliveries,
          palletsBilled: proof.palletsBilled,
          freight:
            proof.freightMethod === null || proof.freightAmount === null
              ? null
              : {
                  method: proof.freightMethod,
                  description: proof.freightDescription ?? "",
                  amount: proof.freightAmount,
                },
          freightReason: proof.freightReason,
          addressChangedSince: proof.addressChangedSince,
          customs: summary!.crossBorder
            ? {
                destinationCountry: proof.destinationCountry,
                importerTaxNo: proof.importerTaxNo,
                // One BOL's orders are in one currency (`create` refuses others).
                currencyCode: customsLines[0]?.currencyCode ?? "CAD",
                lines: customsLines.map(({ boughtIn, currencyCode: _, priceEach, ...l }) => ({
                  ...l,
                  unitValue: priceEach ?? lotUnitValue(l.value, l.quantity),
                  originCountry: originOf({ originCountry: l.originCountry, boughtIn }),
                })),
                total: Math.round(customsLines.reduce((sum, l) => sum + l.value * 100, 0)) / 100,
              }
            : null,
          proofEmailing,
          readyForPickupBy: proof.readyForPickupBy,
          proofOnFile:
            proof.proofOnFileAt === null
              ? null
              : { at: proof.proofOnFileAt, by: proof.proofOnFileBy },
          driverNote: proof.driverNote,
          appointment: proof.appointment,
          boardTags: proof.boardTags,
          customerNotified: proof.customerNotified,
          invoiceSentFirst: proof.invoiceSentFirst,
        };
        return detail;
      });

      /**
       * Refuses lines that together want more of an item than there is, saying how much they want
       * and how much they could have. Taken line by line, the first would get it all and the next
       * be told there is none. Lines with their pallets named are checked against those.
       */
      const checkStock = Effect.fn("DespatchService.checkStock")(function* (
        lines: ReadonlyArray<{ readonly line: OrderLineRow; readonly quantity: number }>,
      ) {
        if (lines.length === 0) return;
        const stock = yield* sql`
          SELECT sol.id,
                 (${sql.literal(FREE_STOCK("sol.part_id"))})::float8 AS free,
                 coalesce((SELECT sum(pa.quantity) FROM pallets pa
                           JOIN works_orders wo ON wo.wo_no = pa.works_order_no
                           WHERE wo.sales_order_line_id = sol.id AND pa.part_id = sol.part_id
                             AND pa.quantity > 0
                             AND NOT ${atCustomerLocation(sql, "pa")}), 0)::float8 AS own
          FROM sales_order_lines sol
          WHERE sol.id IN ${sql.in(lines.map(({ line }) => line.id))}
        `.pipe(Effect.flatMap(decodeLineStock), Effect.orDie);
        const stockOf = new Map(stock.map((row) => [row.id, row]));
        const items = new Map<
          number,
          { partNo: string; wanted: number; own: number; free: number }
        >();
        for (const { line, quantity } of lines) {
          const { own, free } = stockOf.get(line.id)!;
          const item = items.get(line.partId) ?? {
            partNo: line.partNo,
            wanted: 0,
            own: 0,
            free: cents(free),
          };
          item.wanted += cents(quantity);
          item.own += Math.min(cents(own), cents(quantity));
          items.set(line.partId, item);
        }
        for (const { partNo, wanted, own, free } of items.values()) {
          if (wanted > own + free) {
            return yield* new InsufficientStock({
              partNo,
              requested: wanted / 100,
              available: (own + free) / 100,
            });
          }
        }
      });

      const linePallets = Effect.fn("DespatchService.linePallets")(function* (
        salesOrderLineIds: ReadonlyArray<number>,
        forDraft?: number,
      ) {
        if (salesOrderLineIds.length === 0) return [];
        const rows = yield* sql`
          SELECT sol.id AS "salesOrderLineId", pa.id AS "palletId",
                 pa.quantity::float8 AS quantity, pa.location_code AS "locationCode",
                 pa.works_order_no AS "worksOrderNo", pick.draft_no AS "onDraftNo",
                 (dense_rank() OVER (ORDER BY loc.sort_order, pa.location_code, pa.id))::int AS walk
          FROM sales_order_lines sol
          LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id
          JOIN pallets pa ON pa.part_id = sol.part_id AND pa.quantity > 0
                         AND (pa.works_order_no IS NULL OR pa.works_order_no = wo.wo_no)
          LEFT JOIN reference_codes loc ON loc.kind = 'location' AND loc.code = pa.location_code
          ${sql.literal(PICK_JOINS)}
          ${sql.literal(draftPick(forDraft ?? null))}
          WHERE sol.id IN ${sql.in(salesOrderLineIds)} AND sol.status = 'open'
            AND NOT ${atCustomerLocation(sql, "pa")}
          ORDER BY sol.id, ${sql.literal(PICK_ORDER)}
        `.pipe(Effect.flatMap(decodeLinePallets), Effect.orDie);
        return salesOrderLineIds.map((id) => ({
          salesOrderLineId: id,
          pallets: rows.flatMap(({ salesOrderLineId, ...pallet }) =>
            salesOrderLineId === id ? [pallet] : [],
          ),
        }));
      });

      /** Take `line`'s quantity from pallets and record them on the despatch line. */
      const takeStock = Effect.fn("DespatchService.takeStock")(function* (
        despatchNo: number,
        despatchDate: IsoDate,
        despatchLineId: number,
        line: OrderLineRow,
        request: CreateDespatchPayload["lines"][number],
      ) {
        // The stock leaves on the BOL's date, whenever it is keyed.
        const note = { reference: `BOL ${despatchNo}`, movedOn: despatchDate };
        const record = (pallets: ReadonlyArray<{ palletId: number; quantity: number }>) =>
          sql`
            INSERT INTO despatch_pallets (despatch_line_id, pallet_id, quantity)
            SELECT ${despatchLineId}::int, x."palletId", x.quantity
            FROM ROWS FROM (json_to_recordset(${JSON.stringify(pallets)}::json)
                            AS ("palletId" int, quantity numeric))
              WITH ORDINALITY AS x("palletId", quantity, n)
            ORDER BY x.n
          `.pipe(Effect.orDie);

        if (request.pallets !== undefined) {
          const ids = request.pallets.map((p) => p.palletId);
          if (new Set(ids).size !== ids.length) {
            return yield* new ValidationFailed({
              message: `Order line ${line.orderNo}/${line.lineNo}: a pallet is listed more than once`,
            });
          }
          const total = request.pallets.reduce((sum, p) => sum + cents(p.quantity), 0);
          if (total !== cents(request.quantity)) {
            return yield* new ValidationFailed({
              message: `Order line ${line.orderNo}/${line.lineNo}: pallet quantities add up to ${total / 100}, not ${request.quantity}`,
            });
          }
          const pallets = request.pallets;
          yield* ledger
            .changeMany(ids, (pallet, i) =>
              pallet.partId === line.partId &&
              (pallet.worksOrderNo === null || pallet.worksOrderNo === line.worksOrderNo)
                ? Effect.succeed({ ...note, type: "despatch_issue", take: pallets[i]!.quantity })
                : Effect.fail(
                    new ValidationFailed({
                      message: `Pallet ${pallet.id} does not hold free or job stock of ${line.partNo} for order line ${line.orderNo}/${line.lineNo}`,
                    }),
                  ),
            )
            .pipe(
              Effect.catchTag("NotFound", ({ key }) =>
                Effect.fail(new ValidationFailed({ message: `Pallet ${key} does not exist` })),
              ),
            );
          yield* record(pallets);
          return;
        }

        const candidates = yield* sql`
          SELECT pa.id, pa.quantity::float8 AS quantity FROM pallets pa
          JOIN sales_order_lines sol ON sol.id = ${request.salesOrderLineId}
          ${sql.literal(PICK_JOINS)}
          ${sql.literal(draftPick(null))}
          WHERE pa.part_id = ${line.partId} AND pa.quantity > 0
            AND (pa.works_order_no IS NULL OR pa.works_order_no = ${line.worksOrderNo})
            AND NOT ${atCustomerLocation(sql, "pa")}
          ORDER BY ${sql.literal(PICK_ORDER)}
          FOR UPDATE OF pa
        `.pipe(Effect.flatMap(decodeCandidates), Effect.orDie);
        const available = candidates.reduce((sum, p) => sum + cents(p.quantity), 0);
        let remaining = cents(request.quantity);
        if (available < remaining) {
          return yield* new InsufficientStock({
            partNo: line.partNo,
            requested: request.quantity,
            available: available / 100,
          });
        }
        const takes: Array<{ palletId: number; quantity: number }> = [];
        for (const pallet of candidates) {
          if (remaining === 0) break;
          const quantity = Math.min(remaining, cents(pallet.quantity)) / 100;
          takes.push({ palletId: pallet.id, quantity });
          remaining -= cents(quantity);
        }
        yield* ledger
          .changeMany(
            takes.map((t) => t.palletId),
            (_, i) => Effect.succeed({ ...note, type: "despatch_issue", take: takes[i]!.quantity }),
          )
          .pipe(Effect.catchTag("NotFound", Effect.die));
        yield* record(takes);
      });

      /** The over/under % from the quoting settings (10 unless changed). */
      const overUnderPct = sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
        Effect.flatMap(decodeSettings),
        Effect.map(([row]) => quotingSettings(row?.value ?? {}).overUnderPct),
        Effect.orDie,
      );

      /**
       * What a despatch's pallets cost the customer (docs/quoting.md, "The pallet charge"): the
       * pallets each line really went on (`palletsToBill`) at its order line's price, one row per
       * order and price. Free lines, lines with no pallet charge and "make only" lines, which
       * are not invoiced, bill none.
       */
      const palletCharges = Effect.fn("DespatchService.palletCharges")(function* (input: {
        readonly shipped: ReadonlyArray<{
          readonly despatchLineId: number;
          readonly palletCount: number | null;
          readonly line: Pick<OrderLineRow, "orderNo" | "orderType" | "palletPrice">;
        }>;
        readonly palletCount: number | null;
      }) {
        if (!input.shipped.some((s) => (s.line.palletPrice ?? 0) > 0)) return [];
        const stock = yield* sql<{ lineId: number; palletId: number }>`
          SELECT despatch_line_id AS "lineId", pallet_id AS "palletId" FROM despatch_pallets
          WHERE despatch_line_id IN ${sql.in(input.shipped.map((s) => s.despatchLineId))}
        `.pipe(Effect.orDie);
        const counts = palletsToBill(
          input.shipped.map((s) => ({
            palletCount: s.palletCount,
            stockPallets: stock.filter((p) => p.lineId === s.despatchLineId).map((p) => p.palletId),
            price: s.line.orderType === "works_only" ? null : s.line.palletPrice,
          })),
          input.palletCount,
        );
        const rows = new Map<string, { orderNo: number; price: number; count: number }>();
        for (const [i, { line }] of input.shipped.entries()) {
          const count = counts[i]!;
          if (count <= 0 || line.palletPrice === null) continue;
          const key = `${line.orderNo}/${line.palletPrice}`;
          const row = rows.get(key);
          if (row) row.count += count;
          else rows.set(key, { orderNo: line.orderNo, price: line.palletPrice, count });
        }
        return [...rows.values()].sort((a, b) => a.orderNo - b.orderNo || a.price - b.price);
      });

      /**
       * The despatch's invoice, with the same number: one line per despatch line, each with
       * its order and PO, then the pallets each order's lines went on (`palletCharges`), then the
       * charges of the orders billed. "Make only" lines
       * (`works_only`) are made without invoicing: they ship with no invoice line, and a
       * despatch with nothing to bill raises no invoice. What a manual invoice billed ahead is
       * left off: a line billed ahead in full has no invoice line, though its pallets are billed (docs/departures.md,
       * "Manual invoices from an open order").
       */
      const raiseInvoice = Effect.fn("DespatchService.raiseInvoice")(function* (input: {
        readonly despatchNo: number;
        readonly customerCode: string;
        readonly currencyCode: string;
        readonly exchangeRate: number | null;
        readonly deliveryAddressId: number | null;
        readonly taxCode: string | null;
        readonly invoiceDate: string;
        readonly narrative: string;
        readonly shipped: ReadonlyArray<ShippedLine>;
        /** The consignment's pallets, as the BOL totals them; null when not recorded. */
        readonly palletCount: number | null;
        readonly lotBilled: ReadonlySet<number>;
      }) {
        const sold = input.shipped.filter((s) => s.line.orderType !== "works_only");
        // An order with no PO of its own goes by its lines' when they share one, as when it was
        // keyed on them while shipping (`fillCustomerPo`).
        const orderPo = new Map(
          sold.map(({ line }) => {
            const pos = new Set(
              sold.filter((s) => s.line.orderNo === line.orderNo).map((s) => s.line.customerPo),
            );
            return [line.orderNo, line.orderCustomerPo || (pos.size === 1 ? line.customerPo : "")];
          }),
        );
        const orderNos = [...orderPo.keys()].sort((a, b) => a - b);
        if (orderNos.length === 0) return;
        const billed = sold.filter((s) => cents(s.quantity) > cents(s.billedAhead));
        const charges = yield* sql`
          SELECT id, order_no AS "orderNo", description, value::float8 AS value, recurring
          FROM sales_order_charges
          WHERE order_no IN ${sql.in(orderNos)} AND (recurring OR NOT invoiced)
          ORDER BY order_no, id
          FOR UPDATE
        `.pipe(Effect.flatMap(decodeCharges), Effect.orDie);
        // The pallets go on the despatch's invoice even when a manual invoice billed the goods
        // ahead: it billed what was ordered, not what this load went on.
        const pallets = yield* palletCharges(input);
        if (billed.length === 0 && charges.length === 0 && pallets.length === 0) return;

        // The header names the order and its PO when there is only one order, else the PO
        // every line shares, if any; each line names its own order and PO either way.
        const pos = new Set(sold.map((s) => s.line.customerPo));
        const headerPo =
          orderNos.length === 1
            ? (orderPo.get(orderNos[0]!) ?? "")
            : pos.size === 1
              ? [...pos][0]!
              : "";
        const taxRatePct = yield* invoices.taxRate(input.taxCode);
        const invoiceId = yield* invoices.insertHeader({
          invoiceNo: yield* sequences.next("invoice"),
          type: "invoice",
          customerCode: input.customerCode,
          deliveryAddressId: input.deliveryAddressId,
          despatchNo: input.despatchNo,
          salesOrderNo: orderNos.length === 1 ? orderNos[0]! : null,
          creditedInvoiceId: null,
          invoiceDate: input.invoiceDate,
          customerPo: headerPo,
          narrative: input.narrative,
          currencyCode: input.currencyCode,
          exchangeRate: input.exchangeRate,
        });
        let lineNo = 0;
        for (const { despatchLineId, line, quantity, billedAhead, callOff } of billed) {
          const lot = input.lotBilled.has(line.id);
          const ahead = cents(billedAhead) > 0 ? ` (${billedAhead} invoiced ahead)` : "";
          yield* invoices.insertLine({
            invoiceId,
            lineNo: ++lineNo,
            salesOrderLineId: line.id,
            salesOrderNo: line.orderNo,
            customerPo: line.customerPo,
            despatchLineId,
            partId: line.partId,
            // The customer matches an instalment's invoice to its call-off reference.
            description: `${line.description}${
              callOff === null ? "" : ` (call-off ${callOff.reference || callOff.seq})`
            }${lot ? LOT_BILLED_NOTE : ""}${ahead}`,
            quantity: (cents(quantity) - cents(billedAhead)) / 100,
            // A lot price is billed once, on the line's first despatch invoice.
            price: lot ? 0 : line.price,
            priceUnitCode: line.priceUnitCode,
            taxCode: input.taxCode,
            taxRatePct,
            costPrice: line.costPrice,
            isCharge: false,
          });
        }
        for (const pallet of pallets) {
          yield* invoices.insertLine({
            invoiceId,
            lineNo: ++lineNo,
            salesOrderNo: pallet.orderNo,
            customerPo: orderPo.get(pallet.orderNo) ?? "",
            description: PALLETS_LINE,
            quantity: pallet.count,
            price: pallet.price,
            priceUnitCode: "EAC",
            goodsValue: palletTotal(pallet.count, pallet.price),
            taxCode: input.taxCode,
            taxRatePct,
            costPrice: 0,
            isCharge: true,
            chargeFor: "pallets",
          });
        }
        for (const charge of charges) {
          yield* invoices.insertLine({
            invoiceId,
            lineNo: ++lineNo,
            salesOrderChargeId: charge.id,
            salesOrderNo: charge.orderNo,
            customerPo: orderPo.get(charge.orderNo) ?? "",
            description: charge.description,
            quantity: 1,
            price: charge.value,
            priceUnitCode: "EAC",
            goodsValue: charge.value,
            taxCode: input.taxCode,
            taxRatePct,
            costPrice: 0,
            isCharge: true,
          });
        }
        const oneOff = charges.filter((charge) => !charge.recurring).map((c) => c.id);
        if (oneOff.length > 0) {
          yield* sql`
            UPDATE sales_order_charges SET invoiced = true WHERE id IN ${sql.in(oneOff)}
          `.pipe(Effect.orDie);
        }
        yield* invoices.applyDeposits(invoiceId);
      });

      /**
       * Put a new BOL on the trip whose drops it despatches, as its last stop: only a trip
       * still planned, and only a despatch going on our own truck.
       */
      const joinTrip = Effect.fn("DespatchService.joinTrip")(function* (
        tripNo: number,
        despatchNo: number,
        deliveryMethod: string,
      ) {
        const [trip] = yield* sql`
          SELECT status FROM trips WHERE trip_no = ${tripNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeTrips), Effect.orDie);
        if (!trip) return yield* new NotFound({ entity: "Trip", key: String(tripNo) });
        if (trip.status !== "planned") {
          return yield* new InvalidState({
            entity: "Trip",
            key: String(tripNo),
            message: "The trip has left: ship without it and put the BOL on another trip",
          });
        }
        if (deliveryMethod !== "own_truck") {
          return yield* new ValidationFailed({
            message: "Only a shipment going on our own truck can go on a trip",
          });
        }
        yield* sql`
          INSERT INTO trip_stops (trip_no, seq, despatch_no)
          SELECT ${tripNo}, coalesce(max(seq), 0) + 1, ${despatchNo}
          FROM trip_stops WHERE trip_no = ${tripNo}
        `.pipe(Effect.orDie);
      });

      /**
       * A BOL number keyed by hand: unused, and below the next number the series gives, so the
       * series never runs into it.
       */
      const manualNumber = Effect.fn("DespatchService.manualNumber")(function* (no: number) {
        const [taken] = yield* sql`
          SELECT despatch_no AS "despatchNo" FROM despatch_notes WHERE despatch_no = ${no}
        `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
        if (taken) {
          return yield* new ValidationFailed({ message: `BOL ${no} is already used` });
        }
        const [series] = yield* sql`
          SELECT next_value AS "despatchNo" FROM number_sequences WHERE name = 'bol'
        `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
        if (series && no >= series.despatchNo) {
          return yield* new ValidationFailed({
            message: `BOL numbers from ${series.despatchNo} on are given automatically: key a lower number or leave it blank`,
          });
        }
        return no;
      });

      const create = Effect.fn("DespatchService.create")(
        function* (input: CreateDespatchPayload) {
          const despatchNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "bol", "invoice");
              if (input.idempotencyKey !== undefined) {
                // Serialise retries of one request, then return the despatch already made.
                yield* sql`SELECT pg_advisory_xact_lock(hashtext(${`despatch:${input.idempotencyKey}`}))`.pipe(
                  Effect.orDie,
                );
                const [existing] = yield* sql`
                  SELECT despatch_no AS "despatchNo" FROM despatch_notes
                  WHERE idempotency_key = ${input.idempotencyKey}
                `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
                if (existing) return existing.despatchNo;
              }

              yield* requireOpenDay(sql, input.despatchDate, "The shipment", {
                entity: "Customer",
                key: input.customerCode,
              });
              const [customer] = yield* sql`
                SELECT code, credit_status AS "creditStatus", tax_code AS "taxCode",
                       currency_code AS "currencyCode", delivery_method AS "deliveryMethod",
                       delivery_window AS "deliveryWindow", freight_terms AS "freightTerms",
                       call_ahead AS "callAhead", call_ahead_note AS "callAheadNote",
                       carrier_name AS "carrierName", freight_bill_to AS "freightBillTo",
                       freight_class AS "freightClass",
                       notify_before_shipping AS "notifyBeforeShipping",
                       invoice_before_shipping AS "invoiceBeforeShipping",
                       driver_note AS "driverNote"
                FROM customers WHERE code = ${input.customerCode}
              `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
              if (!customer) {
                return yield* new NotFound({ entity: "Customer", key: input.customerCode });
              }
              // On stop: only with a credit override (PCKs017), used up by this despatch.
              if (
                customer.creditStatus === "on_stop" &&
                !(yield* claimCreditOverride(sql, customer.code, "despatch"))
              ) {
                return yield* new InvalidState({
                  entity: "Customer",
                  key: customer.code,
                  message: "The account is on stop: nothing can be shipped to it",
                });
              }
              const ids = input.lines.map((line) => line.salesOrderLineId);
              if (new Set(ids).size !== ids.length) {
                return yield* new ValidationFailed({
                  message: "An order line is listed more than once",
                });
              }
              const orderLines = yield* sql`
                SELECT sol.id, sol.order_no AS "orderNo", sol.line_no AS "lineNo",
                       so.customer_code AS "customerCode", so.customer_po AS "orderCustomerPo",
                       coalesce(nullif(sol.customer_po, ''), so.customer_po) AS "customerPo",
                       sol.order_type AS "orderType",
                       sol.part_id AS "partId", p.part_no AS "partNo",
                       coalesce(nullif(sol.description, ''), p.description) AS description,
                       sol.quantity::float8 AS quantity,
                       sol.despatched_qty::float8 AS "despatchedQty",
                       sol.price::float8 AS price, sol.price_unit_code AS "priceUnitCode",
                       sol.cost_price::float8 AS "costPrice",
                       sol.pallet_price::float8 AS "palletPrice", sol.status,
                       wo.wo_no AS "worksOrderNo",
                       ${sql.literal(LINE_SHIP_TO())} AS "deliveryAddressId",
                       sol.own_ship_to AS "ownShipTo", sol.exact_qty AS "exactQty",
                       so.currency_code AS "currencyCode",
                       so.exchange_rate::float8 AS "exchangeRate"
                FROM sales_order_lines sol
                JOIN sales_orders so ON so.order_no = sol.order_no
                JOIN parts p ON p.id = sol.part_id
                LEFT JOIN works_orders wo ON wo.sales_order_line_id = sol.id
                WHERE sol.id IN ${sql.in(ids)}
                ORDER BY sol.id
                FOR UPDATE OF sol
              `.pipe(Effect.flatMap(decodeOrderLines), Effect.orDie);
              const byId = new Map(orderLines.map((line) => [line.id, line]));

              // Paid for before it ships (docs/sales.md, "Prepayment").
              const [unpaid] = yield* sql`
                SELECT so.order_no AS "orderNo", ${sql.literal(PART_PAID("so"))} AS "partPaid"
                FROM sales_orders so
                WHERE so.order_no IN (SELECT order_no FROM sales_order_lines
                                      WHERE id IN ${sql.in(ids)})
                  AND ${sql.literal(PREPAYMENT_DUE("so"))}
                ORDER BY so.order_no
              `.pipe(Effect.flatMap(decodeUnpaidOrders), Effect.orDie);
              if (unpaid) {
                return yield* new InvalidState({
                  entity: "SalesOrder",
                  key: String(unpaid.orderNo),
                  message: unpaid.partPaid
                    ? `Order ${unpaid.orderNo} is only part paid, and the customer pays before it ships: nothing can go out until the rest is recorded on the order, or it is let go there with a reason`
                    : `The customer pays for order ${unpaid.orderNo} before it ships: nothing can go out until the payment is recorded on the order`,
                });
              }

              // One despatch goes to one place: every line must deliver to the same
              // address (or all to the account's own), and the note and its invoice go there.
              const lineAddresses = [...new Set(orderLines.map((l) => l.deliveryAddressId))];
              const lineAddress = lineAddresses[0] ?? null;
              // Moving the orders to the despatch's address: whatever they delivered to before.
              const moving =
                input.moveOrdersToAddress === true && input.deliveryAddressId !== undefined;
              if (input.moveOrdersToAddress === true && input.deliveryAddressId === undefined) {
                return yield* new ValidationFailed({
                  message: "Name the delivery address to move the orders to",
                });
              }
              if (lineAddresses.length > 1 && !moving) {
                const [a, b] = lineAddresses.map(
                  (address) => orderLines.find((l) => l.deliveryAddressId === address)!,
                );
                return yield* new ValidationFailed({
                  message: `Order lines ${a!.orderNo}/${a!.lineNo} and ${b!.orderNo}/${b!.lineNo} go to different delivery addresses: ship them separately`,
                });
              }
              if (
                !moving &&
                input.deliveryAddressId !== undefined &&
                lineAddress !== null &&
                input.deliveryAddressId !== lineAddress
              ) {
                return yield* new ValidationFailed({
                  message: `The order lines go to delivery address ${lineAddress}, not ${input.deliveryAddressId}`,
                });
              }
              const deliveryAddressId = input.deliveryAddressId ?? lineAddress;

              // One invoice is in one currency: its orders'. Their prices were fixed in it when
              // each line was entered and are billed as they are, never converted again
              // (docs/sales.md, "Orders in US dollars").
              const [first, other] = [...new Set(orderLines.map((l) => l.currencyCode))].map(
                (code) => orderLines.find((l) => l.currencyCode === code)!,
              );
              if (first && other) {
                return yield* new ValidationFailed({
                  message: `Order lines ${first.orderNo}/${first.lineNo} (${first.currencyCode}) and ${other.orderNo}/${other.lineNo} (${other.currencyCode}) are in different currencies: ship them on separate BOLs`,
                });
              }
              // The rate the invoice reports at: its latest order's.
              const latestOrder = orderLines.reduce<OrderLineRow | undefined>(
                (latest, l) => (latest === undefined || l.orderNo > latest.orderNo ? l : latest),
                undefined,
              );

              // Tax follows where the goods go: the delivery address's code or its province's,
              // else the customer's (docs/departures.md, "Tax codes come from a table by
              // province").
              let taxCode = customer.taxCode;
              let addressName = "";
              let alwaysBlind = false;
              let shipTo: (CarrierDefaults & ShippingRules) | null = null;
              if (deliveryAddressId !== null) {
                const [address] = yield* sql`
                  SELECT customer_code AS "customerCode",
                         ship_to_tax_code(customer_code, id) AS "taxCode", name,
                         always_blind AS "alwaysBlind", carrier_name AS "carrierName",
                         freight_bill_to AS "freightBillTo", freight_class AS "freightClass",
                         notify_before_shipping AS "notifyBeforeShipping",
                         invoice_before_shipping AS "invoiceBeforeShipping",
                         driver_note AS "driverNote"
                  FROM delivery_addresses
                  WHERE id = ${deliveryAddressId}
                `.pipe(Effect.flatMap(decodeAddressOwners), Effect.orDie);
                if (address?.customerCode !== customer.code) {
                  return yield* new ValidationFailed({
                    message: `Delivery address ${deliveryAddressId} is not an address of ${customer.code}`,
                  });
                }
                taxCode = address.taxCode;
                addressName = address.name.trim();
                shipTo = address;
                alwaysBlind = address.alwaysBlind;
              }
              // Told first, or invoiced first: whoever ships says it was done.
              const rules = shippingRulesFor(customer, shipTo);
              const stop = shippingStop(rules, input);
              if (stop !== null) {
                return yield* new ValidationFailed({ message: stop });
              }
              // Lines whose lot price (one sum for the line) an invoice not void has billed.
              // Read once the lines are locked, so two first despatches can't both bill it.
              // A lot whose goods all came back on credit notes (price credits bring none
              // back) is billed again: the goods that ship next replace the ones returned,
              // and would otherwise go out for nothing.
              const billed = yield* sql`
                SELECT il.sales_order_line_id AS id
                FROM invoice_lines il JOIN invoices i ON i.id = il.invoice_id
                WHERE il.sales_order_line_id IN ${sql.in(ids)}
                  AND (i.type = 'invoice' OR il.bills_ahead)
                  AND i.status <> 'void' AND il.goods_value > 0
                  AND ${sql.literal(IS_LOT_UNIT("il.price_unit_code"))}
                GROUP BY il.sales_order_line_id
                HAVING sum(${sql.literal(KEPT_QTY("il"))}) > 0
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
              const lotBilled = new Set(billed.map((line) => line.id));
              // What manual invoices billed ahead on each line and no despatch has shipped yet:
              // this despatch uses it up first and bills only the rest. Read, like the lots, once
              // the lines are locked.
              const ahead = yield* sql`
                SELECT l.id, ${sql.literal(BILLED_AHEAD_LEFT("l.id"))}::float8 AS left
                FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)}
              `.pipe(Effect.flatMap(decodeBilledAhead), Effect.orDie);
              const aheadLeft = new Map(ahead.map((row) => [row.id, Math.max(cents(row.left), 0)]));

              // Call-off instalments still to deliver, earliest first, for the lines with a
              // schedule (go-live questionnaire S6, 2026-12-14).
              const openCallOffs = yield* sql`
                SELECT co.id, co.sales_order_line_id AS "lineId", co.seq, co.reference,
                       (co.quantity - ${sql.literal(CALL_OFF_DESPATCHED)})::float8 AS outstanding
                FROM sales_order_call_offs co
                WHERE co.sales_order_line_id IN ${sql.in(ids)}
                ORDER BY co.sales_order_line_id, co.due_on, co.seq
                FOR UPDATE OF co
              `.pipe(Effect.flatMap(decodeOpenCallOffs), Effect.orDie);
              const callOffFor = new Map<number, (typeof openCallOffs)[number] | null>();
              for (const request of input.lines) {
                const ofLine = openCallOffs.filter((c) => c.lineId === request.salesOrderLineId);
                if (request.callOffId === null) {
                  // The quantity no instalment calls off: there must be some.
                  const line = byId.get(request.salesOrderLineId);
                  const owed = ofLine.reduce(
                    (sum, c) => sum + Math.max(cents(c.outstanding), 0),
                    0,
                  );
                  if (
                    line &&
                    ofLine.length > 0 &&
                    cents(line.quantity) - cents(line.despatchedQty) - owed <= 0
                  ) {
                    return yield* new ValidationFailed({
                      message: `Order line ${line.orderNo}/${line.lineNo}: its call-offs cover everything left, so name the one this delivers`,
                    });
                  }
                  callOffFor.set(request.salesOrderLineId, null);
                } else if (request.callOffId !== undefined) {
                  const chosen = ofLine.find((c) => c.id === request.callOffId);
                  if (!chosen) {
                    return yield* new ValidationFailed({
                      message: `Call-off ${request.callOffId} is not on order line ${request.salesOrderLineId}`,
                    });
                  }
                  callOffFor.set(request.salesOrderLineId, chosen);
                } else {
                  callOffFor.set(
                    request.salesOrderLineId,
                    ofLine.find((c) => c.outstanding > 0) ?? null,
                  );
                }
              }

              // What the delivery board says of the deliveries on it: when, and whether blind.
              const plan = yield* boardPlan(
                sql,
                customer.deliveryWindow,
                input.lines.map((l) => ({
                  salesOrderLineId: l.salesOrderLineId,
                  seq: callOffFor.get(l.salesOrderLineId)?.seq ?? 0,
                })),
              );
              const blind = yield* blindOf(input.blind, plan, alwaysBlind, addressName);

              const pct = yield* overUnderPct;
              for (const request of input.lines) {
                const line = byId.get(request.salesOrderLineId);
                if (!line || line.customerCode !== customer.code || line.status !== "open") {
                  return yield* new ValidationFailed({
                    message: notOpenMessage(line, {
                      salesOrderLineId: request.salesOrderLineId,
                      customerCode: customer.code,
                    }),
                  });
                }
                // A line may ship over its order quantity by the over/under %, no further; an
                // exact-quantity line not at all.
                const linePct = line.exactQty ? 0 : pct;
                const left = (cents(line.quantity) - cents(line.despatchedQty)) / 100;
                if (!isWholeEnough(request.quantity, left)) {
                  return yield* new ValidationFailed({
                    message: partBoxText(`${line.orderNo}/${line.lineNo}`, request.quantity),
                  });
                }
                const allowed = maxQuantityFor(line.quantity, line.despatchedQty, linePct);
                if (cents(request.quantity) > cents(allowed)) {
                  return yield* new OverShipment({
                    orderNo: line.orderNo,
                    lineNo: line.lineNo,
                    requested: request.quantity,
                    allowed,
                    orderedQty: line.quantity,
                    overUnderPct: linePct,
                  });
                }
              }

              yield* checkStock(
                input.lines
                  .filter((l) => l.dropShip !== true && l.pallets === undefined)
                  .map((l) => ({ line: byId.get(l.salesOrderLineId)!, quantity: l.quantity })),
              );

              // Closing a line short ends it, so not while other call-offs are still to deliver.
              for (const request of input.lines) {
                if (request.completeLine !== true) continue;
                const line = byId.get(request.salesOrderLineId)!;
                const others = openCallOffs.filter(
                  (c) =>
                    c.lineId === line.id &&
                    c.outstanding > 0 &&
                    c.id !== callOffFor.get(line.id)?.id,
                );
                if (
                  others.length > 0 &&
                  cents(line.despatchedQty) + cents(request.quantity) < cents(line.quantity)
                ) {
                  return yield* new ValidationFailed({
                    message: `Order line ${line.orderNo}/${line.lineNo} has call-offs still to deliver: change them on the order before closing it short`,
                  });
                }
              }

              for (const line of yield* fillCustomerPo(sql, orderLines, input.lines)) {
                byId.set(line.id, line);
              }

              // A drop-ship goes from the supplier straight to the customer: only a line bought on
              // a back-to-back PO delivered to the customer, and no pallets of ours.
              const dropShipIds = input.lines
                .filter((l) => l.dropShip === true)
                .map((l) => l.salesOrderLineId);
              if (dropShipIds.length > 0) {
                const pos = yield* sql`
                  SELECT sol.id, ${sql.literal(DROP_SHIP_SUPPLY("sol.id"))} AS supply
                  FROM sales_order_lines sol WHERE sol.id IN ${sql.in(dropShipIds)}
                `.pipe(Effect.flatMap(decodeDropShip), Effect.orDie);
                for (const request of input.lines.filter((l) => l.dropShip === true)) {
                  const line = byId.get(request.salesOrderLineId)!;
                  const supply = pos.find((p) => p.id === line.id)?.supply ?? null;
                  if (supply === null) {
                    return yield* new ValidationFailed({
                      message: `Order line ${line.orderNo}/${line.lineNo} is not on a back-to-back PO delivered to the customer, so the supplier can't ship it direct`,
                    });
                  }
                  if (request.pallets !== undefined) {
                    return yield* new ValidationFailed({
                      message: `Order line ${line.orderNo}/${line.lineNo} ships direct from the supplier: it takes no pallets of ours`,
                    });
                  }
                  if (supply.notSent && input.supplierHasOrder !== true) {
                    return yield* new ValidationFailed({
                      message: `${supplierNotSentText(supply)}. Send the PO first, or say that the supplier has the order`,
                    });
                  }
                  // The BOL and the invoice say what went: no more than the supplier delivered.
                  if (
                    supply.delivered !== null &&
                    supply.delivered > 0 &&
                    cents(request.quantity) > cents(supply.delivered)
                  ) {
                    return yield* new ValidationFailed({
                      message: `The supplier delivered ${supply.delivered} of order line ${line.orderNo}/${line.lineNo} on PO ${supply.poNo}, which is closed: ship ${supply.delivered}, not ${request.quantity}`,
                    });
                  }
                }
              }

              for (const request of input.lines) {
                const line = byId.get(request.salesOrderLineId)!;
                const wrong = linePalletsProblem(`${line.orderNo}/${line.lineNo}`, request);
                if (wrong !== null) return yield* new ValidationFailed({ message: wrong });
              }
              /** A line's pallets: the count typed, else its breakdown's. */
              const palletsOf = (request: (typeof input.lines)[number]) =>
                request.palletCount ??
                ((request.palletGroups ?? []).length > 0
                  ? groupedPallets(request.palletGroups!)
                  : null);

              // The pallets: groups of one size must add up to what ships, and to the count.
              const totalCents = input.lines.reduce((sum, l) => sum + cents(l.quantity), 0);
              const groups = input.palletGroups ?? [];
              const groupPallets = groupedPallets(groups);
              if (groups.length > 0) {
                const grouped = groups.reduce((sum, g) => sum + g.pallets * cents(g.quantity), 0);
                if (grouped !== totalCents) {
                  return yield* new ValidationFailed({
                    message: `The pallet groups hold ${grouped / 100}, not the ${totalCents / 100} shipped`,
                  });
                }
                if (input.palletCount !== undefined && input.palletCount !== groupPallets) {
                  return yield* new ValidationFailed({
                    message: `The pallet groups make ${groupPallets} pallets, not ${input.palletCount}`,
                  });
                }
              }
              // The consignment's own count, given for all of it. The lines' counts are not one:
              // a line left blank counts the stock pallets it is taken from, known below.
              const palletCount = input.palletCount ?? (groups.length > 0 ? groupPallets : null);
              const wrongTotal = totalPalletsProblem(palletCount, input.lines.map(palletsOf));
              if (wrongTotal !== null) return yield* new ValidationFailed({ message: wrongTotal });

              const despatchNo =
                input.despatchNo === undefined
                  ? yield* sequences.next("bol")
                  : yield* manualNumber(input.despatchNo);
              if (moving) {
                // A line with a ship-to of its own moves by itself; its order's others stay.
                const own = orderLines.filter((l) => l.ownShipTo).map((l) => l.id);
                const following = orderLines.filter((l) => !l.ownShipTo).map((l) => l.orderNo);
                if (own.length > 0) {
                  yield* sql`
                    UPDATE sales_order_lines SET delivery_address_id = ${deliveryAddressId}
                    WHERE id IN ${sql.in(own)}
                  `.pipe(Effect.orDie);
                }
                if (following.length > 0) {
                  yield* sql`
                    UPDATE sales_orders SET delivery_address_id = ${deliveryAddressId},
                                            updated_at = now()
                    WHERE order_no IN ${sql.in([...new Set(following)])}
                  `.pipe(Effect.orDie);
                }
              }
              const createdBy = yield* actorId;
              const last = yield* lastCarrierFor(
                sql,
                orderLines.map((l) => l.orderNo),
                deliveryAddressId,
                input.deliveryMethod,
              );
              const terms: DeliveryTerms = {
                deliveryMethod:
                  input.deliveryMethod ?? (last === null ? customer.deliveryMethod : "carrier"),
                deliveryWindow: input.deliveryWindow ?? plan.deliveryWindow,
                freightTerms: input.freightTerms ?? last?.freightTerms ?? customer.freightTerms,
                callAhead: input.callAhead ?? customer.callAhead,
                callAheadNote: input.callAheadNote ?? customer.callAheadNote,
              };
              // A carrier BOL starts with the carrier the order's last one went by, else the
              // ship-to's usual carrier details, else the customer's.
              const usual =
                terms.deliveryMethod === "carrier"
                  ? (last ?? carrierDefaultsFor(customer, shipTo))
                  : null;
              const [head] = yield* sql`
                INSERT INTO despatch_notes (despatch_no, customer_code, delivery_address_id,
                                            despatch_date, narrative, haulier, idempotency_key,
                                            created_by, blind, gross_weight, net_weight, volume,
                                            delivery_method, delivery_window, freight_terms,
                                            call_ahead, call_ahead_note, pallet_count,
                                            pallet_groups, pro_number, freight_bill_to,
                                            freight_class, declared_value, driver_note,
                                            customer_notified, invoice_sent_first,
                                            appointment, board_tags)
                VALUES (${despatchNo}, ${customer.code}, ${deliveryAddressId},
                        coalesce(${input.despatchDate ?? null}::date, current_date),
                        ${input.narrative ?? ""}, ${input.haulier ?? usual?.carrierName ?? ""},
                        ${input.idempotencyKey ?? null}, ${createdBy}, ${blind},
                        ${input.grossWeight ?? null}, ${input.netWeight ?? null},
                        ${input.volume ?? null}, ${terms.deliveryMethod}, ${terms.deliveryWindow},
                        ${terms.freightTerms}, ${terms.callAhead}, ${terms.callAheadNote},
                        ${palletCount}, ${JSON.stringify(groups)}::jsonb,
                        ${input.proNumber?.trim() ?? ""},
                        ${input.freightBillTo?.trim() ?? usual?.freightBillTo ?? ""},
                        ${input.freightClass?.trim() ?? usual?.freightClass ?? ""},
                        ${input.declaredValue ?? null},
                        ${input.driverNote?.trim() ?? rules.driverNote},
                        ${input.customerNotified === true}, ${input.invoiceSentFirst === true},
                        ${appointmentJson(appointmentFor(plan, input.deliveryWindow))}::jsonb,
                        ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(plan.tags)}::jsonb)))
                RETURNING despatch_no AS "despatchNo", status, despatch_date::text AS "despatchDate"
              `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
              yield* bindCreditOverrides(sql, customer.code, "despatch", despatchNo);

              // A price is the one of the day the goods ship: an order entered before a customer
              // increase bills it from its date (docs/departures.md, "Price increases apply by
              // ship date"). A lot already billed has no price left to raise.
              const increased = yield* openOrders.ship(
                ids.filter((id) => !lotBilled.has(id)),
                head!.despatchDate,
              );
              for (const [id, { price }] of increased) byId.set(id, { ...byId.get(id)!, price });

              /** What the order line was at before this BOL raised it, for the BOL to put back. */
              const raisedFrom = (lineId: number) => {
                const from = increased.get(lineId)?.raisedFrom ?? null;
                return from === null ? null : JSON.stringify(from);
              };

              const shipped: Array<ShippedLine> = [];
              for (const request of input.lines) {
                const line = byId.get(request.salesOrderLineId)!;
                const closes =
                  request.completeLine === true ||
                  cents(line.despatchedQty) + cents(request.quantity) >= cents(line.quantity);
                const callOff = callOffFor.get(line.id) ?? null;
                // Made without invoicing: nothing to bill, so nothing billed ahead to use.
                const billedAhead =
                  line.orderType === "works_only"
                    ? 0
                    : Math.min(cents(request.quantity), aheadLeft.get(line.id) ?? 0) / 100;
                const [despatchLine] = yield* sql`
                  INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity,
                                              complete_line, call_off_id, pallet_count, drop_ship,
                                              prebilled_qty, pallet_groups, raised_from)
                  VALUES (${despatchNo}, ${line.id}, ${line.partId}, ${request.quantity}, ${closes},
                          ${callOff?.id ?? null}, ${palletsOf(request)},
                          ${request.dropShip === true}, ${billedAhead},
                          ${JSON.stringify(request.palletGroups ?? [])}::jsonb,
                          ${raisedFrom(line.id)}::jsonb)
                  RETURNING id
                `.pipe(
                  Effect.flatMap(
                    Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int }))),
                  ),
                  Effect.orDie,
                );
                if (request.dropShip !== true) {
                  yield* takeStock(
                    despatchNo,
                    head!.despatchDate as IsoDate,
                    despatchLine!.id,
                    line,
                    request,
                  );
                }
                yield* sql`
                  UPDATE sales_order_lines
                  SET despatched_qty = despatched_qty + ${request.quantity},
                      status = CASE WHEN ${closes} THEN 'complete' ELSE status END
                  WHERE id = ${line.id}
                `.pipe(Effect.orDie);
                if (closes) yield* recordClosedShort(sql, line.id);
                shipped.push({
                  despatchLineId: despatchLine!.id,
                  line,
                  quantity: request.quantity,
                  billedAhead,
                  callOff,
                  palletCount: palletsOf(request),
                });
              }
              // With no count of its own, the BOL goes on its lines' pallets: those typed, and
              // the stock pallets of the lines left blank. With none typed, none is recorded.
              if (palletCount === null && shipped.some((s) => s.palletCount !== null)) {
                yield* sql`
                  UPDATE despatch_notes
                  SET pallet_count =
                        (SELECT coalesce(sum(dl.pallet_count), 0) FROM despatch_lines dl
                         WHERE dl.despatch_no = ${despatchNo})
                        + (SELECT count(DISTINCT dp.pallet_id) FROM despatch_pallets dp
                           JOIN despatch_lines dl ON dl.id = dp.despatch_line_id
                           WHERE dl.despatch_no = ${despatchNo} AND dl.pallet_count IS NULL)
                  WHERE despatch_no = ${despatchNo}
                `.pipe(Effect.orDie);
              }

              // What a finished job made over an order line now done with is anyone's to use.
              yield* freeOvers(sql, ledger, {
                of: { lineIds: ids },
                reference: oversFreedBy(despatchNo),
              });

              const orderNos = [...new Set(shipped.map((s) => s.line.orderNo))].sort(
                (a, b) => a - b,
              );
              yield* sql`
                UPDATE sales_orders so SET status = 'complete', updated_at = now()
                WHERE so.order_no IN ${sql.in(orderNos)} AND so.status = 'open'
                  AND NOT EXISTS (SELECT 1 FROM sales_order_lines sol
                                  WHERE sol.order_no = so.order_no AND sol.status = 'open')
              `.pipe(Effect.orDie);

              // What the supplier delivers takes no place on our truck.
              const oursGoes = input.lines.some((l) => l.dropShip !== true);
              if (input.tripNo !== undefined && oursGoes) {
                yield* joinTrip(input.tripNo, despatchNo, terms.deliveryMethod);
              }

              yield* raiseInvoice({
                despatchNo,
                customerCode: customer.code,
                currencyCode: first?.currencyCode ?? customer.currencyCode,
                exchangeRate: latestOrder?.exchangeRate ?? null,
                deliveryAddressId,
                taxCode,
                invoiceDate: head!.despatchDate,
                narrative: input.narrative ?? "",
                shipped,
                palletCount,
                lotBilled,
              });
              // Freight as given, or what the freight settings give (docs/transport.md).
              yield* freight.applyToDespatch(despatchNo, input.freight, {
                creating: true,
                ...(input.freightReason === undefined ? {} : { reason: input.freightReason }),
              });
              return despatchNo;
            }),
          );
          return yield* get(despatchNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const previewInvoice = Effect.fn("DespatchService.previewInvoice")(
        function* (input: CreateDespatchPayload) {
          // Never waits behind a real shipment: with no answer, the screen shows no figure.
          yield* sql`SET LOCAL lock_timeout = '1500ms'`;
          const { idempotencyKey: _, despatchNo: __, tripNo: ___, ...shipment } = input;
          const made = yield* create({
            ...shipment,
            // Whether they were told yet doesn't change what is billed.
            customerNotified: true,
            invoiceSentFirst: true,
            supplierHasOrder: true,
            freightReason: input.freightReason?.trim() || "Preview",
          });
          const [invoice] = yield* sql`
            SELECT i.goods_total::float8 AS "goodsTotal", i.currency_code AS "currencyCode",
                   i.exchange_rate::float8 AS "exchangeRate",
                   coalesce((SELECT sum(il.goods_value) FROM invoice_lines il
                             WHERE il.invoice_id = i.id AND il.charge_for = 'pallets'), 0)::float8
                     AS "palletTotal"
            FROM invoices i WHERE i.despatch_no = ${made.despatchNo} AND i.type = 'invoice'
          `.pipe(Effect.flatMap(decodePreviews));
          // Undoes it all: nothing shipped, no number used, no one told.
          return yield* new PreviewUndone({ preview: invoice ?? NO_PREVIEW });
        },
        sql.withTransaction,
        holdAfterCommit,
        Effect.as(NO_PREVIEW),
        Effect.catchTag("PreviewUndone", ({ preview }) => Effect.succeed(preview)),
        // The lines can't ship as entered: the dialog says why when it is asked to ship them.
        Effect.catchCause((cause) =>
          Cause.hasDies(cause)
            ? Effect.logWarning("Invoice not previewed", cause).pipe(Effect.as(NO_PREVIEW))
            : Effect.succeed(NO_PREVIEW),
        ),
      );

      /**
       * Lot prices billed on invoice `voidedId`, now void, move to the earliest invoice of the
       * same order line still pending, so cancelling a first delivery does not lose them. With
       * none pending, the line's next despatch bills them.
       */
      const moveLotPrices = Effect.fn("DespatchService.moveLotPrices")(function* (
        voidedId: number,
      ) {
        // Lock the pending invoices first (in number order, as issuing does), so the update
        // below, a fresh statement, sees one an issue committed meanwhile as issued and
        // leaves it alone.
        yield* sql`
          SELECT i.id FROM invoices i
          WHERE i.status = 'pending'
            AND i.id IN (SELECT n.invoice_id FROM invoice_lines v
                         JOIN invoice_lines n ON n.sales_order_line_id = v.sales_order_line_id
                                             AND n.despatch_line_id IS NOT NULL
                         WHERE v.invoice_id = ${voidedId} AND v.despatch_line_id IS NOT NULL)
          ORDER BY i.invoice_no
          FOR UPDATE OF i
        `.pipe(Effect.orDie);
        const moved = yield* sql`
          UPDATE invoice_lines t
          SET price = m.price, goods_value = m.goods_value,
              tax_value = round(m.goods_value * t.tax_rate_pct / 100, 2),
              description = replace(t.description, ${LOT_BILLED_NOTE}, '')
          FROM (
            SELECT DISTINCT ON (v.id) n.id, v.price, v.goods_value
            FROM invoice_lines v
            JOIN invoice_lines n ON n.sales_order_line_id = v.sales_order_line_id
                                AND n.despatch_line_id IS NOT NULL
            JOIN invoices i ON i.id = n.invoice_id AND i.status = 'pending'
            WHERE v.invoice_id = ${voidedId} AND v.despatch_line_id IS NOT NULL
              AND v.goods_value > 0
              AND ${sql.literal(IS_LOT_UNIT("v.price_unit_code"))}
            ORDER BY v.id, i.invoice_no
          ) m
          WHERE t.id = m.id
          RETURNING t.invoice_id AS id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        for (const id of new Set(moved.map((m) => m.id))) yield* invoices.applyDeposits(id);
      });

      const cancel = Effect.fn("DespatchService.cancel")(
        function* (despatchNo: number, reason: string) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const [head] = yield* sql`
                SELECT despatch_no AS "despatchNo", status, despatch_date::text AS "despatchDate"
                FROM despatch_notes WHERE despatch_no = ${despatchNo}
                FOR UPDATE
              `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
              if (!head)
                return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
              if (head.status === "cancelled") {
                return yield* new InvalidState({
                  entity: "Despatch",
                  key: String(despatchNo),
                  message: "The shipment is already cancelled",
                });
              }
              const [returned] = yield* sql`
                SELECT min(id) AS "despatchNo" FROM customer_returns
                WHERE despatch_no = ${despatchNo} AND cancelled_at IS NULL HAVING count(*) > 0
              `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
              if (returned) {
                return yield* new InvalidState({
                  entity: "Despatch",
                  key: String(despatchNo),
                  message: `Goods have come back against it (return ${returned.despatchNo}): credit the invoice instead, or cancel the return if it was recorded by mistake`,
                });
              }
              const [invoice] = yield* sql`
                SELECT invoice_no AS "despatchNo" FROM invoices WHERE despatch_no = ${despatchNo}
              `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
              const locked = invoice ? yield* invoices.lock(invoice.despatchNo) : undefined;
              if (locked && locked.status !== "pending") {
                return yield* new InvalidState({
                  entity: "Despatch",
                  key: String(despatchNo),
                  message: `Invoice ${locked.invoiceNo} is ${locked.status}: raise a credit note instead`,
                });
              }

              const reference = `Cancel BOL ${despatchNo}`;
              const lines = yield* sql`
                SELECT dl.id, dl.sales_order_line_id AS "salesOrderLineId",
                       sol.order_no AS "orderNo", dl.quantity::float8 AS quantity
                FROM despatch_lines dl JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
                WHERE dl.despatch_no = ${despatchNo}
                ORDER BY sol.id, dl.id
                FOR UPDATE OF sol
              `.pipe(Effect.flatMap(decodeCancelLines), Effect.orDie);
              for (const line of lines) {
                const pallets = yield* sql`
                  SELECT pallet_id AS "palletId", quantity::float8 AS quantity
                  FROM despatch_pallets WHERE despatch_line_id = ${line.id}
                  ORDER BY pallet_id
                `.pipe(Effect.flatMap(decodeCancelPallets), Effect.orDie);
                for (const pallet of pallets) {
                  yield* ledger.addToPallet({
                    type: "adjustment",
                    palletId: pallet.palletId,
                    quantity: pallet.quantity,
                    reference,
                    reasonText: reason,
                    // Back today, but not before the day the BOL took them.
                    movedOn: laterDate(businessDate(), head.despatchDate as IsoDate),
                  });
                }
              }
              // Each order line's despatched quantity is what its other live despatches
              // shipped, less what came back from them on returns that reopened it; it reopens
              // whenever anything is left to ship, whichever despatch closed it. A cancelled
              // order line stays cancelled.
              const lineIds = [...new Set(lines.map((line) => line.salesOrderLineId))];
              if (lineIds.length > 0) {
                yield* sql`
                  UPDATE sales_order_lines sol
                  SET despatched_qty = live.qty,
                      status = CASE WHEN sol.status = 'cancelled' THEN sol.status
                                    WHEN live.qty >= sol.quantity THEN 'complete'
                                    ELSE 'open' END
                  FROM (
                    SELECT l.id,
                           greatest(coalesce(sum(dl.quantity), 0)
                                    - coalesce((SELECT sum(rl.quantity)
                                                FROM customer_return_lines rl
                                                JOIN customer_returns r ON r.id = rl.return_id
                                                WHERE rl.sales_order_line_id = l.id
                                                  AND r.reopen_lines
                                                  AND r.cancelled_at IS NULL), 0), 0) AS qty
                    FROM sales_order_lines l
                    LEFT JOIN despatch_lines dl ON dl.sales_order_line_id = l.id
                      AND dl.despatch_no <> ${despatchNo}
                      AND EXISTS (SELECT 1 FROM despatch_notes dn
                                  WHERE dn.despatch_no = dl.despatch_no
                                    AND dn.status <> 'cancelled')
                    WHERE l.id IN ${sql.in(lineIds)}
                    GROUP BY l.id
                  ) live
                  WHERE sol.id = live.id
                `.pipe(Effect.orDie);
              }
              yield* holdOversAgain(sql, ledger, {
                lineIds,
                freedBy: oversFreedBy(despatchNo),
                reference,
              });
              const orderNos = [...new Set(lines.map((line) => line.orderNo))];
              if (orderNos.length > 0) {
                yield* sql`
                  UPDATE sales_orders so SET status = 'open', updated_at = now()
                  WHERE so.order_no IN ${sql.in(orderNos)} AND so.status = 'complete'
                    AND EXISTS (SELECT 1 FROM sales_order_lines sol
                                WHERE sol.order_no = so.order_no AND sol.status = 'open')
                `.pipe(Effect.orDie);
              }
              if (locked) {
                yield* sql`
                  UPDATE sales_order_charges SET invoiced = false
                  WHERE NOT recurring AND id IN (
                    SELECT sales_order_charge_id FROM invoice_lines
                    WHERE invoice_id = ${locked.id} AND sales_order_charge_id IS NOT NULL)
                `.pipe(Effect.orDie);
                yield* sql`
                  UPDATE invoices
                  SET status = 'void', voided_at = now(), voided_by = ${yield* actorId},
                      void_reason = ${reason},
                      narrative = concat_ws(E'\n', nullif(narrative, ''), ${`Void: ${reason}`}::text)
                  WHERE id = ${locked.id}
                `.pipe(Effect.orDie);
                yield* moveLotPrices(locked.id);
              }
              // A cancelled despatch goes nowhere: it comes off its trip. Trips it came back
              // from keep their stop.
              yield* sql`
                DELETE FROM trip_stops
                WHERE despatch_no = ${despatchNo} AND not_delivered_id IS NULL
              `.pipe(Effect.orDie);
              yield* sql`
                UPDATE despatch_notes
                SET status = 'cancelled',
                    narrative = concat_ws(E'\n', nullif(narrative, ''), ${`Cancelled: ${reason}`}::text)
                WHERE despatch_no = ${despatchNo}
              `.pipe(Effect.orDie);
              yield* openOrders.unship(despatchNo);
              // What the supplier delivered goes to the order lines' other BOLs now.
              const direct = yield* sql`
                SELECT DISTINCT sales_order_line_id AS id FROM despatch_lines
                WHERE despatch_no = ${despatchNo} AND drop_ship
              `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
              yield* billArrived(
                sql,
                invoices,
                direct.map((line) => line.id),
              );
            }),
          );
          return yield* get(despatchNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /** Print the note blind or not; only a confirmed despatch has a note to print. */
      const setBlind = Effect.fn("DespatchService.setBlind")(function* (
        despatchNo: number,
        blind: boolean,
      ) {
        if (blind) {
          const [named] = yield* sql`
            SELECT d.despatch_no AS "despatchNo" FROM despatch_notes d
            JOIN delivery_addresses a ON a.id = d.delivery_address_id
            WHERE d.despatch_no = ${despatchNo} AND btrim(a.name) <> ''
          `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
          if (!named) {
            const exists = yield* sql`
              SELECT despatch_no AS "despatchNo" FROM despatch_notes
              WHERE despatch_no = ${despatchNo}
            `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
            if (exists.length === 0) {
              return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
            }
            return yield* new InvalidState({
              entity: "Despatch",
              key: String(despatchNo),
              message: BLIND_NEEDS_ADDRESS,
            });
          }
        }
        const [head] = yield* sql`
          UPDATE despatch_notes SET blind = ${blind}
          WHERE despatch_no = ${despatchNo} AND status = 'confirmed'
          RETURNING despatch_no AS "despatchNo", status, despatch_date::text AS "despatchDate"
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
        if (!head) {
          const exists = yield* sql`
            SELECT despatch_no AS "despatchNo" FROM despatch_notes
            WHERE despatch_no = ${despatchNo}
          `.pipe(Effect.flatMap(decodeNos), Effect.orDie);
          if (exists.length === 0) {
            return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
          }
          return yield* new InvalidState({
            entity: "Despatch",
            key: String(despatchNo),
            message: "The shipment is cancelled: it has no note to print",
          });
        }
        return yield* get(despatchNo).pipe(Effect.orDie);
      });

      /**
       * Bill the pallets a pending invoice's BOL now goes on: each "Pallets" line keeps its
       * place, tax and PO and takes the new count, at the price it has. An order that had no
       * such line gets one; one that needs none loses it.
       */
      const rebillPallets = Effect.fn("DespatchService.rebillPallets")(function* (input: {
        readonly despatchNo: number;
        readonly invoiceId: number;
        readonly palletCount: number | null;
        readonly taxCode: string | null;
      }) {
        const lines = yield* sql`
          SELECT dl.id AS "despatchLineId", sol.order_no AS "orderNo",
                 sol.order_type AS "orderType", sol.pallet_price::float8 AS "palletPrice",
                 dl.pallet_count AS "palletCount"
          FROM despatch_lines dl JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
          WHERE dl.despatch_no = ${input.despatchNo} ORDER BY dl.id
        `.pipe(Effect.flatMap(decodeBillingLines), Effect.orDie);
        const due = yield* palletCharges({
          shipped: lines.map(({ despatchLineId, palletCount, ...line }) => ({
            despatchLineId,
            palletCount,
            line,
          })),
          palletCount: input.palletCount,
        });
        const billed = yield* sql`
          SELECT il.id, il.sales_order_no AS "orderNo", il.price::float8 AS price,
                 il.customer_po AS "customerPo"
          FROM invoice_lines il
          WHERE il.invoice_id = ${input.invoiceId} AND ${sql.literal(IS_PALLETS_LINE)}
          ORDER BY il.line_no
        `.pipe(Effect.flatMap(decodeBilledPallets), Effect.orDie);
        const left = [...billed];
        const take = (index: number) => (index < 0 ? undefined : left.splice(index, 1)[0]);
        // A price the office changed on the invoice stays, when the order has only one.
        const alone = (orderNo: number) =>
          due.filter((d) => d.orderNo === orderNo).length === 1 &&
          billed.filter((b) => b.orderNo === orderNo).length === 1;
        for (const row of due) {
          const kept = take(
            left.findIndex(
              (b) => b.orderNo === row.orderNo && (b.price === row.price || alone(row.orderNo)),
            ),
          );
          if (kept) {
            const goods = palletTotal(row.count, kept.price);
            yield* sql`
              UPDATE invoice_lines
              SET quantity = ${row.count}, goods_value = ${goods},
                  tax_value = round(${goods}::numeric * tax_rate_pct / 100, 2)
              WHERE id = ${kept.id}
            `.pipe(Effect.orDie);
            continue;
          }
          const [last] = yield* sql`
            SELECT coalesce(max(line_no), 0)::int AS id FROM invoice_lines
            WHERE invoice_id = ${input.invoiceId}
          `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
          const [po] = yield* sql<{ customerPo: string }>`
            SELECT coalesce(nullif(so.customer_po, ''),
                            (SELECT max(o.customer_po) FROM invoice_lines o
                             WHERE o.invoice_id = ${input.invoiceId}
                               AND o.sales_order_no = so.order_no), '') AS "customerPo"
            FROM sales_orders so WHERE so.order_no = ${row.orderNo}
          `.pipe(Effect.orDie);
          yield* invoices.insertLine({
            invoiceId: input.invoiceId,
            lineNo: last!.id + 1,
            salesOrderNo: row.orderNo,
            customerPo: po?.customerPo ?? "",
            description: PALLETS_LINE,
            quantity: row.count,
            price: row.price,
            priceUnitCode: "EAC",
            goodsValue: palletTotal(row.count, row.price),
            taxCode: input.taxCode,
            taxRatePct: yield* invoices.taxRate(input.taxCode),
            costPrice: 0,
            isCharge: true,
          });
        }
        if (left.length > 0) {
          yield* sql`
            DELETE FROM invoice_lines WHERE id IN ${sql.in(left.map((b) => b.id))}
          `.pipe(Effect.orDie);
        }
        yield* invoices.refreshTotals(input.invoiceId);
      });

      /** Refuses a change to a BOL made over a colleague's (`Opened`). */
      const refuseDespatchChanged = Effect.fn("DespatchService.refuseDespatchChanged")(function* (
        despatchNo: number,
        saving: { readonly opened?: Readonly<Record<string, unknown>> | undefined },
      ) {
        if (saving.opened === undefined) return;
        const now = yield* get(despatchNo).pipe(Effect.orDie);
        yield* refuseChanged({ entity: "Despatch", key: String(despatchNo) }, saving, {
          ...now,
          linePallets: now.lines.map((l) => ({ despatchLineId: l.id, palletCount: l.palletCount })),
        });
      });

      const correct = Effect.fn("DespatchService.correct")(
        function* (input: CorrectDespatchPayload) {
          const { despatchNo } = input;
          const refuse = (message: string) =>
            new InvalidState({ entity: "Despatch", key: String(despatchNo), message });
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const [head] = yield* sql`
                SELECT d.status, d.despatch_date::text AS "despatchDate", d.narrative,
                       d.pallet_count AS "palletCount", d.pallet_groups AS "palletGroups",
                       d.freight_method AS "freightMethod", i.invoice_no AS "invoiceNo",
                       ship_to_tax_code(d.customer_code, d.delivery_address_id) AS "taxCode"
                FROM despatch_notes d
                LEFT JOIN invoices i ON i.despatch_no = d.despatch_no AND i.type = 'invoice'
                                    AND i.status <> 'void'
                WHERE d.despatch_no = ${despatchNo}
                FOR UPDATE OF d
              `.pipe(Effect.flatMap(decodeCorrectable), Effect.orDie);
              if (!head) {
                return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
              }
              if (head.status !== "confirmed") return yield* refuse("The shipment is cancelled");
              yield* refuseDespatchChanged(despatchNo, input);
              const invoice =
                head.invoiceNo === null
                  ? null
                  : yield* invoices.lock(head.invoiceNo).pipe(Effect.orDie);
              const pending = invoice?.status === "pending" ? invoice : null;

              const redated =
                input.despatchDate !== undefined && input.despatchDate !== head.despatchDate;
              if (redated && invoice !== null && pending === null) {
                return yield* refuse(
                  `Invoice ${invoice.invoiceNo} is issued with this ship date: the date can't change now`,
                );
              }
              if (redated) {
                // Either way stock would leave, or no longer leave, in a period since closed.
                yield* requireOpenDay(sql, input.despatchDate, "The new ship date", {
                  entity: "Despatch",
                  key: String(despatchNo),
                });
                const start = yield* openPeriodStart(sql);
                if (start !== null && head.despatchDate < start) {
                  return yield* refuse(
                    closedMessage(`BOL ${despatchNo}`, head.despatchDate, "its ship date stays"),
                  );
                }
              }
              // The goods bill at the price of the day they ship, which only shipping them works out.
              if (redated && pending !== null) {
                const increase = yield* openOrders.between(despatchNo, [
                  head.despatchDate,
                  input.despatchDate!,
                ]);
                if (increase !== null) {
                  return yield* refuse(
                    `The price increase "${increase.name}" starts ${dateText(increase.effectiveDate)}, between the two ship dates, so the price can differ. Cancel the BOL and ship it again on the right date`,
                  );
                }
              }

              const lineCounts = yield* sql`
                SELECT dl.id AS "despatchLineId", sol.order_no AS "orderNo",
                       sol.order_type AS "orderType", sol.pallet_price::float8 AS "palletPrice",
                       dl.pallet_count AS "palletCount"
                FROM despatch_lines dl
                JOIN sales_order_lines sol ON sol.id = dl.sales_order_line_id
                WHERE dl.despatch_no = ${despatchNo} ORDER BY dl.id
              `.pipe(Effect.flatMap(decodeBillingLines), Effect.orDie);
              const typed = new Map(lineCounts.map((l) => [l.despatchLineId, l.palletCount]));
              for (const line of input.linePallets ?? []) {
                if (!typed.has(line.despatchLineId)) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.despatchLineId} is not on BOL ${despatchNo}`,
                  });
                }
                typed.set(line.despatchLineId, line.palletCount);
              }
              const counts = [...typed.values()].filter((n): n is number => n !== null);
              const palletCount =
                input.palletCount !== undefined
                  ? input.palletCount
                  : input.linePallets !== undefined && counts.length === typed.size
                    ? counts.reduce((sum, n) => sum + n, 0)
                    : head.palletCount;
              // One line is all of the BOL: its own count, if it had one, is the BOL's.
              const only = lineCounts.length === 1 ? lineCounts[0]! : null;
              if (only !== null && only.palletCount !== null && input.linePallets === undefined) {
                typed.set(only.despatchLineId, palletCount);
              }
              if (input.palletCount !== undefined || input.linePallets !== undefined) {
                const wrongTotal = totalPalletsProblem(palletCount, [...typed.values()]);
                if (wrongTotal !== null) {
                  return yield* new ValidationFailed({ message: wrongTotal });
                }
              }
              for (const line of lineCounts) {
                const next = typed.get(line.despatchLineId) ?? null;
                if (next === line.palletCount) continue;
                yield* sql`
                  UPDATE despatch_lines
                  SET pallet_count = ${next},
                      -- A breakdown that no longer makes the count would print wrong.
                      pallet_groups = CASE
                        WHEN (SELECT coalesce(sum((g ->> 'pallets')::int), 0)
                              FROM jsonb_array_elements(pallet_groups) g)
                             IS NOT DISTINCT FROM ${next}::int
                        THEN pallet_groups ELSE '[]'::jsonb END
                  WHERE id = ${line.despatchLineId}
                `.pipe(Effect.orDie);
              }

              const grouped = head.palletGroups.reduce((sum, g) => sum + g.pallets, 0);
              const columns = {
                ...(redated ? { despatch_date: input.despatchDate } : {}),
                ...(input.grossWeight === undefined ? {} : { gross_weight: input.grossWeight }),
                ...(input.netWeight === undefined ? {} : { net_weight: input.netWeight }),
                ...(input.volume === undefined ? {} : { volume: input.volume }),
                ...(input.narrative === undefined ? {} : { narrative: input.narrative.trim() }),
                ...(input.driverNote === undefined ? {} : { driver_note: input.driverNote.trim() }),
                pallet_count: palletCount,
              };
              yield* sql`
                UPDATE despatch_notes SET ${sql.update(columns)} WHERE despatch_no = ${despatchNo}
              `.pipe(Effect.orDie);
              if (redated) {
                // Stock is valued by the day it moved: the goods left on the new day, though never
                // before their pallet was in stock, and came back no earlier than they left.
                yield* sql`
                  UPDATE stock_movements m
                  SET moved_on = CASE
                    WHEN EXISTS (SELECT 1 FROM stock_movements e
                                 WHERE e.pallet_id = m.pallet_id AND e.id < m.id)
                    THEN greatest(${input.despatchDate}::date, pallet_first_moved_on(m.pallet_id))
                    ELSE ${input.despatchDate}::date END
                  WHERE m.type = 'despatch_issue' AND m.reference = ${`BOL ${despatchNo}`}
                `.pipe(Effect.orDie);
                yield* sql`
                  UPDATE stock_movements m
                  SET moved_on = greatest(r.returned_on, ${input.despatchDate}::date)
                  FROM customer_return_lines rl JOIN customer_returns r ON r.id = rl.return_id
                  WHERE r.despatch_no = ${despatchNo} AND r.cancelled_at IS NULL
                    AND rl.pallet_id = m.pallet_id AND m.type = 'customer_return'
                    AND m.quantity_delta > 0
                `.pipe(Effect.orDie);
              }
              // The breakdown by pallet no longer adds up to the count: it would print wrong.
              if (head.palletGroups.length > 0 && grouped !== palletCount) {
                yield* sql`
                  UPDATE despatch_notes SET pallet_groups = '[]'::jsonb
                  WHERE despatch_no = ${despatchNo}
                `.pipe(Effect.orDie);
              }

              if (pending === null) return;
              if (redated) {
                yield* sql`
                  UPDATE invoices SET invoice_date = ${input.despatchDate} WHERE id = ${pending.id}
                `.pipe(Effect.orDie);
              }
              if (input.narrative !== undefined) {
                yield* sql`
                  UPDATE invoices SET narrative = ${input.narrative.trim()}
                  WHERE id = ${pending.id} AND btrim(narrative) = ${head.narrative.trim()}
                `.pipe(Effect.orDie);
              }
              if (input.updateInvoice === true) {
                yield* rebillPallets({
                  despatchNo,
                  invoiceId: pending.id,
                  palletCount,
                  taxCode: head.taxCode,
                });
                // Freight typed by hand stays, and so does freight taken off.
                if (head.freightMethod !== null && head.freightMethod !== "manual") {
                  yield* freight.applyToDespatch(despatchNo, undefined);
                }
              }
            }),
          );
          return yield* get(despatchNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      const setDelivery = Effect.fn("DespatchService.setDelivery")(
        function* (input: SetDespatchDeliveryPayload) {
          const { despatchNo, ...fields } = input;
          const [head] = yield* sql`
          SELECT despatch_no AS "despatchNo", status, despatch_date::text AS "despatchDate"
          FROM despatch_notes WHERE despatch_no = ${despatchNo} FOR UPDATE
        `.pipe(Effect.flatMap(decodeHeads), Effect.orDie);
          if (!head) return yield* new NotFound({ entity: "Despatch", key: String(despatchNo) });
          if (head.status !== "confirmed") {
            return yield* new InvalidState({
              entity: "Despatch",
              key: String(despatchNo),
              message: "The shipment is cancelled",
            });
          }
          yield* refuseDespatchChanged(despatchNo, input);
          const freightReason = fields.freightReason?.trim() ?? "";
          if (
            fields.freightTerms !== undefined &&
            othersPayFreight(fields.freightTerms) &&
            freightReason === ""
          ) {
            const billed = yield* sql`
              SELECT 1 FROM despatch_notes
              WHERE despatch_no = ${despatchNo} AND freight_amount > 0 AND freight_reason = ''
                AND freight_terms <> ${fields.freightTerms}
            `.pipe(Effect.orDie);
            if (billed.length > 0) {
              return yield* new ValidationFailed({
                message: `${othersPayFreightText(fields.freightTerms)}: remove its freight first, or say why it is billed`,
              });
            }
          }
          const columns = {
            ...(freightReason === "" ? {} : { freight_reason: freightReason }),
            ...(fields.deliveryMethod === undefined
              ? {}
              : {
                  delivery_method: fields.deliveryMethod,
                  // No longer waiting here for the customer.
                  ...(fields.deliveryMethod === "pickup"
                    ? {}
                    : { ready_for_pickup_at: null, ready_for_pickup_by: null }),
                }),
            ...(fields.deliveryWindow === undefined
              ? {}
              : {
                  delivery_window: fields.deliveryWindow,
                  // Another window given here replaces the appointment the board had.
                  appointment: sql`CASE WHEN delivery_window = ${fields.deliveryWindow}
                                        THEN appointment END`,
                }),
            ...(fields.freightTerms === undefined ? {} : { freight_terms: fields.freightTerms }),
            ...(fields.callAhead === undefined ? {} : { call_ahead: fields.callAhead }),
            ...(fields.callAheadNote === undefined
              ? {}
              : { call_ahead_note: fields.callAheadNote.trim() }),
            ...(fields.haulier === undefined ? {} : { haulier: fields.haulier.trim() }),
            ...(fields.proNumber === undefined ? {} : { pro_number: fields.proNumber.trim() }),
            ...(fields.freightBillTo === undefined
              ? {}
              : { freight_bill_to: fields.freightBillTo.trim() }),
            ...(fields.freightClass === undefined
              ? {}
              : { freight_class: fields.freightClass.trim() }),
            ...(fields.declaredValue === undefined ? {} : { declared_value: fields.declaredValue }),
          };
          if (Object.keys(columns).length > 0) {
            yield* sql`
            UPDATE despatch_notes SET ${sql.update(columns)} WHERE despatch_no = ${despatchNo}
          `.pipe(Effect.orDie);
          }
          // Only our own trucks run trips: a despatch moved to a carrier or a pickup comes off a
          // trip that has not left yet.
          if (fields.deliveryMethod !== undefined && fields.deliveryMethod !== "own_truck") {
            yield* sql`
            DELETE FROM trip_stops ts USING trips t
            WHERE ts.despatch_no = ${despatchNo} AND t.trip_no = ts.trip_no
              AND t.status = 'planned'
          `.pipe(Effect.orDie);
          }
          return yield* get(despatchNo).pipe(Effect.orDie);
        },
        sql.withTransaction,
        Effect.catchTag("SqlError", Effect.die),
      );

      const setFreight = (
        despatchNo: number,
        line: FreightLineInput | null | undefined,
        opened?: Readonly<Record<string, unknown>>,
        reason?: string,
      ) =>
        sql`SELECT 1 FROM despatch_notes WHERE despatch_no = ${despatchNo} FOR UPDATE`.pipe(
          Effect.orDie,
          Effect.flatMap((found) =>
            found.length === 0 ? Effect.void : refuseDespatchChanged(despatchNo, { opened }),
          ),
          Effect.andThen(
            freight.applyToDespatch(despatchNo, line, reason === undefined ? {} : { reason }),
          ),
          sql.withTransaction,
          Effect.catchTag("SqlError", Effect.die),
          Effect.andThen(get(despatchNo)),
          Effect.withSpan("DespatchService.setFreight"),
        );

      return DespatchService.of({
        listDespatchable,
        linePallets,
        create,
        previewInvoice,
        cancel,
        list,
        page,
        get,
        setBlind,
        correct,
        setDelivery,
        setFreight,
      });
    }),
  );
}
