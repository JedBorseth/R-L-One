import {
  BoardSupplierPreference,
  businessDate,
  type CurrentUser,
  InvalidState,
  type NotFound,
  PriceBook,
  QuotingMachine,
  QuotingSettingsValue,
  QuotingSetup,
  tooManyOvers,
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
import { decodeJsonRows, jsonRows } from "../shared/JsonRows.ts";
import { DuePrices } from "./DuePrices.ts";
import { latestFxRate } from "./FxRateRepo.ts";
import { QuoteEngines } from "./QuoteEngines.ts";
import { termsVersion } from "./QuoteTerms.ts";
import { RatesSchedule, rateChanges } from "./RatesSchedule.ts";

/** Settings, rate tables and active price books, as one statement reads them, and today. */
interface StoredSetup {
  readonly settings: QuotingSettingsValue;
  readonly rates: Record<string, unknown>;
  readonly books: ReadonlyArray<PriceBook>;
  /** Who board is bought from first (Setup > Board grades > Preferred suppliers). */
  readonly supplierRules: ReadonlyArray<BoardSupplierPreference>;
  /** Setup's active machines, which rate rows naming one read. */
  readonly machines: ReadonlyArray<QuotingMachine>;
  /** The stored settings JSON (only what someone changed). */
  readonly rawSettings: Record<string, unknown>;
  /** The database's current date, "YYYY-MM-DD"; the server's when no settings are stored. */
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
const decodeBookRows = decodeJsonRows(BookRow);
const decodeBook = Schema.decodeUnknownEffect(PriceBook);
const decodeSettings = Schema.decodeUnknownEffect(QuotingSettingsValue);
const RateRow = Schema.Struct({ ratesKey: Schema.String, value: Schema.Unknown });
const decodeRateRows = decodeJsonRows(RateRow);
const SettingsRow = Schema.Struct({ value: Schema.Unknown, today: Schema.String });
const decodeSettingsRows = Schema.decodeUnknownEffect(Schema.Array(SettingsRow));
const SetupRow = Schema.Struct({
  value: Schema.Unknown,
  today: Schema.NullOr(Schema.String),
  rates: Schema.Unknown,
  books: Schema.Unknown,
  supplierRules: Schema.Unknown,
  machines: Schema.Unknown,
  due: Schema.Boolean,
});
const decodeSetupRows = Schema.decodeUnknownEffect(Schema.Array(SetupRow));

const RATES = jsonRows(`SELECT rates_key AS "ratesKey", value FROM quoting_rates`, `x."ratesKey"`);
/** Whether a book's prices or a table's rates were to start by `today` and are still waiting. */
const duePrices = (sql: SqlClient.SqlClient, today: string) => sql`(
  EXISTS (SELECT 1 FROM board_price_book_scheduled WHERE effective_date <= ${today}::date)
  OR EXISTS (SELECT 1 FROM quoting_rates_scheduled WHERE effective_date <= ${today}::date)
  OR EXISTS (SELECT 1 FROM board_price_books WHERE starts_on <= ${today}::date)
  OR EXISTS (SELECT 1 FROM price_increases WHERE book_pending AND effective_date <= ${today}::date))`;

const ACTIVE_BOOKS = jsonRows(
  `SELECT code, name, supplier_code AS "supplierCode", currency,
          effective_date::text AS "effectiveDate", body, active,
          updated_at AS "updatedAt", updated_by AS "updatedBy"
   FROM board_price_books WHERE active`,
  "x.code",
);

const decodeRules = decodeJsonRows(BoardSupplierPreference);
const SUPPLIER_RULES = jsonRows(
  `SELECT r.id, m.grade, m.flute_code AS "fluteCode", r.supplier_code AS "supplierCode",
          r.min_width_16ths AS "minWidth16ths", r.max_width_16ths AS "maxWidth16ths",
          r.min_length_16ths AS "minLength16ths", r.max_length_16ths AS "maxLength16ths",
          r.min_msf::float8 AS "minMsf", r.max_msf::float8 AS "maxMsf",
          r.customer_code AS "customerCode"
   FROM board_supplier_rules r JOIN materials m ON m.id = r.material_id
   JOIN suppliers su ON su.code = r.supplier_code AND NOT su.inactive`,
  "x.id",
);

const decodeQuotingMachines = decodeJsonRows(QuotingMachine);
const MACHINES = jsonRows(
  `SELECT code, description, operators, run_speed::float8 AS "runSpeed",
          setup_minutes AS "setupMinutes", labour_rate::float8 AS "labourRate",
          variable_rate::float8 AS "variableRate", fixed_rate::float8 AS "fixedRate",
          min_sheet_width_16ths AS "minSheetWidth16ths",
          max_sheet_width_16ths AS "maxSheetWidth16ths",
          min_sheet_length_16ths AS "minSheetLength16ths",
          max_sheet_length_16ths AS "maxSheetLength16ths"
   FROM machines WHERE active`,
  "x.code",
);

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
    /** The engine's context for today's setup. */
    readonly context: () => Effect.Effect<{ ctx: QuotingContext }>;
    /** Two contexts for today's setup that differ in one book, to compare its prices. */
    readonly compareBooks: (
      before: PriceBook,
      after: PriceBook,
    ) => Effect.Effect<{ readonly before: QuotingContext; readonly after: QuotingContext }>;
    /** Two contexts for today's setup that differ in one saved rate table. */
    readonly compareRates: (
      ratesKey: string,
      before: unknown,
      after: unknown,
    ) => Effect.Effect<{ readonly before: QuotingContext; readonly after: QuotingContext }>;
    readonly updateSettings: (
      patch: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<QuotingSetup, ValidationFailed, CurrentUser>;
    readonly setRates: (
      ratesKey: string,
      value: unknown,
      /** The table saved when the edit started; null for none, undefined not to check. */
      seen?: unknown,
      /** Save it for this day, when it is to come, in place of the waiting changes named. */
      when?: { readonly effectiveDate?: string; readonly scheduledId?: number },
    ) => Effect.Effect<QuotingSetup, InvalidState | NotFound | ValidationFailed, CurrentUser>;
  }
>()("rl-one/quoting/QuotingSetupRepo") {
  static readonly layer = Layer.effect(
    QuotingSetupRepo,
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const engines = yield* QuoteEngines;
      const duePricesRepo = yield* DuePrices;
      const schedule = yield* RatesSchedule;

      const transaction = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        sql.withTransaction(effect).pipe(Effect.catchTag("SqlError", Effect.die));

      const readSettings = (lock = false) =>
        sql`
          SELECT value, current_date::text AS today FROM quoting_settings WHERE id = 1
          ${lock ? sql`FOR UPDATE` : sql``}
        `.pipe(Effect.flatMap(decodeSettingsRows), Effect.orDie);

      /** A book whose body does not read is left out (and logged), not fatal. */
      const readableBooks = Effect.fnUntraced(function* (rows: ReadonlyArray<typeof BookRow.Type>) {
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

      const readRow = Effect.fnUntraced(function* () {
        const [row] = yield* sql`
          SELECT s.value, s.today, ${sql.literal(RATES)} AS rates,
                 ${sql.literal(ACTIVE_BOOKS)} AS books,
                 ${sql.literal(SUPPLIER_RULES)} AS "supplierRules",
                 ${sql.literal(MACHINES)} AS machines, ${duePrices(sql, businessDate())} AS due
          FROM (SELECT 1) one
          LEFT JOIN (SELECT value, current_date::text AS today
                     FROM quoting_settings WHERE id = 1) s ON true
        `.pipe(Effect.flatMap(decodeSetupRows), Effect.orDie);
        return row;
      });

      /**
       * The whole setup in one statement (one trip to the database): every quote save and item
       * costing reads it. There is always a row, with a null value and today when no settings
       * are stored. Prices whose day has come but that the nightly run has not put in yet go in
       * first, so what a quote costs never waits for it.
       */
      const readSetup = Effect.fn("QuotingSetupRepo.readSetup")(function* () {
        const first = yield* readRow();
        const row = first?.due
          ? yield* duePricesRepo.apply().pipe(
              Effect.catchCause((cause) => Effect.logError("Starting prices failed", cause)),
              Effect.andThen(readRow()),
            )
          : first;
        const rawSettings = isRecord(row?.value) ? row.value : {};
        const rates: Record<string, unknown> = {};
        for (const r of yield* decodeRateRows(row?.rates)) rates[r.ratesKey] = r.value;
        return {
          settings: yield* settingsFrom(row?.value),
          rates,
          books: yield* readableBooks(yield* decodeBookRows(row?.books)),
          supplierRules: yield* decodeRules(row?.supplierRules ?? []),
          machines: yield* decodeQuotingMachines(row?.machines ?? []),
          rawSettings,
          today: row?.today ?? businessDate(),
        } satisfies StoredSetup;
      });

      const settings = Effect.fn("QuotingSetupRepo.settings")(function* () {
        const [row] = yield* readSettings();
        return yield* settingsFrom(row?.value);
      });

      const get = Effect.fn("QuotingSetupRepo.get")(function* () {
        const { settings, rates, books, supplierRules, machines } = yield* readSetup();
        const fx = yield* latestFxRate(sql);
        return new QuotingSetup({ settings, rates, books, fx, supplierRules, machines });
      });

      const context = Effect.fn("QuotingSetupRepo.context")(function* () {
        const { rawSettings, today, ...setup } = yield* readSetup();
        return { ctx: makeQuotingContext({ ...setup, settings: rawSettings }, today) };
      });

      const compareBooks = Effect.fn("QuotingSetupRepo.compareBooks")(function* (
        before: PriceBook,
        after: PriceBook,
      ) {
        const { rawSettings, today, ...setup } = yield* readSetup();
        const others = setup.books.filter((b) => b.code !== before.code);
        const withBook = (book: PriceBook) =>
          makeQuotingContext({ ...setup, settings: rawSettings, books: [...others, book] }, today);
        return { before: withBook(before), after: withBook(after) };
      });

      const compareRates = Effect.fn("QuotingSetupRepo.compareRates")(function* (
        ratesKey: string,
        before: unknown,
        after: unknown,
      ) {
        const { rawSettings, today, ...setup } = yield* readSetup();
        const withTable = (table: unknown) =>
          makeQuotingContext(
            {
              ...setup,
              settings: rawSettings,
              rates: { ...setup.rates, [ratesKey]: table },
            },
            today,
          );
        return { before: withTable(before), after: withTable(after) };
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
              const tooMany = key === "oversPct" ? tooManyOvers(decoded as number) : null;
              if (tooMany !== null) return yield* new ValidationFailed({ message: tooMany });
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
            const next = yield* decodeSettings(merged).pipe(
              Effect.mapError((error) => new ValidationFailed({ message: error.message })),
            );
            // Every wording of the terms keeps its number, the one from before versions too.
            if ("terms" in patch || "closing" in patch || "printValidUntil" in patch) {
              yield* termsVersion(sql, currentSettings);
              yield* termsVersion(sql, next);
            }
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
        seen?: unknown,
        when: { readonly effectiveDate?: string; readonly scheduledId?: number } = {},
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
        const stale = new InvalidState({
          entity: "QuotingRates",
          key: ratesKey,
          message:
            "Someone else saved these rates while you were editing them, so yours were not saved",
        });
        const { effectiveDate, scheduledId } = when;
        if (effectiveDate !== undefined && effectiveDate > businessDate()) {
          // The table as it is saved, without the figures its rows read from Setup › Machines.
          const { rawSettings, today, machines: _, ...setup } = yield* readSetup();
          const ctx = makeQuotingContext({ ...setup, settings: rawSettings }, today);
          yield* transaction(
            Effect.gen(function* () {
              if (seen !== undefined) {
                // A table that is not saved is `null`, as in the save below.
                const [now] = yield* sql<{ readonly same: boolean }>`
                  SELECT coalesce((SELECT value = ${JSON.stringify(seen)}::jsonb FROM quoting_rates
                                   WHERE rates_key = ${ratesKey}), ${seen === null}::boolean) AS same
                `.pipe(Effect.orDie);
                if (now?.same !== true) return yield* stale;
              }
              yield* schedule.keep({
                ratesKey,
                effectiveDate,
                changes: rateChanges(engines.ratesOf(ratesKey, ctx), value),
                scheduledId,
                actor: by,
              });
            }),
          );
          return yield* get();
        }
        yield* transaction(
          Effect.gen(function* () {
            // Waiting changes put in today instead wait no more.
            if (scheduledId !== undefined) yield* schedule.cancel(scheduledId);
            yield* saveNow(ratesKey, value, seen, by, stale);
          }),
        );
        return yield* get();
      });

      const saveNow = Effect.fnUntraced(function* (
        ratesKey: string,
        value: unknown,
        seen: unknown,
        by: string | null,
        stale: InvalidState,
      ) {
        // In one statement, so two saves at once can't both pass: jsonb compares by value.
        const saved = yield* sql`
          INSERT INTO quoting_rates (rates_key, value, previous, effective_date, updated_at, updated_by)
          SELECT ${ratesKey}, ${JSON.stringify(value)}::jsonb, '{}'::jsonb, ${businessDate()}::date,
                 now(), ${by}
          WHERE ${
            seen === undefined || seen === null
              ? sql`true`
              : sql`EXISTS (SELECT 1 FROM quoting_rates WHERE rates_key = ${ratesKey})`
          }
          ON CONFLICT (rates_key) DO UPDATE
          SET value = excluded.value, updated_at = now(), updated_by = excluded.updated_by,
              previous = CASE WHEN quoting_rates.value = excluded.value
                              THEN quoting_rates.previous ELSE quoting_rates.value END,
              effective_date = CASE WHEN quoting_rates.value = excluded.value
                                    THEN quoting_rates.effective_date ELSE excluded.effective_date END
          WHERE ${
            seen === undefined
              ? sql`true`
              : seen === null
                ? sql`false`
                : sql`(quoting_rates.value = ${JSON.stringify(seen)}::jsonb
                       OR quoting_rates.value = excluded.value)`
          }
          RETURNING rates_key
        `.pipe(Effect.orDie);
        if (saved.length === 0) return yield* stale;
      });

      return QuotingSetupRepo.of({
        get,
        settings,
        context,
        compareBooks,
        compareRates,
        updateSettings,
        setRates,
      });
    }),
  ).pipe(Layer.provide([DuePrices.live, RatesSchedule.layer]));
}
