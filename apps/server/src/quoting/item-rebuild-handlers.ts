import { CurrentUser, ItemRebuildPreview, ItemRebuildRpcs, ItemRebuilt } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { SalesOrderLive } from "../sales/handlers.ts";
import { shownBy } from "../shared/Contacts.ts";
import { needs } from "../shared/refusals.ts";
import { SpecsLive } from "../specs/handlers.ts";
import { ItemRebuilds } from "./ItemRebuilds.ts";
import { QuotesLive } from "./quotes-handlers.ts";
import { redactQuote } from "./redact.ts";

/** "Rebuild from quote" (docs/quoting.md, "Rebuild an item from a quote"). */
export const ItemRebuildHandlers = ItemRebuildRpcs.toLayer(
  Effect.gen(function* () {
    const rebuilds = yield* ItemRebuilds;
    return {
      getItemRebuild: rebuilds.get,
      startItemRebuild: (input) => shownBy(redactQuote)(rebuilds.start(input)),
      previewItemRebuild: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          const preview = yield* rebuilds.preview(input);
          return new ItemRebuildPreview({
            ...preview,
            rows: preview.rows.filter(
              ({ sight }) =>
                sight === null || user.can(sight === "costs" ? "costs.view" : "prices.view"),
            ),
            breaks: user.can("costs.view") && user.can("prices.view") ? preview.breaks : [],
          });
        }),
      applyItemRebuild: (input) =>
        Effect.gen(function* () {
          const user = yield* CurrentUser;
          // What approving an item and moving its stock need on the item page.
          if (input.approve) yield* needs("quotes.approve");
          if (input.moveStock) yield* needs("stock.edit");
          const { specNo, versionNo, quote, jobsToStart } = yield* rebuilds.apply(input);
          return new ItemRebuilt({
            specNo,
            versionNo,
            jobsToStart,
            quote: redactQuote(user, quote),
          });
        }),
    };
  }),
).pipe(
  Layer.provide(
    ItemRebuilds.layer.pipe(
      Layer.provide(QuotesLive),
      Layer.provide(SpecsLive),
      Layer.provide(SalesOrderLive),
    ),
  ),
);
