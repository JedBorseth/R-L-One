import { CurrentUser, type QuoteRequest, QuoteRequestRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { seesContacts, withoutContacts } from "../shared/Contacts.ts";
import { offsetPage } from "../shared/Paging.ts";
import { eachRowOf } from "../stock/redact.ts";
import { QuoteRequestRepo } from "./QuoteRequestRepo.ts";

/** Without `contacts.view`, no phone number or email, typed in the details or not. */
const maskRequest = (r: QuoteRequest): QuoteRequest => ({
  ...r,
  contactName: "",
  contactEmail: "",
  contactPhone: "",
  details: withoutContacts(r.details),
  closeNote: withoutContacts(r.closeNote),
});

const withContacts =
  <A>(mask: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const value = yield* effect;
      return seesContacts(yield* CurrentUser) ? value : mask(value);
    });

/** Quote requests (domain QuoteRequest.ts). */
export const QuoteRequestHandlers = QuoteRequestRpcs.toLayer(
  Effect.gen(function* () {
    const requests = yield* QuoteRequestRepo;
    return {
      createQuoteRequest: (input) => requests.create(input).pipe(withContacts(maskRequest)),
      updateQuoteRequest: (input) => requests.update(input).pipe(withContacts(maskRequest)),
      pageQuoteRequests: (input) =>
        offsetPage(requests.list, input).pipe(withContacts(eachRowOf(maskRequest))),
      getQuoteRequest: ({ requestNo }) => requests.get(requestNo).pipe(withContacts(maskRequest)),
    };
  }),
).pipe(Layer.provide(QuoteRequestRepo.layer));
