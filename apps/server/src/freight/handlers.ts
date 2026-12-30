import { CurrentUser, Forbidden, FreightRpcs, type FreightSettings } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { InvoiceStore } from "../invoicing/InvoiceStore.ts";
import { FreightService, proposalResult } from "./FreightService.ts";

/** The default delivery costs are money: blanked without `prices.view`. */
const visibleSettings = <E, R>(effect: Effect.Effect<FreightSettings, E, R>) =>
  Effect.gen(function* () {
    const settings = yield* effect;
    if ((yield* CurrentUser).can("prices.view")) return settings;
    return { ...settings, singleWallCost: null, doubleWallCost: null };
  });

export const FreightHandlers = FreightRpcs.toLayer(
  Effect.gen(function* () {
    const freight = yield* FreightService;
    return {
      getFreightSettings: () => visibleSettings(freight.settings),
      updateFreightSettings: (input) =>
        Effect.gen(function* () {
          // Staff who can't see the costs can't overwrite them either.
          const prices = (yield* CurrentUser).can("prices.view");
          const { singleWallCost: _single, doubleWallCost: _double, ...rest } = input;
          return yield* visibleSettings(freight.updateSettings(prices ? input : rest));
        }),
      listDeliveryPostCodes: () =>
        Effect.gen(function* () {
          const codes = yield* freight.listPostCodes;
          if ((yield* CurrentUser).can("prices.view")) return codes;
          return codes.map((c) => ({ ...c, price: null }));
        }),
      saveDeliveryPostCode: (input) =>
        Effect.gen(function* () {
          const prices = (yield* CurrentUser).can("prices.view");
          const { price: _price, priceUnit: _unit, ...rest } = input;
          const saved = yield* freight.savePostCode(prices ? input : rest);
          return prices ? saved : { ...saved, price: null };
        }),
      deleteDeliveryPostCode: ({ postcode }) => freight.deletePostCode(postcode),
      proposeDespatchFreight: (input) =>
        Effect.gen(function* () {
          const worked = yield* freight.propose(input);
          return proposalResult(worked, (yield* CurrentUser).can("prices.view"));
        }),
      getFreightRateCard: () =>
        Effect.gen(function* () {
          const card = yield* freight.rateCard;
          return (yield* CurrentUser).can("prices.view") ? card : { ...card, zones: [] };
        }),
      saveFreightZone: (input) =>
        Effect.gen(function* () {
          // A save replaces every rate, so it needs to see them.
          if (!(yield* CurrentUser).can("prices.view")) {
            return yield* new Forbidden({ permission: "prices.view" });
          }
          return yield* freight.saveZone(input);
        }),
      deleteFreightZone: ({ zoneCode }) => freight.deleteZone(zoneCode),
      proposeFreight: (input) =>
        Effect.gen(function* () {
          const worked = yield* freight.estimate(input);
          if ((yield* CurrentUser).can("prices.view")) return worked;
          return { ...worked, amount: null, basis: "" };
        }),
    };
  }),
).pipe(Layer.provide(FreightService.layer), Layer.provide(InvoiceStore.layer));
