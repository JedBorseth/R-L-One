import { expect, layer } from "@effect/vitest";
import { round } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { SqlLive } from "./support.ts";

/**
 * A quote's total is rounded in TypeScript and its order's line in Postgres: `round` must give
 * what Postgres gives a `numeric`, halves and negative amounts included.
 */

const between = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

layer(SqlLive)("rounding money", (it) => {
  it.effect.prop(
    "a price times a quantity rounds as Postgres rounds it",
    {
      /** The price in units of its last decimal. */
      price: between(-20_000_000, 20_000_000),
      decimals: between(0, 6),
      quantity: between(1, 100_000),
      dp: between(0, 4),
    },
    ({ price, decimals, quantity, dp }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const [row] = yield* sql<{ rounded: number }>`
          SELECT round(${`${price}e-${decimals}`}::numeric * ${quantity}::int, ${dp}::int)::float8
            AS rounded
        `;
        expect(round((price / 10 ** decimals) * quantity, dp)).toBe(row!.rounded);
      }),
    { timeout: 30_000, arbitrary: { runs: 400 } },
  );

  // Few random products land on a half: prices to a tenth of a cent times an odd quantity do.
  it.effect.prop(
    "a total that ends in half a cent rounds away from zero",
    { cents: between(-5_000_000, 5_000_000), quantity: between(0, 500) },
    ({ cents, quantity }) =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const mills = cents * 10 + 5;
        const times = quantity * 2 + 1;
        const [row] = yield* sql<{ rounded: number }>`
          SELECT round(${`${mills}e-3`}::numeric * ${times}::int, 2)::float8 AS rounded
        `;
        expect(round((mills / 1000) * times, 2)).toBe(row!.rounded);
      }),
    { timeout: 30_000, arbitrary: { runs: 400 } },
  );
});
