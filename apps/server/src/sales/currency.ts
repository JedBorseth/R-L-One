import { ValidationFailed } from "@rl-one/domain";
import { quotingSettings, roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";

/**
 * Selling in another currency (docs/sales.md, "Orders in US dollars"; gap 6.3). RL One's
 * prices, breaks and costs are in Canadian dollars. A customer on US dollars is ordered and
 * invoiced in US dollars: each order keeps its currency and the rate it was priced at, the
 * US$ selling divisor (quoting settings `usdSell`, set by hand on Setup) of the day it was
 * entered. Never the Bank of Canada rate (`fxUSDCAD`), which costs US$ board.
 */

export const HOME_CURRENCY = "CAD";

/** A currency to price in, and Canadian dollars per one unit of it (null for CAD). */
export interface SaleCurrency {
  readonly code: string;
  readonly rate: number | null;
}

export const HOME: SaleCurrency = { code: HOME_CURRENCY, rate: null };

/** True when prices in Canadian dollars must be converted to price in `currency`. */
export const isForeign = (
  currency: SaleCurrency | undefined,
): currency is SaleCurrency & { readonly rate: number } =>
  currency !== undefined && currency.code !== HOME_CURRENCY && currency.rate !== null;

const decodeSettings = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ value: Schema.Unknown })),
);

/** The US$ selling divisor as it stands now (quoting settings, `usdSell`). */
export const usdSellingRate = (sql: SqlClient.SqlClient) =>
  sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
    Effect.flatMap(decodeSettings),
    Effect.map((rows) => quotingSettings(rows[0]?.value ?? {}).usdSell),
    Effect.orDie,
  );

/**
 * The currency a new order (or a manual invoice with no order) for an account in
 * `currencyCode` is priced in, at today's rate. Only Canadian and US dollars are sold in: a
 * quote's only foreign price is in US dollars, and Setup has no selling rate for any other.
 */
export const saleCurrencyFor = Effect.fn("saleCurrencyFor")(function* (
  sql: SqlClient.SqlClient,
  currencyCode: string,
) {
  if (currencyCode === HOME_CURRENCY) return HOME;
  if (currencyCode !== "USD") {
    return yield* new ValidationFailed({
      message: `RL One sells in Canadian or US dollars only; the account is on ${currencyCode}: change its currency first`,
    });
  }
  const rate = yield* usdSellingRate(sql);
  if (!(rate > 0)) {
    return yield* new ValidationFailed({
      message: "Set the US$ selling divisor on Setup > Quoting rates before ordering in US dollars",
    });
  }
  return { code: currencyCode, rate } satisfies SaleCurrency;
});

/**
 * What a manual invoice with no order is in: the account's currency, at today's selling rate
 * for US dollars. Any other currency takes its prices as they are, unconverted, as before.
 */
export const accountCurrency = (sql: SqlClient.SqlClient, currencyCode: string) =>
  saleCurrencyFor(sql, currencyCode).pipe(
    Effect.catchTag("ValidationFailed", () =>
      Effect.succeed<SaleCurrency>({ code: currencyCode, rate: null }),
    ),
  );

/**
 * A Canadian dollar price per piece in the sale's currency: ÷ the rate, rounded as the
 * customer's copy of a quote rounds its US$ prices (3 decimals under $10, else 2), so an
 * order from a quote is priced at the US$ figure the quote showed.
 */
export const piecePriceIn = (cadPerPiece: number, currency: SaleCurrency | undefined) =>
  isForeign(currency) ? roundUnitPrice(cadPerPiece / currency.rate) : cadPerPiece;

/** A Canadian dollar amount (a charge, a pallet price, freight) in the sale's currency, to the cent. */
export const amountIn = (cadAmount: number, currency: SaleCurrency | undefined) =>
  isForeign(currency) ? Math.round((cadAmount / currency.rate) * 100) / 100 : cadAmount;

const decodeOrderCurrency = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ code: Schema.String, rate: Schema.NullOr(Schema.Number) })),
);

/** The currency and rate an order was entered in. */
export const orderCurrency = (sql: SqlClient.SqlClient, orderNo: number) =>
  sql`
    SELECT currency_code AS code, exchange_rate::float8 AS rate
    FROM sales_orders WHERE order_no = ${orderNo}
  `.pipe(
    Effect.flatMap(decodeOrderCurrency),
    Effect.map((rows): SaleCurrency => rows[0] ?? HOME),
    Effect.orDie,
  );
