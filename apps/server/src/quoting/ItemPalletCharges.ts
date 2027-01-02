import { defaultPalletPrice, defaultPalletSize, type ItemPalletChargeScope } from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { invalidState } from "../shared/refusals.ts";
import { atomic, rowAs, rowsOf } from "../shared/rows.ts";
import { settingsFrom } from "./QuotingSetupRepo.ts";

const readCounts = rowAs(
  Schema.Struct({ noCharge: Schema.Number, other: Schema.Number, standard: Schema.Number }),
);
const readUpdated = rowsOf({ specId: Schema.Number });

/** To the cent, as `numeric(12, 2)` keeps it. */
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * The default pallet price applied to existing items in one go (Trello card 123; docs/quoting.md,
 * "The pallet charge"). Order lines keep the copy they took, and the `change_history` trigger
 * records each version changed.
 */
export class ItemPalletCharges extends Context.Service<ItemPalletCharges>()(
  "rl-one/quoting/ItemPalletCharges",
  {
    make: Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const standard = Effect.fn("ItemPalletCharges.standard")(function* (lock = false) {
        const [row] = yield* sql<{ value: unknown }>`
          SELECT value FROM quoting_settings WHERE id = 1 ${lock ? sql`FOR SHARE` : sql``}
        `.pipe(Effect.orDie);
        const settings = yield* settingsFrom(row?.value);
        return {
          price: defaultPalletPrice(settings.palletPrices),
          size: defaultPalletSize(settings.palletPrices),
        };
      });

      const counts = Effect.fn("ItemPalletCharges.counts")(function* () {
        const { price, size } = yield* standard();
        // An item counts once: by a version with no charge first, then one at another price.
        const items = yield* sql`
          SELECT count(*) FILTER (WHERE has_none)::int AS "noCharge",
                 count(*) FILTER (WHERE NOT has_none AND has_other)::int AS other,
                 count(*) FILTER (WHERE NOT has_none AND NOT has_other)::int AS standard
          FROM (
            SELECT bool_or(v.pallet_price IS NULL) AS has_none,
                   bool_or(v.pallet_price IS DISTINCT FROM ${price}::numeric) AS has_other
            FROM specs s JOIN spec_versions v ON v.spec_id = s.id
            WHERE NOT s.archived AND v.status <> 'dead'
            GROUP BY s.id
          ) items
        `.pipe(readCounts);
        return { price, size, ...items };
      });

      const apply = Effect.fn("ItemPalletCharges.apply")(function* (
        scope: ItemPalletChargeScope,
        shown: number,
      ) {
        // Shared, so the default can't change while the items take it.
        const { price } = yield* standard(true);
        if (price === null) {
          return yield* invalidState(
            "QuotingSettings",
            "palletPrices",
            "The default pallet price has no price: type one under Pallet prices and save it first",
          );
        }
        if (Math.abs(price - cents(shown)) >= 0.005) {
          return yield* invalidState(
            "QuotingSettings",
            "palletPrices",
            `The default pallet price is now $${price.toFixed(2)}, so nothing was changed. Look at the counts again and apply it.`,
          );
        }
        const rows = yield* sql`
              UPDATE spec_versions v
              SET pallet_price = ${price}::numeric, updated_at = now()
              FROM specs s
              WHERE s.id = v.spec_id AND NOT s.archived AND v.status <> 'dead'
                AND ${
                  scope === "no_charge"
                    ? sql`v.pallet_price IS NULL`
                    : sql`v.pallet_price IS DISTINCT FROM ${price}::numeric`
                }
              RETURNING v.spec_id AS "specId"
            `.pipe(readUpdated);
        return {
          price,
          items: new Set(rows.map((r) => r.specId)).size,
          versions: rows.length,
        };
      }, atomic(sql));

      return { counts, apply };
    }),
  },
) {
  static readonly layer = Layer.effect(ItemPalletCharges, ItemPalletCharges.make);
}
