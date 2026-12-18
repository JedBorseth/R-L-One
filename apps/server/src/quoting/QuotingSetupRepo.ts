import {
  businessDate,
  type CurrentUser,
  PriceBook,
  QuotingSettingsValue,
  QuotingSetup,
  ValidationFailed,
} from "@rl-one/domain";
import type { QuotingContext } from "@rl-one/domain/quoting";
import {
  bufferedFxRate,
  DEFAULT_SETTINGS,
  makeQuotingContext,
  quotingSettings,
} from "@rl-one/domain/quoting";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { actorId } from "../shared/Actor.ts";
import { latestFxRate } from "./FxRateRepo.ts";
import { QuoteEngines } from "./QuoteEngines.ts";

/** Settings and rate tables as stored (raw JSON), the active price books, and today. */
export interface SetupSnapshot {
  readonly setup: QuotingSetup;
  /** The stored settings JSON (only what someone changed). */
  readonly rawSettings: Record<string, unknown>;
  /** The database's current date, "YYYY-MM-DD". */
  readonly today: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const BookRow = Schema.Struct({
  code: Schema.String,
  name: Schema.String,
  supplierCode: Schema.NullOr(Schema.String),
  currency: Schema.String,
  effectiveDate: Schema.String,
  body: Schema.Unknown,
  active: Schema.Boolean,
  updatedAt: Schema.Date,
  updatedBy: Schema.NullOr(Schema.String),
});
const decodeBookRows = Schema.decodeUnknownEffect(Schema.Array(BookRow));
const decodeBook = Schema.decodeUnknownEffect(PriceBook);
const decodeSettings = Schema.decodeUnknownEffect(QuotingSettingsValue);
const RateRow = Schema.Struct({ ratesKey: Schema.String, value: Schema.Unknown });
const decodeRateRows = Schema.decodeUnknownEffect(Schema.Array(RateRow));
const SettingsRow = Schema.Struct({ value: Schema.Unknown, today: Schema.String });
const decodeSettingsRows = Schema.decodeUnknownEffect(Schema.Array(SettingsRow));

/**
 * The settings from a stored `quoting_settings.value` (null when there is no row), merged
 * over the defaults. For reads that select the stored value along with their own rows.
 */
export const settingsFrom = (value: unknown): Effect.Effect<QuotingSettingsValue> =>
  decodeSettings(quotingSettings(isRecord(value) ? value : {})).pipe(Effect.orDie);

const RATES_KEY = /^[a-z][a-z0-9_]{0,31}$/;

/**
 * Quoting settings (one JSON row merged over `DEFAULT_SETTINGS`), the rate tables (one JSON
 * row per rates key, merged over each engine's defaults by the engine) and the active board
 * price books: everything the engine reads besides a quote's inputs. Price-book writes
 * belong to the price-book repo; this only reads them.
 */
export class QuotingSetupRepo extends Context.Service<
  QuotingSetupRepo,
  {
    readonly get: () => Effect.Effect<QuotingSetup>;
    /** Just the settings, merged over the defaults (no rate tables or books). */
    readonly settings: () => Effect.Effect<QuotingSettingsValue>;
    /** The setup plus the raw settings and today, for pricing and approval rules. */
    readonly snapshot: () => Effect.Effect<SetupSnapshot>;
    /** The engine's context for today's setup. */
    readonly context: () => Effect.Effect<{ ctx: QuotingContext; snapshot: SetupSnapshot }>;
    readonly updateSettings: (
      patch: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<QuotingSetup, ValidationFailed, CurrentUser>;
    readonly setRates: (
      ratesKey: string,
      value: unknown,
    ) => Effect.Effect<QuotingSetup, ValidationFailed, CurrentUser>;
  }
>()("rl-one/quoting/QuotingSetupRepo") {
  static readonly layer = Layer.effect(
    QuotingSetupRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const engines = yield* QuoteEngines;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const readSettings = (lock = false) =>
        sql`
          SELECT value, current_date::text AS today FROM quoting_settings WHERE id = 1
          ${lock ? sql`FOR UPDATE` : sql``}
        `.pipe(Effect.flatMap(decodeSettingsRows), Effect.orDie);

      /** Active books; a book whose body does not read is left out (and logged), not fatal. */
      const readBooks = Effect.gen(function* () {
        const rows = yield* sql`
          SELECT code, name, supplier_code AS "supplierCode", currency,
                 effective_date::text AS "effectiveDate", body, active,
                 updated_at AS "updatedAt", updated_by AS "updatedBy"
          FROM board_price_books WHERE active ORDER BY code
        `.pipe(Effect.flatMap(decodeBookRows), Effect.orDie);
        const books: Array<PriceBook> = [];
        for (const row of rows) {
          const book = yield* decodeBook(row).pipe(
            Effect.tapError((error) =>
              Effect.logWarning(`Price book ${row.code} does not read: ${error.message}`),
            ),
            Effect.option,
          );
          if (book._tag === "Some") books.push(book.value);
        }
        return books;
      });

      const readRates = sql`
        SELECT rates_key AS "ratesKey", value FROM quoting_rates ORDER BY rates_key
      `.pipe(Effect.flatMap(decodeRateRows), Effect.orDie);

      const snapshot = Effect.fn("QuotingSetupRepo.snapshot")(function* () {
        const [row] = yield* readSettings();
        const rawSettings = isRecord(row?.value) ? row.value : {};
        const today = row?.today ?? businessDate();
        const settings = yield* decodeSettings(quotingSettings(rawSettings)).pipe(Effect.orDie);
        const rateRows = yield* readRates;
        const rates: Record<string, unknown> = {};
        for (const r of rateRows) rates[r.ratesKey] = r.value;
        const books = yield* readBooks;
        const fx = yield* latestFxRate(sql);
        return {
          setup: new QuotingSetup({ settings, rates, books, fx }),
          rawSettings,
          today,
        } satisfies SetupSnapshot;
      });

      const settings = Effect.fn("QuotingSetupRepo.settings")(function* () {
        const [row] = yield* readSettings();
        return yield* settingsFrom(row?.value);
      });

      const get = Effect.fn("QuotingSetupRepo.get")(function* () {
        return (yield* snapshot()).setup;
      });

      const context = Effect.fn("QuotingSetupRepo.context")(function* () {
        const snap = yield* snapshot();
        const ctx = makeQuotingContext(
          { settings: snap.rawSettings, rates: snap.setup.rates, books: snap.setup.books },
          snap.today,
        );
        return { ctx, snapshot: snap };
      });

      const settingsFields = QuotingSettingsValue.fields as Record<string, Schema.Decoder<unknown>>;

      const updateSettings = Effect.fn("QuotingSetupRepo.updateSettings")(function* (
        patch: Readonly<Record<string, unknown>>,
      ) {
        const by = yield* actorId;
        yield* transaction(
          Effect.gen(function* () {
            const [row] = yield* readSettings(true);
            const rawSettings = isRecord(row?.value) ? row.value : {};
            const currentSettings = yield* decodeSettings(quotingSettings(rawSettings)).pipe(
              Effect.orDie,
            );
            const merged: Record<string, unknown> = { ...currentSettings };
            const stored: Record<string, unknown> = { ...rawSettings };
            for (const [key, value] of Object.entries(patch)) {
              const field = settingsFields[key];
              if (field === undefined || !(key in DEFAULT_SETTINGS)) {
                return yield* new ValidationFailed({
                  message: `Unknown quoting setting "${key}"`,
                });
              }
              // Objects (benefits, approval) take the keys given over their current value.
              const next =
                isRecord(value) && isRecord(merged[key])
                  ? { ...(merged[key] as Record<string, unknown>), ...value }
                  : value;
              const decoded = yield* Schema.decodeUnknownEffect(field)(next).pipe(
                Effect.mapError(
                  (error) => new ValidationFailed({ message: `Setting ${key}: ${error.message}` }),
                ),
              );
              const clean =
                key === "approval"
                  ? (() => {
                      const a = decoded as QuotingSettingsValue["approval"];
                      return { ...a, approvers: [...new Set(a.approvers)] };
                    })()
                  : decoded;
              merged[key] = clean;
              stored[key] = clean;
            }
            // The second follow-up chases after the first, never before or with it.
            const first = merged.followUpDays as number;
            const second = merged.secondFollowUpDays as number;
            if (
              ("followUpDays" in patch || "secondFollowUpDays" in patch) &&
              first > 0 &&
              second > 0 &&
              second <= first
            ) {
              return yield* new ValidationFailed({
                message: `The second follow-up must come after the first: more than ${first} working days, or 0 for none`,
              });
            }
            // While the buying FX follows the Bank of Canada, it is the latest saved rate plus
            // the buffer whatever the patch says (the settings form sends its whole draft), and
            // turning `fxAuto` on or changing the buffer applies it at once. Before the first
            // fetch it stays as it was.
            if (merged.fxAuto === true) {
              const fx = yield* latestFxRate(sql);
              if (fx !== null) {
                const rate = bufferedFxRate(fx.rate, merged.fxBufferPct as number);
                merged.fxUSDCAD = rate;
                stored.fxUSDCAD = rate;
              } else {
                merged.fxUSDCAD = currentSettings.fxUSDCAD;
                if ("fxUSDCAD" in rawSettings) stored.fxUSDCAD = rawSettings.fxUSDCAD;
                else delete stored.fxUSDCAD;
              }
            }
            yield* decodeSettings(merged).pipe(
              Effect.mapError((error) => new ValidationFailed({ message: error.message })),
            );
            yield* sql`
              INSERT INTO quoting_settings (id, value, updated_at, updated_by)
              VALUES (1, ${JSON.stringify(stored)}::jsonb, now(), ${by})
              ON CONFLICT (id) DO UPDATE
              SET value = excluded.value, updated_at = now(), updated_by = excluded.updated_by
            `.pipe(Effect.orDie);
          }),
        );
        return yield* get();
      });

      const setRates = Effect.fn("QuotingSetupRepo.setRates")(function* (
        ratesKey: string,
        value: unknown,
      ) {
        if (!RATES_KEY.test(ratesKey) || !engines.ratesKeys().has(ratesKey)) {
          return yield* new ValidationFailed({
            message: `No quote type uses a rate table called "${ratesKey}"`,
          });
        }
        if (!isRecord(value)) {
          return yield* new ValidationFailed({
            message: `The ${ratesKey} rate table must be an object`,
          });
        }
        const by = yield* actorId;
        yield* sql`
          INSERT INTO quoting_rates (rates_key, value, updated_at, updated_by)
          VALUES (${ratesKey}, ${JSON.stringify(value)}::jsonb, now(), ${by})
          ON CONFLICT (rates_key) DO UPDATE
          SET value = excluded.value, updated_at = now(), updated_by = excluded.updated_by
        `.pipe(Effect.orDie);
        return yield* get();
      });

      return QuotingSetupRepo.of({ get, settings, snapshot, context, updateSettings, setRates });
    }),
  );
}
