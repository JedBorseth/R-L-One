import { CustomerRequest, CustomerRequestRpcs, PortalRequestRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { CallOffRepo } from "../sales/CallOffRepo.ts";
import { OrderEntryLive, SalesOrderLive } from "../sales/handlers.ts";
import { withContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { needs } from "../shared/refusals.ts";
import { eachOf, eachRowOf } from "../stock/redact.ts";
import { PortalRequestRepo } from "./PortalRequestRepo.ts";
import { RequestDecisions } from "./RequestDecisions.ts";
import { decidePermission } from "./RequestNotices.ts";

/** The customer's page: no sign-in; the token of a link that allows requests is the key. */
export const PortalRequestHandlers = PortalRequestRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PortalRequestRepo;
    return {
      getPortalRequests: ({ token }) => repo.portal(token),
      requestQuote: (input) => repo.requestQuote(input),
      requestOrder: (input) => repo.requestOrder(input),
    };
  }),
).pipe(Layer.provide(PortalRequestRepo.layer));

/** The customer's own contact details are blanked for staff without `contacts.view`. */
const masked = (r: CustomerRequest) =>
  // A class instance, not a spread copy: the RPC answer only encodes a `CustomerRequest`.
  new CustomerRequest({
    ...r,
    contactEmail: "",
    contactPhone: "",
    notes: withoutContacts(r.notes),
  });
const visible = withContacts(masked);

/** Staff see and decide the requests (behind `Authentication`). */
export const CustomerRequestHandlers = CustomerRequestRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PortalRequestRepo;
    const decisions = yield* RequestDecisions;
    return {
      listCustomerRequests: (filter) => repo.list(filter).pipe(withContacts(eachOf(masked))),
      pageCustomerRequests: (filter) =>
        offsetPage(repo.list, filter).pipe(withContacts(eachRowOf(masked))),
      getCustomerRequest: ({ id }) => visible(repo.get(id)),
      acceptQuoteRequest: (input) => visible(decisions.acceptQuote(input)),
      acceptOrderRequest: (input) => visible(decisions.acceptOrder(input)),
      declineCustomerRequest: ({ id, reply }) =>
        Effect.gen(function* () {
          const request = yield* repo.get(id);
          yield* needs(decidePermission[request.kind]);
          return yield* visible(decisions.decline(id, reply));
        }),
    };
  }),
).pipe(
  Layer.provide(
    RequestDecisions.layer.pipe(
      Layer.provideMerge(PortalRequestRepo.layer),
      Layer.provide(QuoteRepo.layer.pipe(Layer.provide(QuotingSetupRepo.layer))),
      Layer.provide(OrderEntryLive),
      Layer.provide(Layer.merge(SalesOrderLive, CallOffRepo.layer)),
      Layer.provide(QuoteEngines.layer),
    ),
  ),
);
