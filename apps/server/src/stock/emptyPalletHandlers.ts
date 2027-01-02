import {
  CurrentUser,
  EmptyPalletRpcs,
  EmptyPalletSize,
  PalletOrderLine,
  PalletOrderProposal,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PurchasingRepo } from "../purchasing/PurchasingRepo.ts";
import { visibleOrder } from "../purchasing/redact.ts";
import { EmptyPalletRepo } from "./EmptyPalletRepo.ts";
import { eachOf, withCosts } from "./redact.ts";

/** Empty pallets' service, with what it raises POs through. */
export const EmptyPalletLive = EmptyPalletRepo.layer.pipe(Layer.provide(PurchasingRepo.layer));

const blankSize = (size: EmptyPalletSize) => new EmptyPalletSize({ ...size, price: null });
const blankProposal = (order: PalletOrderProposal) =>
  new PalletOrderProposal({
    ...order,
    lines: order.lines.map((line) => new PalletOrderLine({ ...line, price: null })),
  });

/** Empty pallets; prices are costs, blanked without `costs.view`. */
export const EmptyPalletHandlers = EmptyPalletRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* EmptyPalletRepo;
    return {
      listPalletSizes: ({ includeInactive }) =>
        repo.list(includeInactive).pipe(withCosts(eachOf(blankSize))),
      upsertPalletSize: (input) =>
        CurrentUser.use((user) => repo.upsert(input, user.can("costs.view"))).pipe(
          withCosts(blankSize),
        ),
      countEmptyPallets: (input) => repo.count(input).pipe(withCosts(blankSize)),
      addReusedPallets: (input) => repo.addReused(input).pipe(withCosts(blankSize)),
      takeOffEmptyPallets: (input) => repo.takeOff(input).pipe(withCosts(blankSize)),
      emptyPalletHistory: ({ code, limit }) => repo.history(code, limit ?? 50),
      emptyPalletsToOrder: () => repo.toOrder().pipe(withCosts(eachOf(blankProposal))),
      raiseEmptyPalletOrder: (input) => repo.raise(input).pipe(visibleOrder),
    };
  }),
).pipe(Layer.provide(EmptyPalletLive));
