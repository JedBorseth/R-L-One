import {
  CurrentUser,
  PalletBalanceRpcs,
  type PalletCollection,
  type StaffUser,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { offsetPage } from "../shared/Paging.ts";
import { PalletBalances } from "./PalletBalances.ts";

/** The credit due is a selling price: blank for staff without `prices.view`. */
const redact = (user: StaffUser, collection: PalletCollection): PalletCollection =>
  user.can("prices.view")
    ? collection
    : {
        ...collection,
        creditDue: collection.creditDue.map((due) => ({ ...due, price: null, value: null })),
      };

export const PalletBalanceHandlers = PalletBalanceRpcs.toLayer(
  Effect.gen(function* () {
    const pallets = yield* PalletBalances;
    return {
      pagePalletCollections: (input) =>
        Effect.zipWith(CurrentUser, offsetPage(pallets.collections, input), (user, page) => ({
          ...page,
          rows: page.rows.map((row) => redact(user, row)),
        })),
      listPalletBalances: ({ customerCode }) => pallets.balances(customerCode),
      settlePalletCollection: (input) => Effect.zipWith(CurrentUser, pallets.settle(input), redact),
    };
  }),
).pipe(Layer.provide(PalletBalances.layer));
