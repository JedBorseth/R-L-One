import { CurrentUser, type InvoiceDetail, InvoiceRpcs, type InvoiceSummary } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { OrderPricing } from "../sales/OrderPricing.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { InvoiceService } from "./InvoiceService.ts";
import { InvoiceStore } from "./InvoiceStore.ts";
import {
  redactInvoice,
  redactInvoiceableOrder,
  redactInvoiceSummary,
  redactLineDefaults,
} from "./redact.ts";

/** Blanks the amounts the caller may not see. */
const visible = <E, R>(effect: Effect.Effect<InvoiceDetail, E, R>) =>
  Effect.gen(function* () {
    const invoice = yield* effect;
    return redactInvoice(yield* CurrentUser, invoice);
  });

const visibleAll = <E, R>(effect: Effect.Effect<ReadonlyArray<InvoiceSummary>, E, R>) =>
  Effect.gen(function* () {
    const invoices = yield* effect;
    const user = yield* CurrentUser;
    return invoices.map((i) => redactInvoiceSummary(user, i));
  });

export const InvoiceHandlers = InvoiceRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* InvoiceStore;
    const invoices = yield* InvoiceService;
    return {
      listInvoices: (input) => visibleAll(store.list(input)),
      pageInvoices: (input) => onRows(offsetPage(store.list, input), visibleAll),
      getInvoice: ({ invoiceNo }) => visible(store.get(invoiceNo)),
      manualInvoiceLineDefaults: (input) =>
        Effect.gen(function* () {
          const defaults = yield* invoices.lineDefaults(input);
          return redactLineDefaults(yield* CurrentUser, defaults);
        }),
      invoiceableOrders: (input) =>
        Effect.gen(function* () {
          const orders = yield* invoices.invoiceableOrders(input);
          const user = yield* CurrentUser;
          return orders.map((order) => redactInvoiceableOrder(user, order));
        }),
      createManualInvoice: (input) => visible(invoices.createManualInvoice(input)),
      createCreditNote: (input) => visible(invoices.createCreditNote(input)),
      issueInvoices: ({ invoiceNos, invoiceDate, withoutPoReason }) =>
        visibleAll(invoices.issue(invoiceNos, invoiceDate, withoutPoReason)),
      setInvoicePriceHold: ({ invoiceNo, reason }) =>
        visible(invoices.setPriceHold(invoiceNo, reason)),
      markInvoicesPosted: ({ invoiceNos, postingRef, currentPeriodOnly }) =>
        visibleAll(invoices.markPosted(invoiceNos, postingRef, currentPeriodOnly)),
      voidInvoice: ({ invoiceNo, reason }) => visible(invoices.voidInvoice(invoiceNo, reason)),
      updatePendingInvoice: (input) => visible(invoices.updatePending(input)),
    };
  }),
).pipe(
  Layer.provide(
    InvoiceService.layer.pipe(
      Layer.provideMerge(InvoiceStore.layer),
      Layer.provide(OrderPricing.layer),
    ),
  ),
);
