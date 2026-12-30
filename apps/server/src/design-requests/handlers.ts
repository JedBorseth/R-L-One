import { CurrentUser, type DesignRequest, DesignRequestRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { eachRowOf } from "../stock/redact.ts";
import { DesignRequestRepo } from "./DesignRequestRepo.ts";

/** The account code opens the customer, so only staff who may do that get it. */
const withoutAccount = (request: DesignRequest): DesignRequest => ({
  ...request,
  customerCode: null,
});

const forReader =
  <A>(mask: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const value = yield* effect;
      return (yield* CurrentUser).can("sales.view") ? value : mask(value);
    });

/** Design requests (domain DesignRequest.ts). */
export const DesignRequestHandlers = DesignRequestRpcs.toLayer(
  Effect.gen(function* () {
    const requests = yield* DesignRequestRepo;
    return {
      createDesignRequest: (input) => requests.create(input).pipe(forReader(withoutAccount)),
      updateDesignRequest: (input) => requests.update(input).pipe(forReader(withoutAccount)),
      moveDesignRequest: (input) => requests.move(input).pipe(forReader(withoutAccount)),
      pageDesignRequests: (input) =>
        offsetPage(requests.list, input).pipe(forReader(eachRowOf(withoutAccount))),
      getDesignRequest: ({ requestNo }) => requests.get(requestNo).pipe(forReader(withoutAccount)),
    };
  }),
).pipe(Layer.provide(DesignRequestRepo.layer));
