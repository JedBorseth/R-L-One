import {
  CurrentUser,
  CustomerRequest,
  CustomerRequestRpcs,
  Forbidden,
  PortalRequestRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { QuoteEngines } from "../quoting/QuoteEngines.ts";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { QuotingSetupRepo } from "../quoting/QuotingSetupRepo.ts";
import { CallOffRepo } from "../sales/CallOffRepo.ts";
import { OrderEntryLive, SalesOrderLive } from "../sales/handlers.ts";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage, onRows } from "../shared/Paging.ts";
import { PortalRequestRepo } from "./PortalRequestRepo.ts";
import { RequestDecisions } from "./RequestDecisions.ts";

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
const visible = <E, R>(request: Effect.Effect<CustomerRequest, E, R>) =>
  Effect.gen(function* () {
    const r = yield* request;
    const user = yield* CurrentUser;
    if (seesContacts(user)) return r;
    // A class instance, not a spread copy: the RPC answer only encodes a `CustomerRequest`.
    return new CustomerRequest({
      ...r,
      contactEmail: "",
      contactPhone: "",
      notes: withoutContacts(r.notes),
    });
  });

const visibleAll = <E, R>(effect: Effect.Effect<ReadonlyArray<CustomerRequest>, E, R>) =>
  Effect.flatMap(effect, (rows) => Effect.forEach(rows, (r) => visible(Effect.succeed(r))));

/** What accepting a request of each kind needs; declining it needs the same. */
const decidePermission = { quote: "estimating.edit", order: "orders.edit" } as const;

/** Staff see and decide the requests (behind `Authentication`). */
export const CustomerRequestHandlers = CustomerRequestRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* PortalRequestRepo;
    const decisions = yield* RequestDecisions;
    return {
      listCustomerRequests: (filter) => visibleAll(repo.list(filter)),
      pageCustomerRequests: (filter) => onRows(offsetPage(repo.list, filter), visibleAll),
      getCustomerRequest: ({ id }) => visible(repo.get(id)),
      acceptQuoteRequest: (input) => visible(decisions.acceptQuote(input)),
      acceptOrderRequest: (input) => visible(decisions.acceptOrder(input)),
      declineCustomerRequest: ({ id, reply }) =>
        Effect.gen(function* () {
          const request = yield* repo.get(id);
          const permission = decidePermission[request.kind];
          if (!(yield* CurrentUser).can(permission)) {
            return yield* new Forbidden({ permission });
          }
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
