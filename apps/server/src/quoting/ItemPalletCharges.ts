import {
  type AppliedItemPalletCharge,
  defaultPalletPrice,
  defaultPalletSize,
  InvalidState,
  type ItemPalletChargeCounts,
  type ItemPalletChargeScope,
} from "@rl-one/domain";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { settingsFrom } from "./QuotingSetupRepo.ts";

const CountRow = Schema.Struct({
  noCharge: Schema.Number,
  other: Schema.Number,
  standard: Schema.Number,
});
const decodeCounts = Schema.decodeUnknownEffect(Schema.Array(CountRow));
const UpdatedRow = Schema.Struct({ specId: Schema.Number });
const decodeUpdated = Schema.decodeUnknownEffect(Schema.Array(UpdatedRow));

/** To the cent, as `numeric(12, 2)` keeps it. */
const cents = (n: number) => Math.round(n * 100) / 100;

/**
 * The default pallet price applied to existing items in one go (Trello card 123; docs/quoting.md,
 * "The pallet charge"). Items imported from the old system and from old quotes often have no
 * pallet charge; a new quote starts at the default, and this brings the items already made to it.
 *
 * It changes the item only: every version that is not dead of each item that is not archived,
 * in place, as `setSpecPalletPrice` does. Order lines keep the copy they took and invoices bill
 * what they billed. The `change_history` trigger records each version changed against the item,
 * by whoever applied it.
 */
export class ItemPalletCharges extends Context.Service<
  ItemPalletCharges,
  {
    readonly counts: () => Effect.Effect<ItemPalletChargeCounts>;
    readonly apply: (
      scope: ItemPalletChargeScope,
      /** The default price the caller was shown. */
      price: number,
    ) => Effect.Effect<AppliedItemPalletCharge, InvalidState>;
  }
>()("rl-one/quoting/ItemPalletCharges") {
  static readonly layer = Layer.effect(
    ItemPalletCharges,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      /** The default pallet price and size from the quoting settings. */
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
        const [row] = yield* sql`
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
        `.pipe(Effect.flatMap(decodeCounts), Effect.orDie);
        return {
          price,
          size,
          noCharge: row?.noCharge ?? 0,
          other: row?.other ?? 0,
          standard: row?.standard ?? 0,
        };
      });

      const apply = Effect.fn("ItemPalletCharges.apply")(function* (
        scope: ItemPalletChargeScope,
        shown: number,
      ) {
        return yield* transaction(
          Effect.gen(function* () {
            // Shared, so the default can't change while the items take it.
            const { price } = yield* standard(true);
            if (price === null) {
              return yield* new InvalidState({
                entity: "QuotingSettings",
                key: "palletPrices",
                message:
                  "The default pallet price has no price: type one under Pallet prices and save it first",
              });
            }
            if (Math.abs(price - cents(shown)) >= 0.005) {
              return yield* new InvalidState({
                entity: "QuotingSettings",
                key: "palletPrices",
                message: `The default pallet price is now $${price.toFixed(2)}, so nothing was changed. Look at the counts again and apply it.`,
              });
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
            `.pipe(Effect.flatMap(decodeUpdated), Effect.orDie);
            return {
              price,
              items: new Set(rows.map((r) => r.specId)).size,
              versions: rows.length,
            };
          }),
        );
      });

      return ItemPalletCharges.of({ counts, apply });
    }),
  );
}
