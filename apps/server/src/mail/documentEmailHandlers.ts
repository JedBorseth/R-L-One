import {
  CurrentUser,
  DocumentEmailRpcs,
  EMAILED_DOCUMENT_PERMISSIONS,
  Forbidden,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingServices } from "../purchasing/handlers.ts";
import { SupplierRequests } from "../purchasing/SupplierRequests.ts";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { AcknowledgementRepo } from "../sales/AcknowledgementRepo.ts";
import { DocumentEmails } from "./DocumentEmails.ts";

/** Documents staff email (docs/email.md). Requires `SqlClient` and the shared services. */
export const DocumentEmailHandlers = DocumentEmailRpcs.toLayer(
  Effect.gen(function* () {
    const emails = yield* DocumentEmails;
    return {
      getDocumentEmailing: (input) =>
        Effect.gen(function* () {
          const permission = EMAILED_DOCUMENT_PERMISSIONS[input.document];
          if (!(yield* CurrentUser).can(permission)) return yield* new Forbidden({ permission });
          return yield* emails.emailing(input);
        }),
      emailInvoices: (input) => emails.invoices(input),
      emailOrderAcknowledgements: (input) => emails.acknowledgements(input),
      emailPurchaseOrders: (input) => emails.purchaseOrders(input),
      emailPickupReady: (input) => emails.pickup(input),
      emailSupplierRequest: (input) => emails.supplierRequest(input),
      emailPriceIncreaseLetter: (input) => emails.priceLetter(input),
    };
  }),
).pipe(
  Layer.provide(DocumentEmails.layer),
  Layer.provide(AcknowledgementRepo.layer),
  Layer.provide(PurchasingServices),
  Layer.provide(SupplierRequests.layer),
  Layer.provide(QuoteEngines.layer),
);
