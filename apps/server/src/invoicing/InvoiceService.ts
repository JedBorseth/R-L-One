import type {
  CreateCreditNotePayload,
  CreateCreditOnAccountPayload,
  CreateManualInvoicePayload,
  InvoiceableOrdersPayload,
  InvoiceStatus,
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
  type InvalidState,
  InvoiceableOrder,
  isWholeEnough,
  laterDate,
  OverInvoiced,
  roundLinePrice,
  tooMuchForOneLine,
  UnknownReference,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import * as SqlClient from "effect/sql/SqlClient";
import { settleReturnsTakenOff } from "../despatch/returnsToCredit.ts";
import { shipToAddress } from "../despatch/shipping.ts";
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
import { jsonRows } from "../shared/JsonRows.ts";
import { IS_LOT_UNIT } from "../shared/LineValue.ts";
import { type ReferenceCheck, References } from "../shared/References.ts";
import { invalid, invalidState, notFound } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { holdNumbers, Sequences } from "../shared/Sequences.ts";
import { StockLedger } from "../shared/StockLedger.ts";
import { specCostEach } from "../shared/specCost.ts";
import { oneOr } from "../shared/sqlParts.ts";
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

const readDated = rowsOf({ invoiceDate: Schema.String, usual: Schema.String });
const readFreePallets = rowsOf({ id: Schema.Int, quantity: Schema.Number });
const readLinePallets = rowsOf({
  palletId: Schema.Int,
  quantity: Schema.Number,
  lineNo: Schema.Int,
  partNo: Schema.String,
});

const readCustomers = rowsOf({
  code: Schema.String,
  taxCode: Schema.NullOr(Schema.String),
  currencyCode: Schema.String,
  creditStatus: Schema.String,
});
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
const readPartRows = rowsAs(PartRow);
const readOrders = rowsOf({
  customerCode: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
});
/** A charge item (`charge_type` code); attributes it does not know are ignored. */
const readChargeItems = rowsOf({ description: Schema.String, attributes: ChargeTypeAttributes });
const readEditableLines = rowsOf({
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
});
const readLastLine = rowsOf({ lineNo: Schema.Int });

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
const readLinkedLines = rowsAs(LinkedOrderLine);
const readOrderCharges = rowsOf({
  id: Schema.Int,
  orderNo: Schema.Int,
  description: Schema.String,
  value: Schema.Number,
  recurring: Schema.Boolean,
  invoiced: Schema.Boolean,
});
/** An order line's room to bill, read once it is locked. */
const readRoom = rowsOf({
  id: Schema.Int,
  left: Schema.Number,
  aheadLeft: Schema.Number,
  lot: Schema.Boolean,
  lotBilled: Schema.Boolean,
});
/** A billed-ahead line of an invoice being voided, or a credit line that gave some back. */
const readAheadLines = rowsOf({
  salesOrderLineId: Schema.Int,
  orderNo: Schema.Int,
  lineNo: Schema.Int,
  quantity: Schema.Number,
});
const readInvoiceNos = rowsOf({ invoiceNo: Schema.Int });
const readLineNos = rowsOf({ lineNo: Schema.Int });
const readAheadLeft = rowsOf({ id: Schema.Int, left: Schema.Number });

const readInvoiceableOrders = rowsAs(InvoiceableOrder);
const readPeriods = rowsOf({ yearNo: Schema.Int, periodNo: Schema.Int });
const readInvoicePeriods = rowsOf({
  invoiceNo: Schema.Int,
  yearNo: Schema.NullOr(Schema.Int),
  periodNo: Schema.NullOr(Schema.Int),
});

/** A price typed on an invoice, to the 3 decimals prices are entered at; null when none was. */
const newPrice = (price: number | undefined) =>
  price === undefined ? null : roundLinePrice(price);

/** A line without a part, to `typedLinePrice`. */
const NO_PART = { partId: null, partNo: null };
const refuse = (invoiceNo: number, message: string) => invalidState("Invoice", invoiceNo, message);

/** One free pallet, and how much of it to take. */
interface PalletPick {
  readonly palletId: number;
  readonly quantity: number;
}
/** What a manual invoice that also ships takes out of stock for its line at `index`. */
interface StockToIssue {
  readonly index: number;
  readonly part: typeof PartRow.Type;
  readonly quantity: number;
  /** Omitted: the part's free pallets, oldest first. */
  readonly pallets: ReadonlyArray<PalletPick> | undefined;
}
type NewLine = Omit<InvoiceLineInput, "invoiceId" | "lineNo">;
/** A new line before its tax, and what the line sent says itself, are put with it. */
type Billed = Omit<NewLine, "taxCode" | "taxRatePct" | "deliveryRef" | "incomeAccount">;
/** A credit note's line, and whether it credits goods billed ahead (`releaseFor`). */
interface CreditLine extends NewLine {
  readonly creditedLineId: number;
  readonly salesOrderLineId: number | null;
  readonly partId: number | null;
  readonly priceCredit: boolean;
  readonly ofAhead: boolean;
}
/** Refuses a line whose quantity and price each pass, but together can't be meant. */
const refuseHuge = (
  lines: ReadonlyArray<{ readonly quantity: number; readonly price?: number | undefined }>,
  what: string,
) =>
  Effect.forEach(
    lines,
    ({ quantity, price = 0 }, index) => {
      const why = tooMuchForOneLine(quantity, price);
      return why === null ? Effect.void : invalid(`${what} ${index + 1}: ${why}`);
    },
    { discard: true },
  );

/**
 * Manual invoices, credit notes and the issue / post / void lifecycle. An invoice is
 * `pending` until accounting issues it (sends or prints it, however they do that), then
 * `posted` once it is in the ledger (docs/departures.md, "Invoices are issued,
 * not printed").
 */
export class InvoiceService extends Context.Service<InvoiceService>()(
  "rl-one/invoicing/InvoiceService",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const store = yield* InvoiceStore;
      const references = yield* References;
      const sequences = yield* Sequences;
      const pricing = yield* OrderPricing;
      const ledger = yield* StockLedger;

      const customerOf = (code: string) =>
        sql`
          SELECT code, tax_code AS "taxCode", currency_code AS "currencyCode",
                 credit_status AS "creditStatus"
          FROM customers WHERE code = ${code}
        `.pipe(readCustomers, oneOr(notFound("Customer", code)));

      const saved = (invoiceNo: number) => store.get(invoiceNo).pipe(Effect.orDie);
      const recordPallet = (invoiceLineId: number, palletId: number, quantity: number) =>
        sql`
          INSERT INTO invoice_line_pallets (invoice_line_id, pallet_id, quantity)
          VALUES (${invoiceLineId}, ${palletId}, ${quantity})
        `.pipe(Effect.asVoid, Effect.orDie);

      /** Issues a line's stock from the pallets named, else the free ones, and records them. */
      const issueStock = Effect.fn("InvoiceService.issueStock")(function* (
        invoiceNo: number,
        invoiceLineId: number,
        { index, part, quantity, pallets }: StockToIssue,
      ) {
        let picks = pallets;
        if (picks !== undefined) {
          const where = `Line ${index + 1}`;
          const named = picks.reduce((sum, p) => sum + cents(p.quantity), 0);
          if (named !== cents(quantity)) {
            return yield* invalid(
              `${where}: the pallets add up to ${named / 100}, not the ${quantity} invoiced`,
            );
          }
          for (const { palletId } of picks) {
            const pallet = yield* ledger
              .lockPallet(palletId)
              .pipe(
                Effect.catchTag("NotFound", () =>
                  Effect.fail(invalid(`Pallet ${palletId} does not exist`)),
                ),
              );
            if (pallet.partId !== part.id) {
              return yield* invalid(
                `${where}: pallet ${pallet.id} holds ${pallet.partNo}, not ${part.partNo}`,
              );
            }
            if (pallet.worksOrderNo !== null) {
              return yield* invalid(
                `${where}: pallet ${pallet.id} is allocated to job ${pallet.worksOrderNo}`,
              );
            }
          }
        } else {
          const free = yield* sql`
            SELECT id, quantity::float8 AS quantity FROM pallets
            WHERE part_id = ${part.id} AND works_order_no IS NULL AND quantity > 0
              AND NOT ${atCustomerLocation(sql, "pallets")}
            ORDER BY created_at, id
            FOR UPDATE
          `.pipe(readFreePallets);
          let left = cents(quantity);
          picks = free.flatMap((pallet) => {
            if (left <= 0) return [];
            const take = Math.min(left, cents(pallet.quantity));
            left -= take;
            return [{ palletId: pallet.id, quantity: take / 100 }];
          });
          if (left > 0) {
            return yield* new InsufficientStock({
              partNo: part.partNo,
              requested: quantity,
              available: free.reduce((sum, p) => sum + cents(p.quantity), 0) / 100,
            });
          }
        }
        for (const { palletId, quantity } of picks) {
          yield* ledger
            .take({
              type: "despatch_issue",
              palletId,
              quantity,
              reference: `Manual invoice ${invoiceNo}`,
            })
            .pipe(Effect.catchTag("NotFound", Effect.die));
          yield* recordPallet(invoiceLineId, palletId, quantity);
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
        `.pipe(readLinePallets);

      /** The invoices not void that take a deposit off. None for an invoice that is not one. */
      const depositUses = (invoiceId: number) =>
        sql`
          SELECT DISTINCT ui.invoice_no AS "invoiceNo"
          FROM invoice_lines ul JOIN invoices ui ON ui.id = ul.invoice_id
          WHERE ul.deposit_invoice_id = ${invoiceId} AND ui.status <> 'void'
          ORDER BY ui.invoice_no
        `.pipe(readInvoiceNos);

      /** An active charge item, for the line whose `field` names it. */
      const chargeItem = (field: string, code: string) =>
        sql`
          SELECT description, attributes FROM reference_codes
          WHERE kind = 'charge_type' AND code = ${code} AND active
        `.pipe(readChargeItems, oneOr(new UnknownReference({ field, value: code })));

      /** One-off and recurring charges of orders; `lock` holds them to bill. */
      const orderCharges = (ids: ReadonlyArray<number>, { lock }: { readonly lock: boolean }) =>
        ids.length === 0
          ? Effect.succeed([])
          : sql`
              SELECT id, order_no AS "orderNo", description, value::float8 AS value, recurring,
                     invoiced
              FROM sales_order_charges WHERE id IN ${sql.in(ids)}
              ${lock ? sql`ORDER BY id FOR UPDATE` : sql``}
            `.pipe(readOrderCharges);

      /**
       * Order lines are locked in id order, as a despatch does, and what each has left is read in
       * a statement of its own, which sees a despatch committed meanwhile.
       */
      const lockOrderLines = (ids: ReadonlyArray<number>) =>
        sql`
          SELECT id FROM sales_order_lines WHERE id IN ${sql.in(ids)} ORDER BY id FOR UPDATE
        `.pipe(Effect.orDie);

      /** The quantity order lines have billed ahead of despatch, in cents, the lines locked. */
      const lockAheadLeft = Effect.fn("InvoiceService.lockAheadLeft")(function* (
        ids: ReadonlyArray<number>,
      ) {
        if (ids.length === 0) return new Map<number, number>();
        yield* lockOrderLines(ids);
        const rows = yield* sql`
          SELECT l.id, ${sql.literal(BILLED_AHEAD_LEFT("l.id"))}::float8 AS left
          FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)}
        `.pipe(readAheadLeft);
        return new Map(rows.map((row) => [row.id, cents(row.left)]));
      });
      const findPart = Effect.fn("InvoiceService.findPart")(function* (
        partId: number,
        customerCode: string,
      ) {
        const part = yield* sql`
          SELECT p.id, p.part_no AS "partNo", p.kind, p.description,
                 p.customer_code AS "customerCode", p.spec_version_id AS "specVersionId",
                 p.sheet_cost::float8 AS "sheetCost",
                 coalesce(sv.price_unit_code, 'EAC') AS "priceUnitCode",
                 ${sql.literal(isHouseAccount("p.customer_code"))} AS house
          FROM parts p LEFT JOIN spec_versions sv ON sv.id = p.spec_version_id
          WHERE p.id = ${partId}
        `.pipe(readPartRows, oneOr(notFound("Part", partId)));
        // Board and other stocked parts belong to nobody; a finished part to its customer,
        // except a stock item (the house account's), which any customer may buy.
        if (part.customerCode !== null && part.customerCode !== customerCode && !part.house) {
          return yield* invalid(`Part ${part.partNo} belongs to another customer`);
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

      /** What a manual invoice line for a part starts from: description, price, unit, cost. */
      const lineDefaults = Effect.fn("InvoiceService.lineDefaults")(function* (
        input: ManualInvoiceLineDefaultsPayload,
      ) {
        const customer = yield* customerOf(input.customerCode);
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

      /** Those with something a manual invoice can still bill, newest first. Nothing blanked. */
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
        `.pipe(readInvoiceableOrders);
        return rows.filter((order) => order.lines.length > 0 || order.charges.length > 0);
      });

      /**
       * What a manual invoice bills, line by line, checked before anything is locked: the lines to
       * insert, and which of them bill an order line ahead of despatch or take goods from stock.
       */
      const manualLines = Effect.fn("InvoiceService.manualLines")(function* (
        input: CreateManualInvoicePayload,
        account: {
          readonly code: string;
          readonly taxCode: string | null;
          readonly currency: SaleCurrency;
        },
      ) {
        const invoiceOnly = input.invoiceOnly ?? true;
        const lineIds = input.lines.flatMap((l) => l.salesOrderLineId ?? []);
        const chargeIds = input.lines.flatMap((l) => l.salesOrderChargeId ?? []);
        if ((lineIds.length > 0 || chargeIds.length > 0) && input.salesOrderNo === undefined) {
          return yield* invalid("Give our order number to bill its lines or charges");
        }
        if (new Set(lineIds).size !== lineIds.length) {
          return yield* invalid("An order line is on the invoice more than once");
        }
        if (new Set(chargeIds).size !== chargeIds.length) {
          return yield* invalid("An order charge is on the invoice more than once");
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
              `.pipe(readLinkedLines);
        const charges = yield* orderCharges(chargeIds, { lock: false });

        const lines: Array<NewLine> = [];
        const ahead: Array<{
          readonly index: number;
          readonly line: typeof LinkedOrderLine.Type;
          readonly quantity: number;
        }> = [];
        const stock: Array<StockToIssue> = [];
        for (const [index, line] of input.lines.entries()) {
          const field = `lines[${index}]`;
          const where = `Line ${index + 1}`;
          yield* references.checkAll([
            [`${field}.priceUnitCode`, "unit", line.priceUnitCode],
            [`${field}.taxCode`, "tax_code", line.taxCode],
          ]);
          const { salesOrderLineId, salesOrderChargeId, chargeType, partId } = line;
          let description = line.description.trim();
          let price = newPrice(line.price) ?? undefined;
          let priceUnitCode = line.priceUnitCode ?? "EAC";
          let { taxCode = null, incomeAccount } = line;
          if (chargeType !== undefined) {
            if (salesOrderLineId !== undefined || salesOrderChargeId !== undefined) {
              return yield* invalid(`${where} bills a charge item or an order line, not both`);
            }
            if (partId !== undefined) {
              return yield* invalid(`${where} bills a part or a charge item, not both`);
            }
            // It fills what the line leaves out (QuickBooks' service items). Its price is set up
            // in Canadian dollars.
            const charge = yield* chargeItem(`${field}.chargeType`, chargeType);
            const { attributes } = charge;
            description ||= charge.description;
            price ??= attributes.price && amountIn(attributes.price, account.currency);
            // A charge's quantity is in its own unit (3 pallets at $45), so priced each it
            // comes to the same.
            const ownUnit = attributes.priceUnit ?? "EAC";
            if (line.priceUnitCode === undefined || line.priceUnitCode === ownUnit) {
              priceUnitCode = yield* chargeUnit(sql, ownUnit);
            }
            taxCode ??= attributes.taxCode ?? null;
            incomeAccount ??= attributes.incomeAccount;
            yield* references.checkAll([
              [`${field}.priceUnitCode`, "unit", priceUnitCode],
              [`${field}.taxCode`, "tax_code", taxCode],
            ]);
          }
          yield* references.check(`${field}.incomeAccount`, "income_account", incomeAccount);
          if (salesOrderLineId !== undefined && salesOrderChargeId !== undefined) {
            return yield* invalid(`${where} bills an order line or an order charge, not both`);
          }
          /** The line's own price, kept per a number of pieces; null when it has none. */
          const typed = (code: string, part: { readonly id: number; readonly partNo: string }) =>
            line.price === undefined
              ? Effect.succeed(null)
              : typedLinePrice(sql, {
                  price: line.price,
                  priceUnitCode: code,
                  partId: part.id,
                  partNo: part.partNo,
                  where,
                });

          let billed: Billed;
          if (salesOrderChargeId !== undefined) {
            const charge = charges.find((c) => c.id === salesOrderChargeId);
            if (!charge || charge.orderNo !== input.salesOrderNo) {
              return yield* invalid(
                `${where}: charge ${salesOrderChargeId} is not a charge of order ${input.salesOrderNo}`,
              );
            }
            if (charge.recurring) {
              return yield* invalid(
                `${where}: "${charge.description}" is charged on every shipment, so it is not billed ahead`,
              );
            }
            if (partId !== undefined || line.pallets !== undefined) {
              return yield* invalid(`${where} bills an order charge: it takes no part`);
            }
            if (cents(line.quantity) !== 100) {
              return yield* invalid(`${where} bills an order charge: its quantity is 1`);
            }
            billed = {
              description: description || charge.description,
              salesOrderChargeId,
              salesOrderNo: charge.orderNo,
              customerPo: input.customerPo ?? "",
              quantity: 1,
              price: price ?? charge.value,
              priceUnitCode: "EAC",
              costPrice: 0,
              isCharge: true,
            };
          } else if (salesOrderLineId !== undefined) {
            const orderLine = orderLines.find((l) => l.id === salesOrderLineId);
            if (!orderLine || orderLine.orderNo !== input.salesOrderNo) {
              return yield* invalid(
                `${where}: order line ${salesOrderLineId} is not on order ${input.salesOrderNo}`,
              );
            }
            const ref = `${orderLine.orderNo}/${orderLine.lineNo}`;
            if (orderLine.orderType === "works_only") {
              return yield* invalid(`${where}: order line ${ref} is made without invoicing`);
            }
            if (orderLine.status === "cancelled") {
              return yield* invalid(`${where}: order line ${ref} is cancelled`);
            }
            // Goods for an order ship on a BOL, which bills what this did not.
            if (!invoiceOnly) {
              return yield* invalid(
                `${where} bills order line ${ref} ahead of its shipment: tick Invoice only, and ship the goods on a BOL`,
              );
            }
            if (partId !== undefined && partId !== orderLine.partId) {
              return yield* invalid(`${where}: order line ${ref} is for another part`);
            }
            if (!isWholeEnough(line.quantity, orderLine.quantity)) {
              return yield* invalid(
                `${where}: enter a whole number for order line ${ref}, not ${line.quantity}`,
              );
            }
            // Without a price of its own the line takes the order's, with the order's unit.
            const own = yield* typed(line.priceUnitCode ?? orderLine.priceUnitCode, {
              id: orderLine.partId,
              partNo: orderLine.partNo,
            });
            ahead.push({ index, line: orderLine, quantity: line.quantity });
            billed = {
              description: description || orderLine.description,
              partId: orderLine.partId,
              salesOrderLineId,
              salesOrderNo: orderLine.orderNo,
              customerPo: orderLine.customerPo,
              billsAhead: true,
              quantity: line.quantity,
              price: own?.price ?? orderLine.price,
              priceUnitCode: own?.priceUnitCode ?? orderLine.priceUnitCode,
              costPrice: line.costPrice ?? orderLine.costPrice,
              isCharge: false,
              plussagePct: line.plussagePct ?? 0,
              discountPct: line.discountPct ?? 0,
            };
          } else {
            if (line.pallets !== undefined && (invoiceOnly || partId === undefined)) {
              return yield* invalid(
                `${where}: pallets are only named for a part on an invoice that also ships`,
              );
            }
            let costPrice = line.costPrice ?? 0;
            if (partId !== undefined) {
              const part = yield* findPart(partId, account.code);
              if (part.specVersionId !== null && !Number.isInteger(line.quantity)) {
                return yield* invalid(
                  `${where}: enter a whole number of ${part.partNo}, not ${line.quantity}`,
                );
              }
              if (!invoiceOnly) {
                stock.push({ index, part, quantity: line.quantity, pallets: line.pallets });
              }
              const givenUnit = line.priceUnitCode ?? part.priceUnitCode;
              const own = yield* typed(givenUnit, part);
              const defaults = yield* defaultsFor(
                part,
                account.code,
                line.quantity,
                input.invoiceDate,
                input.deliveryAddressId ?? null,
                account.currency,
                yield* asPieceUnit(sql, givenUnit),
              );
              description ||= defaults.description;
              price = own?.price ?? defaults.price ?? undefined;
              priceUnitCode = own?.priceUnitCode ?? defaults.priceUnitCode;
              const cost = line.costPrice ?? defaults.costPrice;
              if (cost === null) {
                return yield* invalid(`${where}: part ${part.partNo} has no cost price; enter one`);
              }
              costPrice = cost;
              if (price === undefined) {
                return yield* invalid(
                  `${where}: part ${part.partNo} has no price for ${line.quantity}; enter one`,
                );
              }
            }
            if (description === "") {
              return yield* invalid(`${where} needs a description or a part`);
            }
            if (price === undefined) return yield* invalid(`${where} needs a price`);
            // Without a part nobody knows what one piece comes to: a unit that needs it is refused.
            if (partId === undefined) {
              yield* typedLinePrice(sql, {
                price,
                priceUnitCode,
                ...NO_PART,
                where,
              });
            }
            billed = {
              description,
              partId: partId ?? null,
              chargeType,
              quantity: line.quantity,
              price,
              priceUnitCode,
              costPrice,
              plussagePct: line.plussagePct ?? 0,
              discountPct: line.discountPct ?? 0,
              isCharge: false,
            };
          }
          taxCode ??= account.taxCode;
          lines.push({
            ...billed,
            deliveryRef: line.deliveryRef?.trim(),
            incomeAccount,
            taxCode,
            taxRatePct: yield* store.taxRate(taxCode),
          });
        }
        return { invoiceOnly, lines, ahead, stock, chargeIds };
      });

      /** Refuses more of an order line than it has left to invoice, the lines locked. */
      const checkAhead = Effect.fn("InvoiceService.checkAhead")(function* ({
        ahead,
        lines,
      }: Effect.Success<ReturnType<typeof manualLines>>) {
        if (ahead.length === 0) return;
        const ids = ahead.map((a) => a.line.id);
        yield* lockOrderLines(ids);
        const room = yield* sql`
          SELECT l.id, ${sql.literal(LEFT_TO_INVOICE("l"))}::float8 AS left,
                 ${sql.literal(IS_LOT_UNIT("l.price_unit_code"))} AS lot,
                 ${sql.literal(LOT_BILLED)} AS "lotBilled"
          FROM sales_order_lines l WHERE l.id IN ${sql.in(ids)}
        `.pipe(readRoom);
        for (const { index, line, quantity } of ahead) {
          const { id, orderNo, lineNo } = line;
          const { left, lot, lotBilled } = room.find((r) => r.id === id)!;
          if (cents(quantity) > cents(left)) {
            return yield* new OverInvoiced({ orderNo, lineNo, requested: quantity, left });
          }
          // A lot price is billed once; whoever billed it first, a despatch or another manual
          // invoice, billed it all.
          if (lot && lotBilled && lines[index]!.price > 0) {
            return yield* invalid(
              `Line ${index + 1}: order line ${orderNo}/${lineNo} has a lot price that is already invoiced`,
            );
          }
        }
      });

      /** `onOrder` takes charges that no despatch then bills again, until a void hands them back. */
      const billCharges = Effect.fn("InvoiceService.billCharges")(function* (
        ids: ReadonlyArray<number>,
      ) {
        const billed = (yield* orderCharges(ids, { lock: true })).find((c) => c.invoiced);
        if (billed) {
          return yield* invalidState(
            "SalesOrder",
            billed.orderNo,
            `"${billed.description}" on order ${billed.orderNo} is already invoiced`,
          );
        }
        yield* sql`
          UPDATE sales_order_charges SET invoiced = true WHERE id IN ${sql.in(ids)}
        `.pipe(Effect.orDie);
      });

      const createManualInvoice = Effect.fn("InvoiceService.createManualInvoice")(function* (
        input: CreateManualInvoicePayload,
      ) {
        yield* refuseHuge(input.lines, "Line");
        const { salesOrderNo } = input;
        const customer = yield* customerOf(input.customerCode);
        const { code } = customer;
        // Tax follows where the goods go: a line's own code, else the delivery address's or its
        // province's, else the customer's.
        const address = yield* shipToAddress(sql, input.deliveryAddressId ?? null, code);
        // In the currency of the order it is for ('Our order no'), at its rate, else the account's.
        let currency: SaleCurrency;
        if (salesOrderNo === undefined) {
          currency = yield* accountCurrency(sql, customer.currencyCode);
        } else {
          const order = yield* sql`
              SELECT customer_code AS "customerCode", currency_code AS "currencyCode",
                     exchange_rate::float8 AS "exchangeRate"
              FROM sales_orders WHERE order_no = ${salesOrderNo}
            `.pipe(readOrders, oneOr(notFound("SalesOrder", salesOrderNo)));
          if (order.customerCode !== code) {
            return yield* invalid(`Sales order ${salesOrderNo} is not an order of ${code}`);
          }
          currency = { code: order.currencyCode, rate: order.exchangeRate };
        }
        const bills = yield* manualLines(input, {
          code,
          taxCode: address === null ? customer.taxCode : address.taxCode,
          currency,
        });

        const invoiceNo = yield* Effect.gen(function* () {
          yield* holdNumbers(sql, "manual_invoice");
          yield* checkAhead(bills);
          if (bills.chargeIds.length > 0) yield* billCharges(bills.chargeIds);
          // Goods leaving on a manual invoice are a despatch: an account on stop needs a
          // despatch credit override (PCKs017), used up by this invoice, as a BOL does.
          const shipsStock = bills.stock.length > 0;
          if (
            shipsStock &&
            customer.creditStatus === "on_stop" &&
            !(yield* claimCreditOverride(sql, code, "despatch"))
          ) {
            return yield* invalidState(
              "Customer",
              code,
              "The account is on stop: nothing can be shipped to it. Invoice only, or add a shipment credit override first",
            );
          }
          yield* requireOpenDay(sql, input.invoiceDate, "The invoice", {
            entity: "Customer",
            key: code,
          });
          const invoiceNo = yield* sequences.next("manual_invoice");
          const invoiceId = yield* store.insertHeader({
            invoiceNo,
            type: "manual_invoice",
            customerCode: code,
            deliveryAddressId: input.deliveryAddressId ?? null,
            salesOrderNo,
            invoiceDate: input.invoiceDate,
            customerPo: input.customerPo ?? "",
            narrative: input.narrative ?? "",
            currencyCode: currency.code,
            exchangeRate: currency.rate,
            haulier: input.haulier?.trim(),
            noteNo: input.noteNo?.trim(),
            invoiceOnly: bills.invoiceOnly,
          });
          const lineIds: Array<number> = [];
          for (const [index, line] of bills.lines.entries()) {
            lineIds.push(yield* store.insertLine({ ...line, invoiceId, lineNo: index + 1 }));
          }
          for (const taken of bills.stock) {
            yield* issueStock(invoiceNo, lineIds[taken.index]!, taken);
          }
          if (shipsStock) yield* bindCreditOverrides(sql, code, "despatch", invoiceNo);
          yield* store.applyDeposits(invoiceId);
          return invoiceNo;
        }).pipe(atomic(sql));
        return yield* saved(invoiceNo);
      });
      /** The date of a credit against `invoice`: the one given, else today; never before the invoice's. */
      const creditDateFor = Effect.fn("InvoiceService.creditDateFor")(function* (
        invoice: LockedInvoice,
        given: IsoDate | undefined,
      ) {
        const [invoiceDates] = yield* sql`
          SELECT invoice_date::text AS "invoiceDate",
                 greatest(invoice_date, current_date)::text AS usual
          FROM invoices WHERE id = ${invoice.id}
        `.pipe(readDated);
        const { invoiceDate, usual } = invoiceDates!;
        if (given !== undefined && given < invoiceDate) {
          return yield* invalid(creditTooEarly(given, invoice.invoiceNo, invoiceDate));
        }
        yield* requireOpenDay(sql, given, "The credit", {
          entity: "Invoice",
          key: String(invoice.invoiceNo),
        });
        return given ?? usual;
      });

      /** The lines of a credit note against `invoice`, each up to what is left of the one it credits. */
      const creditLinesFor = Effect.fn("InvoiceService.creditLinesFor")(function* (
        invoice: LockedInvoice,
        requests: CreateCreditNotePayload["lines"],
      ) {
        const creditable = yield* creditableLines(sql, invoice.id);
        const seen = new Set<number>();
        const credits: Array<CreditLine> = [];
        for (const request of requests) {
          const line = creditable.get(request.invoiceLineId);
          if (!line) {
            return yield* invalid(
              `Invoice line ${request.invoiceLineId} is not on invoice ${invoice.invoiceNo}`,
            );
          }
          if (seen.has(line.id)) {
            return yield* invalid(`Invoice line ${line.lineNo} is listed more than once`);
          }
          seen.add(line.id);
          if (line.takesDeposit) {
            return yield* invalid(
              `Line ${line.lineNo} takes off a deposit, so it is not credited: credit the goods, and what is left of the deposit on its own invoice`,
            );
          }
          if (line.isDeposit && cents(line.creditedGoods) >= cents(line.goodsValue)) {
            return yield* invalid(
              `Nothing is left of the deposit on invoice ${invoice.invoiceNo}: credit the invoices that took it off`,
            );
          }
          /** Credits value and not goods, unless the rest says otherwise. */
          const base = {
            ...Struct.pick(line, [
              "salesOrderLineId",
              "salesOrderNo",
              "customerPo",
              "partId",
              "description",
              "priceUnitCode",
              "taxCode",
              "taxRatePct",
              "costPrice",
              "isCharge",
            ]),
            creditedLineId: line.id,
            priceCredit: true,
            ofAhead: false,
          };
          if ("percent" in request) {
            credits.push({
              ...base,
              description: `${line.description} (${request.percent}% credited)`,
              quantity: line.quantity,
              ...(yield* percentCredit(line, request.percent)),
            });
          } else if ("taxValue" in request) {
            // Tax alone: the goods stay billed, and so does the quantity.
            credits.push({
              ...base,
              quantity: 0,
              price: 0,
              taxCredit: true,
              ...(yield* taxCredit(line, request.taxValue, request.taxName)),
            });
          } else if (cents(request.quantity) === 0) {
            return yield* invalid(`Line ${line.lineNo}: the smallest quantity to credit is 0.01`);
          } else if (request.price !== undefined) {
            // To 3 decimals like any typed price; the line's own price stays as billed.
            const price = request.price === line.price ? line.price : roundLinePrice(request.price);
            credits.push({
              ...base,
              quantity: request.quantity,
              price,
              ...(yield* priceCredit(sql, line, request.quantity, price)),
            });
          } else {
            credits.push({
              ...base,
              quantity: request.quantity,
              price: line.price,
              plussagePct: line.plussagePct,
              discountPct: line.discountPct,
              ...(yield* quantityCredit(line, request.quantity)),
              priceCredit: false,
              ofAhead: line.billsAhead,
            });
          }
        }
        return { creditable, credits };
      });

      const createCreditNote = Effect.fn("InvoiceService.createCreditNote")(
        function* (
          input: CreateCreditNotePayload,
          { onReturn }: { readonly onReturn: boolean } = { onReturn: false },
        ) {
          const restock = input.goodsBack === "restocked";
          if (input.returnLocationCode !== undefined && !restock) {
            return yield* invalid("A location is only given for goods put back in stock");
          }
          yield* references.check("returnLocationCode", "location", input.returnLocationCode);
          yield* holdNumbers(sql, "credit_note");
          const cameBack = restock || input.goodsBack === "scrapped";
          if (cameBack) yield* holdShipment(sql, input.invoiceNo);
          const invoice = yield* store.lock(input.invoiceNo);
          const { invoiceNo } = invoice;
          if (invoice.type === "credit_note") {
            return yield* refuse(invoiceNo, "A credit note cannot be credited");
          }
          if (invoice.status === "pending") {
            return yield* refuse(
              invoiceNo,
              "Not issued yet: void the manual invoice or cancel the shipment instead of crediting it",
            );
          }
          if (invoice.status === "void") return yield* refuse(invoiceNo, "The invoice is void");

          // Dated before its invoice, a credit would land in an earlier tax period than the sale.
          const creditDate = yield* creditDateFor(invoice, input.creditDate);
          const { creditable, credits } = yield* creditLinesFor(invoice, input.lines);

          // Crediting quantity billed ahead of despatch gives back what has not shipped yet, so
          // the despatch that ships it bills it; what has shipped stays shipped
          // (docs/departures.md, "Manual invoices from an open order").
          const aheadLeft = yield* lockAheadLeft(
            credits.flatMap((l) => (l.ofAhead ? (l.salesOrderLineId ?? []) : [])),
          );
          const releaseFor = (line: CreditLine) => {
            if (!line.ofAhead || line.salesOrderLineId === null) return 0;
            const room = Math.max(0, aheadLeft.get(line.salesOrderLineId) ?? 0);
            const take = Math.min(cents(line.quantity), room);
            aheadLeft.set(line.salesOrderLineId, room - take);
            return take / 100;
          };
          // Quantity credited of goods that went out: did they come back?
          const goods = credits.filter((l) => !l.priceCredit && !l.isCharge && !l.ofAhead);
          const parts = goods.filter((l) => l.partId !== null);
          if (!onReturn && parts.length > 0 && input.goodsBack === undefined) {
            return yield* invalid(
              "Say what became of the goods: not returned, back in stock, or returned and scrapped",
            );
          }
          if (cameBack) {
            const shippedLater = credits.find((l) => l.ofAhead);
            if (shippedLater) {
              return yield* invalid(
                `"${shippedLater.description}" was billed ahead of its shipment, so no goods went with this invoice: record goods that come back as a return on their BOL`,
              );
            }
            if (goods.length === 0 || (restock && parts.length === 0)) {
              return yield* invalid(
                restock
                  ? "No item is credited by quantity, so nothing goes back in stock"
                  : "No goods are credited by quantity, so none came back",
              );
            }
          }
          const costs = yield* goodsOnCredit(
            sql,
            invoiceNo,
            cameBack
              ? parts.map(({ creditedLineId, quantity }) => ({
                  invoiceLineId: creditedLineId,
                  lineNo: creditable.get(creditedLineId)!.lineNo,
                  quantity,
                }))
              : [],
          );

          const creditNoteNo = yield* sequences.next("credit_note");
          const creditId = yield* store.insertHeader({
            ...Struct.pick(invoice, [
              "customerCode",
              "deliveryAddressId",
              "salesOrderNo",
              "currencyCode",
              "exchangeRate",
            ]),
            invoiceNo: creditNoteNo,
            type: "credit_note",
            creditedInvoiceId: invoice.id,
            invoiceDate: creditDate,
            customerPo: input.customerPo?.trim() ?? invoice.customerPo,
            narrative: input.narrative,
            goodsBack: goods.length > 0 ? input.goodsBack : null,
            creditRef: input.creditRef?.trim(),
          });
          for (const [index, line] of credits.entries()) {
            const lineId = yield* store.insertLine({
              ...line,
              invoiceId: creditId,
              lineNo: index + 1,
              prebillReleasedQty: releaseFor(line),
            });
            // Restocked goods come back on a new pallet, at what they cost when they left, as on
            // a return. Price credits and charges return nothing.
            if (!restock || line.priceCredit || line.isCharge || line.partId === null) continue;
            const palletId = yield* ledger.receive({
              type: "adjustment",
              partId: line.partId,
              quantity: line.quantity,
              unitCost: palletCost(costs.get(line.creditedLineId) ?? line.costPrice),
              locationCode: input.returnLocationCode ?? "WHSE",
              reference: `Credit note ${creditNoteNo}`,
              reasonText: "Goods returned",
            });
            yield* recordPallet(lineId, palletId, line.quantity);
          }
          yield* store.refreshTotals(creditId);
          return creditNoteNo;
        },
        atomic(sql),
        Effect.flatMap(saved),
      );
      /**
       * A credit note on account: typed lines for a customer, in the customer's currency,
       * against no invoice in RL One, so nothing limits it (docs/departures.md, "Credit notes on
       * account"). It is issued, posted, exported and voided as any other credit note is.
       */
      const createCreditOnAccount = Effect.fn("InvoiceService.createCreditOnAccount")(function* (
        input: CreateCreditOnAccountPayload,
      ) {
        const customer = yield* customerOf(input.customerCode);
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
          `.pipe(readInvoiceNos);
        if (known) {
          return yield* invalid(
            `Invoice ${known.invoiceNo} is in RL One: raise the credit note from that invoice, so it is checked against what is left to credit`,
          );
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
              ...NO_PART,
              where: `Line ${index + 1}`,
            });
            const taxCode = line.taxCode ?? customer.taxCode;
            return {
              ...priced,
              description: line.description,
              quantity: line.quantity,
              taxCode,
              taxRatePct: yield* store.taxRate(taxCode),
              costPrice: 0,
              isCharge: false,
              incomeAccount: line.incomeAccount,
            };
          }),
        );
        const creditNoteNo = yield* Effect.gen(function* () {
          const creditNoteNo = yield* sequences.next("credit_note");
          const creditId = yield* store.insertHeader({
            invoiceNo: creditNoteNo,
            type: "credit_note",
            customerCode: customer.code,
            invoiceDate: input.creditDate,
            customerPo: input.customerPo?.trim() ?? "",
            narrative: input.narrative,
            currencyCode: currency.code,
            exchangeRate: currency.rate,
            creditRef: input.creditRef?.trim(),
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
            `.pipe(readLineNos);
          if (empty) {
            return yield* invalid(
              `Line ${empty.lineNo} comes to 0.00: check its quantity and price`,
            );
          }
          yield* store.refreshTotals(creditId);
          return creditNoteNo;
        }).pipe(atomic(sql));
        return yield* saved(creditNoteNo);
      });

      /** All-or-nothing status move: every invoice must exist and be in `from`. */
      const advance = <R>(
        invoiceNos: ReadonlyArray<number>,
        from: InvoiceStatus,
        apply: (locked: ReadonlyArray<LockedInvoice>) => Effect.Effect<void, InvalidState, R>,
      ) => {
        const unique = [...new Set(invoiceNos)];
        return store
          .lockAll(
            unique,
            ({ invoiceNo, status }) =>
              status !== from && `Invoice ${invoiceNo} is ${status}, not ${from}`,
          )
          .pipe(Effect.flatMap(apply), atomic(sql), Effect.andThen(store.summaries(unique)));
      };

      /** Keeps a change of status accounting or the customer already has, and why. */
      const keepStatusChange = (
        ids: ReadonlyArray<number>,
        [from, to]: readonly [from: InvoiceStatus, to: InvoiceStatus],
        reason: string,
      ) =>
        Effect.flatMap(
          actorId,
          (by) => sql`
            INSERT INTO invoice_amendments (invoice_id, field, old_value, new_value, reason,
                                            amended_by)
            SELECT id, 'status', ${from}::text, ${to}::text, ${reason}::text, ${by}
            FROM invoices WHERE id IN ${sql.in(ids)} ORDER BY id
          `,
        ).pipe(Effect.orDie);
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
            const ids = locked.map((row) => row.id);
            yield* sql`
              UPDATE invoices
              SET status = 'issued', issued_at = now(),
                  invoice_date = CASE
                    WHEN ${invoiceDate ?? null}::date IS NOT NULL THEN ${invoiceDate ?? null}::date
                    WHEN invoice_date < ${start}::date THEN ${openDay}::date
                    ELSE invoice_date END
              WHERE id IN ${sql.in(ids)}
            `.pipe(Effect.orDie);
            const [early] = yield* creditDatedEarly(sql, ids);
            if (early) {
              return yield* refuse(
                early.creditNo,
                creditTooEarly(early.creditDate, early.invoiceNo, early.invoiceDate),
              );
            }
            yield* assignPeriods(sql, ids);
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
              `.pipe(readPeriods);
              if (!current) {
                return yield* invalidState(
                  "AccountingPeriod",
                  "current",
                  "There is no accounting calendar, so no current period to match: set one up or post without matching the period",
                );
              }
              const [other] = yield* sql`
                SELECT invoice_no AS "invoiceNo", period_year_no AS "yearNo",
                       period_no AS "periodNo"
                FROM invoices
                WHERE id IN ${sql.in(ids)}
                  AND (period_year_no IS DISTINCT FROM ${current.yearNo}
                       OR period_no IS DISTINCT FROM ${current.periodNo})
                ORDER BY invoice_no LIMIT 1
              `.pipe(readInvoicePeriods);
              if (other) {
                const where =
                  other.yearNo === null || other.periodNo === null
                    ? "has no accounting period"
                    : `is in period ${periodLabel(other.yearNo, other.periodNo)}`;
                return yield* refuse(
                  other.invoiceNo,
                  `Invoice ${other.invoiceNo} ${where}, not the current period ${periodLabel(current.yearNo, current.periodNo)}`,
                );
              }
            }
            yield* sql`
              UPDATE invoices
              SET status = 'posted', posted_at = now(), exported_at = now(),
                  posting_ref = ${postingRef}
              WHERE id IN ${sql.in(ids)}
            `.pipe(Effect.orDie);
            yield* recordAccountingExport(
              sql,
              { kind: "invoices", reason: "posted", reference: postingRef },
              ids,
            );
          }),
        ).pipe(Effect.withSpan("InvoiceService.markPosted"));

      /** Posted ones wait for posting again; why is kept with their amendments. */
      const undoPosted = (invoiceNos: ReadonlyArray<number>, reason: string) =>
        advance(invoiceNos, "posted", (locked) =>
          Effect.gen(function* () {
            const ids = locked.map((row) => row.id);
            yield* sql`
              UPDATE invoices SET status = 'issued', posted_at = NULL, posting_ref = ''
              WHERE id IN ${sql.in(ids)}
            `.pipe(Effect.orDie);
            yield* keepStatusChange(ids, ["posted", "issued"], reason);
          }),
        ).pipe(Effect.withSpan("InvoiceService.undoPosted"));

      /** Accounting has them as they are now: in a file, or corrected in QuickBooks. */
      const markExported = (invoiceNos: ReadonlyArray<number>, corrected: boolean) => {
        const unique = [...new Set(invoiceNos)];
        return Effect.gen(function* () {
          const locked = yield* store.lockAll(
            unique,
            ({ invoiceNo, status }) =>
              status === "pending" &&
              `Invoice ${invoiceNo} is not issued yet, so accounting doesn't get it`,
          );
          const ids = locked.map((row) => row.id);
          // A void one accounting never had stays that way. Another file keeps the time of the
          // first, so what changed since is still to be corrected in QuickBooks.
          yield* sql`
            UPDATE invoices SET exported_at = now()
            WHERE id IN ${sql.in(ids)}
              AND ${corrected ? sql`(status <> 'void' OR exported_at IS NOT NULL)` : sql`(status <> 'void' AND exported_at IS NULL)`}
          `.pipe(Effect.orDie);
          if (!corrected) {
            yield* recordAccountingExport(sql, { kind: "invoices", reason: "file" }, ids);
          }
        }).pipe(
          atomic(sql),
          Effect.andThen(store.summaries(unique)),
          Effect.withSpan("InvoiceService.markExported"),
        );
      };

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
        `.pipe(readAheadLines);
        const room = yield* lockAheadLeft(rows.map((r) => r.salesOrderLineId));
        for (const row of rows) {
          const after = (room.get(row.salesOrderLineId) ?? 0) - cents(row.quantity);
          room.set(row.salesOrderLineId, after);
          if (after < 0) {
            return yield* refuse(
              invoice.invoiceNo,
              credit
                ? `Order line ${row.orderNo}/${row.lineNo} has shipped and been invoiced since this credit gave its quantity back, so voiding it would bill those goods twice`
                : `Order line ${row.orderNo}/${row.lineNo} has shipped goods this invoice billed ahead, so voiding it would leave them unbilled: cancel that shipment first, or issue this invoice and credit what did not ship`,
            );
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
          const invoice = yield* store.lock(invoiceNo);
          if (invoice.type === "invoice") {
            return yield* refuse(
              invoiceNo,
              "A shipment invoice is voided by cancelling its shipment",
            );
          }
          // A credit note can still be voided once issued, until accounting has posted it: the
          // same window an issued invoice is amended in (docs/finance.md).
          const credit = invoice.type === "credit_note";
          const issued = invoice.status === "issued";
          if (invoice.status !== "pending" && !(credit && issued)) {
            return yield* refuse(
              invoiceNo,
              credit
                ? invoice.status === "posted"
                  ? `Credit note ${invoiceNo} is posted to accounting: bill the amount back on a manual invoice`
                  : `Credit note ${invoiceNo} is already void`
                : `Only a pending invoice can be voided; this one is ${invoice.status}`,
            );
          }
          const day = issued ? yield* closedDay(sql, invoice.id) : null;
          if (day !== null) {
            return yield* refuse(
              invoiceNo,
              closedMessage(
                `Credit note ${invoiceNo}`,
                day,
                "bill the amount back on a manual invoice instead of voiding it",
              ),
            );
          }
          const [taken] = credit ? [] : yield* depositUses(invoice.id);
          if (taken) {
            return yield* refuse(
              invoiceNo,
              `Invoice ${taken.invoiceNo} takes this deposit off, so voiding it would bill that invoice short: cancel or void that one first, or issue the deposit and credit what is left of it`,
            );
          }
          yield* releaseOnVoid(invoice);
          const rebilled = credit ? yield* lotBilledAgain(sql, invoice.id) : undefined;
          if (rebilled) {
            return yield* refuse(
              invoiceNo,
              `Order line ${rebilled.orderNo}/${rebilled.lineNo} has a lot price, billed again on invoice ${rebilled.invoiceNo} since this credit, so voiding it would bill the lot twice`,
            );
          }
          // Stock the invoice moved goes back: a manual invoice's issued stock returns to
          // its pallets; a credit note's returned goods come off theirs again.
          const moved = yield* linePallets(invoice.id);
          for (const row of moved) {
            const move = {
              type: "adjustment",
              palletId: row.palletId,
              quantity: row.quantity,
              reference: `Void ${invoiceNo}`,
              reasonText: reason,
            } as const;
            if (credit) {
              yield* ledger.take(move).pipe(
                Effect.catchTag("NotFound", Effect.die),
                Effect.catchTag("InsufficientStock", () =>
                  Effect.fail(
                    refuse(
                      invoiceNo,
                      `Line ${row.lineNo}: the ${row.quantity} ${row.partNo} returned to pallet ${row.palletId} is no longer all there`,
                    ),
                  ),
                ),
              );
            } else {
              yield* ledger.addToPallet(move).pipe(Effect.catchTag("NotFound", Effect.die));
            }
          }
          yield* sql`
            UPDATE invoices
            SET status = 'void', voided_at = now(), voided_by = ${yield* actorId},
                void_reason = ${reason},
                narrative = concat_ws(E'\n', nullif(narrative, ''), ${`Void: ${reason}`}::text)
            WHERE id = ${invoice.id}
          `.pipe(Effect.orDie);
          // The customer has an issued one, so who voided it, when and why is kept.
          if (issued) yield* keepStatusChange([invoice.id], ["issued", "void"], reason);
          return invoiceNo;
        },
        atomic(sql),
        Effect.flatMap(saved),
      );

      /** Goods bill whatever the hold: it only stops the invoice going out (`issue`). */
      const setPriceHold = Effect.fn("InvoiceService.setPriceHold")(
        function* (invoiceNo: number, reason: string | null) {
          const { id, type, status } = yield* store.lock(invoiceNo);
          if (reason !== null && type === "credit_note") {
            return yield* refuse(invoiceNo, "A credit note is not held: it settles a dispute");
          }
          if (reason !== null && status !== "pending") {
            return yield* refuse(
              invoiceNo,
              `Invoice ${invoiceNo} is ${status}: only one not issued yet can be held`,
            );
          }
          yield* sql`
            UPDATE invoices
            SET price_hold_reason = ${reason ?? ""},
                price_hold_at = ${reason === null ? null : sql`now()`},
                price_hold_by = ${reason === null ? null : yield* actorId}
            WHERE id = ${id}
          `.pipe(Effect.orDie);
          return invoiceNo;
        },
        atomic(sql),
        Effect.flatMap(saved),
      );

      /**
       * After its last line. Each bills its quantity times its price, as a shipment's own charges
       * do, so Edit and Amend work the same on it.
       */
      const addPendingLines = Effect.fn("InvoiceService.addPendingLines")(function* (
        invoice: LockedInvoice,
        added: ReadonlyArray<PendingInvoiceNewLine>,
      ) {
        const usualTaxCode = yield* store.usualTaxCode(invoice);
        const [last] = yield* sql`
          SELECT coalesce(max(line_no), 0)::int AS "lineNo" FROM invoice_lines
          WHERE invoice_id = ${invoice.id}
        `.pipe(readLastLine);
        for (const [index, line] of added.entries()) {
          const field = `addLines[${index}]`;
          const charge =
            line.chargeType === undefined
              ? undefined
              : yield* chargeItem(`${field}.chargeType`, line.chargeType);
          const description = line.description?.trim() || charge?.description || "";
          if (description === "") {
            return yield* invalid(`New line ${index + 1} needs a description or a charge item`);
          }
          // A charge item's price is set up in Canadian dollars.
          const usual = charge?.attributes.price;
          const price =
            newPrice(line.price) ??
            (usual && amountIn(usual, { code: invoice.currencyCode, rate: invoice.exchangeRate }));
          if (price === undefined) return yield* invalid(`New line ${index + 1} needs a price`);
          const ownTaxCode = line.taxCode ?? charge?.attributes.taxCode;
          const taxCode = ownTaxCode ?? usualTaxCode;
          const incomeAccount = line.incomeAccount ?? charge?.attributes.incomeAccount;
          yield* references.checkAll([
            [`${field}.taxCode`, "tax_code", ownTaxCode],
            [`${field}.incomeAccount`, "income_account", incomeAccount],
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
            incomeAccount,
            chargeType: line.chargeType,
          });
        }
      });

      /**
       * What fewer goods than shipped bill is theirs alone: the BOL, the order and stock keep
       * theirs. A credit note is voided and raised again instead: its values are capped by what
       * is left to credit.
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
          const invoice = yield* store.lock(input.invoiceNo);
          const { invoiceNo } = invoice;
          if (invoice.type === "credit_note") {
            return yield* refuse(
              invoiceNo,
              "A credit note cannot be changed: void it and raise another",
            );
          }
          if (invoice.status !== "pending") {
            return yield* refuse(
              invoiceNo,
              invoice.status === "issued"
                ? `Invoice ${invoiceNo} has been issued since: amend it instead, with a reason`
                : `Invoice ${invoiceNo} is ${invoice.status}: correct it with a credit note`,
            );
          }
          const lines = yield* sql`
            SELECT id, line_no AS "lineNo", is_charge AS "isCharge", tax_code AS "taxCode",
                   despatch_line_id IS NOT NULL AND NOT is_charge AS shipped,
                   quantity::float8 AS quantity,
                   ${sql.literal(RAISED_QUANTITY("invoice_lines"))}::float8 AS "raisedFor",
                   added_by_hand AS "addedByHand",
                   deposit_invoice_id IS NOT NULL AS "takesDeposit"
            FROM invoice_lines WHERE invoice_id = ${invoice.id}
          `.pipe(readEditableLines);
          const byId = new Map(lines.map((line) => [line.id, line]));
          const [taken] = yield* depositUses(invoice.id);
          const seen = new Set<number>();
          let goodsRecounted = false;
          for (const change of changes) {
            const line = byId.get(change.invoiceLineId);
            if (!line) {
              return yield* invalid(
                `Invoice line ${change.invoiceLineId} is not on invoice ${invoice.invoiceNo}`,
              );
            }
            if (seen.has(line.id)) {
              return yield* invalid(`Invoice line ${line.lineNo} is listed more than once`);
            }
            seen.add(line.id);
            if (line.takesDeposit) {
              return yield* invalid(
                `Line ${line.lineNo} takes off a deposit: it is worked out from the other lines`,
              );
            }
            if (
              taken &&
              (change.quantity ?? change.price ?? change.taxCode ?? undefined) !== undefined
            ) {
              return yield* refuse(
                invoiceNo,
                `Invoice ${taken.invoiceNo} takes this deposit off, so its amount and tax stay as they are`,
              );
            }
            const quantity =
              change.quantity === undefined ? undefined : Math.round(change.quantity * 100) / 100;
            if (quantity !== undefined && !line.isCharge && quantity !== line.quantity) {
              if (!line.shipped) {
                return yield* invalid(
                  `Line ${line.lineNo} is on no BOL, so its quantity stays: void the invoice and raise another`,
                );
              }
              if (quantity > line.raisedFor) {
                return yield* invalid(
                  `Line ${line.lineNo} was shipped as ${line.raisedFor}: it can bill fewer, not more`,
                );
              }
              if (input.quantityReason === undefined) {
                return yield* invalid(
                  `Say why line ${line.lineNo} bills ${quantity} and not ${line.quantity}`,
                );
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
            // Goods are worked out again only when the price or quantity changed, as when the line
            // was raised, and tax only when the goods or the tax code did: a PO or a gap alone
            // leaves the line's values as raised (an imported line's goods may not come from its
            // price and unit).
            yield* sql`
              UPDATE invoice_lines l
              SET quantity = v.quantity, price = v.price,
                  tax_code = coalesce(${change.taxCode ?? null}::text, l.tax_code),
                  tax_rate_pct = v.rate,
                  customer_po = coalesce(${change.customerPo?.trim() ?? null}::text, l.customer_po),
                  space_before = coalesce(${change.spaceBefore ?? null}::boolean, l.space_before),
                  income_account = coalesce(${change.incomeAccount ?? null}::text, l.income_account),
                  goods_value = g.goods,
                  tax_value = CASE WHEN r.repriced OR ${newCode}
                                   THEN round(g.goods * v.rate / 100, 2)
                                   ELSE l.tax_value END
              FROM invoice_lines o
              CROSS JOIN LATERAL (
                SELECT coalesce(${change.quantity ?? null}::numeric(14, 2), o.quantity) AS quantity,
                       coalesce(round(${newPrice(change.price)}::numeric, 4), o.price) AS price,
                       coalesce(${rate}::numeric, o.tax_rate_pct) AS rate) v
              CROSS JOIN LATERAL (
                SELECT v.price <> o.price OR v.quantity <> o.quantity AS repriced) r
              CROSS JOIN LATERAL (
                SELECT CASE WHEN NOT r.repriced THEN o.goods_value
                            WHEN o.is_charge THEN round(v.quantity * v.price, 2)
                            -- None of a lot is nothing; priced_value gives a lot's price whatever
                            -- the quantity.
                            WHEN v.quantity = 0 THEN 0
                            ELSE round(priced_value(v.quantity, v.price, o.price_unit_code)
                                       * (1 + o.plussage_pct / 100)
                                       * (1 - o.discount_pct / 100), 2) END AS goods) g
              WHERE o.id = ${line.id} AND l.id = o.id
            `.pipe(Effect.orDie);
          }
          // A return whose goods come off this way needs no credit any more.
          if (goodsRecounted) yield* settleReturnsTakenOff(sql, invoice, false);
          const removed = input.removeLineIds ?? [];
          for (const id of removed) {
            const line = byId.get(id);
            if (!line) {
              return yield* invalid(`Invoice line ${id} is not on invoice ${invoice.invoiceNo}`);
            }
            if (!line.addedByHand) {
              return yield* invalid(
                `Line ${line.lineNo} was raised with the invoice, so it stays: set its price to 0 to bill nothing for it`,
              );
            }
          }
          if (removed.length > 0) {
            yield* sql`DELETE FROM invoice_lines WHERE id IN ${sql.in(removed)}`.pipe(Effect.orDie);
          }
          const newLines = input.addLines ?? [];
          // All of a deposit's invoice comes off the order's later ones: a charge would too.
          if (newLines.length > 0 && invoice.depositOrderNo !== null) {
            return yield* refuse(
              invoiceNo,
              `Invoice ${invoice.invoiceNo} is a deposit, which comes off what order ${invoice.depositOrderNo} is billed later: put the charge on another invoice`,
            );
          }
          yield* addPendingLines(invoice, newLines);
          yield* sql`
            UPDATE invoices
            SET customer_po = coalesce(${input.customerPo?.trim() ?? null}::text, customer_po),
                narrative = coalesce(${input.narrative?.trim() ?? null}::text, narrative)
            WHERE id = ${invoice.id}
          `.pipe(Effect.orDie);
          yield* store.applyDeposits(invoice.id);
          return invoiceNo;
        },
        atomic(sql),
        Effect.flatMap(saved),
      );

      return {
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
      };
    }),
  },
) {
  static readonly layer = Layer.effect(InvoiceService, InvoiceService.make);
}
