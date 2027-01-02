import {
  type BilledNotShipped,
  type InvoiceableOrder,
  InvoiceRpcs,
  type InvoiceSummary,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OrderPricing } from "../sales/OrderPricing.ts";
import { shownBy } from "../shared/Contacts.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { Deposits } from "./Deposits.ts";
import { InvoiceFollowUps } from "./InvoiceFollowUps.ts";
import { InvoiceService } from "./InvoiceService.ts";
import { InvoiceStore } from "./InvoiceStore.ts";
import {
  redactDeposits,
  redactInvoice,
  redactInvoiceableOrder,
  redactInvoiceSummary,
  redactLineDefaults,
} from "./redact.ts";

const visible = shownBy(redactInvoice);
const visibleAll = shownBy<ReadonlyArray<InvoiceSummary>>((user, invoices) =>
  invoices.map((invoice) => redactInvoiceSummary(user, invoice)),
);
const visibleOrders = shownBy<ReadonlyArray<InvoiceableOrder>>((user, orders) =>
  orders.map((order) => redactInvoiceableOrder(user, order)),
);
const visibleShortfalls = shownBy<ReadonlyArray<BilledNotShipped>>((user, rows) =>
  user.can("prices.view") ? rows : rows.map((row) => ({ ...row, goodsValue: null })),
);

export const InvoiceHandlers = InvoiceRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* InvoiceStore;
    const invoices = yield* InvoiceService;
    const deposits = yield* Deposits;
    const followUps = yield* InvoiceFollowUps;
    return {
      listInvoices: (input) => visibleAll(store.list(input)),
      pageInvoices: (input) => onRows(offsetPage(store.list, input), visibleAll),
      getInvoice: ({ invoiceNo }) => visible(store.get(invoiceNo)),
      manualInvoiceLineDefaults: (input) =>
        shownBy(redactLineDefaults)(invoices.lineDefaults(input)),
      invoiceableOrders: (input) => visibleOrders(invoices.invoiceableOrders(input)),
      createManualInvoice: (input) => visible(invoices.createManualInvoice(input)),
      createCreditNote: (input) => visible(invoices.createCreditNote(input)),
      createCreditOnAccount: (input) => visible(invoices.createCreditOnAccount(input)),
      createDeposit: (input) => visible(deposits.create(input)),
      moveDeposit: ({ invoiceNo, salesOrderNo }) => visible(deposits.move(invoiceNo, salesOrderNo)),
      orderDeposits: ({ salesOrderNo }) => shownBy(redactDeposits)(deposits.ofOrder(salesOrderNo)),
      listBilledNotShipped: () => visibleShortfalls(followUps.billedNotShipped),
      markInvoicesSent: (input) => visibleAll(followUps.markSent(input)),
      setCreditReplacement: ({ creditNoteNo, replacementInvoiceNo, otherCustomer }) =>
        visible(
          followUps.setReplacement(creditNoteNo, replacementInvoiceNo, {
            otherCustomer: otherCustomer ?? false,
          }),
        ),
      issueInvoices: ({ invoiceNos, invoiceDate, withoutPoReason }) =>
        visibleAll(invoices.issue(invoiceNos, invoiceDate, withoutPoReason)),
      setInvoicePriceHold: ({ invoiceNo, reason }) =>
        visible(invoices.setPriceHold(invoiceNo, reason)),
      markInvoicesPosted: ({ invoiceNos, postingRef, currentPeriodOnly }) =>
        visibleAll(invoices.markPosted(invoiceNos, postingRef, currentPeriodOnly)),
      undoInvoicesPosted: ({ invoiceNos, reason }) =>
        visibleAll(invoices.undoPosted(invoiceNos, reason)),
      markInvoicesExported: ({ invoiceNos, corrected }) =>
        visibleAll(invoices.markExported(invoiceNos, corrected ?? false)),
      voidInvoice: ({ invoiceNo, reason }) => visible(invoices.voidInvoice(invoiceNo, reason)),
      updatePendingInvoice: (input) => visible(invoices.updatePending(input)),
    };
  }),
).pipe(
  Layer.provide(
    Layer.mergeAll(InvoiceService.layer, Deposits.layer, InvoiceFollowUps.layer).pipe(
      Layer.provideMerge(InvoiceStore.layer),
      Layer.provide(OrderPricing.layer),
    ),
  ),
);
