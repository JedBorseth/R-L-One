import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Authentication, Forbidden } from "./Auth.ts";
import {
  AccountCode,
  InvalidState,
  NotFound,
  PositiveInt,
  RowId,
  ValidationFailed,
} from "./Common.ts";
import type { Permission } from "./Permissions.ts";
import { EmailOutcome } from "./Quote.ts";

/**
 * Documents staff email from orders@rlpackaging.ca (docs/email.md, "Documents staff email"):
 * invoices and credit notes, order acknowledgements, purchase orders, "ready for pickup" notices,
 * supplier quote requests and price increase letters. Every one is sent by a person who has seen
 * it; RL One never sends one by itself. A quote (`emailQuote`) and a proof of delivery
 * (`emailProofOfDelivery`) have their own.
 */
export const EmailedDocument = Schema.Literals([
  /** An invoice or a credit note, by its number. */
  "invoice",
  /** An order acknowledgement, by the order's number. */
  "acknowledgement",
  "purchase_order",
  /** A customer pickup that is ready, by the BOL's number. */
  "pickup",
  /** A supplier quote request, by its number. */
  "supplier_request",
  /** The letter to one customer of a price increase, by the increase's id. */
  "price_increase",
]);
export type EmailedDocument = typeof EmailedDocument.Type;

/** What reading a document's emails needs: the same as opening the record. */
export const EMAILED_DOCUMENT_PERMISSIONS: { readonly [D in EmailedDocument]: Permission } = {
  invoice: "invoicing.view",
  acknowledgement: "orders.view",
  purchase_order: "purchasing.view",
  pickup: "despatch.view",
  supplier_request: "purchasing.view",
  price_increase: "prices.view",
};

/**
 * What a sender must see besides being allowed to send: the PDF is made in their browser, so
 * a price they can't see would reach the customer as a blank.
 */
export const EMAILED_DOCUMENT_SIGHT: {
  readonly [D in EmailedDocument]: ReadonlyArray<Permission>;
} = {
  invoice: ["contacts.view", "prices.view"],
  acknowledgement: ["contacts.view", "prices.view"],
  purchase_order: ["contacts.view", "costs.view"],
  pickup: ["contacts.view"],
  supplier_request: ["contacts.view"],
  price_increase: ["contacts.view", "prices.view"],
};

/**
 * What an email's files may come to and still be attached: 2.2 MB, just under the 3 MB Microsoft
 * takes in one request once they are base64-encoded. What doesn't fit goes as a link
 * ({@link goesAsLink}).
 */
export const EMAIL_ATTACHED_MAX_BYTES = 2.2 * 1024 * 1024;

/** How long the link to a file too big to attach works. */
export const EMAIL_LINK_DAYS = 30;

/**
 * Which of an email's files (by size) go as a link to download rather than attached: the
 * largest first, until the rest fit. The dialog and the server both ask this.
 */
export const goesAsLink = (sizes: ReadonlyArray<number>): ReadonlyArray<boolean> => {
  const links = sizes.map(() => false);
  let attached = sizes.reduce((sum, size) => sum + size, 0);
  while (attached > EMAIL_ATTACHED_MAX_BYTES) {
    let largest = -1;
    for (const [i, size] of sizes.entries()) {
      if (!links[i] && (largest === -1 || size > sizes[largest]!)) largest = i;
    }
    links[largest] = true;
    attached -= sizes[largest]!;
  }
  return links;
};

/** The largest PDF an email takes, attached or as a link: it comes in the request. */
export const EMAIL_PDF_MAX_BYTES = 12 * 1024 * 1024;

/** A document's PDF as the browser made it, base64 on the wire. */
export const EmailPdf = Schema.Uint8ArrayFromBase64.check(
  Schema.makeFilter((bytes: Uint8Array) =>
    bytes.length === 0
      ? "The PDF is empty"
      : bytes.length > EMAIL_PDF_MAX_BYTES
        ? "The PDF is over 12 MB"
        : // Every PDF starts "%PDF-".
          String.fromCharCode(...bytes.subarray(0, 5)) !== "%PDF-"
          ? "Not a PDF"
          : undefined,
  ),
);

/**
 * What a PDF is called when it is attached, without ".pdf": the name the same document downloads
 * as, which the sender's browser made (`fileNameOf` in the web app).
 */
export const EmailPdfName = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(200),
  // What Windows or a Mac refuses in a file's name.
  Schema.isPattern(/^[^\\/:*?"<>|\p{Cc}]+$/u),
);

/** The most invoices, acknowledgements or purchase orders one email carries. */
export const MAX_EMAILED_TOGETHER = 50;

/** Several documents by number: "Invoices 5, 6", or "12 invoices" when that would run on. */
const together = (one: string, many: string, numbers: ReadonlyArray<number>) =>
  numbers.length === 1
    ? `${one} ${numbers[0]}`
    : numbers.length <= 5
      ? `${many} ${numbers.join(", ")}`
      : `${numbers.length} ${many.toLowerCase()}`;

/** What invoices and credit notes that go together are called: the subject, and the PDF's name. */
export const emailedInvoicesName = (
  invoices: ReadonlyArray<{ readonly invoiceNo: number; readonly isCredit: boolean }>,
): string => {
  const credits = invoices.filter((i) => i.isCredit).length;
  const numbers = invoices.map((i) => i.invoiceNo);
  return credits === invoices.length
    ? together("Credit note", "Credit notes", numbers)
    : together("Invoice", credits > 0 ? "Invoices and credits" : "Invoices", numbers);
};

/** What purchase orders that go together are called: their PDF, emailed or downloaded. */
export const emailedPurchaseOrdersName = (poNos: ReadonlyArray<number>): string =>
  together("Purchase order", "Purchase orders", poNos);

/** What order acknowledgements that go together are called: their PDF, emailed or downloaded. */
export const emailedAcknowledgementsName = (orderNos: ReadonlyArray<number>): string =>
  together("Order acknowledgement", "Order acknowledgements", orderNos);

const numbers = Schema.Array(PositiveInt).pipe(
  Schema.check(Schema.isMinLength(1)),
  Schema.check(Schema.isMaxLength(MAX_EMAILED_TOGETHER)),
);

/** An email of a document, or an attempt that did not go out. */
export const DocumentEmail = Schema.Struct({
  id: PositiveInt,
  /** The document's number: an email of several invoices is listed on each. */
  number: PositiveInt,
  /** Who it was addressed to; empty without `contacts.view`, as are `cc` and `withheld`. */
  recipients: Schema.Array(Schema.String),
  /** Who was copied: whoever pressed send. */
  cc: Schema.Array(Schema.String),
  /** Addressed but not sent to: staging emails only @rlpackaging.ca addresses. */
  withheld: Schema.Array(Schema.String),
  subject: Schema.String,
  /** The names of the files that went with it; one sent as a link says so. */
  attachments: Schema.Array(Schema.String),
  outcome: EmailOutcome,
  /** Why it was logged only or failed; empty when it went to everyone. */
  detail: Schema.String,
  sentAt: Schema.Date,
  sentByName: Schema.NullOr(Schema.String),
});
export type DocumentEmail = typeof DocumentEmail.Type;

/** Why an address is offered: the first of these that finds one. */
export const EmailRecipientSource = Schema.Literals([
  /** A contact marked for this kind of document. */
  "marked",
  /** The contact of the address the goods go to. */
  "delivery",
  /** Whoever placed the order. */
  "order",
  /** The contact on the item ordered. */
  "item",
  /** The customer's own email, or the supplier's "Send POs to" address. */
  "account",
]);
export type EmailRecipientSource = typeof EmailRecipientSource.Type;

export const EmailRecipient = Schema.Struct({
  name: Schema.String,
  email: Schema.String,
  source: EmailRecipientSource,
});
export type EmailRecipient = typeof EmailRecipient.Type;

/** Who documents would be emailed to, and every email of them so far. */
export const DocumentEmailing = Schema.Struct({
  /** Who it is offered to; staff can change it. Empty without `contacts.view`. */
  recipients: Schema.Array(EmailRecipient),
  /** The caller's own address: copied on what they send, and where replies go. */
  copyTo: Schema.NullOr(Schema.String),
  /**
   * The invoices among them of a shipment to a customer who wants the signed BOL with it
   * (`Customer.signedBolRequired`): each is emailed only with its signed BOL.
   */
  signedBolRequired: Schema.Array(PositiveInt),
  /** Newest last. */
  emails: Schema.Array(DocumentEmail),
});
export type DocumentEmailing = typeof DocumentEmailing.Type;

const message = {
  recipients: Schema.Array(Schema.String),
  subject: Schema.String,
  /** Plain text, as edited. */
  body: Schema.String,
};
/** Where the sender's browser has RL One open: a file too big to attach is linked there. */
const site = Schema.String.pipe(Schema.check(Schema.isPattern(/^https?:\/\/[a-z0-9.:-]+$/i)));
const errors = Schema.Union([NotFound, InvalidState, ValidationFailed, Forbidden]);

export const DocumentEmailRpcs = RpcGroup.make(
  /**
   * Who a document would be emailed to, and the emails of it. Several `numbers` are for one
   * email to one account (the first says whose): invoices, acknowledgements or purchase orders
   * together. Acknowledgements are offered to everyone who placed one of the orders.
   */
  Rpc.make("getDocumentEmailing", {
    payload: {
      document: EmailedDocument,
      numbers,
      /** Whose letter, for a price increase; anything else says by itself. */
      customerCode: Schema.optionalKey(AccountCode),
    },
    success: DocumentEmailing,
    error: Schema.Union([NotFound, Forbidden]),
  }),
  /**
   * Emails issued invoices and credit notes of one customer, together in one PDF.
   * `withSignedBol`: those whose signed BOL is in the PDF after them, which a customer who
   * requires it always gets. As with every email here, the attempt is kept and `outcome` says
   * whether it went.
   */
  Rpc.make("emailInvoices", {
    payload: {
      invoiceNos: numbers,
      ...message,
      pdf: EmailPdf,
      pdfName: EmailPdfName,
      withSignedBol: Schema.Array(PositiveInt),
      site,
    },
    success: DocumentEmail,
    error: errors,
  }),
  /**
   * Emails the acknowledgements of one customer's orders, together in one PDF, and once it has
   * gone marks each sent. A cancelled order's goes too: it tells the customer what is cancelled.
   */
  Rpc.make("emailOrderAcknowledgements", {
    payload: { orderNos: numbers, ...message, pdf: EmailPdf, site },
    success: DocumentEmail,
    error: errors,
  }),
  /**
   * Emails one supplier's purchase orders, together in one PDF, and once it has gone records the
   * send of each as `recordPurchaseOrderSent` does, which locks it. `attachmentIds` are the POs'
   * files that go with it (never an old revision of a drawing); each send names its own PO's.
   */
  Rpc.make("emailPurchaseOrders", {
    payload: {
      poNos: numbers,
      ...message,
      pdf: EmailPdf,
      attachmentIds: Schema.Array(PositiveInt),
      /** Kept with the send, not in the email. */
      note: Schema.optionalKey(Schema.String),
      site,
    },
    success: DocumentEmail,
    error: errors,
  }),
  /** Tells a customer their pickup is ready: only a BOL marked ready and not yet picked up. */
  Rpc.make("emailPickupReady", {
    payload: { despatchNo: PositiveInt, ...message },
    success: DocumentEmail,
    error: errors,
  }),
  /**
   * Emails a supplier quote request and, once it has gone, records it as sent
   * (`recordSupplierRequestSent`). The message is the request: there is no PDF. `attachmentIds`
   * are the request's files that go with it (never an old revision of a drawing).
   */
  Rpc.make("emailSupplierRequest", {
    payload: {
      requestNo: PositiveInt,
      ...message,
      attachmentIds: Schema.Array(PositiveInt),
      site,
    },
    success: DocumentEmail,
    error: errors,
  }),
  /** Emails one customer their letter of an approved price increase. */
  Rpc.make("emailPriceIncreaseLetter", {
    payload: { id: RowId, customerCode: AccountCode, ...message, pdf: EmailPdf, site },
    success: DocumentEmail,
    error: errors,
  }),
).middleware(Authentication);
