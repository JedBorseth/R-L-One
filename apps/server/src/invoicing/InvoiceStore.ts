import type { CurrentUser } from "@rl-one/domain";
import {
  BUSINESS_TIME_ZONE,
  GoodsBack,
  InvalidState,
  InvoiceDetail,
  InvoiceLine,
  InvoiceSend,
  InvoiceStatus,
  InvoiceSummary,
  InvoiceType,
  type ListInvoicesPayload,
  NotFound,
  originMarks,
  PriceHold,
  PrintedAddress,
  TaxCodeAttributes,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { LINE_PALLET_GROUPS } from "../despatch/palletGroups.ts";
import { INVOICE_RETURNS_JSON, KEPT_QUANTITY } from "../despatch/returnsToCredit.ts";
import { IMPORT_USER } from "../orderline-import/Run.ts";
import { chosenTaxCodeProblem } from "../reference/chosenTaxCode.ts";
import { actorId } from "../shared/Actor.ts";
import { DEPOSIT_LEFT, DEPOSIT_USED, DEPOSIT_USED_TAX } from "../shared/DepositValue.ts";
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { ADDRESS_COUNTRY, KEPT_SHIP_TO } from "../shared/lineShipTo.ts";
import { INVOICE_NOT_DELIVERED_JSON, INVOICE_PROBLEM_JSON } from "../transport/deliveryProblems.ts";
import { applyDeposits as takeDepositsOff } from "./applyDeposits.ts";
import { dueDate } from "./dueDate.ts";
import { settleTax } from "./settleTax.ts";
import {
  lineTaxParts,
  printedBases,
  type TaxCodeInfo,
  type TaxPart,
  taxBreakdown,
} from "./taxBreakdown.ts";

export interface InvoiceHeaderInput {
  readonly invoiceNo: number;
  readonly type: InvoiceType;
  readonly customerCode: string;
  readonly deliveryAddressId: number | null;
  readonly despatchNo: number | null;
  readonly salesOrderNo: number | null;
  readonly creditedInvoiceId: number | null;
  /** `null` = today. */
  readonly invoiceDate: string | null;
  readonly customerPo: string;
  readonly narrative: string;
  readonly currencyCode: string;
  /** Canadian dollars per unit of `currencyCode` (the order's rate); null in Canadian dollars. */
  readonly exchangeRate: number | null;
  /** Credit notes: what became of the goods, when they credit any. */
  readonly goodsBack?: "not_returned" | "restocked" | "scrapped" | null;
  /** A deposit: the order whose invoices take it off. */
  readonly depositOrderNo?: number;
  readonly haulier?: string;
  readonly noteNo?: string;
  readonly creditRef?: string;
  /** Credit notes on account: no invoice is credited; the old invoice number typed with it. */
  readonly onAccount?: boolean;
  readonly oldInvoiceNo?: string;
  /** Manual invoices: false when it also issued stock (default true). */
  readonly invoiceOnly?: boolean;
}

export interface InvoiceLineInput {
  readonly invoiceId: number;
  readonly lineNo: number;
  readonly salesOrderLineId?: number | null;
  readonly despatchLineId?: number | null;
  readonly creditedLineId?: number | null;
  readonly salesOrderChargeId?: number | null;
  /** The deposit's invoice (its id) this line takes off; its goods are then less than nothing. */
  readonly depositInvoiceId?: number;
  /** The sales order the line bills; omitted = none (manual lines). */
  readonly salesOrderNo?: number | null;
  /** The customer's PO for the line; omitted = "". */
  readonly customerPo?: string;
  readonly partId?: number | null;
  readonly description: string;
  /** Omitted: the order line's, or for a credit note line the credited line's. */
  readonly deliveryRef?: string;
  readonly quantity: number;
  readonly price: number;
  readonly priceUnitCode: string;
  readonly taxCode: string | null;
  readonly taxRatePct: number;
  readonly costPrice: number;
  readonly isCharge: boolean;
  /**
   * A blank gap printed above the line. Omitted: a charge gets one when it is the invoice's
   * first charge and goods come before it, so the charges stand apart from the goods.
   */
  readonly spaceBefore?: boolean;
  /** Put on a pending invoice with Edit, so Edit can take it off again. */
  readonly addedByHand?: boolean;
  readonly plussagePct?: number;
  readonly discountPct?: number;
  readonly priceCredit?: boolean;
  /** Credit notes: tax alone (a price credit of no quantity and no goods). */
  readonly taxCredit?: boolean;
  /** Credit notes: the taxes `taxValue` is, when they are not the tax code's own split. */
  readonly taxSplit?: ReadonlyArray<TaxPart> | null;
  /** Manual invoices: bills its order line ahead of despatch (`BilledAhead.ts`). */
  readonly billsAhead?: boolean;
  /** Credit notes: the billed-ahead quantity of its order line this line gave back. */
  readonly prebillReleasedQty?: number;
  /**
   * Fixed values (charges, credit notes). Omitted: goods = round(quantity / per * price
   * x (1 + plussage/100) x (1 - discount/100), 2) with the unit's per-value (0 = a lot
   * price; missing = 1), tax = round(goods * rate / 100, 2) until `refreshTotals` works it out
   * on the document's total.
   */
  readonly goodsValue?: number;
  readonly taxValue?: number;
  /**
   * The income account (an `income_account` code) the line is charged to. Omitted: a credit
   * note line takes the account of the line it credits; any other line the item's own account or
   * that of the charge item an order's charge is, else the one Setup gives what it bills
   * (`income_account_rules`: the item's style, pallets, an order's charges, freight, a deposit), else the
   * default income account (none while there are no accounts).
   */
  readonly incomeAccount?: string;
  /**
   * The charge item (a `charge_type` code) the line was raised from. Omitted: the order charge's
   * own, or that of the line a credit note credits.
   */
  readonly chargeType?: string;
  /**
   * What a charge line RL One adds itself is for, for `income_account_rules` and the commission
   * base; an order's charge says so itself.
   */
  readonly chargeFor?: "pallets" | "freight" | "deposits";
}

/** An invoice row locked for update. */
export const LockedInvoice = Schema.Struct({
  id: Schema.Int,
  invoiceNo: Schema.Int,
  type: InvoiceType,
  status: InvoiceStatus,
  customerCode: Schema.String,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  salesOrderNo: Schema.NullOr(Schema.Int),
  customerPo: Schema.String,
  currencyCode: Schema.String,
  exchangeRate: Schema.NullOr(Schema.Number),
  /** Set on a deposit's own invoice: the order it is for. */
  depositOrderNo: Schema.NullOr(Schema.Int),
});
export type LockedInvoice = typeof LockedInvoice.Type;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const decodeRates = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ rate: Schema.NullOr(Schema.Number) })),
);
const StoredSend = Schema.Struct({ ...InvoiceSend.fields, sentAt: Schema.DateFromString });
/** Invoices as stored, every value present; handlers blank them for the caller. */
export const StoredSummary = Schema.Struct({
  ...InvoiceSummary.fields,
  // From JSON columns (`SUMMARY_COLUMNS`), which carry a time as text.
  priceHold: Schema.NullOr(Schema.Struct({ ...PriceHold.fields, heldAt: Schema.DateFromString })),
  poWaived: Schema.NullOr(
    Schema.Struct({
      reason: Schema.String,
      waivedAt: Schema.DateFromString,
      waivedBy: Schema.NullOr(Schema.String),
    }),
  ),
  lastSent: Schema.NullOr(StoredSend),
  goodsTotal: Schema.Number,
  taxTotal: Schema.Number,
  total: Schema.Number,
});
const { originMarks: _originMarks, taxParts: _taxParts, ...storedLineFields } = InvoiceLine.fields;
const StoredLine = Schema.Struct({
  ...storedLineFields,
  /** What the item says of where it is made, and whether we make it (`originOf`). */
  originCountry: Schema.NullOr(Schema.String),
  boughtIn: Schema.Boolean,
  taxSplit: Schema.NullOr(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.Number })),
  ),
  price: Schema.Number,
  goodsValue: Schema.Number,
  taxValue: Schema.Number,
  costPrice: Schema.Number,
});
const decodeSummaries = Schema.decodeUnknownEffect(Schema.Array(StoredSummary));
const decodeLocked = Schema.decodeUnknownEffect(Schema.Array(LockedInvoice));
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ count: Schema.Int })));
const decodeTaxCodes = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ taxCode: Schema.NullOr(Schema.String) })),
);
const decodeUnrated = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ taxCode: Schema.String, lineNos: Schema.String })),
);
const decodePrinted = Schema.decodeUnknownEffect(
  Schema.Array(
    Schema.Struct({
      invoiceAddress: PrintedAddress,
      deliveryAddress: Schema.NullOr(PrintedAddress),
      paymentTerms: Schema.String,
      customerTaxNumber: Schema.String,
      rep: InvoiceDetail.fields.rep,
    }),
  ),
);
const decodeTaxAttributes = Schema.decodeUnknownEffect(TaxCodeAttributes);
const decodeJsonLines = decodeJsonRows(StoredLine);
const decodeJsonSummaries = decodeJsonRows(StoredSummary);
const decodeJsonCodes = decodeJsonRows(
  Schema.Struct({
    kind: Schema.String,
    code: Schema.String,
    description: Schema.String,
    attributes: Schema.Record(Schema.String, Schema.Unknown),
  }),
);

/** An address row as a `PrintedAddress` JSON object. */
const addressJson = (alias: string, name: string) => `
  jsonb_build_object('name', ${name}, 'lines', ${alias}.address_lines, 'city', ${alias}.city,
                    'region', ${alias}.region, 'postcode', ${alias}.postcode,
                    'country', ${alias}.country, 'phone', ${alias}.phone)`;
/**
 * SQL: accounting was given invoice `i` and it has changed since: amended, or voided. Undoing its
 * posting changes nothing on it.
 */
export const CHANGED_SINCE_EXPORT = `
  (i.status IN ('issued', 'void') AND i.exported_at IS NOT NULL
   AND EXISTS (SELECT 1 FROM invoice_amendments ea
               WHERE ea.invoice_id = i.id AND ea.amended_at > i.exported_at
                 AND (ea.field <> 'status' OR ea.new_value = 'void')))`;

/** One of `invoice_sends` (`s`) as an `InvoiceSend` JSON object. */
const SEND_JSON = `
  json_build_object('sentAt', s.sent_at,
                    'sentBy', (SELECT said_by(coalesce(nullif(u.name, ''), u.email), s.via_ai)
                               FROM auth_user u
                               WHERE u.id = s.sent_by),
                    'method', s.method, 'sentTo', s.sent_to,
                    'withSignedBol', s.with_signed_bol)`;

/**
 * SQL: invoice `i` was issued in RL One and never went to its customer. The old system's went
 * from there.
 */
export const NOT_SENT = `
  (i.status IN ('issued', 'posted') AND i.created_by IS DISTINCT FROM '${IMPORT_USER.id}'
   AND NOT EXISTS (SELECT 1 FROM invoice_sends s WHERE s.invoice_id = i.id))`;

/** SQL: the tax code `alias` charges PST, as one of its parts. */
const CHARGES_PST = (alias: string) => `
  EXISTS (SELECT 1
          FROM jsonb_array_elements(coalesce(${alias}.attributes->'components', '[]'::jsonb)) part
          WHERE upper(part->>'name') = 'PST')`;

/**
 * An invoice's summary columns over `SUMMARY_FROM`. The invoice register
 * (`SummaryRepo.invoiceRegister`) selects the same, so it matches `listInvoices`.
 */
export const SUMMARY_COLUMNS = `
  i.invoice_no AS "invoiceNo", i.type, i.status,
  i.customer_code AS "customerCode", c.name AS "customerName",
  i.invoice_date::text AS "invoiceDate", i.despatch_no AS "despatchNo",
  i.sales_order_no AS "salesOrderNo", ci.invoice_no AS "creditedInvoiceNo",
  i.on_account AS "onAccount", i.old_invoice_no AS "oldInvoiceNo",
  (SELECT ri.invoice_no FROM invoices ri WHERE ri.id = i.replacement_invoice_id)
    AS "replacementInvoiceNo",
  i.deposit_order_no AS "depositOrderNo", ${NOT_SENT} AS "notSent",
  (SELECT ${SEND_JSON} FROM invoice_sends s WHERE s.invoice_id = i.id
   ORDER BY s.sent_at DESC, s.id DESC LIMIT 1) AS "lastSent",
  i.customer_po AS "customerPo", i.currency_code AS "currencyCode",
  i.exchange_rate::float8 AS "exchangeRate",
  i.goods_total::float8 AS "goodsTotal", i.tax_total::float8 AS "taxTotal",
  i.total::float8 AS total, i.issued_at AS "issuedAt", i.posted_at AS "postedAt",
  i.exported_at AS "exportedAt", ${CHANGED_SINCE_EXPORT} AS "changedSinceExport",
  i.posting_ref AS "postingRef", i.period_year_no AS "periodYearNo", i.period_no AS "periodNo",
  i.created_at AS "createdAt",
  c.email AS "customerEmail", c.email_invoices AS "emailInvoices",
  coalesce(il.items, 0)::int AS "itemCount", coalesce(il.charges, 0)::float8 AS "chargesTotal",
  CASE WHEN i.status = 'pending' AND i.type <> 'credit_note' THEN (
    SELECT json_build_object(
      'customer', json_build_object('region', c.region, 'country', c.country),
      'customerTaxCode', c.tax_code,
      'address', json_build_object('region', ta.region, 'country', ta.country),
      'addressNumber', ta.number, 'ownTaxCode', ta.tax_code IS NOT NULL,
      'addressTaxCode', coalesce(ta.tax_code, (
        SELECT CASE WHEN pt.basis <> 'none' THEN pt.code END
        FROM tax_for_place(c.code, ta.region, ta.country) pt)),
      'addsPst', ta.tax_code IS NULL AND EXISTS (
        SELECT 1
        FROM tax_for_place(c.code, ta.region, ta.country) pt
        JOIN reference_codes pc ON pc.kind = 'tax_code' AND pc.code = pt.code
        JOIN reference_codes cc ON cc.kind = 'tax_code' AND cc.code = c.tax_code
        WHERE pt.basis = 'province' AND ${CHARGES_PST("pc")} AND NOT ${CHARGES_PST("cc")}),
      'lineTaxCodes', (SELECT coalesce(json_agg(DISTINCT tl.tax_code), '[]'::json)
                       FROM invoice_lines tl WHERE tl.invoice_id = i.id))
    FROM delivery_addresses ta
    WHERE ta.id = i.delivery_address_id AND (ta.region, ta.country) <> (c.region, c.country)
  ) END AS "taxCheck",
  CASE WHEN i.status = 'pending' AND i.type <> 'credit_note' THEN (
    SELECT json_build_object(
      'problem', found.problem, 'taxCode', tx.code, 'placeTaxCode', tp.place_code,
      'place', json_build_object('region', tx.region, 'country', tx.country),
      'addressNumber', tx.number)
    FROM (
      SELECT DISTINCT coalesce(tl.tax_code, ship_to_tax_code(c.code, i.delivery_address_id)) AS code,
             ta.number, ta.tax_code AS address_code,
             CASE WHEN ta.id IS NULL THEN c.region ELSE ta.region END AS region,
             CASE WHEN ta.id IS NULL THEN c.country ELSE ta.country END AS country
      FROM invoice_lines tl
      LEFT JOIN delivery_addresses ta ON ta.id = i.delivery_address_id
      WHERE tl.invoice_id = i.id AND tl.credited_line_id IS NULL
        AND tl.deposit_invoice_id IS NULL) tx
    CROSS JOIN LATERAL tax_code_problem(tx.code, tx.region, tx.country) tp
    CROSS JOIN LATERAL (
      SELECT CASE WHEN tx.code = c.tax_code AND tx.code IS DISTINCT FROM tx.address_code
                  THEN tp.problem
                  ELSE ${chosenTaxCodeProblem("tx.code", "tp.problem")} END AS problem) found
    WHERE found.problem IN ('no_code', 'no_rate', 'retired', 'wrong_tax', 'no_place_code')
    ORDER BY found.problem IN ('no_code', 'no_rate') DESC, tx.code NULLS FIRST
    LIMIT 1
  ) END AS "taxProblem",
  CASE WHEN i.status = 'pending' THEN (
    SELECT coalesce(json_agg(DISTINCT dd.invoice_no), '[]'::json)
    FROM invoice_lines dl JOIN invoices dd ON dd.id = dl.deposit_invoice_id
    WHERE dl.invoice_id = i.id AND dd.status = 'pending'
  ) ELSE '[]'::json END AS "depositsNotIssued",
  (i.status = 'pending' AND i.type <> 'credit_note'
   AND btrim(invoice_terms(i.type, coalesce(i.deposit_order_no, i.sales_order_no), c.code,
                           c.payment_terms)) = '')
    AS "termsMissing",
  (i.status = 'pending' AND i.type <> 'credit_note' AND c.po_required
   AND btrim(i.customer_po) = ''
   AND EXISTS (SELECT 1 FROM invoice_lines nl
               WHERE nl.invoice_id = i.id AND btrim(nl.customer_po) = ''
                 AND (NOT nl.is_charge OR coalesce(il.items, 0) = 0))) AS "poMissing",
  CASE WHEN i.po_waived_at IS NOT NULL THEN json_build_object(
    'reason', i.po_waived_reason, 'waivedAt', i.po_waived_at,
    'waivedBy', (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u
                 WHERE u.id = i.po_waived_by)) END AS "poWaived",
  CASE WHEN i.price_hold_at IS NOT NULL THEN json_build_object(
    'reason', i.price_hold_reason, 'heldAt', i.price_hold_at,
    'heldBy', (SELECT coalesce(nullif(u.name, ''), u.email) FROM auth_user u
               WHERE u.id = i.price_hold_by)) END AS "priceHold",
  CASE WHEN i.status = 'pending' AND i.type <> 'credit_note' THEN (
    SELECT coalesce(json_agg(ho.order_no ORDER BY ho.order_no), '[]'::json)
    FROM sales_orders ho
    WHERE ho.price_hold_at IS NOT NULL
      AND (ho.order_no = i.sales_order_no
           OR ho.order_no IN (SELECT hl.sales_order_no FROM invoice_lines hl
                              WHERE hl.invoice_id = i.id))
  ) ELSE '[]'::json END AS "heldOrderNos",
  ${INVOICE_PROBLEM_JSON} AS "deliveryProblem",
  ${INVOICE_NOT_DELIVERED_JSON} AS "notDelivered",
  CASE WHEN i.status = 'pending' AND i.type = 'invoice' AND i.despatch_no IS NOT NULL THEN (
    SELECT json_build_object('despatchNo', fd.despatch_no, 'freightTerms', fd.freight_terms,
                             'reason', fd.freight_reason)
    FROM despatch_notes fd
    JOIN invoice_lines fl ON fl.id = fd.freight_invoice_line_id AND fl.invoice_id = i.id
    WHERE fd.despatch_no = i.despatch_no AND fl.goods_value > 0
      AND fd.freight_terms IN ('collect', 'third_party')
  ) END AS "freightOthersPay",
  ${INVOICE_RETURNS_JSON} AS "returnsToCredit",
  CASE WHEN i.type = 'credit_note' OR i.despatch_no IS NULL THEN NULL
       WHEN EXISTS (SELECT 1 FROM despatch_proofs sp WHERE sp.despatch_no = i.despatch_no)
         THEN 'kept'
       WHEN i.status = 'pending' AND c.signed_bol_required THEN 'required' END AS "signedBol"`;

export const SUMMARY_FROM = `
  invoices i
  JOIN customers c ON c.code = i.customer_code
  LEFT JOIN invoices ci ON ci.id = i.credited_invoice_id
  LEFT JOIN LATERAL (
    SELECT count(*) FILTER (WHERE NOT is_charge) AS items,
           sum(goods_value) FILTER (WHERE is_charge) AS charges
    FROM invoice_lines WHERE invoice_id = i.id
  ) il ON true`;

/**
 * SQL: how many invoice line `l` was raised for, before anyone changed what it bills: of a BOL's
 * goods, what shipped. The most a pending invoice can bill of them.
 */
export const RAISED_QUANTITY = (l: string) => `
  coalesce((SELECT a.old_value::numeric FROM invoice_amendments a
            WHERE a.invoice_id = ${l}.invoice_id AND a.invoice_line_id = ${l}.id
              AND a.field = 'quantity'
            ORDER BY a.id LIMIT 1), ${l}.quantity)`;

/**
 * An invoice's lists as JSON columns, for the invoice `h.id`: its lines, the credit notes
 * against it, and the tax and price-unit codes its lines use.
 */
const DETAIL_LISTS = `
  ${jsonRows(
    `SELECT l.id, l.line_no AS "lineNo", l.sales_order_line_id AS "salesOrderLineId",
            l.despatch_line_id AS "despatchLineId", l.credited_line_id AS "creditedLineId",
            l.sales_order_charge_id AS "salesOrderChargeId",
            (SELECT di.invoice_no FROM invoices di WHERE di.id = l.deposit_invoice_id)
              AS "depositInvoiceNo",
            l.sales_order_no AS "orderNo", l.customer_po AS "customerPo", l.part_id AS "partId",
            p.part_no AS "partNo",
            (SELECT s.item_no FROM specs s WHERE s.id = v.spec_id) AS "specNo",
            v.version_no AS "versionNo",
            coalesce(l.kept_item ->> 'customerRef', v.customer_ref, '') AS "customerRef",
            l.delivery_ref AS "deliveryRef", l.description, l.quantity::float8 AS quantity,
            ${RAISED_QUANTITY("l")}::float8 AS "raisedQuantity",
            ${KEPT_QUANTITY("l")}::float8 AS "keptQuantity",
            l.price::float8 AS price, l.price_unit_code AS "priceUnitCode",
            l.goods_value::float8 AS "goodsValue", l.tax_code AS "taxCode",
            l.tax_rate_pct::float8 AS "taxRatePct", l.tax_value::float8 AS "taxValue",
            l.cost_price::float8 AS "costPrice", l.is_charge AS "isCharge",
            l.plussage_pct::float8 AS "plussagePct", l.discount_pct::float8 AS "discountPct",
            l.price_credit AS "priceCredit", l.tax_credit AS "taxCredit",
            l.tax_split AS "taxSplit", l.space_before AS "spaceBefore",
            l.added_by_hand AS "addedByHand",
            l.income_account AS "incomeAccount", coalesce(ia.description, '') AS "incomeAccountName",
            l.bills_ahead AS "billsAhead",
            coalesce((SELECT json_agg(json_build_object('palletId', ilp.pallet_id,
                                                        'quantity', ilp.quantity::float8)
                                      ORDER BY ilp.id)
                      FROM invoice_line_pallets ilp WHERE ilp.invoice_line_id = l.id),
                     '[]'::json) AS pallets,
            CASE WHEN l.is_charge THEN '[]'::jsonb
                 ELSE coalesce((SELECT ${LINE_PALLET_GROUPS("pdl")} FROM despatch_lines pdl
                                WHERE pdl.id = l.despatch_line_id), '[]'::jsonb)
            END AS "palletGroups",
            os.origin_country AS "originCountry",
            (coalesce(osl.order_type, '') = 'bought_in' OR coalesce(v.bought_in, true)) AS "boughtIn"
     FROM invoice_lines l LEFT JOIN parts p ON p.id = l.part_id
     LEFT JOIN spec_versions v ON v.id = p.spec_version_id
     LEFT JOIN specs os ON os.id = v.spec_id
     LEFT JOIN sales_order_lines osl ON osl.id = l.sales_order_line_id
     LEFT JOIN reference_codes ia ON ia.kind = l.income_account_k AND ia.code = l.income_account
     WHERE l.invoice_id = h.id`,
    `x."lineNo"`,
  )} AS lines,
  ${jsonRows(
    `SELECT ${SUMMARY_COLUMNS} FROM ${SUMMARY_FROM} WHERE i.credited_invoice_id = h.id`,
    `x."invoiceNo"`,
  )} AS "creditNotes",
  (SELECT coalesce(json_agg(${SEND_JSON} ORDER BY s.sent_at DESC, s.id DESC), '[]'::json)
   FROM invoice_sends s WHERE s.invoice_id = h.id) AS sends,
  ${jsonRows(
    `SELECT rc.kind, rc.code, rc.description, rc.attributes
     FROM reference_codes rc
     WHERE (rc.kind = 'tax_code'
            AND rc.code IN (SELECT tax_code FROM invoice_lines WHERE invoice_id = h.id))
        OR (rc.kind = 'unit'
            AND rc.code IN (SELECT price_unit_code FROM invoice_lines WHERE invoice_id = h.id))`,
    "x.kind, x.code",
  )} AS codes`;

const DetailExtra = Schema.Struct({
  id: Schema.Int,
  deliveryAddressId: Schema.NullOr(Schema.Int),
  narrative: Schema.String,
  amendedOn: Schema.NullOr(Schema.String),
  goodsBack: Schema.NullOr(GoodsBack),
  replacesCreditNos: Schema.Array(Schema.Int),
  sends: Schema.Array(StoredSend),
  depositUsed: Schema.Number,
  depositUsedTax: Schema.Number,
  depositLeft: Schema.Number,
  depositUsedOn: Schema.Array(Schema.Int),
  invoiceOnly: Schema.Boolean,
  haulier: Schema.String,
  noteNo: Schema.String,
  creditRef: Schema.String,
  despatchedOn: Schema.NullOr(Schema.String),
  grossWeight: Schema.NullOr(Schema.Number),
  netWeight: Schema.NullOr(Schema.Number),
  volume: Schema.NullOr(Schema.Number),
  stillages: Schema.NullOr(Schema.Int),
  shipsTo: Schema.String,
  usInvoiceOrigin: Schema.String,
  usInvoiceMaker: Schema.String,
});
const decodeExtras = Schema.decodeUnknownEffect(Schema.Array(DetailExtra));

/**
 * Invoice persistence shared by invoicing and despatch: headers, lines with their values,
 * totals, locking and reads. Methods join the caller's transaction.
 */
export class InvoiceStore extends Context.Service<
  InvoiceStore,
  {
    /**
     * The rate of a tax code (`attributes.ratePct`); no code, or a code with no rate, = 0.
     * Raising a pending invoice may use it; issuing refuses a line whose code has no rate
     * (`fillMissingTax`), so a code nobody gave a rate never bills 0% tax by accident.
     */
    readonly taxRate: (taxCode: string | null) => Effect.Effect<number>;
    /** The rate of a tax code; fails with `InvalidState` when the code has no rate. */
    readonly requireTaxRate: (taxCode: string) => Effect.Effect<number, InvalidState>;
    /** Insert a header; returns the invoice id. */
    readonly insertHeader: (input: InvoiceHeaderInput) => Effect.Effect<number, never, CurrentUser>;
    readonly insertLine: (input: InvoiceLineInput) => Effect.Effect<number>;
    /**
     * Recompute goods, tax and total from the lines. A pending document's tax is worked out for
     * each tax on its total first (`settleTax`); an issued one keeps its lines' tax, unless
     * `retax` says an amendment changed what it charges.
     */
    readonly refreshTotals: (
      invoiceId: number,
      options?: { readonly retax: boolean },
    ) => Effect.Effect<void>;
    /**
     * Take the deposits of the orders a pending invoice bills off it, then recompute its totals.
     * After anything that changes what a pending invoice bills (`applyDeposits.ts`).
     */
    readonly applyDeposits: (invoiceId: number) => Effect.Effect<void>;
    /**
     * Before an invoice is issued: give each line with no tax code the tax code it should
     * have had (the delivery address's or its province's, else the customer's) at that code's
     * rate, and redo the totals. Fails with `InvalidState` naming the customer when neither has one, so an
     * invoice never goes out at 0% by accident; an exempt customer has a zero-rated code.
     * Credit note lines that credit an invoice line keep that line's tax.
     *
     * Also refuses, with `InvalidState`, a line whose tax code has no rate set (as codes
     * imported from OrderlineBOX can arrive), and charges the rate on a line raised at 0%
     * while its code had no rate, once the code has one.
     */
    readonly fillMissingTax: (invoice: LockedInvoice) => Effect.Effect<void, InvalidState>;
    /** Read and lock invoices by number; missing numbers are absent from the result. */
    readonly lockMany: (
      invoiceNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<LockedInvoice>>;
    readonly lock: (invoiceNo: number) => Effect.Effect<LockedInvoice, NotFound>;
    readonly summaries: (
      invoiceNos: ReadonlyArray<number>,
    ) => Effect.Effect<ReadonlyArray<InvoiceSummary>>;
    readonly get: (invoiceNo: number) => Effect.Effect<InvoiceDetail, NotFound>;
    readonly list: (input: ListInvoicesPayload) => Effect.Effect<ReadonlyArray<InvoiceSummary>>;
  }
>()("rl-one/invoicing/InvoiceStore") {
  static readonly layer = Layer.effect(
    InvoiceStore,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const summarySelect = sql.literal(`SELECT ${SUMMARY_COLUMNS} FROM ${SUMMARY_FROM}`);

      const taxRate = Effect.fn("InvoiceStore.taxRate")(function* (taxCode: string | null) {
        if (taxCode === null) return 0;
        const rows = yield* sql`
          SELECT (attributes->>'ratePct')::float8 AS rate
          FROM reference_codes WHERE kind = 'tax_code' AND code = ${taxCode}
        `.pipe(Effect.flatMap(decodeRates), Effect.orDie);
        return rows[0]?.rate ?? 0;
      });

      const requireTaxRate = Effect.fn("InvoiceStore.requireTaxRate")(function* (taxCode: string) {
        const rows = yield* sql`
          SELECT (attributes->>'ratePct')::float8 AS rate
          FROM reference_codes WHERE kind = 'tax_code' AND code = ${taxCode}
        `.pipe(Effect.flatMap(decodeRates), Effect.orDie);
        const rate = rows[0]?.rate ?? null;
        if (rate === null) {
          return yield* new InvalidState({
            entity: "TaxCode",
            key: taxCode,
            message: `Tax code ${taxCode} has no rate. Set its rate on Setup > Codes (0 for a zero-rated code) first`,
          });
        }
        return rate;
      });

      const insertHeader = Effect.fn("InvoiceStore.insertHeader")(function* (
        input: InvoiceHeaderInput,
      ) {
        const createdBy = yield* actorId;
        const rows = yield* sql`
          INSERT INTO invoices (invoice_no, type, customer_code, delivery_address_id, despatch_no,
                                sales_order_no, credited_invoice_id, invoice_date, customer_po,
                                narrative, currency_code, exchange_rate, goods_back,
                                created_by, haulier, note_no, credit_ref, invoice_only,
                                on_account, old_invoice_no, deposit_order_no)
          VALUES (${input.invoiceNo}, ${input.type}, ${input.customerCode},
                  ${input.deliveryAddressId}, ${input.despatchNo}, ${input.salesOrderNo},
                  ${input.creditedInvoiceId},
                  coalesce(${input.invoiceDate}::date, current_date), ${input.customerPo},
                  ${input.narrative}, ${input.currencyCode},
                  ${input.currencyCode === "CAD" ? null : input.exchangeRate},
                  ${input.goodsBack ?? null},
                  ${createdBy},
                  ${input.haulier ?? ""}, ${input.noteNo ?? ""}, ${input.creditRef ?? ""},
                  ${input.invoiceOnly ?? true}, ${input.onAccount ?? false},
                  ${input.oldInvoiceNo ?? ""}, ${input.depositOrderNo ?? null})
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows[0]!.id;
      });

      const insertLine = Effect.fn("InvoiceStore.insertLine")(function* (input: InvoiceLineInput) {
        const plussage = input.plussagePct ?? 0;
        const discount = input.discountPct ?? 0;
        const rows = yield* sql`
          INSERT INTO invoice_lines (invoice_id, line_no, sales_order_line_id, despatch_line_id,
                                     credited_line_id, sales_order_charge_id, part_id,
                                     description, quantity, price, price_unit_code, goods_value,
                                     tax_code, tax_rate_pct, tax_value, cost_price, is_charge,
                                     plussage_pct, discount_pct, price_credit, sales_order_no,
                                     customer_po, space_before, income_account, bills_ahead,
                                     prebill_released_qty, added_by_hand, delivery_ref,
                                     tax_credit, tax_split, deposit_invoice_id, charge_type,
                                     charge_for)
          SELECT ${input.invoiceId}, ${input.lineNo}, ${input.salesOrderLineId ?? null},
                 ${input.despatchLineId ?? null}, ${input.creditedLineId ?? null},
                 ${input.salesOrderChargeId ?? null}, ${input.partId ?? null},
                 ${input.description}, g.quantity, g.price, ${input.priceUnitCode},
                 g.goods, ${input.taxCode}, ${input.taxRatePct},
                 coalesce(${input.taxValue ?? null}::numeric,
                          round(g.goods * ${input.taxRatePct}::numeric / 100, 2)),
                 ${input.costPrice}, ${input.isCharge}, ${plussage}, ${discount},
                 ${input.priceCredit ?? false}, ${input.salesOrderNo ?? null},
                 ${input.customerPo ?? ""},
                 coalesce(${input.spaceBefore ?? null}::boolean,
                          ${input.isCharge}
                          AND EXISTS (SELECT 1 FROM invoice_lines g
                                      WHERE g.invoice_id = ${input.invoiceId}
                                        AND NOT g.is_charge AND g.line_no < ${input.lineNo})
                          AND NOT EXISTS (SELECT 1 FROM invoice_lines c
                                          WHERE c.invoice_id = ${input.invoiceId}
                                            AND c.is_charge AND c.line_no < ${input.lineNo})),
                 coalesce(${input.incomeAccount ?? null}::text,
                          (SELECT cl.income_account FROM invoice_lines cl
                           WHERE cl.id = ${input.creditedLineId ?? null}::integer),
                          -- An account retired since it was mapped is passed over.
                          (SELECT oa.code FROM part_accounts pa
                           JOIN reference_codes oa ON oa.kind = 'income_account'
                             AND oa.code = pa.own_income AND oa.active
                           WHERE pa.part_id = ${input.partId ?? null}::integer),
                          (SELECT ca.code FROM sales_order_charges ch
                           JOIN reference_codes ct
                             ON ct.kind = ch.charge_type_k AND ct.code = ch.charge_type
                           JOIN reference_codes ca ON ca.kind = 'income_account'
                             AND ca.code = ct.attributes ->> 'incomeAccount' AND ca.active
                           WHERE ch.id = ${input.salesOrderChargeId ?? null}::integer),
                          (SELECT r.income_account FROM income_account_rules r
                           JOIN reference_codes ra ON ra.kind = r.income_account_k
                             AND ra.code = r.income_account AND ra.active
                           WHERE r.applies_to || ':' || r.style_no = CASE
                             WHEN ${input.salesOrderChargeId ?? null}::integer IS NOT NULL
                               THEN 'orderCharge:'
                             WHEN ${input.chargeFor ?? null}::text IS NOT NULL
                               THEN ${input.chargeFor ?? null}::text || ':'
                             ELSE (SELECT coalesce('style:' || st.style_no, 'noStyle:')
                                   FROM parts p
                                   LEFT JOIN spec_versions v ON v.id = p.spec_version_id
                                   LEFT JOIN styles st ON st.id = v.style_id
                                   WHERE p.id = ${input.partId ?? null}::integer)
                           END),
                          (SELECT a.code FROM reference_codes a
                           WHERE a.kind = 'income_account' AND a.active
                             AND a.attributes @> '{"isDefault": true}')),
                 ${input.billsAhead ?? false}, ${input.prebillReleasedQty ?? 0},
                 ${input.addedByHand ?? false},
                 -- As the order line has it now: a later release changes the order line, not
                 -- what this invoice was for.
                 coalesce(${input.deliveryRef || null}::text,
                          (SELECT cl.delivery_ref FROM invoice_lines cl
                           WHERE cl.id = ${input.creditedLineId ?? null}::integer),
                          (SELECT ol.delivery_ref FROM sales_order_lines ol
                           WHERE ol.id = ${input.salesOrderLineId ?? null}::integer), ''),
                 ${input.taxCredit ?? false},
                 ${input.taxSplit ? JSON.stringify(input.taxSplit) : null}::jsonb,
                 ${input.depositInvoiceId ?? null}::integer,
                 coalesce(${input.chargeType ?? null}::text,
                          (SELECT ch.charge_type FROM sales_order_charges ch
                           WHERE ch.id = ${input.salesOrderChargeId ?? null}::integer),
                          (SELECT cl.charge_type FROM invoice_lines cl
                           WHERE cl.id = ${input.creditedLineId ?? null}::integer)),
                 coalesce(${input.chargeFor ?? null}::text,
                          (SELECT cl.charge_for FROM invoice_lines cl
                           WHERE cl.id = ${input.creditedLineId ?? null}::integer))
          FROM (
            -- The quantity and price as stored (2 and 4 decimals), so the printed price times
            -- the printed quantity comes to the goods value.
            SELECT p.price, p.quantity,
                   coalesce(
                     ${input.goodsValue ?? null}::numeric,
                     round(priced_value(p.quantity, p.price,
                                        ${input.priceUnitCode})
                           * (1 + ${plussage}::numeric / 100)
                           * (1 - ${discount}::numeric / 100), 2)) AS goods
            FROM (SELECT round(${input.price}::numeric, 4) AS price,
                         round(${input.quantity}::numeric, 2) AS quantity) p
          ) g
          RETURNING id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        return rows[0]!.id;
      });

      const sumLines = (invoiceId: number) =>
        sql`
          UPDATE invoices
          SET goods_total = s.goods, tax_total = s.tax, total = s.goods + s.tax
          FROM (SELECT coalesce(sum(goods_value), 0) AS goods, coalesce(sum(tax_value), 0) AS tax
                FROM invoice_lines WHERE invoice_id = ${invoiceId}) s
          WHERE id = ${invoiceId}
        `.pipe(Effect.asVoid, Effect.orDie);

      const refreshTotals = Effect.fn("InvoiceStore.refreshTotals")(function* (
        invoiceId: number,
        { retax }: { readonly retax: boolean } = { retax: false },
      ) {
        const [pending] = yield* sql`
          SELECT id FROM invoices WHERE id = ${invoiceId} AND status = 'pending'
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (pending || retax) yield* settleTax(sql, invoiceId);
        yield* sumLines(invoiceId);
      });

      const applyDeposits = (invoiceId: number) =>
        settleTax(sql, invoiceId, { deposits: false }).pipe(
          Effect.andThen(takeDepositsOff(sql, insertLine, invoiceId)),
          Effect.andThen(refreshTotals(invoiceId)),
          Effect.withSpan("InvoiceStore.applyDeposits"),
        );

      /** Lines with no tax code take the delivery address's or its province's, else the customer's. */
      const fillFromAccount = Effect.fn("InvoiceStore.fillFromAccount")(function* (
        invoice: LockedInvoice,
      ) {
        const [account] = yield* sql`
          SELECT ship_to_tax_code(c.code, ${invoice.deliveryAddressId}) AS "taxCode"
          FROM customers c
          WHERE c.code = ${invoice.customerCode}
        `.pipe(Effect.flatMap(decodeTaxCodes), Effect.orDie);
        const taxCode = account?.taxCode ?? null;
        if (taxCode === null) {
          return yield* new InvalidState({
            entity: "Invoice",
            key: String(invoice.invoiceNo),
            message: `Invoice ${invoice.invoiceNo} has no tax code, and customer ${invoice.customerCode} has none set. Set the customer's tax code (a zero-rated one if they are exempt), then issue it again`,
          });
        }
        const rate = yield* requireTaxRate(taxCode);
        yield* sql`
          UPDATE invoice_lines
          SET tax_code = ${taxCode}, tax_rate_pct = ${rate},
              tax_value = round(goods_value * ${rate}::numeric / 100, 2)
          WHERE invoice_id = ${invoice.id} AND tax_code IS NULL AND credited_line_id IS NULL
        `.pipe(Effect.orDie);
        yield* refreshTotals(invoice.id);
      });

      const fillMissingTax = Effect.fn("InvoiceStore.fillMissingTax")(function* (
        invoice: LockedInvoice,
      ) {
        const [missing] = yield* sql`
          SELECT count(*)::int AS count FROM invoice_lines
          WHERE invoice_id = ${invoice.id} AND tax_code IS NULL AND credited_line_id IS NULL
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        if (missing && missing.count > 0) yield* fillFromAccount(invoice);

        // Every code charged must have a rate: a code with none (an OrderlineBOX code the
        // import created without one) would bill 0% tax with no warning.
        const unrated = yield* sql`
          SELECT l.tax_code AS "taxCode",
                 string_agg(l.line_no::text, ', ' ORDER BY l.line_no) AS "lineNos"
          FROM invoice_lines l
          LEFT JOIN reference_codes t ON t.kind = 'tax_code' AND t.code = l.tax_code
          WHERE l.invoice_id = ${invoice.id} AND l.credited_line_id IS NULL
            AND l.tax_code IS NOT NULL AND (t.attributes->>'ratePct') IS NULL
          GROUP BY l.tax_code ORDER BY l.tax_code
        `.pipe(Effect.flatMap(decodeUnrated), Effect.orDie);
        if (unrated.length > 0) {
          const list = unrated.map((u) => `${u.taxCode} (line ${u.lineNos})`).join(", ");
          return yield* new InvalidState({
            entity: "Invoice",
            key: String(invoice.invoiceNo),
            message: `Invoice ${invoice.invoiceNo} uses tax codes with no rate: ${list}. Set each code's rate on Setup > Codes (0 for a zero-rated code), then issue it again`,
          });
        }
        // A line raised while its code had no rate was charged 0%: charge the code's rate now.
        const recharged = yield* sql`
          UPDATE invoice_lines l
          SET tax_rate_pct = (t.attributes->>'ratePct')::numeric,
              tax_value = round(l.goods_value * (t.attributes->>'ratePct')::numeric / 100, 2)
          FROM reference_codes t
          WHERE l.invoice_id = ${invoice.id} AND l.credited_line_id IS NULL
            AND t.kind = 'tax_code' AND t.code = l.tax_code
            AND l.tax_rate_pct = 0 AND (t.attributes->>'ratePct')::numeric > 0
          RETURNING l.id
        `.pipe(Effect.flatMap(decodeIds), Effect.orDie);
        if (recharged.length > 0) yield* refreshTotals(invoice.id);
      });

      const lockMany = (invoiceNos: ReadonlyArray<number>) =>
        invoiceNos.length === 0
          ? Effect.succeed([] as ReadonlyArray<LockedInvoice>)
          : sql`
              SELECT id, invoice_no AS "invoiceNo", type, status, customer_code AS "customerCode",
                     delivery_address_id AS "deliveryAddressId",
                     sales_order_no AS "salesOrderNo", customer_po AS "customerPo",
                     currency_code AS "currencyCode",
                     exchange_rate::float8 AS "exchangeRate",
                     deposit_order_no AS "depositOrderNo"
              FROM invoices WHERE invoice_no IN ${sql.in(invoiceNos)}
              ORDER BY invoice_no
              FOR UPDATE
            `.pipe(
              Effect.flatMap(decodeLocked),
              Effect.orDie,
              Effect.withSpan("InvoiceStore.lockMany"),
            );

      const lock = Effect.fn("InvoiceStore.lock")(function* (invoiceNo: number) {
        const [row] = yield* lockMany([invoiceNo]);
        if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
        return row;
      });

      const summaries = (invoiceNos: ReadonlyArray<number>) =>
        invoiceNos.length === 0
          ? Effect.succeed([] as ReadonlyArray<InvoiceSummary>)
          : sql`${summarySelect} WHERE i.invoice_no IN ${sql.in(invoiceNos)} ORDER BY i.invoice_no`.pipe(
              Effect.flatMap(decodeSummaries),
              Effect.orDie,
            );

      /** The invoice, its lines, credit notes and printed addresses, in one statement. */
      const get = Effect.fn("InvoiceStore.get")(function* (invoiceNo: number) {
        const [row] = yield* sql`
          WITH h AS (SELECT id FROM invoices WHERE invoice_no = ${invoiceNo})
          SELECT ${sql.literal(SUMMARY_COLUMNS)},
                 i.id, i.delivery_address_id AS "deliveryAddressId", i.narrative,
                 (SELECT to_char(max(ia.amended_at) AT TIME ZONE ${BUSINESS_TIME_ZONE},
                                 'YYYY-MM-DD')
                  FROM invoice_amendments ia
                  -- What it doesn't print, and its voiding, make it no newer a copy.
                  WHERE ia.invoice_id = i.id AND i.status <> 'pending'
                    -- Nor what changed before it was issued: nobody has an older copy.
                    AND (i.issued_at IS NULL OR ia.amended_at >= i.issued_at)
                    AND ia.field NOT IN ('status', 'costPrice', 'incomeAccount')) AS "amendedOn",
                 -- Goods that came back on a return of their BOL: the return says where they went.
                 CASE WHEN EXISTS (SELECT 1 FROM customer_returns cr
                                   WHERE cr.credit_note_id = i.id AND cr.cancelled_at IS NULL)
                      THEN 'on_return' ELSE i.goods_back END AS "goodsBack",
                 (SELECT coalesce(json_agg(cn.invoice_no ORDER BY cn.invoice_no), '[]'::json)
                  FROM invoices cn WHERE cn.replacement_invoice_id = i.id
                    AND cn.status <> 'void') AS "replacesCreditNos",
                 ${sql.literal(DEPOSIT_USED("i.id"))}::float8 AS "depositUsed",
                 ${sql.literal(DEPOSIT_USED_TAX("i.id"))}::float8 AS "depositUsedTax",
                 ${sql.literal(DEPOSIT_LEFT("i"))}::float8 AS "depositLeft",
                 (SELECT coalesce(json_agg(DISTINCT ui.invoice_no), '[]'::json)
                  FROM invoice_lines ul JOIN invoices ui ON ui.id = ul.invoice_id
                  WHERE ul.deposit_invoice_id = i.id AND ui.status <> 'void')
                   AS "depositUsedOn",
                 i.invoice_only AS "invoiceOnly",
                 coalesce(nullif(i.haulier, ''), d.haulier, '') AS haulier,
                 i.note_no AS "noteNo", i.credit_ref AS "creditRef",
                 d.despatch_date::text AS "despatchedOn",
                 d.gross_weight::float8 AS "grossWeight", d.net_weight::float8 AS "netWeight",
                 d.volume::float8 AS volume,
                 CASE WHEN d.despatch_no IS NULL THEN NULL
                      ELSE coalesce(d.pallet_count,
                                    (SELECT count(DISTINCT dp.pallet_id)::int
                                     FROM despatch_lines dl
                                     JOIN despatch_pallets dp ON dp.despatch_line_id = dl.id
                                     WHERE dl.despatch_no = d.despatch_no))
                 END AS stillages,
                 -- Kept at issue (the keep_invoice_account trigger); the account's until then.
                 CASE WHEN i.bill_to IS NOT NULL
                      THEN (SELECT coalesce(${sql.literal(ADDRESS_COUNTRY("k"))}, '')
                            FROM jsonb_to_record(coalesce(i.ship_to, i.bill_to))
                              AS k(country text, region text))
                      WHEN da.id IS NULL THEN ${sql.literal(ADDRESS_COUNTRY("c"))}
                      ELSE ${sql.literal(ADDRESS_COUNTRY("da"))} END AS "shipsTo",
                 (SELECT us_invoice_origin FROM company_settings) AS "usInvoiceOrigin",
                 (SELECT us_invoice_maker FROM company_settings) AS "usInvoiceMaker",
                 coalesce(i.bill_to, ${sql.literal(addressJson("c", "c.name"))}) AS "invoiceAddress",
                 CASE WHEN i.bill_to IS NOT NULL THEN i.ship_to
                      WHEN d.kept_address IS NOT NULL THEN ${sql.literal(KEPT_SHIP_TO)}
                      WHEN da.id IS NOT NULL
                      THEN ${sql.literal(addressJson("da", "coalesce(nullif(da.name, ''), c.name)"))}
                 END AS "deliveryAddress",
                 coalesce(i.payment_terms, invoice_terms(i.type, coalesce(i.deposit_order_no, i.sales_order_no),
                                                         c.code, c.payment_terms)) AS "paymentTerms",
                 coalesce(i.customer_tax_number, c.tax_number) AS "customerTaxNumber",
                 -- A credit note takes the rep of the invoice it credits.
                 (SELECT jsonb_build_object('code', r.code,
                                            'name', coalesce(nullif(r.description, ''), r.code))
                  FROM reference_codes r
                  WHERE r.kind = 'rep'
                    AND r.code = CASE WHEN i.bill_to IS NOT NULL THEN i.rep_code
                                      WHEN ci.bill_to IS NOT NULL THEN ci.rep_code
                                      ELSE c.rep_code END) AS rep,
                 ${sql.literal(DETAIL_LISTS)}
          FROM h, ${sql.literal(SUMMARY_FROM)}
          LEFT JOIN delivery_addresses da ON da.id = i.delivery_address_id
          LEFT JOIN despatch_notes d ON d.despatch_no = i.despatch_no
          WHERE i.id = h.id
        `.pipe(Effect.orDie);
        if (!row) return yield* new NotFound({ entity: "Invoice", key: String(invoiceNo) });
        const [summary] = yield* decodeSummaries([row]).pipe(Effect.orDie);
        const [extra] = yield* decodeExtras([row]).pipe(Effect.orDie);
        const [printed] = yield* decodePrinted([row]).pipe(Effect.orDie);
        const stored = yield* decodeJsonLines(row.lines);
        // What the customs of the United States asks of an invoice; a credit note is not one.
        const toUnitedStates = extra!.shipsTo === "US" && summary!.type === "invoice";
        const lines = stored.map(({ originCountry, boughtIn, ...line }) => ({
          ...line,
          originMarks:
            toUnitedStates && !line.isCharge && line.partId !== null
              ? originMarks({ originCountry, boughtIn }, extra!)
              : [],
        }));
        const creditNotes = yield* decodeJsonSummaries(row.creditNotes);
        const codes = yield* decodeJsonCodes(row.codes);
        const units = [...new Set(lines.map((l) => l.priceUnitCode))];
        const taxInfo = new Map<string, TaxCodeInfo>();
        for (const row of codes) {
          if (row.kind !== "tax_code") continue;
          const attributes = yield* decodeTaxAttributes(row.attributes).pipe(
            Effect.orElseSucceed(() => ({ ratePct: -1 })),
          );
          taxInfo.set(row.code, { code: row.code, description: row.description, attributes });
        }
        const priceUnits = units.map((code) => {
          const row = codes.find((c) => c.kind === "unit" && c.code === code);
          const per = row?.attributes.perValue;
          return {
            code,
            description: row?.description ?? code,
            perValue: typeof per === "number" ? per : 1,
          };
        });
        const detail: InvoiceDetail = {
          ...summary!,
          invoiceAddress: printed!.invoiceAddress,
          deliveryAddress: printed!.deliveryAddress,
          paymentTerms: printed!.paymentTerms,
          dueOn:
            summary!.type === "credit_note"
              ? null
              : (dueDate(printed!.paymentTerms, summary!.invoiceDate) as InvoiceDetail["dueOn"]),
          customerTaxNumber: printed!.customerTaxNumber,
          rep: printed!.rep,
          taxes:
            summary!.type === "credit_note"
              ? printedBases(taxBreakdown(lines, taxInfo), lines.length)
              : taxBreakdown(lines, taxInfo),
          priceUnits,
          deliveryAddressId: extra!.deliveryAddressId,
          narrative: extra!.narrative,
          amendedOn: extra!.amendedOn as InvoiceDetail["amendedOn"],
          goodsBack: extra!.goodsBack,
          replacesCreditNos: extra!.replacesCreditNos,
          sends: extra!.sends,
          deposit:
            summary!.depositOrderNo === null
              ? null
              : {
                  used: extra!.depositUsed,
                  usedTax: extra!.depositUsedTax,
                  left: extra!.depositLeft,
                  usedOn: extra!.depositUsedOn,
                },
          invoiceOnly: extra!.invoiceOnly,
          haulier: extra!.haulier,
          noteNo: extra!.noteNo,
          creditRef: extra!.creditRef,
          despatchedOn: extra!.despatchedOn as InvoiceDetail["despatchedOn"],
          grossWeight: extra!.grossWeight,
          netWeight: extra!.netWeight,
          volume: extra!.volume,
          stillages: extra!.stillages,
          weightPerPallet:
            toUnitedStates && extra!.grossWeight !== null && (extra!.stillages ?? 0) > 0
              ? Math.round((extra!.grossWeight / extra!.stillages!) * 10) / 10
              : null,
          lines: lines.map(({ taxSplit, ...line }) => ({
            ...line,
            taxParts: lineTaxParts({ ...line, taxSplit }, taxInfo).map((part) => ({
              name: part.name,
              taxValue: part.value,
            })),
          })),
          creditNotes,
        };
        return detail;
      });

      const list = (input: ListInvoicesPayload) => {
        const filters = [
          ...(input.customerCode === undefined
            ? []
            : [sql`i.customer_code = ${input.customerCode}`]),
          ...(input.type === undefined ? [] : [sql`i.type = ${input.type}`]),
          ...(input.status === undefined ? [] : [sql`i.status = ${input.status}`]),
          ...(input.from === undefined ? [] : [sql`i.invoice_date >= ${input.from}::date`]),
          ...(input.to === undefined ? [] : [sql`i.invoice_date <= ${input.to}::date`]),
          ...(input.salesOrderNo === undefined
            ? []
            : [
                // A despatch of several orders has no single order on its header: match
                // its lines too. A UNION, not an OR, so each arm can use its index.
                sql`i.id IN (SELECT id FROM invoices WHERE sales_order_no = ${input.salesOrderNo}
                             UNION
                             SELECT ol.invoice_id FROM sales_order_lines sol
                             JOIN invoice_lines ol ON ol.sales_order_line_id = sol.id
                             WHERE sol.order_no = ${input.salesOrderNo}
                             UNION
                             SELECT id FROM invoices WHERE deposit_order_no = ${input.salesOrderNo})`,
              ]),
          ...(input.partId === undefined
            ? []
            : [
                sql`EXISTS (SELECT 1 FROM invoice_lines pl
                            WHERE pl.invoice_id = i.id AND pl.part_id = ${input.partId})`,
              ]),
          ...(input.notSent === true ? [sql.literal(NOT_SENT)] : []),
          ...(input.fromInvoiceNo === undefined
            ? []
            : [sql`i.invoice_no >= ${input.fromInvoiceNo}`]),
          ...(input.toInvoiceNo === undefined ? [] : [sql`i.invoice_no <= ${input.toInvoiceNo}`]),
        ];
        const order =
          input.order === "invoiceNo"
            ? sql`i.invoice_no`
            : sql`i.invoice_date DESC, i.created_at DESC, i.invoice_no DESC`;
        return sql`
          ${summarySelect}
          WHERE ${sql.and(filters)}
          ORDER BY ${order}
          LIMIT ${Math.min(input.limit ?? 100, 500)} OFFSET ${input.offset ?? 0}
        `.pipe(Effect.flatMap(decodeSummaries), Effect.orDie, Effect.withSpan("InvoiceStore.list"));
      };

      return InvoiceStore.of({
        taxRate,
        requireTaxRate,
        insertHeader,
        insertLine,
        refreshTotals,
        applyDeposits,
        fillMissingTax,
        lockMany,
        lock,
        summaries,
        get,
        list,
      });
    }),
  );
}
