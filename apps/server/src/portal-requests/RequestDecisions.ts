import {
  type AcceptOrderRequestInput,
  type AcceptQuoteRequestInput,
  type CurrentUser,
  type CustomerRequest,
  customerIntake,
  type InvalidState,
  type NotFound,
  type OrderLineRefused,
  ValidationFailed,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { QuoteRepo } from "../quoting/QuoteRepo.ts";
import { OrderEntry } from "../sales/OrderEntry.ts";
import { PortalRequestRepo } from "./PortalRequestRepo.ts";

/** The request's details, for the quote's internal notes. */
const quoteNotes = (r: CustomerRequest): string =>
  [
    `Customer quote request ${r.id} from ${r.contactName}`,
    r.contactEmail && `Email: ${r.contactEmail}`,
    r.contactPhone && `Phone: ${r.contactPhone}`,
    r.customerRef && `Their reference: ${r.customerRef}`,
    r.style && `Style: ${r.style}`,
    r.boardGrade && `Board grade: ${r.boardGrade}`,
    r.dimensions && `Dimensions: ${r.dimensions}`,
    r.colours && `Colours: ${r.colours}`,
    r.closure && `Closure: ${r.closure}`,
    `Quantities: ${r.quantities.join(", ")}`,
    r.notes && `Notes: ${r.notes}`,
  ]
    .filter((line) => line)
    .join("\n");

/**
 * Staff decide customer requests: accepting raises the quote or the order through the normal
 * services (so on-stop accounts, prospects, unapproved items and minimum order values are
 * refused as for any other), declining records the reply. Each runs in one transaction with
 * the request locked, so two people can't both accept it.
 */
export class RequestDecisions extends Context.Service<
  RequestDecisions,
  {
    readonly acceptQuote: (
      input: AcceptQuoteRequestInput,
    ) => Effect.Effect<CustomerRequest, NotFound | InvalidState | ValidationFailed, CurrentUser>;
    readonly acceptOrder: (
      input: AcceptOrderRequestInput,
    ) => Effect.Effect<
      CustomerRequest,
      NotFound | InvalidState | ValidationFailed | OrderLineRefused,
      CurrentUser
    >;
    readonly decline: (
      id: number,
      reply: string,
    ) => Effect.Effect<CustomerRequest, NotFound | InvalidState, CurrentUser>;
  }
>()("rl-one/portal-requests/RequestDecisions") {
  static readonly layer = Layer.effect(
    RequestDecisions,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const requests = yield* PortalRequestRepo;
      const quotes = yield* QuoteRepo;
      const entry = yield* OrderEntry;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const kindOf = (r: CustomerRequest, kind: CustomerRequest["kind"]) =>
        r.kind === kind
          ? Effect.void
          : Effect.fail(new ValidationFailed({ message: `This is a ${r.kind} request` }));

      const acceptQuote = Effect.fn("RequestDecisions.acceptQuote")(function* (
        input: AcceptQuoteRequestInput,
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            const r = yield* requests.lockNew(input.id);
            yield* kindOf(r, "quote");
            const quote = yield* quotes
              .create(
                {
                  quoteType: input.quoteType,
                  customerCode: r.customerCode,
                  title: r.description,
                  ...(r.customerRef === "" ? {} : { yourRef: r.customerRef }),
                },
                { intake: customerIntake(r), quantities: r.quantities },
              )
              .pipe(
                Effect.catchTag("UnknownReference", (e) =>
                  Effect.fail(new ValidationFailed({ message: e.message })),
                ),
              );
            yield* quotes.save({ quoteNo: quote.quoteNo, internalNotes: quoteNotes(r) }).pipe(
              Effect.catchTags({
                UnknownReference: (e) => Effect.fail(new ValidationFailed({ message: e.message })),
              }),
            );
            return yield* requests.decide(r.id, "accepted", {
              quoteNo: quote.quoteNo,
              reply: input.reply,
            });
          }),
        );
      });

      const acceptOrder = Effect.fn("RequestDecisions.acceptOrder")(function* (
        input: AcceptOrderRequestInput,
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            const r = yield* requests.lockNew(input.id);
            yield* kindOf(r, "order");
            const customerPo = (input.customerPo ?? r.customerPo).trim();
            const order = yield* entry.enter({
              customerCode: r.customerCode,
              ...(customerPo ? { customerPo } : {}),
              ...(r.notes ? { specialInstructions: `Customer's note: ${r.notes}` } : {}),
              lines: [
                {
                  specNo: r.specNo!,
                  quantity: input.quantity ?? r.quantities[0]!,
                  dueOn: input.dueOn ?? r.wantedOn!,
                  ...(input.price === undefined ? {} : { price: input.price }),
                  ...(input.acceptBelowMinimum ? { acceptBelowMinimum: true } : {}),
                },
              ],
            });
            return yield* requests.decide(r.id, "accepted", {
              orderNo: order.orderNo,
              reply: input.reply,
            });
          }),
        );
      });

      const decline = Effect.fn("RequestDecisions.decline")(function* (id: number, reply: string) {
        return yield* transaction(
          Effect.gen(function* () {
            const r = yield* requests.lockNew(id);
            return yield* requests.decide(r.id, "declined", { reply });
          }),
        );
      });

      return RequestDecisions.of({ acceptQuote, acceptOrder, decline });
    }),
  );
}
