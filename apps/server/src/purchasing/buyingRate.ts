import {
  type BoardPriceBand,
  convertPrice,
  HOME_CURRENCY,
  type PriceCurrency,
  roundPrice,
} from "@rl-one/domain";
import { quotingSettings } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * The rate RL One buys at (docs/departures.md, "Buying in US dollars"): what a purchase order's
 * price is converted at when the price it starts from is in another currency than the order.
 */

const decodeRates = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ daily: Schema.NullOr(Schema.Number), settings: Schema.Unknown })),
);
const decodeCurrencies = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ currencyCode: Schema.String })),
);

/**
 * A currency with today's buying rate: the Bank of Canada's rate a US$ PO is costed at when it
 * is received (at most a week old), else Setup's buying rate. Null for any other currency.
 */
export const buyingRates = (sql: SqlClient.SqlClient) =>
  sql`
    SELECT (SELECT rate::float8 FROM fx_rates WHERE rate_date >= current_date - 7
            ORDER BY rate_date DESC LIMIT 1) AS daily,
           (SELECT value FROM quoting_settings WHERE id = 1) AS settings
  `.pipe(
    Effect.flatMap(decodeRates),
    Effect.orDie,
    Effect.map(([row]) => {
      const usd = row?.daily ?? Number(quotingSettings(row?.settings ?? {}).fxUSDCAD);
      return (currencyCode: string): PriceCurrency => ({
        currencyCode,
        exchangeRate:
          currencyCode === HOME_CURRENCY ? 1 : currencyCode === "USD" && usd > 0 ? usd : null,
      });
    }),
  );

/** The currency a supplier's POs are in, with today's buying rate. */
export const supplierCurrency = Effect.fn("supplierCurrency")(function* (
  sql: SqlClient.SqlClient,
  supplierCode: string,
) {
  const [supplier] = yield* sql`
    SELECT currency_code AS "currencyCode" FROM suppliers WHERE code = ${supplierCode}
  `.pipe(Effect.flatMap(decodeCurrencies), Effect.orDie);
  return (yield* buyingRates(sql))(supplier?.currencyCode ?? HOME_CURRENCY);
});

/**
 * A supplier's price bands, kept in currency `from`, in the currency its PO is in. None without
 * a rate to convert at: no price, rather than one in the wrong money.
 */
export const bandsIn = <B extends BoardPriceBand>(
  bands: ReadonlyArray<B>,
  from: PriceCurrency,
  to: PriceCurrency,
): ReadonlyArray<B> =>
  bands.flatMap((band) => {
    const price = convertPrice(band.pricePerMsf, from, to);
    return price === null ? [] : [{ ...band, pricePerMsf: roundPrice(price) }];
  });
