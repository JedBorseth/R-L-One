import { type ExchangeRates, FxRate, ValidationFailed } from "@rl-one/domain";
import { bufferedFxRate, quotingSettings } from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { buyingRates } from "../purchasing/buyingRate.ts";
import { usdSellingNow } from "../sales/currency.ts";
import { BankOfCanada } from "./BankOfCanada.ts";

/** How far a new rate may move from the last saved one before it is refused as a bad read. */
export const MAX_FX_MOVE = 0.1;
/**
 * The check only holds against a rate saved this recently: after a long gap (the job down for
 * weeks) the dollar may really have moved that far, and refusing would stop it for good.
 */
const MAX_FX_MOVE_DAYS = 14;

const daysBetween = (from: string, to: string) =>
  Math.abs(Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000;

const decodeFxRows = Schema.decodeUnknownEffect(Schema.Array(FxRate));
const SettingsRow = Schema.Struct({ value: Schema.Unknown });
const decodeSettingsRows = Schema.decodeUnknownEffect(Schema.Array(SettingsRow));

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The latest saved Bank of Canada rate, or null before the first fetch. */
export const latestFxRate = (sql: SqlClient.SqlClient): Effect.Effect<FxRate | null> =>
  sql`
    SELECT rate_date::text AS "rateDate", rate::float8 AS rate, fetched_at AS "fetchedAt"
    FROM fx_rates ORDER BY rate_date DESC LIMIT 1
  `.pipe(
    Effect.flatMap(decodeFxRows),
    Effect.map((rows) => rows[0] ?? null),
    Effect.orDie,
  );

/**
 * The Bank of Canada's daily USD/CAD rates (`fx_rates`), and the buying exchange rate that
 * follows them: while the `fxAuto` quoting setting is on, saving a rate sets `fxUSDCAD` to the
 * latest one plus the buffer (`fxBufferPct`). The selling divisor (`usdSell`) is never touched.
 */
export class FxRateRepo extends Context.Service<
  FxRateRepo,
  {
    readonly latest: () => Effect.Effect<FxRate | null>;
    /** The rates a US$ PO and a US$ order raised now would take, and its pallets' price. */
    readonly today: () => Effect.Effect<typeof ExchangeRates.Encoded>;
    /**
     * Fetches the bank's latest rate, saves it (a day fetched again keeps the new read), and
     * sets `fxUSDCAD` to the latest saved rate plus the buffer (`fxBufferPct`) while `fxAuto`
     * is on. `by` is the member of staff who asked (null for the daily job). Refuses a rate
     * more than 10% from the last saved one (if saved within two weeks), far more than the
     * dollar moves in that time: a bad read, not a rate.
     */
    readonly refresh: (by: string | null) => Effect.Effect<FxRate, ValidationFailed>;
  }
>()("rl-one/quoting/FxRateRepo") {
  static readonly layer = Layer.effect(
    FxRateRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const bank = yield* BankOfCanada;

      const latest = Effect.fn("FxRateRepo.latest")(function* () {
        return yield* latestFxRate(sql);
      });

      const today = Effect.fn("FxRateRepo.today")(function* () {
        const buying = (yield* buyingRates(sql))("USD").exchangeRate;
        const { usdSell, usdPalletPrice } = yield* usdSellingNow(sql);
        return { buying, selling: usdSell > 0 ? usdSell : null, usdPalletPrice };
      });

      const refresh = Effect.fn("FxRateRepo.refresh")(function* (by: string | null) {
        const fetched = yield* bank.latestUsdCad.pipe(
          Effect.mapError((error) => new ValidationFailed({ message: error.message })),
        );
        const saved = yield* sql
          .withTransaction(
            Effect.gen(function* () {
              // Lock the settings first: two refreshes (or a refresh and a settings save)
              // take turns rather than overwrite each other's fxUSDCAD.
              const [row] = yield* sql`
                SELECT value FROM quoting_settings WHERE id = 1 FOR UPDATE
              `.pipe(Effect.flatMap(decodeSettingsRows), Effect.orDie);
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
                return yield* new ValidationFailed({ message });
              }
              yield* sql`
                INSERT INTO fx_rates (rate_date, rate, fetched_at)
                VALUES (${fetched.rateDate}, ${fetched.rate}, now())
                ON CONFLICT (rate_date) DO UPDATE
                SET rate = excluded.rate, fetched_at = now()
              `.pipe(Effect.orDie);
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
                `.pipe(Effect.orDie);
              }
              return newest;
            }),
          )
          .pipe(Effect.catchTag("SqlError", Effect.die));
        yield* Effect.logInfo(`Bank of Canada USD/CAD ${saved.rate} for ${saved.rateDate} saved`);
        return saved;
      });

      return FxRateRepo.of({ latest, today, refresh });
    }),
  );

  /** Over the live Bank of Canada. */
  static readonly layerLive = FxRateRepo.layer.pipe(Layer.provide(BankOfCanada.layerLive));
}
