import type { CustomerCode, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import { monthKey, todayIso } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { keys, RlOneClient } from "@/rpc-client";

/**
 * Atoms for the invoicing screens. Every mutation here passes `invoicesKey`, so the
 * register and an open invoice refetch after issuing or posting invoices.
 */

export const invoicesKey = "invoices";
export const invoiceKey = (invoiceNo: number) => `invoice:${invoiceNo}`;

/** The register covers this many calendar months, the current one included. */
export const HISTORY_MONTHS = 12;

/** First day of the oldest month in the register window. */
export const historyStart = (today = todayIso()) => `${monthKey(today, -(HISTORY_MONTHS - 1))}-01`;

/** A despatch raises an invoice, so the register refetches on `despatchKey` too. */
const registerKeys = { reactivityKeys: [invoicesKey, despatchKey] };

/**
 * The invoice register: every invoice and credit note dated in the last twelve months,
 * plus anything older that accounting still has open (to issue or post), newest first,
 * in one call.
 */
export const invoiceRegisterAtom = (today: string) =>
  RlOneClient.query("invoiceRegister", { from: historyStart(today) as IsoDate }, registerKeys);

/**
 * The register's headline figures (invoiced by month, the issue and posting queues, this
 * month by type, the top seven customers), worked out by the server over the same window.
 * The invoices screen and the dashboard share it.
 */
export const invoiceSummaryAtom = (today: string) =>
  RlOneClient.query(
    "invoiceSummary",
    { asOf: today as IsoDate, months: HISTORY_MONTHS, topCustomers: 7 },
    registerKeys,
  );

/** The register between two invoice dates, either left out: as far back as there are invoices. */
export const datedInvoicesQuery = (dates: { readonly from?: IsoDate; readonly to?: IsoDate }) =>
  wholeListAtom("pageInvoices", dates, {
    ...registerKeys,
    rowKey: (invoice) => invoice.invoiceNo,
  });

export const invoiceAtom = (invoiceNo: number) =>
  RlOneClient.query(
    "getInvoice",
    { invoiceNo },
    { reactivityKeys: [invoicesKey, invoiceKey(invoiceNo)] },
  );

/** The account record, for a manual invoice's defaults (its tax code and currency). */
export const invoiceCustomerAtom = (code: string) =>
  RlOneClient.query("getCustomer", { code: code as CustomerCode }, { timeToLive: "5 minutes" });

export const issueInvoicesMutation = RlOneClient.mutation("issueInvoices");
export const markInvoicesPostedMutation = RlOneClient.mutation("markInvoicesPosted");
export const createManualInvoiceMutation = RlOneClient.mutation("createManualInvoice");
export const createCreditNoteMutation = RlOneClient.mutation("createCreditNote");
/** A credit note for a customer, against no invoice in RL One. */
export const createCreditOnAccountMutation = RlOneClient.mutation("createCreditOnAccount");
/** A deposit on an open order, and what is left of one carried to another order. */
export const createDepositMutation = RlOneClient.mutation("createDeposit");
export const moveDepositMutation = RlOneClient.mutation("moveDeposit");
/** Records that invoices went to their customers. */
export const markInvoicesSentMutation = RlOneClient.mutation("markInvoicesSent");
/** Names the invoice raised in place of the one a credit note credits. */
export const setCreditReplacementMutation = RlOneClient.mutation("setCreditReplacement");
/** Posted invoices back to awaiting posting, with a reason. */
export const undoInvoicesPostedMutation = RlOneClient.mutation("undoInvoicesPosted");
/** Accounting has these as they are now: an export file, or corrected in QuickBooks. */
export const markInvoicesExportedMutation = RlOneClient.mutation("markInvoicesExported");
export const voidInvoiceMutation = RlOneClient.mutation("voidInvoice");
/** Puts a pending invoice on hold for a price dispute, or clears it. */
export const setInvoicePriceHoldMutation = RlOneClient.mutation("setInvoicePriceHold");
/** Correct a pending invoice (prices, tax codes, POs, notes) before it is issued. */
export const updatePendingInvoiceMutation = RlOneClient.mutation("updatePendingInvoice");
/** What a manual invoice line for a part starts from (price, unit, cost); read on demand. */
export const lineDefaultsMutation = RlOneClient.lookup("manualInvoiceLineDefaults");

/**
 * The customer's open orders with something left to invoice ("Our order no." on a manual
 * invoice): lines billed ahead of despatch, one-off charges.
 */
export const invoiceableOrdersAtom = (customerCode: string) =>
  RlOneClient.query(
    "invoiceableOrders",
    { customerCode: customerCode as CustomerCode },
    { reactivityKeys: [invoicesKey, despatchKey] },
  );

/** An order's deposits. Shipping, closing or editing the order changes what is left to bill. */
export const orderDepositsAtom = (salesOrderNo: number) =>
  RlOneClient.query(
    "orderDeposits",
    { salesOrderNo },
    { reactivityKeys: [invoicesKey, despatchKey, salesOrdersKey] },
  );

/** Goods and deposits billed for orders that will not ship them. */
export const billedNotShippedAtom = RlOneClient.query("listBilledNotShipped", undefined, {
  reactivityKeys: [invoicesKey, despatchKey, salesOrdersKey],
});

/** The customer's parts and the stock items, which any customer buys. */
export const customerPartsAtom = (customerCode: string) =>
  RlOneClient.query(
    "listParts",
    { customerCode, withStockItems: true, limit: 500 },
    { timeToLive: "1 minute" },
  );

export const companyKey = "company";
/** RL Packaging's own details, for the letterhead and footer of printed invoices. */
export const companySettingsAtom = RlOneClient.query("getCompanySettings", undefined, {
  reactivityKeys: [companyKey],
  timeToLive: "5 minutes",
});
export const updateCompanySettingsMutation = RlOneClient.mutation("updateCompanySettings");

/**
 * Invoices and credit notes in a number range, a date range and/or one customer's, lowest
 * number first: one more than a print run takes, so the print page can tell there are more.
 */
export const invoiceRangeAtom = (range: {
  readonly fromInvoiceNo?: number;
  readonly toInvoiceNo?: number;
  readonly from?: IsoDate;
  readonly to?: IsoDate;
  readonly customerCode?: CustomerCode;
}) =>
  RlOneClient.query(
    "listInvoices",
    { ...range, order: "invoiceNo", limit: 101 },
    { reactivityKeys: [invoicesKey] },
  );

/**
 * Every invoice and credit note with a line for one part, newest first (OrderlineBOX's invoice
 * lookup by part), page by page.
 */
export const partInvoicesQuery = (partId: number) =>
  wholeListAtom(
    "pageInvoices",
    { partId },
    { reactivityKeys: [invoicesKey], rowKey: (invoice) => invoice.invoiceNo },
  );

/** Price units for manual invoice lines (EAC, THO, LOT, ...). */
export const priceUnitsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "unit" },
  { timeToLive: "5 minutes" },
);

/**
 * Tax codes with their rates, for invoice lines and the totals preview: retired ones too, so a
 * line under a retired code still reads by name. Offer only the active ones.
 */
export const invoiceTaxCodesAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "tax_code", includeInactive: true },
  { timeToLive: "5 minutes" },
);

/**
 * The income accounts lines are charged to (Setup > Codes), the default one marked
 * `isDefault`. Refetched when codes change, so an account added in Setup shows at once.
 */
export const incomeAccountsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "income_account" },
  { reactivityKeys: [keys.referenceCodes] },
);

/** The charge items (charge type codes) a manual invoice line can bill. */
export const chargeItemsAtom = RlOneClient.query(
  "listReferenceCodes",
  { kind: "charge_type" },
  { reactivityKeys: [keys.referenceCodes] },
);

/**
 * What of each line of an invoice its live (not void) credit notes already credit, keyed by
 * invoice line id: the quantity, the goods and tax (a price credit takes only these), and the tax
 * by tax. What invoices took off a deposit counts as credited too. The credit note form starts
 * from what is left.
 */
export const creditedQuantitiesAtom = Atom.family((invoiceNo: number) =>
  RlOneClient.runtime.factory
    .withReactivity([invoicesKey, invoiceKey(invoiceNo)])(
      RlOneClient.runtime.atom(
        Effect.gen(function* () {
          const client = yield* RlOneClient;
          const invoice = yield* client("getInvoice", { invoiceNo });
          const notes = yield* Effect.forEach(
            invoice.creditNotes.filter((note) => note.status !== "void"),
            (note) => client("getInvoice", { invoiceNo: note.invoiceNo }),
            { concurrency: 4 },
          );
          const credited = new Map<
            number,
            {
              readonly quantity: number;
              readonly goods: number;
              readonly tax: number;
              readonly taxes: Readonly<Record<string, number>>;
              /** One took tax alone. */
              readonly taxAlone: boolean;
            }
          >();
          const [deposited] = invoice.lines;
          if (invoice.deposit !== null && deposited !== undefined) {
            credited.set(deposited.id, {
              quantity: 0,
              goods: invoice.deposit.used ?? 0,
              tax: invoice.deposit.usedTax ?? 0,
              taxes: {},
              taxAlone: false,
            });
          }
          for (const note of notes) {
            for (const line of note.lines) {
              if (line.creditedLineId === null) continue;
              const before = credited.get(line.creditedLineId);
              const taxes = { ...before?.taxes };
              for (const part of line.taxParts) {
                taxes[part.name] = (taxes[part.name] ?? 0) + (part.taxValue ?? 0);
              }
              credited.set(line.creditedLineId, {
                // A price credit leaves the quantity to credit alone.
                quantity: (before?.quantity ?? 0) + (line.priceCredit ? 0 : line.quantity),
                goods: (before?.goods ?? 0) + (line.goodsValue ?? 0),
                tax: (before?.tax ?? 0) + (line.taxValue ?? 0),
                taxes,
                taxAlone: (before?.taxAlone ?? false) || line.taxCredit,
              });
            }
          }
          return credited;
        }),
      ),
    )
    .pipe(Atom.setIdleTTL("1 minute")),
);
