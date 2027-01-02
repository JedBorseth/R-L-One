import {
  CurrentUser,
  type DeliveryPostCode,
  Forbidden,
  type FreightProposalResult,
  FreightRpcs,
  type FreightSettings,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { eachOf } from "../stock/redact.ts";
import { FreightService } from "./FreightService.ts";

/** What `effect` answers, through `hide` for staff without `prices.view`. */
const withPrices =
  <A>(hide: (value: A) => A) =>
  <E, R>(effect: Effect.Effect<A, E, R>) =>
    CurrentUser.use((user) => (user.can("prices.view") ? effect : Effect.map(effect, hide)));

const hideCosts = (settings: FreightSettings): FreightSettings => ({
  ...settings,
  singleWallCost: null,
  doubleWallCost: null,
});
const hidePrice = (code: DeliveryPostCode): DeliveryPostCode => ({ ...code, price: null });

export const FreightHandlers = FreightRpcs.toLayer(
  Effect.gen(function* () {
    const freight = yield* FreightService;
    return {
      getFreightSettings: () => freight.settings.pipe(withPrices(hideCosts)),
      updateFreightSettings: (input) =>
        CurrentUser.use((user) => {
          // Staff who can't see the costs can't overwrite them either.
          const { singleWallCost: _single, doubleWallCost: _double, ...rest } = input;
          return freight.updateSettings(user.can("prices.view") ? input : rest);
        }).pipe(withPrices(hideCosts)),
      listDeliveryPostCodes: () => freight.listPostCodes.pipe(withPrices(eachOf(hidePrice))),
      saveDeliveryPostCode: (input) =>
        CurrentUser.use((user) => {
          const { price: _price, priceUnit: _unit, ...rest } = input;
          return freight.savePostCode(user.can("prices.view") ? input : rest);
        }).pipe(withPrices(hidePrice)),
      deleteDeliveryPostCode: ({ postcode }) => freight.deletePostCode(postcode),
      proposeDespatchFreight: (input) =>
        freight.propose(input).pipe(
          Effect.map(
            ({ line, ...worked }): FreightProposalResult => ({ ...worked, proposal: line }),
          ),
          withPrices((result) => ({
            ...result,
            proposal: result.proposal && { ...result.proposal, amount: null, basis: "" },
          })),
        ),
      getFreightRateCard: () =>
        freight.rateCard.pipe(withPrices((card) => ({ ...card, zones: [] }))),
      saveFreightZone: Effect.fnUntraced(function* (input) {
        // A save replaces every rate, so it needs to see them.
        if (!(yield* CurrentUser).can("prices.view"))
          return yield* new Forbidden({ permission: "prices.view" });
        return yield* freight.saveZone(input);
      }),
      deleteFreightZone: ({ zoneCode }) => freight.deleteZone(zoneCode),
      proposeFreight: (input) =>
        freight
          .estimate(input)
          .pipe(withPrices((worked) => ({ ...worked, amount: null, basis: "" }))),
    };
  }),
).pipe(Layer.provide(FreightService.layer), Layer.provide(InvoiceStore.layer));
