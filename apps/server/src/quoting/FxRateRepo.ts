import { FxRate } from "@rl-one/domain";
import { bufferedFxRate, isRecord, quotingSettings } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { buyingRates } from "../purchasing/buyingRate.ts";
import { usdSellingNow } from "../sales/currency.ts";
import { atOnce } from "../shared/atOnce.ts";
import { invalid } from "../shared/refusals.ts";
import { atomic, rowsAs, rowsOf } from "../shared/rows.ts";
import { BankOfCanada } from "./BankOfCanada.ts";

const MAX_FX_MOVE = 0.1;
/** After a longer gap the dollar may really have moved that far. */
const MAX_FX_MOVE_DAYS = 14;

const daysBetween = (from: string, to: string) =>
  Math.abs(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

const readRates = rowsAs(FxRate);
const readSettings = rowsOf({ value: Schema.Unknown });

export const latestFxRate = (sql: SqlClient.SqlClient): Effect.Effect<FxRate | null> =>
  sql`
    SELECT rate_date::text AS "rateDate", rate::float8 AS rate, fetched_at AS "fetchedAt"
    FROM fx_rates ORDER BY rate_date DESC LIMIT 1
  `.pipe(
    readRates,
    Effect.map(([rate]) => rate ?? null),
  );

/**
 * While the `fxAuto` quoting setting is on, saving a rate sets `fxUSDCAD` to the latest one plus
 * the buffer (`fxBufferPct`). The selling divisor (`usdSell`) is never touched.
 */
export class FxRateRepo extends Context.Service<FxRateRepo>()("rl-one/quoting/FxRateRepo", {
  make: Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const bank = yield* BankOfCanada;

    const latest = Effect.fn("FxRateRepo.latest")(() => latestFxRate(sql));

    const today = Effect.fn("FxRateRepo.today")(function* () {
      const [bought, { usdSell, usdPalletPrice }] = yield* atOnce([
        buyingRates(sql),
        usdSellingNow(sql),
      ]);
      const buying = bought("USD").exchangeRate;
      return { buying, selling: usdSell > 0 ? usdSell : null, usdPalletPrice };
    });

    /** A day fetched again keeps the new read. `by` is null for the daily job. */
    const refresh = Effect.fn("FxRateRepo.refresh")(function* (by: string | null) {
      const fetched = yield* bank.latestUsdCad.pipe(
        Effect.mapError((error) => invalid(error.message)),
      );
      const saving = Effect.gen(function* () {
        // Two refreshes (or a refresh and a settings save) take turns rather than overwrite each
        // other's `fxUSDCAD`.
        const [row] = yield* sql`
                SELECT value FROM quoting_settings WHERE id = 1 FOR UPDATE
              `.pipe(readSettings);
        const previous = yield* latestFxRate(sql);
        if (
          previous !== null &&
          daysBetween(previous.rateDate, fetched.rateDate) <= MAX_FX_MOVE_DAYS &&
          Math.abs(fetched.rate - previous.rate) / previous.rate > MAX_FX_MOVE
        ) {
          const message =
            `The Bank of Canada's USD/CAD rate of ${fetched.rate} for ${fetched.rateDate} ` +
            `is more than 10% from the last saved rate (${previous.rate} for ` +
            `${previous.rateDate}), so it was not saved. Check the rate on the bank's ` +
            `website, or turn off "Follow the Bank of Canada daily rate" and type the rate in.`;
          yield* Effect.logWarning(message);
          return yield* invalid(message);
        }
        yield* sql`
                INSERT INTO fx_rates (rate_date, rate, fetched_at)
                VALUES (${fetched.rateDate}, ${fetched.rate}, now())
                ON CONFLICT (rate_date) DO UPDATE
                SET rate = excluded.rate, fetched_at = now()
              `;
        const newest = yield* latestFxRate(sql);
        if (newest === null) return yield* Effect.die("fx_rates is empty after a save");

        const stored = isRecord(row?.value) ? row.value : {};
        const settings = quotingSettings(stored);
        const buying = bufferedFxRate(newest.rate, settings.fxBufferPct);
        if (settings.fxAuto && stored.fxUSDCAD !== buying) {
          yield* sql`
                  INSERT INTO quoting_settings (id, value, updated_at, updated_by)
                  VALUES (1, ${JSON.stringify({ ...stored, fxUSDCAD: buying })}::jsonb,
                          now(), ${by})
                  ON CONFLICT (id) DO UPDATE
                  SET value = excluded.value, updated_at = now(),
                      updated_by = excluded.updated_by
                `;
        }
        return newest;
      });
      const saved = yield* saving.pipe(atomic(sql));
      yield* Effect.logInfo(`Bank of Canada USD/CAD ${saved.rate} for ${saved.rateDate} saved`);
      return saved;
    });

    return { latest, today, refresh };
  }),
}) {
  static readonly layer = Layer.effect(FxRateRepo, FxRateRepo.make);

  static readonly layerLive = FxRateRepo.layer.pipe(Layer.provide(BankOfCanada.layerLive));
}
