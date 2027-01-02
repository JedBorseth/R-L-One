import { quotingSettings, roundUnitPrice } from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlClient from "effect/sql/SqlClient";
import { invalid } from "../shared/refusals.ts";
import { rowsOf } from "../shared/rows.ts";

/**
 * Selling in another currency (docs/sales.md, "Orders in US dollars"). An order keeps the US$
 * selling divisor (`usdSell`) of the day it was entered: never the Bank of Canada rate
 * (`fxUSDCAD`), which costs US$ board.
 */

export const HOME_CURRENCY = "CAD";

/** A currency to price in, and Canadian dollars per one unit of it (null for CAD). */
export interface SaleCurrency {
  readonly code: string;
  readonly rate: number | null;
}

export const HOME: SaleCurrency = { code: HOME_CURRENCY, rate: null };

export const currencyOf = (order: {
  readonly currencyCode: string;
  readonly exchangeRate: number | null;
}): SaleCurrency => ({ code: order.currencyCode, rate: order.exchangeRate });

export const isForeign = (
  currency: SaleCurrency | undefined,
): currency is SaleCurrency & { readonly rate: number } =>
  currency !== undefined && currency.code !== HOME_CURRENCY && currency.rate !== null;

const readSettings = rowsOf({ value: Schema.Unknown });

const settingsNow = (sql: SqlClient.SqlClient) =>
  sql`SELECT value FROM quoting_settings WHERE id = 1`.pipe(
    readSettings,
    Effect.map(([row]) => quotingSettings(row?.value ?? {})),
  );

/** The US$ selling divisor and the standard US$ price per pallet of today. */
export const usdSellingNow = (sql: SqlClient.SqlClient) =>
  Effect.map(settingsNow(sql), ({ usdSell, usdPalletPrice }) => ({ usdSell, usdPalletPrice }));

/** Only Canadian and US dollars are sold in: Setup has no selling rate for any other. */
export const saleCurrencyFor = Effect.fn("saleCurrencyFor")(function* (
  sql: SqlClient.SqlClient,
  currencyCode: string,
) {
  if (currencyCode === HOME_CURRENCY) return HOME;
  if (currencyCode !== "USD") {
    return yield* invalid(
      `RL One sells in Canadian or US dollars only; the account is on ${currencyCode}: change its currency first`,
    );
  }
  const { usdSell: rate } = yield* settingsNow(sql);
  if (!(rate > 0)) {
    return yield* invalid(
      "Set the US$ selling divisor on Setup > Quoting rates before ordering in US dollars",
    );
  }
  return { code: currencyCode, rate } satisfies SaleCurrency;
});

/** For a manual invoice with no order. Any other currency takes its prices as they are. */
export const accountCurrency = (sql: SqlClient.SqlClient, currencyCode: string) =>
  saleCurrencyFor(sql, currencyCode).pipe(
    Effect.catchTag("ValidationFailed", () =>
      Effect.succeed<SaleCurrency>({ code: currencyCode, rate: null }),
    ),
  );

/** Rounded as the customer's copy of a quote rounds its US$ prices (3 decimals). */
export const piecePriceIn = (cadPerPiece: number, currency: SaleCurrency | undefined) =>
  isForeign(currency) ? roundUnitPrice(cadPerPiece / currency.rate) : cadPerPiece;

/** A Canadian dollar amount (a charge, a pallet price, freight) in the sale's currency, to the cent. */
export const amountIn = (cadAmount: number, currency: SaleCurrency | undefined) =>
  isForeign(currency) ? Math.round((cadAmount / currency.rate) * 100) / 100 : cadAmount;

/**
 * The standard US$ one if Setup has one, else `cadPrice` converted. None (null) or free (0) stays
 * so.
 */
export const palletChargeIn = Effect.fn("palletChargeIn")(function* (
  sql: SqlClient.SqlClient,
  cadPrice: number | null,
  currency: SaleCurrency | undefined,
): Effect.fn.Return<{ readonly price: number | null; readonly from: "item" | "usd_standard" }> {
  if (!cadPrice) return { price: cadPrice, from: "item" };
  if (currency?.code === "USD") {
    const { usdPalletPrice } = yield* settingsNow(sql);
    if (usdPalletPrice !== null) return { price: usdPalletPrice, from: "usd_standard" };
  }
  return { price: amountIn(cadPrice, currency), from: "item" };
});

const readOrderCurrency = rowsOf({ code: Schema.String, rate: Schema.NullOr(Schema.Number) });

export const orderCurrency = (sql: SqlClient.SqlClient, orderNo: number) =>
  sql`
    SELECT currency_code AS code, exchange_rate::float8 AS rate
    FROM sales_orders WHERE order_no = ${orderNo}
  `.pipe(
    readOrderCurrency,
    Effect.map(([row]): SaleCurrency => row ?? HOME),
  );
