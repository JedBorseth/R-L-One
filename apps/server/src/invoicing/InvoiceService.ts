import type {
  CreateCreditNotePayload,
  CreateCreditOnAccountPayload,
  CreateManualInvoicePayload,
  CurrentUser,
  InvoiceableOrder,
  InvoiceableOrdersPayload,
  InvoiceDetail,
  InvoiceStatus,
  InvoiceSummary,
  IsoDate,
  ManualInvoiceLineDefaults,
  ManualInvoiceLineDefaultsPayload,
  PendingInvoiceNewLine,
  UpdatePendingInvoicePayload,
} from "@rl-one/domain";
import {
  businessDate,
  ChargeTypeAttributes,
  dateText,
  InsufficientStock,
  InvalidState,
  isWholeEnough,
  laterDate,
  NotFound,
  OverInvoiced,
  roundLinePrice,
  tooMuchForOneLine,
  UnknownReference,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { settleReturnsTakenOff } from "../despatch/returnsToCredit.ts";
import { recordAccountingExport } from "../finance/AccountingExports.ts";
import { bindCreditOverrides, claimCreditOverride } from "../finance/CreditOverrides.ts";
import {
  assignPeriods,
  closedDay,
  closedMessage,
  openPeriodStart,
  periodLabel,
  requireOpenDay,
} from "../finance/periods.ts";
import { accountCurrency, amountIn, orderCurrency, type SaleCurrency } from "../sales/currency.ts";
import { OrderPricing } from "../sales/OrderPricing.ts";
import { asPieceUnit, chargeUnit, partMeasures, typedLinePrice } from "../sales/priceUnits.ts";
import { actorId } from "../shared/Actor.ts";
import {
  BILLED_AHEAD_LEFT,
  LEFT_TO_INVOICE,
  LOT_BILLED,
  VALUE_LEFT_TO_INVOICE,
} from "../shared/BilledAhead.ts";
import { atCustomerLocation } from "../shared/customerLocations.ts";
import { palletCost } from "../shared/GoodsBack.ts";
import { isHouseAccount } from "../shared/houseAccount.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { IS_LOT_UNIT } from "../shared/LineValue.ts";
import { type ReferenceCheck, References } from "../shared/References.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { specCostEach } from "../shared/specCost.ts";
import {
  cents,
  creditableLines,
  creditDatedEarly,
  creditTooEarly,
  lotBilledAgain,
  percentCredit,
  priceCredit,
  quantityCredit,
  taxCredit,
} from "./creditValues.ts";
import { goodsOnCredit, holdShipment } from "./goodsOnCredit.ts";
import {
  type InvoiceLineInput,
  InvoiceStore,
  type LockedInvoice,
  RAISED_QUANTITY,
} from "./InvoiceStore.ts";

const decodeDated = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ invoiceDate: Schema.String, usual: Schema.String })),
);
const decodeFreePallets = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, quantity: Schema.Number })),
);
const decodeLinePallets = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      palletId: Schema.Int,
      quantity: Schema.Number,
      lineNo: Schema.Int,
      partNo: Schema.String,
    }),
  ),
);

const CustomerRow = Schema.Struct({
  code: Schema.String,
  taxCode: Schema.NullOr(Schema.String),
  currencyCode: Schema.String,
  creditStatus: Schema.String,
});
const decodeCustomers = Schema.decodeUnknownEffect(Schema.Array(CustomerRow));
const PartRow = Schema.Struct({
  id: Schema.Int,
  partNo: Schema.String,
  kind: Schema.String,
  description: Schema.String,
  customerCode: Schema.NullOr(Schema.String),
  specVersionId: Schema.NullOr(Schema.Int),
  sheetCost: Schema.Number,
  priceUnitCode: Schema.String,
  /** Owned by the house account: a stock item any customer may buy. */
  house: Schema.Boolean,
});
const decodePartRows = Schema.decodeUnknownEffect(Schema.Array(PartRow));
const decodeOrders = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      customerCode: Schema.String,
      currencyCode: Schema.String,
      exchangeRate: Schema.NullOr(Schema.Number),
    }),
  ),
);
const decodeAddressRows = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({ customerCode: Schema.String, taxCode: Schema.NullOr(Schema.String) }),
  ),
);
/** A charge item (`charge_type` code); attributes it does not know are ignored. */
const decodeChargeItems = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ description: Schema.String, attributes: ChargeTypeAttributes })),
);
const decodeEditableLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      lineNo: Schema.Int,
      isCharge: Schema.Boolean,
      /** Goods shipped on a BOL, whose quantity can be lowered to what arrived. */
      shipped: Schema.Boolean,
      quantity: Schema.Number,
      /** How many the line billed when the invoice was raised, before anyone changed it. */
      raisedFor: Schema.Number,
      taxCode: Schema.NullOr(Schema.String),
      addedByHand: Schema.Boolean,
      takesDeposit: Schema.Boolean,
    }),
  ),
);
const decodeLastLine = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ lineNo: Schema.Int })),
);
const decodeTaxDefaults = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ taxCode: Schema.NullOr(Schema.String) })),
);

/** An order line a manual invoice line names, with what it defaults to. */
const LinkedOrderLine = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  costPrice: Schema.Number,
  orderType: Schema.String,
  status: Schema.String,
  customerPo: Schema.String,
});
const decodeLinkedLines = Schema.decodeUnknownEffect(Schema.Array(LinkedOrderLine));
const LinkedCharge = Schema.Struct({
  id: Schema.Int,
  orderNo: Schema.Int,
  description: Schema.String,
  value: Schema.Number,
  recurring: Schema.Boolean,
  invoiced: Schema.Boolean,
});
const decodeLinkedCharges = Schema.decodeUnknownEffect(Schema.Array(LinkedCharge));
/** An order line's room to bill, read once it is locked. */
const decodeRoom = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      id: Schema.Int,
      left: Schema.Number,
      aheadLeft: Schema.Number,
      lot: Schema.Boolean,
      lotBilled: Schema.Boolean,
    }),
  ),
);
/** A billed-ahead line of an invoice being voided, or a credit line that gave some back. */
const decodeAheadLines = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      salesOrderLineId: Schema.Int,
      orderNo: Schema.Int,
      lineNo: Schema.Int,
      quantity: Schema.Number,
    }),
  ),
);
const decodeInvoiceNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ invoiceNo: Schema.Int })),
);
const decodeLineNos = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ lineNo: Schema.Int })),
);
const decodeAheadLeft = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int, left: Schema.Number })),
);

const InvoiceableOrderRow = Schema.Struct({
  orderNo: Schema.Int,
  orderDate: Schema.String,
  customerPo: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  outstandingValue: Schema.Number,
  lines: Schema.Unknown,
  charges: Schema.Unknown,
});
const decodeInvoiceableOrders = Schema.decodeUnknownEffect(Schema.Array(InvoiceableOrderRow));
const InvoiceableLineRow = Schema.Struct({
  salesOrderLineId: Schema.Int,
  lineNo: Schema.Int,
  partId: Schema.Int,
  partNo: Schema.String,
  description: Schema.String,
  quantity: Schema.Number,
  despatchedQty: Schema.Number,
  billedAheadQty: Schema.Number,
  leftToInvoice: Schema.Number,
  price: Schema.Number,
  priceUnitCode: Schema.String,
  costPrice: Schema.Number,
  customerPo: Schema.String,
});
const InvoiceableChargeRow = Schema.Struct({
  id: Schema.Int,
  description: Schema.String,
  value: Schema.Number,
});

const decodePeriods = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ yearNo: Schema.Int, periodNo: Schema.Int })),
);
const decodeInvoicePeriods = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      invoiceNo: Schema.Int,
      yearNo: Schema.NullOr(Schema.Int),
      periodNo: Schema.NullOr(Schema.Int),
    }),
  ),
);

/** A price typed on an invoice, to the 3 decimals prices are entered at; null when none was. */
const newPrice = (price: number | undefined) =>
  price === undefined ? null : roundLinePrice(price);

const statusLabel: Record<InvoiceStatus, string> = {
  pending: "pending",
  issued: "issued",
  posted: "posted",
  void: "void",
};

/** Refuses a line whose quantity and price each pass, but together can't be meant. */
const refuseHuge = (
  lines: ReadonlyArray<{ readonly quantity: number; readonly price?: number | undefined }>,
  what: string,
) =>
  Effect.forEach(
    lines,
    ({ quantity, price = 0 }, index) => {
      const why = tooMuchForOneLine(quantity, price);
      return why === null
        ? Effect.void
        : new ValidationFailed({ message: `${what} ${index + 1}: ${why}` });
    },
    { discard: true },
  );

/**
 * Manual invoices, credit notes and the issue / post / void lifecycle. An invoice is
 * `pending` until accounting issues it (sends or prints it, however they do that), then
 * `posted` once it is in the ledger (docs/departures.md, "Invoices are issued,
 * not printed").
 */
export class InvoiceService extends Context.Service<
  InvoiceService,
  {
    /** What a manual invoice line for a part starts from: description, price, unit, cost. */
    readonly lineDefaults: (
      input: ManualInvoiceLineDefaultsPayload,
    ) => Effect.Effect<ManualInvoiceLineDefaults, NotFound | ValidationFailed>;
    /**
     * The customer's open orders with something a manual invoice can still bill: lines with
     * quantity left to invoice, one-off charges not invoiced. Prices and costs unredacted.
     */
    readonly invoiceableOrders: (
      input: InvoiceableOrdersPayload,
    ) => Effect.Effect<ReadonlyArray<InvoiceableOrder>>;
    readonly createManualInvoice: (
      input: CreateManualInvoicePayload,
    ) => Effect.Effect<
      InvoiceDetail,
      | NotFound
      | InvalidState
      | ValidationFailed
      | UnknownReference
      | InsufficientStock
      | OverInvoiced,
      CurrentUser
    >;
    readonly createCreditNote: (
      input: CreateCreditNotePayload,
      /** Raised from a customer return, which says what became of the goods and moved them. */
      options?: { readonly onReturn: boolean },
    ) => Effect.Effect<
      InvoiceDetail,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    /** A credit note for a customer, against no invoice in RL One (docs/departures.md). */
    readonly createCreditOnAccount: (
      input: CreateCreditOnAccountPayload,
    ) => Effect.Effect<
      InvoiceDetail,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
    readonly issue: (
      invoiceNos: ReadonlyArray<number>,
      invoiceDate?: string,
      withoutPoReason?: string,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState, CurrentUser>;
    readonly markPosted: (
      invoiceNos: ReadonlyArray<number>,
      postingRef: string,
      currentPeriodOnly?: boolean,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState, CurrentUser>;
    /** Posted ones wait for posting again; why is kept with their amendments. */
    readonly undoPosted: (
      invoiceNos: ReadonlyArray<number>,
      reason: string,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState, CurrentUser>;
    /** Accounting has them as they are now: in a file, or corrected in QuickBooks. */
    readonly markExported: (
      invoiceNos: ReadonlyArray<number>,
      corrected: boolean,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>, NotFound | InvalidState, CurrentUser>;
    readonly voidInvoice: (
      invoiceNo: number,
      reason: string,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState, CurrentUser>;
    /** Sets or, with null, clears a pending invoice's price-dispute hold. */
    readonly setPriceHold: (
      invoiceNo: number,
      reason: string | null,
    ) => Effect.Effect<InvoiceDetail, NotFound | InvalidState, CurrentUser>;
    readonly updatePending: (
      input: UpdatePendingInvoicePayload,
    ) => Effect.Effect<
      InvoiceDetail,
      NotFound | InvalidState | ValidationFailed | UnknownReference,
      CurrentUser
    >;
  }
>()("rl-one/invoicing/InvoiceService") {
  static readonly layer = Layer.effect(
    InvoiceService,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;
      const references = yield* References;
      const sequences = yield* Sequences;
      const pricing = yield* OrderPricing;
      const ledger = yield* StockLedger;

      const recordPallet = (invoiceLineId: number, palletId: number, quantity: number) =>
        sql`
          INSERT INTO invoice_line_pallets (invoice_line_id, pallet_id, quantity)
          VALUES (${invoiceLineId}, ${palletId}, ${quantity})
        `.pipe(Effect.asVoid, Effect.orDie);

      /**
       * A manual invoice that also despatches: issue the line's quantity from the named free
       * pallets of its part, else from its free pallets oldest first, and record them.
       */
      const issueStock = Effect.fn("InvoiceService.issueStock")(function* (
        invoiceNo: number,
        invoiceLineId: number,
        line: {
          readonly lineNo: number;
          readonly partId: number;
          readonly partNo: string;
          readonly quantity: number;
          readonly pallets?: ReadonlyArray<{
            readonly palletId: number;
            readonly quantity: number;
          }>;
        },
      ) {
        const note = { reference: `Manual invoice ${invoiceNo}` };
        let picks: ReadonlyArray<{ readonly palletId: number; readonly quantity: number }>;
        if (line.pallets !== undefined) {
          const named = line.pallets.reduce((sum, p) => sum + cents(p.quantity), 0);
          if (named !== cents(line.quantity)) {
            return yield* new ValidationFailed({
              message: `Line ${line.lineNo}: the pallets add up to ${named / 100}, not the ${line.quantity} invoiced`,
            });
          }
          for (const pick of line.pallets) {
            const pallet = yield* ledger
              .lockPallet(pick.palletId)
              .pipe(
                Effect.catchTag("NotFound", () =>
                  Effect.fail(
                    new ValidationFailed({ message: `Pallet ${pick.palletId} does not exist` }),
                  ),
                ),
              );
            if (pallet.partId !== line.partId) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo}: pallet ${pallet.id} holds ${pallet.partNo}, not ${line.partNo}`,
              });
            }
            if (pallet.worksOrderNo !== null) {
              return yield* new ValidationFailed({
                message: `Line ${line.lineNo}: pallet ${pallet.id} is allocated to job ${pallet.worksOrderNo}`,
              });
            }
          }
          picks = line.pallets;
        } else {
          const free = yield* sql`
            SELECT id, quantity::float8 AS quantity FROM pallets
            WHERE part_id = ${line.partId} AND works_order_no IS NULL AND quantity > 0
              AND NOT ${atCustomerLocation(sql, "pallets")}
            ORDER BY created_at, id
            FOR UPDATE
          `.pipe(Effect.flatMap(decodeFreePallets), Effect.orDie);
          const chosen: Array<{ palletId: number; quantity: number }> = [];
          let left = cents(line.quantity);
          for (const pallet of free) {
            if (left <= 0) break;
            const take = Math.min(left, cents(pallet.quantity));
            chosen.push({ palletId: pallet.id, quantity: take / 100 });
            left -= take;
          }
          if (left > 0) {
            return yield* new InsufficientStock({
              partNo: line.partNo,
              requested: line.quantity,
              available: free.reduce((sum, p) => sum + cents(p.quantity), 0) / 100,
            });
          }
          picks = chosen;
        }
        for (const pick of picks) {
          yield* ledger
            .take({
              type: "despatch_issue",
              palletId: pick.palletId,
              quantity: pick.quantity,
              ...note,
            })
            .pipe(Effect.catchTag("NotFound", Effect.die));
          yield* recordPallet(invoiceLineId, pick.palletId, pick.quantity);
        }
      });

      /** The pallets an invoice's lines moved stock on, with the line and part, for a void. */
      const linePallets = (invoiceId: number) =>
        sql`
          SELECT ilp.pallet_id AS "palletId", ilp.quantity::float8 AS quantity,
                 l.line_no AS "lineNo", coalesce(p.part_no, '') AS "partNo"
          FROM invoice_line_pallets ilp
          JOIN invoice_lines l ON l.id = ilp.invoice_line_id
          LEFT JOIN parts p ON p.id = l.part_id
          WHERE l.invoice_id = ${invoiceId}
          ORDER BY ilp.id
        `.pipe(Effect.flatMap(decodeLinePallets), Effect.orDie);

      /** The invoices not void that take a deposit off. None for an invoice that is not one. */
      const depositUses = (invoiceId: number) =>
        sql`
          SELECT DISTINCT ui.invoice_no AS "invoiceNo"
          FROM invoice_lines ul JOIN invoices ui ON ui.id = ul.invoice_id
          WHERE ul.deposit_invoice_id = ${invoiceId} AND ui.status <> 'void'
          ORDER BY ui.invoice_no
        `.pipe(Effect.flatMap(decodeInvoiceNos), Effect.orDie);

      const findPart = Effect.fn("InvoiceService.findPart")(function* (
        partId: number,
        customerCode: string,
      ) {
        const [part] = yield* sql`
          SELECT p.id, p.part_no AS "partNo", p.kind, p.description,
                 p.customer_code AS "customerCode", p.spec_version_id AS "specVersionId",
                 p.sheet_cost::float8 AS "sheetCost",
                 coalesce(sv.price_unit_code, 'EAC') AS "priceUnitCode",
                 ${sql.literal(isHouseAccount("p.customer_code"))} AS house
          FROM parts p LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
          WHERE p.id = ${partId}
        `.pipe(Effect.flatMap(decodePartRows), Effect.orDie);
        if (!part) return yield* new NotFound({ entity: "Part", key: String(partId) });
        // Board and other stocked parts belong to nobody; a finished part to its customer,
        // except a stock item (the house account's), which any customer may buy.
        if (part.customerCode !== null && part.customerCode !== customerCode && !part.house) {
          return yield* new ValidationFailed({
            message: `Part ${part.partNo} belongs to another customer`,
          });
        }
        return part;
      });

      /**
       * A part's cost per each: a finished part's from its spec's break at or below the
       * quantity (as sales order lines cost it), a board part's sheet cost. Null = none.
       */
      const partCost = Effect.fn("InvoiceService.partCost")(function* (
        part: typeof PartRow.Type,
        quantity: number,
      ) {
        if (part.specVersionId !== null) {
          const cost = yield* specCostEach(sql, part.specVersionId, quantity);
          return cost !== null && cost > 0 ? cost : null;
        }
        return part.sheetCost > 0 ? part.sheetCost : null;
      });

      const defaultsFor = Effect.fn("InvoiceService.defaultsFor")(function* (
        part: typeof PartRow.Type,
        customerCode: string,
        quantity: number,
        asOf: string | undefined,
        deliveryAddressId: number | null,
        currency: SaleCurrency,
        priceUnitCode: string = part.priceUnitCode,
      ) {
        // As a sales order line for the same quantity, date, address and currency would be
        // priced, per the line's price unit; but only a price quoted for the quantity, as the
        // form doesn't say when a price is another quantity's.
        const priced = yield* pricing.price({
          specVersionId: part.specVersionId,
          customerCode,
          partId: part.id,
          quantity,
          asOf: asOf ?? null,
          deliveryAddressId,
          priceUnitCode,
          currency,
          quotedOnly: true,
        });
        const defaults: ManualInvoiceLineDefaults = {
          partId: part.id,
          partNo: part.partNo,
          description: part.description,
          price: priced?.price ?? null,
          currencyCode: currency.code,
          priceSource: priced?.source ?? null,
          priceUnitCode,
          measures: yield* partMeasures(sql, part.id),
          costPrice: yield* partCost(part, quantity),
        };
        return defaults;
      });

      const lineDefaults = Effect.fn("InvoiceService.lineDefaults")(function* (
        input: ManualInvoiceLineDefaultsPayload,
      ) {
        const [customer] = yield* sql`
          SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode",
                 credit_status AS "creditStatus"
          FROM customers WHERE code = ${input.customerCode}
        `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
        if (!customer) return yield* new NotFound({ entity: "Customer", key: input.customerCode });
        const part = yield* findPart(input.partId, customer.code);
        return yield* defaultsFor(
          part,
          customer.code,
          input.quantity,
          input.invoiceDate,
          input.deliveryAddressId ?? null,
          input.salesOrderNo === undefined
            ? yield* accountCurrency(sql, customer.currencyCode)
            : yield* orderCurrency(sql, input.salesOrderNo),
        );
      });

      const decodeInvoiceableLines = decodeJsonRows(InvoiceableLineRow);
      const decodeInvoiceableCharges = decodeJsonRows(InvoiceableChargeRow);
      const invoiceableOrders = Effect.fn("InvoiceService.invoiceableOrders")(function* (
        input: InvoiceableOrdersPayload,
      ) {
        const lineRows = `
          SELECT l.id AS "salesOrderLineId", l.line_no AS "lineNo", l.part_id AS "partId",
                 p.part_no AS "partNo",
                 coalesce(nullif(l.description, ''), p.description) AS description,
                 l.quantity::float8 AS quantity, l.despatched_qty::float8 AS "despatchedQty",
                 greatest(${BILLED_AHEAD_LEFT("l.id")}, 0)::float8 AS "billedAheadQty",
                 ${LEFT_TO_INVOICE("l")}::float8 AS "leftToInvoice",
                 l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                 l.cost_price::float8 AS "costPrice",
                 coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo"
          FROM sales_order_lines l JOIN parts p ON p.id = l.part_id
          WHERE l.order_no = so.order_no AND ${LEFT_TO_INVOICE("l")} > 0`;
        const chargeRows = `
          SELECT ch.id, ch.description, ch.value::float8 AS value
          FROM sales_order_charges ch
          WHERE ch.order_no = so.order_no AND NOT ch.invoiced AND NOT ch.recurring`;
        const rows = yield* sql`
          SELECT so.order_no AS "orderNo", so.order_date::text AS "orderDate",
                 so.customer_po AS "customerPo", so.delivery_address_id AS "deliveryAddressId",
                 so.currency_code AS "currencyCode",
                 so.exchange_rate::float8 AS "exchangeRate",
                 (coalesce((SELECT sum(round(${sql.literal(VALUE_LEFT_TO_INVOICE)}, 2))
                            FROM sales_order_lines l WHERE l.order_no = so.order_no), 0)
                  + coalesce((SELECT sum(ch.value) FROM sales_order_charges ch
                              WHERE ch.order_no = so.order_no AND NOT ch.invoiced
                                AND NOT ch.recurring), 0))::float8 AS "outstandingValue",
                 ${sql.literal(jsonRows(lineRows, `x."lineNo"`))} AS lines,
                 ${sql.literal(jsonRows(chargeRows, "x.id"))} AS charges
          FROM sales_orders so
          WHERE so.customer_code = ${input.customerCode}
            -- A complete order still offers a one-off charge no despatch billed.
            AND (so.status = 'open'
                 OR (so.status = 'complete'
                     AND EXISTS (SELECT 1 FROM sales_order_charges ch
                                 WHERE ch.order_no = so.order_no AND NOT ch.invoiced
                                   AND NOT ch.recurring)))
          ORDER BY so.order_no DESC
          LIMIT 200
        `.pipe(Effect.flatMap(decodeInvoiceableOrders), Effect.orDie);
        const orders: Array<InvoiceableOrder> = [];
        for (const row of rows) {
          const lines = yield* decodeInvoiceableLines(row.lines);
          const charges = yield* decodeInvoiceableCharges(row.charges);
          if (lines.length === 0 && charges.length === 0) continue;
          orders.push({
            orderNo: row.orderNo,
            orderDate: row.orderDate as InvoiceableOrder["orderDate"],
            customerPo: row.customerPo,
            deliveryAddressId: row.deliveryAddressId,
            currencyCode: row.currencyCode,
            exchangeRate: row.exchangeRate,
            outstandingValue: row.outstandingValue,
            lines,
            charges,
          });
        }
        return orders;
      });

      const createManualInvoice = Effect.fn("InvoiceService.createManualInvoice")(
        function* (input: CreateManualInvoicePayload) {
          yield* refuseHuge(input.lines, "Line");
          const [customer] = yield* sql`
            SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode",
                   credit_status AS "creditStatus"
            FROM customers WHERE code = ${input.customerCode}
          `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
          if (!customer) {
            return yield* new NotFound({ entity: "Customer", key: input.customerCode });
          }
          // Tax follows where the goods go: a line's own code, else the delivery
          // address's or its province's, else the customer's.
          let defaultTaxCode = customer.taxCode;
          if (input.deliveryAddressId !== undefined) {
            const [address] = yield* sql`
              SELECT customer_code AS "customerCode", ship_to_tax_code(customer_code, id) AS "taxCode"
              FROM delivery_addresses
              WHERE id = ${input.deliveryAddressId}
            `.pipe(Effect.flatMap(decodeAddressRows), Effect.orDie);
            if (address?.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `Delivery address ${input.deliveryAddressId} is not an address of ${customer.code}`,
              });
            }
            defaultTaxCode = address.taxCode;
          }
          // 'Our order no': one of our sales orders, for this customer (ValidateOrder). The
          // invoice is in its currency at its rate; with no order, in the account's.
          let currency: SaleCurrency = yield* accountCurrency(sql, customer.currencyCode);
          if (input.salesOrderNo !== undefined) {
            const [order] = yield* sql`
              SELECT customer_code AS "customerCode", currency_code AS "currencyCode",
                     exchange_rate::float8 AS "exchangeRate"
              FROM sales_orders
              WHERE order_no = ${input.salesOrderNo}
            `.pipe(Effect.flatMap(decodeOrders), Effect.orDie);
            if (!order) {
              return yield* new NotFound({
                entity: "SalesOrder",
                key: String(input.salesOrderNo),
              });
            }
            if (order.customerCode !== customer.code) {
              return yield* new ValidationFailed({
                message: `Sales order ${input.salesOrderNo} is not an order of ${customer.code}`,
              });
            }
            currency = { code: order.currencyCode, rate: order.exchangeRate };
          }

          const invoiceOnly = input.invoiceOnly ?? true;

          // Lines picked from the order: its lines billed ahead of despatch, its one-off
          // charges (docs/departures.md, "Manual invoices from an open order").
          const lineIds = input.lines.flatMap((l) =>
            l.salesOrderLineId === undefined ? [] : [l.salesOrderLineId],
          );
          const chargeIds = input.lines.flatMap((l) =>
            l.salesOrderChargeId === undefined ? [] : [l.salesOrderChargeId],
          );
          if ((lineIds.length > 0 || chargeIds.length > 0) && input.salesOrderNo === undefined) {
            return yield* new ValidationFailed({
              message: "Give our order number to bill its lines or charges",
            });
          }
          if (new Set(lineIds).size !== lineIds.length) {
            return yield* new ValidationFailed({
              message: "An order line is on the invoice more than once",
            });
          }
          if (new Set(chargeIds).size !== chargeIds.length) {
            return yield* new ValidationFailed({
              message: "An order charge is on the invoice more than once",
            });
          }
          const orderLines =
            lineIds.length === 0
              ? []
              : yield* sql`
                  SELECT l.id, l.order_no AS "orderNo", l.line_no AS "lineNo",
                         l.part_id AS "partId", p.part_no AS "partNo",
                         coalesce(nullif(l.description, ''), p.description) AS description,
                         l.quantity::float8 AS quantity,
                         l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
                         l.cost_price::float8 AS "costPrice", l.order_type AS "orderType",
                         l.status,
                         coalesce(nullif(l.customer_po, ''), so.customer_po) AS "customerPo"
                  FROM sales_order_lines l
                  JOIN sales_orders so ON so.order_no = l.order_no
                  JOIN parts p ON p.id = l.part_id
                  WHERE l.id IN ${sql.in(lineIds)}
                `.pipe(Effect.flatMap(decodeLinkedLines), Effect.orDie);
          const orderLineById = new Map(orderLines.map((l) => [l.id, l]));
          const orderCharges =
            chargeIds.length === 0
              ? []
              : yield* sql`
                  SELECT id, order_no AS "orderNo", description, value::float8 AS value,
                         recurring, invoiced
                  FROM sales_order_charges WHERE id IN ${sql.in(chargeIds)}
                `.pipe(Effect.flatMap(decodeLinkedCharges), Effect.orDie);
          const chargeById = new Map(orderCharges.map((c) => [c.id, c]));
          /** Order lines billed ahead, by input index, for the checks once they are locked. */
          const ahead: Array<{
            readonly index: number;
            readonly line: typeof LinkedOrderLine.Type;
            readonly quantity: number;
          }> = [];

          const lines: Array<Omit<InvoiceLineInput, "invoiceId" | "lineNo">> = [];
          const stock: Array<{
            readonly index: number;
            readonly lineNo: number;
            readonly partId: number;
            readonly partNo: string;
            readonly quantity: number;
            readonly pallets?: ReadonlyArray<{ palletId: number; quantity: number }>;
          }> = [];
          for (const [index, line] of input.lines.entries()) {
            yield* references.check(`lines[${index}].priceUnitCode`, "unit", line.priceUnitCode);
            yield* references.check(`lines[${index}].taxCode`, "tax_code", line.taxCode);
            let description = line.description.trim();
            let price = newPrice(line.price) ?? undefined;
            // The line's own price, kept per a number of pieces (`typedLinePrice`).
            const typed = (code: string, partId: number | null, partNo: string | null) =>
              line.price === undefined
                ? Effect.succeed(null)
                : typedLinePrice(sql, {
                    price: line.price,
                    priceUnitCode: code,
                    partId,
                    partNo,
                    where: `Line ${index + 1}`,
                  });
            let priceUnitCode = line.priceUnitCode ?? "EAC";
            let costPrice = line.costPrice ?? 0;
            if (
              line.chargeType !== undefined &&
              (line.salesOrderLineId !== undefined || line.salesOrderChargeId !== undefined)
            ) {
              return yield* new ValidationFailed({
                message: `Line ${index + 1} bills a charge item or an order line, not both`,
              });
            }
            let lineTaxCode = line.taxCode;
            let incomeAccount = line.incomeAccount;
            if (line.chargeType !== undefined) {
              if (line.partId !== undefined) {
                return yield* new ValidationFailed({
                  message: `Line ${index + 1} bills a part or a charge item, not both`,
                });
              }
              // A charge item fills what the line leaves out (QuickBooks' service items).
              const [charge] = yield* sql`
                SELECT description, attributes FROM reference_codes
                WHERE kind = 'charge_type' AND code = ${line.chargeType} AND active
              `.pipe(Effect.flatMap(decodeChargeItems), Effect.orDie);
              if (!charge) {
                return yield* new UnknownReference({
                  field: `lines[${index}].chargeType`,
                  value: line.chargeType,
                });
              }
              if (description === "") description = charge.description;
              // A charge item's price is set up in Canadian dollars.
              price ??=
                charge.attributes.price == null
                  ? charge.attributes.price
                  : amountIn(charge.attributes.price, currency);
              // A charge's quantity is in its own unit (3 pallets at $45), so priced each it
              // comes to the same.
              const ownUnit = charge.attributes.priceUnit ?? "EAC";
              priceUnitCode =
                line.priceUnitCode === undefined || line.priceUnitCode === ownUnit
                  ? yield* chargeUnit(sql, ownUnit)
                  : line.priceUnitCode;
              lineTaxCode ??= charge.attributes.taxCode;
              incomeAccount ??= charge.attributes.incomeAccount;
              yield* references.checkAll([
                [`lines[${index}].priceUnitCode`, "unit", priceUnitCode],
                [`lines[${index}].taxCode`, "tax_code", lineTaxCode],
              ]);
            }
            yield* references.check(
              `lines[${index}].incomeAccount`,
              "income_account",
              incomeAccount,
            );
            const n = index + 1;
            const slip =
              line.deliveryRef === undefined ? {} : { deliveryRef: line.deliveryRef.trim() };
            if (line.salesOrderLineId !== undefined && line.salesOrderChargeId !== undefined) {
              return yield* new ValidationFailed({
                message: `Line ${n} bills an order line or an order charge, not both`,
              });
            }
            if (line.salesOrderChargeId !== undefined) {
              const charge = chargeById.get(line.salesOrderChargeId);
              if (!charge || charge.orderNo !== input.salesOrderNo) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: charge ${line.salesOrderChargeId} is not a charge of order ${input.salesOrderNo}`,
                });
              }
              if (charge.recurring) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: "${charge.description}" is charged on every shipment, so it is not billed ahead`,
                });
              }
              if (line.partId !== undefined || line.pallets !== undefined) {
                return yield* new ValidationFailed({
                  message: `Line ${n} bills an order charge: it takes no part`,
                });
              }
              if (cents(line.quantity) !== 100) {
                return yield* new ValidationFailed({
                  message: `Line ${n} bills an order charge: its quantity is 1`,
                });
              }
              const taxCode = lineTaxCode ?? defaultTaxCode;
              lines.push({
                description: description === "" ? charge.description : description,
                ...slip,
                partId: null,
                salesOrderChargeId: charge.id,
                salesOrderNo: charge.orderNo,
                customerPo: input.customerPo ?? "",
                quantity: 1,
                price: newPrice(line.price) ?? charge.value,
                priceUnitCode: "EAC",
                taxCode,
                taxRatePct: yield* store.taxRate(taxCode),
                costPrice: 0,
                isCharge: true,
                ...(incomeAccount !== undefined ? { incomeAccount } : {}),
              });
              continue;
            }
            if (line.salesOrderLineId !== undefined) {
              const orderLine = orderLineById.get(line.salesOrderLineId);
              if (!orderLine || orderLine.orderNo !== input.salesOrderNo) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: order line ${line.salesOrderLineId} is not on order ${input.salesOrderNo}`,
                });
              }
              const ref = `${orderLine.orderNo}/${orderLine.lineNo}`;
              if (orderLine.orderType === "works_only") {
                return yield* new ValidationFailed({
                  message: `Line ${n}: order line ${ref} is made without invoicing`,
                });
              }
              if (orderLine.status === "cancelled") {
                return yield* new ValidationFailed({
                  message: `Line ${n}: order line ${ref} is cancelled`,
                });
              }
              // Goods for an order ship on a BOL, which bills what this did not.
              if (!invoiceOnly) {
                return yield* new ValidationFailed({
                  message: `Line ${n} bills order line ${ref} ahead of its shipment: tick Invoice only, and ship the goods on a BOL`,
                });
              }
              if (line.partId !== undefined && line.partId !== orderLine.partId) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: order line ${ref} is for another part`,
                });
              }
              if (!isWholeEnough(line.quantity, orderLine.quantity)) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: enter a whole number for order line ${ref}, not ${line.quantity}`,
                });
              }
              const taxCode = lineTaxCode ?? defaultTaxCode;
              // Without a price of its own the line takes the order's, with the order's unit.
              const own = yield* typed(
                line.priceUnitCode ?? orderLine.priceUnitCode,
                orderLine.partId,
                orderLine.partNo,
              );
              ahead.push({ index, line: orderLine, quantity: line.quantity });
              lines.push({
                description: description === "" ? orderLine.description : description,
                ...slip,
                partId: orderLine.partId,
                salesOrderLineId: orderLine.id,
                salesOrderNo: orderLine.orderNo,
                customerPo: orderLine.customerPo,
                billsAhead: true,
                quantity: line.quantity,
                price: own?.price ?? orderLine.price,
                priceUnitCode: own?.priceUnitCode ?? orderLine.priceUnitCode,
                taxCode,
                taxRatePct: yield* store.taxRate(taxCode),
                costPrice: line.costPrice ?? orderLine.costPrice,
                isCharge: false,
                ...(incomeAccount !== undefined ? { incomeAccount } : {}),
                plussagePct: line.plussagePct ?? 0,
                discountPct: line.discountPct ?? 0,
              });
              continue;
            }
            if (line.pallets !== undefined && (invoiceOnly || line.partId === undefined)) {
              return yield* new ValidationFailed({
                message: `Line ${index + 1}: pallets are only named for a part on an invoice that also ships`,
              });
            }
            if (line.partId !== undefined) {
              const part = yield* findPart(line.partId, customer.code);
              if (part.specVersionId !== null && !Number.isInteger(line.quantity)) {
                return yield* new ValidationFailed({
                  message: `Line ${n}: enter a whole number of ${part.partNo}, not ${line.quantity}`,
                });
              }
              if (!invoiceOnly) {
                stock.push({
                  index,
                  lineNo: index + 1,
                  partId: part.id,
                  partNo: part.partNo,
                  quantity: line.quantity,
                  ...(line.pallets !== undefined ? { pallets: line.pallets } : {}),
                });
              }
              const givenUnit = line.priceUnitCode ?? part.priceUnitCode;
              const own = yield* typed(givenUnit, part.id, part.partNo);
              const defaults = yield* defaultsFor(
                part,
                customer.code,
                line.quantity,
                input.invoiceDate,
                input.deliveryAddressId ?? null,
                currency,
                yield* asPieceUnit(sql, givenUnit),
              );
              if (description === "") description = defaults.description;
              price = own?.price ?? defaults.price ?? undefined;
              priceUnitCode = own?.priceUnitCode ?? defaults.priceUnitCode;
              const cost = line.costPrice ?? defaults.costPrice;
              if (cost === null) {
                return yield* new ValidationFailed({
                  message: `Line ${index + 1}: part ${part.partNo} has no cost price; enter one`,
                });
              }
              costPrice = cost;
              if (price === undefined) {
                return yield* new ValidationFailed({
                  message: `Line ${index + 1}: part ${part.partNo} has no price for ${line.quantity}; enter one`,
                });
              }
            }
            if (description === "") {
              return yield* new ValidationFailed({
                message: `Line ${index + 1} needs a description or a part`,
              });
            }
            if (price === undefined) {
              return yield* new ValidationFailed({ message: `Line ${index + 1} needs a price` });
            }
            // Without a part nobody knows what one piece comes to: a unit that needs it is refused.
            if (line.partId === undefined) {
              yield* typedLinePrice(sql, {
                price,
                priceUnitCode,
                partId: null,
                partNo: null,
                where: `Line ${index + 1}`,
              });
            }
            const taxCode = lineTaxCode ?? defaultTaxCode;
            lines.push({
              description,
              ...slip,
              partId: line.partId ?? null,
              ...(incomeAccount !== undefined ? { incomeAccount } : {}),
              ...(line.chargeType !== undefined ? { chargeType: line.chargeType } : {}),
              quantity: line.quantity,
              price,
              priceUnitCode,
              taxCode,
              taxRatePct: yield* store.taxRate(taxCode),
              costPrice,
              plussagePct: line.plussagePct ?? 0,
              discountPct: line.discountPct ?? 0,
              isCharge: false,
            });
          }

          const invoiceNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "manual_invoice");
              if (ahead.length > 0) {
                // Lock the order lines (in id order, as a despatch does), then read what each
                // has left in a fresh statement, so it sees a despatch committed meanwhile.
                const ids = ahead.map((a) => a.line.id).sort((a, b) => a - b);
                yield* sql`
                  SELECT id FROM sales_order_lines WHERE id IN ${sql.in(ids)}
                  ORDER BY id FOR UPDATE
                `.pipe(Effect.orDie);
                const room = yield* sql`
                  SELECT l.id, ${sql.literal(LEFT_TO_INVOICE("l"))}::float8 AS left,
                         greatest(${sql.literal(BILLED_AHEAD_LEFT("l.id"))}, 0)::float8
                           AS "aheadLeft",
                         ${sql.literal(IS_LOT_UNIT("l.price_unit_code"))} AS lot,
                         ${sql.literal(LOT_BILLED)} AS "lotBilled"
                  FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)}
                `.pipe(Effect.flatMap(decodeRoom), Effect.orDie);
                const roomById = new Map(room.map((r) => [r.id, r]));
                for (const { index, line, quantity } of ahead) {
                  const r = roomById.get(line.id)!;
                  if (cents(quantity) > cents(r.left)) {
                    return yield* new OverInvoiced({
                      orderNo: line.orderNo,
                      lineNo: line.lineNo,
                      requested: quantity,
                      left: r.left,
                    });
                  }
                  // A lot price is billed once; whoever billed it first, a despatch or
                  // another manual invoice, billed it all.
                  if (r.lot && r.lotBilled && lines[index]!.price > 0) {
                    return yield* new ValidationFailed({
                      message: `Line ${index + 1}: order line ${line.orderNo}/${line.lineNo} has a lot price that is already invoiced`,
                    });
                  }
                }
              }
              if (chargeIds.length > 0) {
                const locked = yield* sql`
                  SELECT id, order_no AS "orderNo", description, value::float8 AS value,
                         recurring, invoiced
                  FROM sales_order_charges WHERE id IN ${sql.in([...chargeIds].sort((a, b) => a - b))}
                  ORDER BY id FOR UPDATE
                `.pipe(Effect.flatMap(decodeLinkedCharges), Effect.orDie);
                const billed = locked.find((c) => c.invoiced);
                if (billed) {
                  return yield* new InvalidState({
                    entity: "SalesOrder",
                    key: String(billed.orderNo),
                    message: `"${billed.description}" on order ${billed.orderNo} is already invoiced`,
                  });
                }
                // Billed now: no despatch bills it again (a void hands it back).
                yield* sql`
                  UPDATE sales_order_charges SET invoiced = true WHERE id IN ${sql.in(chargeIds)}
                `.pipe(Effect.orDie);
              }
              // Goods leaving on a manual invoice are a despatch: an account on stop needs a
              // despatch credit override (PCKs017), used up by this invoice, as a BOL does.
              const shipsStock = stock.length > 0;
              if (
                shipsStock &&
                customer.creditStatus === "on_stop" &&
                !(yield* claimCreditOverride(sql, customer.code, "despatch"))
              ) {
                return yield* new InvalidState({
                  entity: "Customer",
                  key: customer.code,
                  message:
                    "The account is on stop: nothing can be shipped to it. Invoice only, or add a shipment credit override first",
                });
              }
              yield* requireOpenDay(sql, input.invoiceDate, "The invoice", {
                entity: "Customer",
                key: customer.code,
              });
              const invoiceNo = yield* sequences.next("manual_invoice");
              const invoiceId = yield* store.insertHeader({
                invoiceNo,
                type: "manual_invoice",
                customerCode: customer.code,
                deliveryAddressId: input.deliveryAddressId ?? null,
                despatchNo: null,
                salesOrderNo: input.salesOrderNo ?? null,
                creditedInvoiceId: null,
                invoiceDate: input.invoiceDate ?? null,
                customerPo: input.customerPo ?? "",
                narrative: input.narrative ?? "",
                currencyCode: currency.code,
                exchangeRate: currency.rate,
                haulier: input.haulier?.trim() ?? "",
                noteNo: input.noteNo?.trim() ?? "",
                invoiceOnly,
              });
              const insertedIds: Array<number> = [];
              for (const [index, line] of lines.entries()) {
                insertedIds.push(
                  yield* store.insertLine({ ...line, invoiceId, lineNo: index + 1 }),
                );
              }
              for (const line of stock) {
                yield* issueStock(invoiceNo, insertedIds[line.index]!, line);
              }
              if (shipsStock) {
                yield* bindCreditOverrides(sql, customer.code, "despatch", invoiceNo);
              }
              yield* store.applyDeposits(invoiceId);
              return invoiceNo;
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /** The date of a credit against `invoice`: the one given, else today; never before the invoice's. */
      const creditDateFor = Effect.fn("InvoiceService.creditDateFor")(function* (
        invoice: LockedInvoice,
        given: IsoDate | undefined,
      ) {
        const [dated] = yield* sql`
          SELECT invoice_date::text AS "invoiceDate",
                 greatest(invoice_date, current_date)::text AS usual
          FROM invoices WHERE id = ${invoice.id}
        `.pipe(Effect.flatMap(decodeDated), Effect.orDie);
        if (given !== undefined && given < dated!.invoiceDate) {
          return yield* new ValidationFailed({
            message: creditTooEarly(given, invoice.invoiceNo, dated!.invoiceDate),
          });
        }
        yield* requireOpenDay(sql, given, "The credit", {
          entity: "Invoice",
          key: String(invoice.invoiceNo),
        });
        return given ?? dated!.usual;
      });

      const createCreditNote = Effect.fn("InvoiceService.createCreditNote")(
        function* (
          input: CreateCreditNotePayload,
          { onReturn }: { readonly onReturn: boolean } = { onReturn: false },
        ) {
          const restock = input.goodsBack === "restocked";
          if (input.returnLocationCode !== undefined && !restock) {
            return yield* new ValidationFailed({
              message: "A location is only given for goods put back in stock",
            });
          }
          yield* references.check("returnLocationCode", "location", input.returnLocationCode);
          const creditNoteNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* holdNumbers(sql, "credit_note");
              const cameBack = restock || input.goodsBack === "scrapped";
              if (cameBack) yield* holdShipment(sql, input.invoiceNo);
              const invoice = yield* store.lock(input.invoiceNo);
              if (invoice.type === "credit_note") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: "A credit note cannot be credited",
                });
              }
              if (invoice.status === "pending") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message:
                    "Not issued yet: void the manual invoice or cancel the shipment instead of crediting it",
                });
              }
              if (invoice.status === "void") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: "The invoice is void",
                });
              }

              // Dated before its invoice, a credit would land in an earlier tax period than the sale.
              const creditDate = yield* creditDateFor(invoice, input.creditDate);

              const byId = yield* creditableLines(sql, invoice.id);

              const seen = new Set<number>();
              const creditLines: Array<
                Omit<InvoiceLineInput, "invoiceId" | "lineNo"> & {
                  readonly salesOrderLineId: number | null;
                  readonly priceCredit: boolean;
                  readonly partId: number | null;
                  readonly billsAhead: boolean;
                }
              > = [];
              for (const request of input.lines) {
                const line = byId.get(request.invoiceLineId);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${request.invoiceLineId} is not on invoice ${invoice.invoiceNo}`,
                  });
                }
                if (seen.has(line.id)) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${line.lineNo} is listed more than once`,
                  });
                }
                seen.add(line.id);
                if (line.takesDeposit) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo} takes off a deposit, so it is not credited: credit the goods, and what is left of the deposit on its own invoice`,
                  });
                }
                if (line.isDeposit && cents(line.creditedGoods) >= cents(line.goodsValue)) {
                  return yield* new ValidationFailed({
                    message: `Nothing is left of the deposit on invoice ${invoice.invoiceNo}: credit the invoices that took it off`,
                  });
                }
                if ("percent" in request) {
                  creditLines.push({
                    creditedLineId: line.id,
                    salesOrderLineId: line.salesOrderLineId,
                    salesOrderNo: line.salesOrderNo,
                    customerPo: line.customerPo,
                    partId: line.partId,
                    description: `${line.description} (${request.percent}% credited)`,
                    quantity: line.quantity,
                    priceUnitCode: line.priceUnitCode,
                    taxCode: line.taxCode,
                    taxRatePct: line.taxRatePct,
                    costPrice: line.costPrice,
                    isCharge: line.isCharge,
                    plussagePct: 0,
                    discountPct: 0,
                    priceCredit: true,
                    ...(yield* percentCredit(line, request.percent)),
                    billsAhead: false,
                  });
                  continue;
                }
                if ("taxValue" in request) {
                  // Tax alone: the goods stay billed, and so does the quantity.
                  creditLines.push({
                    creditedLineId: line.id,
                    salesOrderLineId: line.salesOrderLineId,
                    salesOrderNo: line.salesOrderNo,
                    customerPo: line.customerPo,
                    partId: line.partId,
                    description: line.description,
                    quantity: 0,
                    price: 0,
                    priceUnitCode: line.priceUnitCode,
                    taxCode: line.taxCode,
                    taxRatePct: line.taxRatePct,
                    costPrice: line.costPrice,
                    isCharge: line.isCharge,
                    plussagePct: 0,
                    discountPct: 0,
                    priceCredit: true,
                    taxCredit: true,
                    ...(yield* taxCredit(line, request.taxValue, request.taxName)),
                    billsAhead: false,
                  });
                  continue;
                }
                if (cents(request.quantity) === 0) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo}: the smallest quantity to credit is 0.01`,
                  });
                }
                if (request.price !== undefined) {
                  // A price credit: `quantity` at its own price, up to the value left.
                  // To 3 decimals like any typed price; the line's own price stays as billed.
                  const creditPrice =
                    request.price === line.price ? line.price : roundLinePrice(request.price);
                  const values = yield* priceCredit(sql, line, request.quantity, creditPrice);
                  creditLines.push({
                    creditedLineId: line.id,
                    salesOrderLineId: line.salesOrderLineId,
                    salesOrderNo: line.salesOrderNo,
                    customerPo: line.customerPo,
                    partId: line.partId,
                    description: line.description,
                    quantity: request.quantity,
                    price: creditPrice,
                    priceUnitCode: line.priceUnitCode,
                    taxCode: line.taxCode,
                    taxRatePct: line.taxRatePct,
                    costPrice: line.costPrice,
                    isCharge: line.isCharge,
                    plussagePct: 0,
                    discountPct: 0,
                    priceCredit: true,
                    ...values,
                    billsAhead: false,
                  });
                  continue;
                }
                const values = yield* quantityCredit(line, request.quantity);
                creditLines.push({
                  creditedLineId: line.id,
                  salesOrderLineId: line.salesOrderLineId,
                  salesOrderNo: line.salesOrderNo,
                  customerPo: line.customerPo,
                  partId: line.partId,
                  description: line.description,
                  quantity: request.quantity,
                  price: line.price,
                  priceUnitCode: line.priceUnitCode,
                  taxCode: line.taxCode,
                  taxRatePct: line.taxRatePct,
                  costPrice: line.costPrice,
                  isCharge: line.isCharge,
                  plussagePct: line.plussagePct,
                  discountPct: line.discountPct,
                  priceCredit: false,
                  ...values,
                  billsAhead: line.billsAhead,
                });
              }

              // Crediting quantity billed ahead of despatch gives back what has not shipped
              // yet, so the despatch that ships it bills it; what has shipped stays shipped
              // (docs/departures.md, "Manual invoices from an open order").
              const released = new Map<number, number>();
              const aheadIds = [
                ...new Set(
                  creditLines.flatMap((l) =>
                    l.billsAhead && l.salesOrderLineId !== null ? [l.salesOrderLineId] : [],
                  ),
                ),
              ].sort((a, b) => a - b);
              if (aheadIds.length > 0) {
                yield* sql`
                  SELECT id FROM sales_order_lines WHERE id IN ${sql.in(aheadIds)}
                  ORDER BY id FOR UPDATE
                `.pipe(Effect.orDie);
                const left = yield* sql`
                  SELECT l.id, greatest(${sql.literal(BILLED_AHEAD_LEFT("l.id"))}, 0)::float8 AS left
                  FROM sales_order_lines l WHERE l.id IN ${sql.in(aheadIds)}
                `.pipe(Effect.flatMap(decodeAheadLeft), Effect.orDie);
                for (const row of left) released.set(row.id, cents(row.left));
              }
              // Quantity credited of goods that went out: did they come back?
              const goods = creditLines.filter(
                (l) => !l.priceCredit && !l.isCharge && !l.billsAhead,
              );
              const parts = goods.filter((l) => l.partId !== null);
              if (!onReturn && parts.length > 0 && input.goodsBack === undefined) {
                return yield* new ValidationFailed({
                  message:
                    "Say what became of the goods: not returned, back in stock, or returned and scrapped",
                });
              }
              if (cameBack) {
                const shippedLater = creditLines.find((l) => l.billsAhead && !l.priceCredit);
                if (shippedLater) {
                  return yield* new ValidationFailed({
                    message: `"${shippedLater.description}" was billed ahead of its shipment, so no goods went with this invoice: record goods that come back as a return on their BOL`,
                  });
                }
                if (goods.length === 0 || (restock && parts.length === 0)) {
                  return yield* new ValidationFailed({
                    message: restock
                      ? "No item is credited by quantity, so nothing goes back in stock"
                      : "No goods are credited by quantity, so none came back",
                  });
                }
              }
              const costs = yield* goodsOnCredit(
                sql,
                invoice.invoiceNo,
                cameBack
                  ? parts.map((l) => ({
                      invoiceLineId: l.creditedLineId!,
                      lineNo: byId.get(l.creditedLineId!)!.lineNo,
                      quantity: l.quantity,
                    }))
                  : [],
              );
              const releaseFor = (line: (typeof creditLines)[number]) => {
                if (!line.billsAhead || line.salesOrderLineId === null) return 0;
                const room = released.get(line.salesOrderLineId) ?? 0;
                const take = Math.min(cents(line.quantity), room);
                released.set(line.salesOrderLineId, room - take);
                return take / 100;
              };

              const creditNoteNo = yield* sequences.next("credit_note");
              const creditId = yield* store.insertHeader({
                invoiceNo: creditNoteNo,
                type: "credit_note",
                customerCode: invoice.customerCode,
                deliveryAddressId: invoice.deliveryAddressId,
                despatchNo: null,
                salesOrderNo: invoice.salesOrderNo,
                creditedInvoiceId: invoice.id,
                invoiceDate: creditDate,
                customerPo: input.customerPo?.trim() ?? invoice.customerPo,
                narrative: input.narrative,
                currencyCode: invoice.currencyCode,
                exchangeRate: invoice.exchangeRate,
                goodsBack: goods.length > 0 ? (input.goodsBack ?? null) : null,
                creditRef: input.creditRef?.trim() ?? "",
              });
              for (const [index, line] of creditLines.entries()) {
                const { billsAhead: _, ...credit } = line;
                const lineId = yield* store.insertLine({
                  ...credit,
                  invoiceId: creditId,
                  lineNo: index + 1,
                  prebillReleasedQty: releaseFor(line),
                });
                // Restocked: the quantity credited comes back on a new pallet, at what it cost
                // when it left, as on a return. Price credits and charges return nothing.
                if (!restock || line.priceCredit || line.isCharge || line.partId === null) {
                  continue;
                }
                const palletId = yield* ledger.receive({
                  type: "adjustment",
                  partId: line.partId,
                  quantity: line.quantity,
                  unitCost: palletCost(costs.get(line.creditedLineId!) ?? line.costPrice),
                  locationCode: input.returnLocationCode ?? "WHSE",
                  reference: `Credit note ${creditNoteNo}`,
                  reasonText: "Goods returned",
                });
                yield* recordPallet(lineId, palletId, line.quantity);
              }
              yield* store.refreshTotals(creditId);
              return creditNoteNo;
            }),
          );
          return yield* store.get(creditNoteNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * A credit note on account: typed lines for a customer, in the customer's currency,
       * against no invoice in RL One, so nothing limits it (docs/departures.md, "Credit notes on
       * account"). It is issued, posted, exported and voided as any other credit note is.
       */
      const createCreditOnAccount = Effect.fn("InvoiceService.createCreditOnAccount")(
        function* (input: CreateCreditOnAccountPayload) {
          const [customer] = yield* sql`
            SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode",
                   credit_status AS "creditStatus"
            FROM customers WHERE code = ${input.customerCode}
          `.pipe(Effect.flatMap(decodeCustomers), Effect.orDie);
          if (!customer) {
            return yield* new NotFound({ entity: "Customer", key: input.customerCode });
          }
          yield* references.checkAll(
            input.lines.flatMap(
              (line, index): ReadonlyArray<ReferenceCheck> => [
                [`lines[${index}].priceUnitCode`, "unit", line.priceUnitCode],
                [`lines[${index}].taxCode`, "tax_code", line.taxCode],
                [`lines[${index}].incomeAccount`, "income_account", line.incomeAccount],
              ],
            ),
          );
          // An invoice RL One has is credited from the invoice, where what is left is checked.
          const oldInvoiceNo = input.oldInvoiceNo?.trim() ?? "";
          const [known] = yield* sql`
            SELECT invoice_no AS "invoiceNo" FROM invoices
            WHERE invoice_no::text = ${oldInvoiceNo} AND customer_code = ${customer.code}
              AND type <> 'credit_note' AND status IN ('issued', 'posted')
          `.pipe(Effect.flatMap(decodeInvoiceNos), Effect.orDie);
          if (known) {
            return yield* new ValidationFailed({
              message: `Invoice ${known.invoiceNo} is in RL One: raise the credit note from that invoice, so it is checked against what is left to credit`,
            });
          }
          yield* requireOpenDay(sql, input.creditDate, "The credit", {
            entity: "Invoice",
            key: customer.code,
          });
          const currency = yield* accountCurrency(sql, customer.currencyCode);
          const lines = yield* Effect.forEach(input.lines, (line, index) =>
            Effect.gen(function* () {
              const priced = yield* typedLinePrice(sql, {
                price: line.price,
                priceUnitCode: line.priceUnitCode ?? "EAC",
                partId: null,
                partNo: null,
                where: `Line ${index + 1}`,
              });
              const taxCode = line.taxCode ?? customer.taxCode;
              return {
                description: line.description,
                quantity: line.quantity,
                price: priced.price,
                priceUnitCode: priced.priceUnitCode,
                taxCode,
                taxRatePct: yield* store.taxRate(taxCode),
                costPrice: 0,
                isCharge: false,
                ...(line.incomeAccount === undefined ? {} : { incomeAccount: line.incomeAccount }),
              };
            }),
          );
          const creditNoteNo = yield* sql.withTransaction(
            Effect.gen(function* () {
              const creditNoteNo = yield* sequences.next("credit_note");
              const creditId = yield* store.insertHeader({
                invoiceNo: creditNoteNo,
                type: "credit_note",
                customerCode: customer.code,
                deliveryAddressId: null,
                despatchNo: null,
                salesOrderNo: null,
                creditedInvoiceId: null,
                invoiceDate: input.creditDate ?? null,
                customerPo: input.customerPo?.trim() ?? "",
                narrative: input.narrative,
                currencyCode: currency.code,
                exchangeRate: currency.rate,
                creditRef: input.creditRef?.trim() ?? "",
                onAccount: true,
                oldInvoiceNo,
              });
              for (const [index, line] of lines.entries()) {
                yield* store.insertLine({ ...line, invoiceId: creditId, lineNo: index + 1 });
              }
              // A quantity or price too small to come to a cent credits nothing.
              const [empty] = yield* sql`
                SELECT line_no AS "lineNo" FROM invoice_lines
                WHERE invoice_id = ${creditId} AND goods_value = 0 ORDER BY line_no LIMIT 1
              `.pipe(Effect.flatMap(decodeLineNos), Effect.orDie);
              if (empty) {
                return yield* new ValidationFailed({
                  message: `Line ${empty.lineNo} comes to 0.00: check its quantity and price`,
                });
              }
              yield* store.refreshTotals(creditId);
              return creditNoteNo;
            }),
          );
          return yield* store.get(creditNoteNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /** All-or-nothing status move: every invoice must exist and be in `from`. */
      const advance = <R>(
        invoiceNos: ReadonlyArray<number>,
        from: InvoiceStatus,
        apply: (locked: ReadonlyArray<LockedInvoice>) => Effect.Effect<void, InvalidState, R>,
      ) =>
        Effect.gen(function* () {
          const unique = [...new Set(invoiceNos)];
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const locked = yield* store.lockMany(unique);
              const found = new Map(locked.map((row) => [row.invoiceNo, row]));
              for (const invoiceNo of unique) {
                const row = found.get(invoiceNo);
                if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
                if (row.status !== from) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key: String(invoiceNo),
                    message: `Invoice ${invoiceNo} is ${statusLabel[row.status]}, not ${statusLabel[from]}`,
                  });
                }
              }
              yield* apply(locked);
            }),
          );
          return yield* store.summaries(unique);
        }).pipe(Effect.catchTag("SqlError", Effect.die));

      /**
       * Issue: `invoiceDate` given, every invoice takes it; omitted, each keeps its own, unless
       * that is in a closed accounting period, whose figures it would change: then it is dated
       * today (or the first open day, when later), as the Issue box says first. Lines
       * with no tax code take the customer's first, and none issue while it has none. Nor
       * while one is on a price hold, or misses a PO its customer requires, unless
       * `withoutPoReason` says why it goes without, or waits for the signed BOL its customer
       * wants with it.
       */
      const issue = (
        invoiceNos: ReadonlyArray<number>,
        invoiceDate?: string,
        withoutPoReason?: string,
      ) =>
        advance(invoiceNos, "pending", (locked) =>
          Effect.gen(function* () {
            const checks = yield* store.summaries(locked.map((row) => row.invoiceNo));
            const refuse = (invoiceNo: number, message: string) =>
              new InvalidState({ entity: "Invoice", key: String(invoiceNo), message });
            for (const { invoiceNo, priceHold, heldOrderNos } of checks) {
              if (priceHold !== null) {
                return yield* refuse(
                  invoiceNo,
                  `Invoice ${invoiceNo} is on hold for a price dispute: clear the hold first`,
                );
              }
              if (heldOrderNos.length > 0) {
                return yield* refuse(
                  invoiceNo,
                  `Invoice ${invoiceNo} bills order ${heldOrderNos.join(", ")}, on hold for a price dispute: clear the order's hold first`,
                );
              }
            }
            const waiting = checks.find((check) => check.signedBol === "required");
            if (waiting !== undefined) {
              return yield* refuse(
                waiting.invoiceNo,
                `Invoice ${waiting.invoiceNo} waits for the signed BOL: customer ${waiting.customerCode} needs it with the invoice. Upload the proof of delivery on BOL ${waiting.despatchNo} first`,
              );
            }
            const withoutPo = checks.filter((check) => check.poMissing);
            const [first] = withoutPo;
            if (first && withoutPoReason === undefined) {
              return yield* refuse(
                first.invoiceNo,
                `Invoice ${first.invoiceNo} has no customer PO, and ${first.customerName} asks for one on every order: add it, or give a reason to issue it without`,
              );
            }
            if (first && withoutPoReason !== undefined) {
              yield* sql`
                UPDATE invoices
                SET po_waived_reason = ${withoutPoReason}, po_waived_at = now(),
                    po_waived_by = ${yield* actorId}
                WHERE ${sql.in(
                  "invoice_no",
                  withoutPo.map((check) => check.invoiceNo),
                )}
              `.pipe(Effect.orDie);
            }
            for (const invoice of locked) yield* store.fillMissingTax(invoice);
            const start = yield* openPeriodStart(sql);
            if (start !== null && invoiceDate !== undefined && invoiceDate < start) {
              return yield* refuse(
                locked[0]!.invoiceNo,
                `The invoice date ${dateText(invoiceDate)} is in a closed accounting period: use ${dateText(start)} or later`,
              );
            }
            const openDay = start === null ? null : laterDate(businessDate(), start);
            yield* sql`
              UPDATE invoices
              SET status = 'issued', issued_at = now(),
                  invoice_date = CASE
                    WHEN ${invoiceDate ?? null}::date IS NOT NULL THEN ${invoiceDate ?? null}::date
                    WHEN invoice_date < ${start}::date THEN ${openDay}::date
                    ELSE invoice_date END
              WHERE id IN ${sql.in(locked.map((row) => row.id))}
            `.pipe(Effect.asVoid, Effect.orDie);
            const [early] = yield* creditDatedEarly(
              sql,
              locked.map((row) => row.id),
            );
            if (early) {
              return yield* refuse(
                early.creditNo,
                creditTooEarly(early.creditDate, early.invoiceNo, early.invoiceDate),
              );
            }
            yield* assignPeriods(
              sql,
              locked.map((row) => row.id),
            );
          }),
        ).pipe(Effect.withSpan("InvoiceService.issue"));

      /**
       * `currentPeriodOnly`: every invoice must have been issued in the current accounting
       * period (OrderlineBOX 'Only Update Where Period Matches').
       */
      const markPosted = (
        invoiceNos: ReadonlyArray<number>,
        postingRef: string,
        currentPeriodOnly = false,
      ) =>
        advance(invoiceNos, "issued", (locked) =>
          Effect.gen(function* () {
            const ids = locked.map((row) => row.id);
            if (currentPeriodOnly) {
              const [current] = yield* sql`
                SELECT year_no AS "yearNo", period_no AS "periodNo"
                FROM accounting_current_period
              `.pipe(Effect.flatMap(decodePeriods), Effect.orDie);
              if (!current) {
                return yield* new InvalidState({
                  entity: "AccountingPeriod",
                  key: "current",
                  message:
                    "There is no accounting calendar, so no current period to match: set one up or post without matching the period",
                });
              }
              const [other] = yield* sql`
                SELECT invoice_no AS "invoiceNo", period_year_no AS "yearNo",
                       period_no AS "periodNo"
                FROM invoices
                WHERE id IN ${sql.in(ids)}
                  AND (period_year_no IS DISTINCT FROM ${current.yearNo}
                       OR period_no IS DISTINCT FROM ${current.periodNo})
                ORDER BY invoice_no LIMIT 1
              `.pipe(Effect.flatMap(decodeInvoicePeriods), Effect.orDie);
              if (other) {
                const where =
                  other.yearNo === null || other.periodNo === null
                    ? "has no accounting period"
                    : `is in period ${periodLabel(other.yearNo, other.periodNo)}`;
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(other.invoiceNo),
                  message: `Invoice ${other.invoiceNo} ${where}, not the current period ${periodLabel(current.yearNo, current.periodNo)}`,
                });
              }
            }
            yield* sql`
              UPDATE invoices
              SET status = 'posted', posted_at = now(), exported_at = now(),
                  posting_ref = ${postingRef}
              WHERE id IN ${sql.in(ids)}
            `.pipe(Effect.asVoid, Effect.orDie);
            yield* recordAccountingExport(
              sql,
              { kind: "invoices", reason: "posted", reference: postingRef },
              ids,
            );
          }),
        ).pipe(Effect.withSpan("InvoiceService.markPosted"));

      const undoPosted = (invoiceNos: ReadonlyArray<number>, reason: string) =>
        advance(invoiceNos, "posted", (locked) =>
          Effect.gen(function* () {
            const ids = locked.map((row) => row.id);
            const by = yield* actorId;
            yield* sql`
              UPDATE invoices SET status = 'issued', posted_at = NULL, posting_ref = ''
              WHERE id IN ${sql.in(ids)}
            `.pipe(Effect.asVoid, Effect.orDie);
            yield* sql`
              INSERT INTO invoice_amendments (invoice_id, field, old_value, new_value, reason,
                                              amended_by)
              SELECT id, 'status', 'posted', 'issued', ${reason}, ${by}
              FROM invoices WHERE id IN ${sql.in(ids)} ORDER BY id
            `.pipe(Effect.asVoid, Effect.orDie);
          }),
        ).pipe(Effect.withSpan("InvoiceService.undoPosted"));

      const markExported = Effect.fn("InvoiceService.markExported")(
        function* (invoiceNos: ReadonlyArray<number>, corrected: boolean) {
          const unique = [...new Set(invoiceNos)];
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const locked = yield* store.lockMany(unique);
              const found = new Map(locked.map((row) => [row.invoiceNo, row]));
              for (const invoiceNo of unique) {
                const row = found.get(invoiceNo);
                if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
                if (row.status === "pending") {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key: String(invoiceNo),
                    message: `Invoice ${invoiceNo} is not issued yet, so accounting doesn't get it`,
                  });
                }
              }
              // A void one accounting never had stays that way. Another file keeps the time of
              // the first, so what changed since is still to be corrected in QuickBooks.
              yield* sql`
                UPDATE invoices SET exported_at = now()
                WHERE id IN ${sql.in(locked.map((row) => row.id))}
                  AND ${corrected ? sql`(status <> 'void' OR exported_at IS NOT NULL)` : sql`(status <> 'void' AND exported_at IS NULL)`}
              `.pipe(Effect.asVoid, Effect.orDie);
              if (!corrected) {
                yield* recordAccountingExport(
                  sql,
                  { kind: "invoices", reason: "file" },
                  locked.map((row) => row.id),
                );
              }
            }),
          );
          return yield* store.summaries(unique);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * What voiding `invoice` undoes on its orders. A manual invoice's billed-ahead quantity
       * stops counting, and its one-off charges are billed by the next despatch again; a credit
       * note's given-back quantity counts as billed ahead again. Either is refused when a
       * despatch has since shipped against that quantity: the goods would then be unbilled, or
       * billed twice.
       */
      const releaseOnVoid = Effect.fn("InvoiceService.releaseOnVoid")(function* (
        invoice: LockedInvoice,
      ) {
        const credit = invoice.type === "credit_note";
        const rows = yield* sql`
          SELECT l.sales_order_line_id AS "salesOrderLineId", sol.order_no AS "orderNo",
                 sol.line_no AS "lineNo",
                 ${credit ? sql`l.prebill_released_qty` : sql`l.quantity`}::float8 AS quantity
          FROM invoice_lines l JOIN sales_order_lines sol ON sol.id = l.sales_order_line_id
          WHERE l.invoice_id = ${invoice.id}
            AND ${credit ? sql`l.prebill_released_qty > 0` : sql`l.bills_ahead`}
        `.pipe(Effect.flatMap(decodeAheadLines), Effect.orDie);
        if (rows.length > 0) {
          const ids = [...new Set(rows.map((r) => r.salesOrderLineId))].sort((a, b) => a - b);
          yield* sql`
            SELECT id FROM sales_order_lines WHERE id IN ${sql.in(ids)} ORDER BY id FOR UPDATE
          `.pipe(Effect.orDie);
          const left = yield* sql`
            SELECT l.id, ${sql.literal(BILLED_AHEAD_LEFT("l.id"))}::float8 AS left
            FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)}
          `.pipe(Effect.flatMap(decodeAheadLeft), Effect.orDie);
          const room = new Map(left.map((r) => [r.id, cents(r.left)]));
          for (const row of rows) {
            const after = (room.get(row.salesOrderLineId) ?? 0) - cents(row.quantity);
            room.set(row.salesOrderLineId, after);
            if (after < 0) {
              return yield* new InvalidState({
                entity: "Invoice",
                key: String(invoice.invoiceNo),
                message: credit
                  ? `Order line ${row.orderNo}/${row.lineNo} has shipped and been invoiced since this credit gave its quantity back, so voiding it would bill those goods twice`
                  : `Order line ${row.orderNo}/${row.lineNo} has shipped goods this invoice billed ahead, so voiding it would leave them unbilled: cancel that shipment first, or issue this invoice and credit what did not ship`,
              });
            }
          }
        }
        if (!credit) {
          yield* sql`
            UPDATE sales_order_charges SET invoiced = false
            WHERE NOT recurring AND id IN (
              SELECT sales_order_charge_id FROM invoice_lines
              WHERE invoice_id = ${invoice.id} AND sales_order_charge_id IS NOT NULL)
          `.pipe(Effect.orDie);
        }
      });

      const voidInvoice = Effect.fn("InvoiceService.voidInvoice")(
        function* (invoiceNo: number, reason: string) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(invoiceNo);
              if (invoice.type === "invoice") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: "A shipment invoice is voided by cancelling its shipment",
                });
              }
              // A credit note can still be voided once issued, until accounting has posted it:
              // the same window an issued invoice is amended in (docs/finance.md).
              const credit = invoice.type === "credit_note";
              if (invoice.status !== "pending" && !(credit && invoice.status === "issued")) {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: credit
                    ? invoice.status === "posted"
                      ? `Credit note ${invoiceNo} is posted to accounting: bill the amount back on a manual invoice`
                      : `Credit note ${invoiceNo} is already void`
                    : `Only a pending invoice can be voided; this one is ${statusLabel[invoice.status]}`,
                });
              }
              if (invoice.status === "issued") {
                const day = yield* closedDay(sql, invoice.id);
                if (day !== null) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key: String(invoiceNo),
                    message: closedMessage(
                      `Credit note ${invoiceNo}`,
                      day,
                      "bill the amount back on a manual invoice instead of voiding it",
                    ),
                  });
                }
              }
              const [taken] = credit ? [] : yield* depositUses(invoice.id);
              if (taken) {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: `Invoice ${taken.invoiceNo} takes this deposit off, so voiding it would bill that invoice short: cancel or void that one first, or issue the deposit and credit what is left of it`,
                });
              }
              yield* releaseOnVoid(invoice);
              const rebilled = credit ? yield* lotBilledAgain(sql, invoice.id) : undefined;
              if (rebilled) {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message: `Order line ${rebilled.orderNo}/${rebilled.lineNo} has a lot price, billed again on invoice ${rebilled.invoiceNo} since this credit, so voiding it would bill the lot twice`,
                });
              }
              // Stock the invoice moved goes back: a manual invoice's issued stock returns to
              // its pallets; a credit note's returned goods come off theirs again.
              const moved = yield* linePallets(invoice.id);
              const note = { reference: `Void ${invoice.invoiceNo}`, reasonText: reason };
              for (const row of moved) {
                if (invoice.type === "credit_note") {
                  yield* ledger
                    .take({
                      type: "adjustment",
                      palletId: row.palletId,
                      quantity: row.quantity,
                      ...note,
                    })
                    .pipe(
                      Effect.catchTag("NotFound", Effect.die),
                      Effect.catchTag("InsufficientStock", () =>
                        Effect.fail(
                          new InvalidState({
                            entity: "Invoice",
                            key: String(invoiceNo),
                            message: `Line ${row.lineNo}: the ${row.quantity} ${row.partNo} returned to pallet ${row.palletId} is no longer all there`,
                          }),
                        ),
                      ),
                    );
                } else {
                  yield* ledger
                    .addToPallet({
                      type: "adjustment",
                      palletId: row.palletId,
                      quantity: row.quantity,
                      ...note,
                    })
                    .pipe(Effect.catchTag("NotFound", Effect.die));
                }
              }
              yield* sql`
                UPDATE invoices
                SET status = 'void', voided_at = now(), voided_by = ${yield* actorId},
                    void_reason = ${reason},
                    narrative = concat_ws(E'\n', nullif(narrative, ''), ${`Void: ${reason}`}::text)
                WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
              // The customer has an issued one, so who voided it, when and why is kept with
              // its amendments.
              if (invoice.status === "issued") {
                yield* sql`
                  INSERT INTO invoice_amendments (invoice_id, field, old_value, new_value, reason,
                                                  amended_by)
                  VALUES (${invoice.id}, 'status', 'issued', 'void', ${reason}, ${yield* actorId})
                `.pipe(Effect.orDie);
              }
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /** Goods bill whatever the hold: it only stops the invoice going out (`issue`). */
      const setPriceHold = Effect.fn("InvoiceService.setPriceHold")(
        function* (invoiceNo: number, reason: string | null) {
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(invoiceNo);
              if (
                reason !== null &&
                (invoice.status !== "pending" || invoice.type === "credit_note")
              ) {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoiceNo),
                  message:
                    invoice.type === "credit_note"
                      ? "A credit note is not held: it settles a dispute"
                      : `Invoice ${invoiceNo} is ${statusLabel[invoice.status]}: only one not issued yet can be held`,
                });
              }
              yield* sql`
                UPDATE invoices
                SET price_hold_reason = ${reason ?? ""},
                    price_hold_at = ${reason === null ? null : sql`now()`},
                    price_hold_by = ${reason === null ? null : yield* actorId}
                WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
            }),
          );
          return yield* store.get(invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      /**
       * Adds `input.addLines` to a pending invoice, after its last line. Each bills its quantity
       * times its price, as a shipment's own charges do, so Edit and Amend work the same on it.
       */
      const addPendingLines = Effect.fn("InvoiceService.addPendingLines")(function* (
        invoice: LockedInvoice,
        added: ReadonlyArray<PendingInvoiceNewLine>,
      ) {
        const [account] = yield* sql`
          SELECT ship_to_tax_code(c.code, ${invoice.deliveryAddressId}) AS "taxCode"
          FROM customers c WHERE c.code = ${invoice.customerCode}
        `.pipe(Effect.flatMap(decodeTaxDefaults), Effect.orDie);
        const [last] = yield* sql`
          SELECT coalesce(max(line_no), 0)::int AS "lineNo" FROM invoice_lines
          WHERE invoice_id = ${invoice.id}
        `.pipe(Effect.flatMap(decodeLastLine), Effect.orDie);
        for (const [index, line] of added.entries()) {
          const charge = line.chargeType === undefined ? null : yield* chargeItem(index, line);
          const description = line.description?.trim() || charge?.description || "";
          if (description === "") {
            return yield* new ValidationFailed({
              message: `New line ${index + 1} needs a description or a charge item`,
            });
          }
          // A charge item's price is set up in Canadian dollars.
          const usual = charge?.attributes.price;
          const price =
            newPrice(line.price) ??
            (usual === undefined
              ? null
              : amountIn(usual, { code: invoice.currencyCode, rate: invoice.exchangeRate }));
          if (price === null) {
            return yield* new ValidationFailed({ message: `New line ${index + 1} needs a price` });
          }
          const taxCode = line.taxCode ?? charge?.attributes.taxCode ?? account?.taxCode ?? null;
          const incomeAccount = line.incomeAccount ?? charge?.attributes.incomeAccount;
          yield* references.checkAll([
            [`addLines[${index}].taxCode`, "tax_code", line.taxCode ?? charge?.attributes.taxCode],
            [`addLines[${index}].incomeAccount`, "income_account", incomeAccount],
          ]);
          yield* store.insertLine({
            invoiceId: invoice.id,
            lineNo: last!.lineNo + index + 1,
            customerPo: line.customerPo?.trim() ?? "",
            description,
            quantity: line.quantity,
            price,
            priceUnitCode: "EAC",
            taxCode,
            taxRatePct: yield* store.taxRate(taxCode),
            costPrice: 0,
            isCharge: true,
            addedByHand: true,
            ...(incomeAccount !== undefined ? { incomeAccount } : {}),
            ...(line.chargeType !== undefined ? { chargeType: line.chargeType } : {}),
          });
        }
      });

      /** The active charge item a new line names. */
      const chargeItem = Effect.fn("InvoiceService.chargeItem")(function* (
        index: number,
        line: PendingInvoiceNewLine,
      ) {
        const [charge] = yield* sql`
          SELECT description, attributes FROM reference_codes
          WHERE kind = 'charge_type' AND code = ${line.chargeType ?? null} AND active
        `.pipe(Effect.flatMap(decodeChargeItems), Effect.orDie);
        if (!charge) {
          return yield* new UnknownReference({
            field: `addLines[${index}].chargeType`,
            value: line.chargeType ?? "",
          });
        }
        return charge;
      });

      /**
       * Correct a pending invoice or manual invoice before it is issued: header PO and notes,
       * each line's price, tax code, PO and gap above it, a charge's quantity (how many
       * pallets), and with a reason a quantity of goods that did not all arrive or came back. That changes
       * what is billed only: the BOL, the order and stock keep theirs. A changed price or quantity works the goods out
       * again as when the line was raised (price unit, plussage and discount; a charge is its
       * quantity times its price), and a changed price or tax code the tax, then the totals.
       * A return whose goods come off this way needs no credit any more (`settleReturnsTakenOff`).
       * A forgotten charge is added, and one added that way taken off again. A credit note is
       * voided and raised again instead: its values are capped by what is left to credit.
       */
      const updatePending = Effect.fn("InvoiceService.updatePending")(
        function* (input: UpdatePendingInvoicePayload) {
          yield* refuseHuge(input.addLines ?? [], "New line");
          const changes = input.lines ?? [];
          for (const [index, change] of changes.entries()) {
            yield* references.checkAll([
              [`lines[${index}].taxCode`, "tax_code", change.taxCode],
              [`lines[${index}].incomeAccount`, "income_account", change.incomeAccount],
            ]);
          }
          yield* sql.withTransaction(
            Effect.gen(function* () {
              const invoice = yield* store.lock(input.invoiceNo);
              if (invoice.type === "credit_note") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: "A credit note cannot be changed: void it and raise another",
                });
              }
              if (invoice.status !== "pending") {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message:
                    invoice.status === "issued"
                      ? `Invoice ${invoice.invoiceNo} has been issued since: amend it instead, with a reason`
                      : `Invoice ${invoice.invoiceNo} is ${statusLabel[invoice.status]}: correct it with a credit note`,
                });
              }
              const lines = yield* sql`
                SELECT id, line_no AS "lineNo", is_charge AS "isCharge", tax_code AS "taxCode",
                       despatch_line_id IS NOT NULL AND NOT is_charge AS shipped,
                       quantity::float8 AS quantity,
                       ${sql.literal(RAISED_QUANTITY("invoice_lines"))}::float8 AS "raisedFor",
                       added_by_hand AS "addedByHand",
                       deposit_invoice_id IS NOT NULL AS "takesDeposit"
                FROM invoice_lines WHERE invoice_id = ${invoice.id}
              `.pipe(Effect.flatMap(decodeEditableLines), Effect.orDie);
              const byId = new Map(lines.map((line) => [line.id, line]));
              const [taken] = yield* depositUses(invoice.id);
              const seen = new Set<number>();
              let goodsRecounted = false;
              for (const change of changes) {
                const line = byId.get(change.invoiceLineId);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${change.invoiceLineId} is not on invoice ${invoice.invoiceNo}`,
                  });
                }
                if (seen.has(line.id)) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${line.lineNo} is listed more than once`,
                  });
                }
                seen.add(line.id);
                if (line.takesDeposit) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo} takes off a deposit: it is worked out from the other lines`,
                  });
                }
                if (
                  taken &&
                  (change.quantity ?? change.price ?? change.taxCode ?? undefined) !== undefined
                ) {
                  return yield* new InvalidState({
                    entity: "Invoice",
                    key: String(invoice.invoiceNo),
                    message: `Invoice ${taken.invoiceNo} takes this deposit off, so its amount and tax stay as they are`,
                  });
                }
                const quantity =
                  change.quantity === undefined
                    ? undefined
                    : Math.round(change.quantity * 100) / 100;
                if (quantity !== undefined && !line.isCharge && quantity !== line.quantity) {
                  if (!line.shipped) {
                    return yield* new ValidationFailed({
                      message: `Line ${line.lineNo} is on no BOL, so its quantity stays: void the invoice and raise another`,
                    });
                  }
                  if (quantity > line.raisedFor) {
                    return yield* new ValidationFailed({
                      message: `Line ${line.lineNo} was shipped as ${line.raisedFor}: it can bill fewer, not more`,
                    });
                  }
                  if (input.quantityReason === undefined) {
                    return yield* new ValidationFailed({
                      message: `Say why line ${line.lineNo} bills ${quantity} and not ${line.quantity}`,
                    });
                  }
                  yield* sql`
                    INSERT INTO invoice_amendments (invoice_id, invoice_line_id, field, old_value,
                                                    new_value, reason, amended_by)
                    VALUES (${invoice.id}, ${line.id}, 'quantity', ${String(line.quantity)},
                            ${String(quantity)}, ${input.quantityReason}, ${yield* actorId})
                  `.pipe(Effect.orDie);
                  goodsRecounted = true;
                }
                const newCode = change.taxCode !== undefined && change.taxCode !== line.taxCode;
                const rate = newCode ? yield* store.requireTaxRate(change.taxCode!) : null;
                // Goods are worked out again only when the price (or a charge's quantity) changed,
                // and tax only when the goods or the tax code did: a PO or a gap alone leaves the line's values
                // as raised (an imported line's goods may not come from its price and unit).
                yield* sql`
                  UPDATE invoice_lines l
                  SET quantity = v.quantity, price = v.price, tax_code = v.tax_code, tax_rate_pct = v.rate,
                      customer_po = v.customer_po, space_before = v.space_before,
                      income_account = v.income_account,
                      goods_value = v.goods,
                      tax_value = CASE WHEN v.repriced OR ${newCode}
                                       THEN round(v.goods * v.rate / 100, 2)
                                       ELSE l.tax_value END
                  FROM (
                    SELECT x.id, x.quantity, x.price, x.tax_code, x.rate, x.customer_po, x.space_before,
                           x.income_account, x.repriced,
                           CASE WHEN NOT x.repriced THEN x.goods_value
                                WHEN x.is_charge THEN round(x.quantity * x.price, 2)
                                -- None of a lot is nothing; priced_value gives a lot's price
                                -- whatever the quantity.
                                WHEN x.quantity = 0 THEN 0
                                ELSE round(priced_value(x.quantity, x.price, x.price_unit_code)
                                           * (1 + x.plussage_pct / 100)
                                           * (1 - x.discount_pct / 100), 2)
                           END AS goods
                    FROM (
                      SELECT id, coalesce(${change.quantity ?? null}::numeric(14, 2), quantity)
                               AS quantity,
                             price_unit_code, is_charge, plussage_pct,
                             discount_pct, goods_value,
                             coalesce(round(${newPrice(change.price)}::numeric, 4), price) AS price,
                             coalesce(round(${newPrice(change.price)}::numeric, 4), price)
                               IS DISTINCT FROM price
                               OR coalesce(${change.quantity ?? null}::numeric(14, 2), quantity)
                                  <> quantity AS repriced,
                             coalesce(${change.taxCode ?? null}::text, tax_code) AS tax_code,
                             coalesce(${rate}::numeric, tax_rate_pct) AS rate,
                             coalesce(${change.customerPo?.trim() ?? null}::text, customer_po)
                               AS customer_po,
                             coalesce(${change.spaceBefore ?? null}::boolean, space_before)
                               AS space_before,
                             coalesce(${change.incomeAccount ?? null}::text, income_account)
                               AS income_account
                      FROM invoice_lines WHERE id = ${line.id}
                    ) x
                  ) v
                  WHERE l.id = v.id
                `.pipe(Effect.orDie);
              }
              if (goodsRecounted) yield* settleReturnsTakenOff(sql, invoice, false);
              const removed = input.removeLineIds ?? [];
              for (const id of removed) {
                const line = byId.get(id);
                if (!line) {
                  return yield* new ValidationFailed({
                    message: `Invoice line ${id} is not on invoice ${invoice.invoiceNo}`,
                  });
                }
                if (!line.addedByHand) {
                  return yield* new ValidationFailed({
                    message: `Line ${line.lineNo} was raised with the invoice, so it stays: set its price to 0 to bill nothing for it`,
                  });
                }
              }
              if (removed.length > 0) {
                yield* sql`DELETE FROM invoice_lines WHERE id IN ${sql.in(removed)}`.pipe(
                  Effect.orDie,
                );
              }
              const newLines = input.addLines ?? [];
              // All of a deposit's invoice comes off the order's later ones: a charge would too.
              if (newLines.length > 0 && invoice.depositOrderNo !== null) {
                return yield* new InvalidState({
                  entity: "Invoice",
                  key: String(invoice.invoiceNo),
                  message: `Invoice ${invoice.invoiceNo} is a deposit, which comes off what order ${invoice.depositOrderNo} is billed later: put the charge on another invoice`,
                });
              }
              yield* addPendingLines(invoice, newLines);
              yield* sql`
                UPDATE invoices
                SET customer_po = coalesce(${input.customerPo?.trim() ?? null}::text, customer_po),
                    narrative = coalesce(${input.narrative?.trim() ?? null}::text, narrative)
                WHERE id = ${invoice.id}
              `.pipe(Effect.orDie);
              yield* store.applyDeposits(invoice.id);
            }),
          );
          return yield* store.get(input.invoiceNo).pipe(Effect.orDie);
        },
        Effect.catchTag("SqlError", Effect.die),
      );

      return InvoiceService.of({
        invoiceableOrders,
        updatePending,
        setPriceHold,
        lineDefaults,
        createManualInvoice,
        createCreditNote,
        createCreditOnAccount,
        issue,
        markPosted,
        undoPosted,
        markExported,
        voidInvoice,
      });
    }),
  );
}
