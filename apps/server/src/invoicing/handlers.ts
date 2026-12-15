import { InvoiceRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceService } from "./InvoiceService.ts";
import { InvoiceStore } from "./InvoiceStore.ts";

export const InvoiceHandlers = InvoiceRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* InvoiceStore;
    const invoices = yield* InvoiceService;
    return {
      listInvoices: (input) => store.list(input),
      getInvoice: ({ invoiceNo }) => store.get(invoiceNo),
      manualInvoiceLineDefaults: (input) => invoices.lineDefaults(input),
      createManualInvoice: (input) => invoices.createManualInvoice(input),
      createCreditNote: (input) => invoices.createCreditNote(input),
      issueInvoices: ({ invoiceNos, invoiceDate }) => invoices.issue(invoiceNos, invoiceDate),
      markInvoicesPosted: ({ invoiceNos, postingRef }) =>
        invoices.markPosted(invoiceNos, postingRef),
      voidInvoice: ({ invoiceNo, reason }) => invoices.voidInvoice(invoiceNo, reason),
    };
  }),
).pipe(Layer.provide(InvoiceService.layer.pipe(Layer.provideMerge(InvoiceStore.layer))));
