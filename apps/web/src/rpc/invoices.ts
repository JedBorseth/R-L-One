import type { CustomerCode, IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import { monthKey, todayIso } from "@/lib/format";
import { wholeListAtom } from "@/lib/paged-list";
import { despatchKey } from "@/rpc/despatch";
import { salesOrdersKey } from "@/rpc/orders";
import { codesQuery, editedCodesQuery, queriesOf, RlOneClient } from "@/rpc-client";

export const invoicesKey = "invoices";
export const invoiceKey = (invoiceNo: number) => `invoice:${invoiceNo}`;

/** The register covers this many calendar months, the current one included. */
export const HISTORY_MONTHS = 12;

export const historyStart = (today = todayIso()) => `${monthKey(today, -(HISTORY_MONTHS - 1))}-01`;

/** A despatch raises an invoice, so the register refetches on `despatchKey` too. */
const registerQuery = queriesOf(invoicesKey, despatchKey);

/** The last twelve months' invoices and credit notes, and older ones accounting still has open. */
export const invoiceRegisterAtom = (today: string) =>
  registerQuery("invoiceRegister", { from: historyStart(today) as IsoDate });

/** The register's headline figures, over the same window. The dashboard shares it. */
export const invoiceSummaryAtom = (today: string) =>
  registerQuery("invoiceSummary", {
    asOf: today as IsoDate,
    months: HISTORY_MONTHS,
    topCustomers: 7,
  });

/** The register between two invoice dates, either left out: as far back as there are invoices. */
export const datedInvoicesQuery = (dates: { readonly from?: IsoDate; readonly to?: IsoDate }) =>
  wholeListAtom("pageInvoices", dates, {
    reactivityKeys: [invoicesKey, despatchKey],
    rowKey: (invoice) => invoice.invoiceNo,
  });

export const invoiceAtom = (invoiceNo: number) =>
  queriesOf(invoicesKey, invoiceKey(invoiceNo))("getInvoice", { invoiceNo });

/** The account record, for a manual invoice's defaults (its tax code and currency). */
export const invoiceCustomerAtom = (code: string) =>
  RlOneClient.query("getCustomer", { code: code as CustomerCode });

export const issueInvoicesMutation = RlOneClient.mutation("issueInvoices");
export const markInvoicesPostedMutation = RlOneClient.mutation("markInvoicesPosted");
export const createManualInvoiceMutation = RlOneClient.mutation("createManualInvoice");
export const createCreditNoteMutation = RlOneClient.mutation("createCreditNote");
export const createCreditOnAccountMutation = RlOneClient.mutation("createCreditOnAccount");
/** A deposit on an open order, and what is left of one carried to another order. */
export const createDepositMutation = RlOneClient.mutation("createDeposit");
export const moveDepositMutation = RlOneClient.mutation("moveDeposit");
export const markInvoicesSentMutation = RlOneClient.mutation("markInvoicesSent");
export const setCreditReplacementMutation = RlOneClient.mutation("setCreditReplacement");
export const undoInvoicesPostedMutation = RlOneClient.mutation("undoInvoicesPosted");
/** Accounting has these as they are now: an export file, or corrected in QuickBooks. */
export const markInvoicesExportedMutation = RlOneClient.mutation("markInvoicesExported");
export const voidInvoiceMutation = RlOneClient.mutation("voidInvoice");
export const setInvoicePriceHoldMutation = RlOneClient.mutation("setInvoicePriceHold");
export const updatePendingInvoiceMutation = RlOneClient.mutation("updatePendingInvoice");
/** What a manual invoice line for a part starts from (price, unit, cost); read on demand. */
export const lineDefaultsMutation = RlOneClient.lookup("manualInvoiceLineDefaults");

/** The customer's open orders with something left to invoice: billed ahead, one-off charges. */
export const invoiceableOrdersAtom = (customerCode: string) =>
  registerQuery("invoiceableOrders", { customerCode: customerCode as CustomerCode });

/** An order's deposits. Shipping, closing or editing the order changes what is left to bill. */
export const orderDepositsAtom = (salesOrderNo: number) =>
  queriesOf(invoicesKey, despatchKey, salesOrdersKey)("orderDeposits", { salesOrderNo });

export const billedNotShippedAtom = queriesOf(
  invoicesKey,
  despatchKey,
  salesOrdersKey,
)("listBilledNotShipped");

/** The customer's parts and the stock items, which any customer buys. */
export const customerPartsAtom = (customerCode: string) =>
  RlOneClient.query(
    "listParts",
    { customerCode, withStockItems: true, limit: 500 },
    { timeToLive: "1 minute" },
  );

export const companyKey = "company";
export const companySettingsAtom = queriesOf(companyKey)("getCompanySettings");
export const updateCompanySettingsMutation = RlOneClient.mutation("updateCompanySettings");

/**
 * Invoices in a range, lowest number first: one more than a print run takes, so the print page can
 * tell there are more.
 */
export const invoiceRangeAtom = (range: {
  readonly fromInvoiceNo?: number;
  readonly toInvoiceNo?: number;
  readonly from?: IsoDate;
  readonly to?: IsoDate;
  readonly customerCode?: CustomerCode;
}) => queriesOf(invoicesKey)("listInvoices", { ...range, order: "invoiceNo", limit: 101 });

/** Every invoice and credit note with a line for one part. */
export const partInvoicesQuery = (partId: number) =>
  wholeListAtom(
    "pageInvoices",
    { partId },
    { reactivityKeys: [invoicesKey], rowKey: (invoice) => invoice.invoiceNo },
  );

export const priceUnitsAtom = codesQuery("unit");

/** Retired codes too, so a line under one still reads by name. Offer only the active ones. */
export const invoiceTaxCodesAtom = RlOneClient.query("listReferenceCodes", {
  kind: "tax_code",
  includeInactive: true,
});

/** The income accounts lines are charged to, the default one marked `isDefault`. */
export const incomeAccountsAtom = editedCodesQuery("income_account");

export const chargeItemsAtom = editedCodesQuery("charge_type");

/**
 * What of each invoice line, by its id, live credit notes already credit. What invoices took off a
 * deposit counts too. The credit note form starts from what is left.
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
