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
      createManualInvoice: (input) => invoices.createManualInvoice(input),
      createCreditNote: (input) => invoices.createCreditNote(input),
      markInvoicesPrinted: ({ invoiceNos }) => invoices.markPrinted(invoiceNos),
      markInvoicesPosted: ({ invoiceNos, postingRef }) =>
        invoices.markPosted(invoiceNos, postingRef),
      voidInvoice: ({ invoiceNo, reason }) => invoices.voidInvoice(invoiceNo, reason),
    };
  }),
).pipe(Layer.provide(InvoiceService.layer.pipe(Layer.provideMerge(InvoiceStore.layer))));
