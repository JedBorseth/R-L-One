import { CurrentUser, SheetSizeRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SheetSizeRepo } from "./SheetSizeRepo.ts";

/** Setup > Supplier sheet limits (Trello card 101). Requires `SqlClient`. */
export const SheetSizeHandlers = SheetSizeRpcs.toLayer(
  Effect.gen(function* () {
    const repo = yield* SheetSizeRepo;
    return {
      getSheetSizeSetup: () => repo.setup,
      saveSupplierSheetLimit: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* repo.saveLimit(input, user.id);
        }),
      removeSupplierSheetLimit: ({ supplierCode }) => repo.removeLimit(supplierCode),
      saveSheetSizeSettings: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          return yield* repo.saveSettings(input, user.id);
        }),
    };
  }),
).pipe(Layer.provide(SheetSizeRepo.layer));
