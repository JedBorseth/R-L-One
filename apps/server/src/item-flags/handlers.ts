import { ItemFlagRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ItemFlagService } from "./ItemFlagService.ts";

export const ItemFlagHandlers = ItemFlagRpcs.toLayer(
  Effect.gen(function* () {
    const flags = yield* ItemFlagService;
    return {
      listItemFlags: () => flags.setup,
      saveItemFlag: (input) => flags.save(input),
      deleteItemFlag: ({ id }) => flags.remove(id),
      setItemTypeFlags: ({ itemType, flagIds }) => flags.setTypeFlags(itemType, flagIds),
      getSpecFlags: ({ specNo }) => flags.specFlags(specNo),
      setSpecFlags: ({ specNo, flagIds }) => flags.setSpecFlags(specNo, flagIds),
    };
  }),
).pipe(Layer.provide(ItemFlagService.layer));
