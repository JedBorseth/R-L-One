import type { EmailedDocument } from "@rl-one/domain";
import { RlOneClient } from "@/rpc-client";
import { despatchKey } from "./despatch";
import { invoicesKey } from "./invoices";
import { salesOrdersKey } from "./orders";
import { purchasingKey, supplierRequestsKey } from "./purchasing";

/**
 * Emailing invoices, acknowledgements, purchase orders, pickup notices, supplier quote requests
 * and price increase letters from orders@ (docs/email.md, "Documents staff email"), and the
 * record of each email.
 */

/** What an email of each document changes besides its own record. */
const DOCUMENT_KEYS: { readonly [D in EmailedDocument]: string | null } = {
  invoice: invoicesKey,
  acknowledgement: salesOrdersKey,
  purchase_order: purchasingKey,
  pickup: despatchKey,
  supplier_request: supplierRequestsKey,
  // Emailing a letter changes nothing on the increase.
  price_increase: null,
};

const emailsKey = (document: EmailedDocument, number: number) =>
  `documentEmails:${document}:${number}`;

/** What to pass as `reactivityKeys` when emailing documents. */
export const documentEmailKeys = (document: EmailedDocument, numbers: ReadonlyArray<number>) => {
  const record = DOCUMENT_KEYS[document];
  return [...numbers.map((n) => emailsKey(document, n)), ...(record === null ? [] : [record])];
};

/**
 * Who a document is offered to, and the emails of it so far. Several `numbers` go in one email
 * to one account; `customerCode` says whose letter, for a price increase.
 */
export const documentEmailingAtom = (
  document: EmailedDocument,
  numbers: ReadonlyArray<number>,
  customerCode?: string,
) =>
  RlOneClient.query(
    "getDocumentEmailing",
    { document, numbers, ...(customerCode === undefined ? {} : { customerCode }) },
    { reactivityKeys: numbers.map((n) => emailsKey(document, n)) },
  );

export const emailInvoicesMutation = RlOneClient.mutation("emailInvoices");
export const emailAcknowledgementsMutation = RlOneClient.mutation("emailOrderAcknowledgements");
export const emailPurchaseOrdersMutation = RlOneClient.mutation("emailPurchaseOrders");
export const emailPickupReadyMutation = RlOneClient.mutation("emailPickupReady");
export const emailSupplierRequestMutation = RlOneClient.mutation("emailSupplierRequest");
export const emailPriceLetterMutation = RlOneClient.mutation("emailPriceIncreaseLetter");
