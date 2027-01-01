import { expect, layer } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { QuoteEngines } from "../src/quoting/QuoteEngines.ts";
import { QuotingSetupRepo } from "../src/quoting/QuotingSetupRepo.ts";
import { RatesSchedule } from "../src/quoting/RatesSchedule.ts";
import { countStatements, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/** Figures a price must keep to the last digit. */
const body = {
  tiers: [{ key: "t1", label: "0-10 MSF", minMsf: 0.1 }],
  grades: [
    {
      id: "g1",
      key: "ECT9998",
      label: "ZZ board",
      wall: "SW",
      flutes: ["C"],
      liner: "kraft",
      top: "35",
      mediums: 1,
      prices: [100.12345678901234],
    },
  ],
  adders: [],
  surcharges: [],
  sizeAdders: [],
  setup: [],
};

const saveBook = Effect.fnUntraced(function* (
  code: string,
  options: {
    readonly body?: unknown;
    readonly supplier?: string;
    readonly active?: boolean;
    readonly updatedAt?: string;
  } = {},
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    INSERT INTO board_price_books
      (code, name, supplier_code, effective_date, body, active, updated_at)
    VALUES (${code}, 'ZZ book', ${options.supplier ?? null}, '2026-01-31',
            ${JSON.stringify(options.body ?? body)}::jsonb, ${options.active ?? true},
            ${options.updatedAt ?? "2026-07-01T12:00:00Z"}::timestamptz)
  `;
});

// Every change is rolled back: the settings, rates and active books are the whole company's.
layer(
  testLayer(
    QuotingSetupRepo.layer.pipe(
      Layer.provideMerge(QuoteEngines.layer),
      Layer.provideMerge(RatesSchedule.layer),
    ),
  ),
)("the quoting setup, read in one statement", (it) => {
  it.effect("makes one trip for the engine's context, and one more for the exchange rate", () =>
    Effect.gen(function* () {
      const setup = yield* QuotingSetupRepo;
      expect((yield* countStatements(setup.context())).statements).toBe(1);
      expect((yield* countStatements(setup.get())).statements).toBe(2);
    }),
  );

  it.effect("keeps every digit, null and date of a price book", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const setup = yield* QuotingSetupRepo;
        const supplier = yield* fixtures.supplier();
        const [plain, linked, inactive] = [zz("A"), zz("B"), zz("C")];
        // Off UTC, with an offset of its own in winter and in summer.
        yield* sql`SET LOCAL TIME ZONE 'America/Toronto'`;
        yield* saveBook(linked, { supplier, updatedAt: "2026-01-15T03:04:05.678Z" });
        yield* saveBook(plain, { updatedAt: "2026-07-15T03:04:05.678Z" });
        yield* saveBook(inactive, { active: false });

        const { books } = yield* setup.get();
        const codes = books.map((b) => b.code);
        expect(codes).not.toContain(inactive);
        expect(codes.indexOf(plain)).toBeLessThan(codes.indexOf(linked));
        const found = books.find((b) => b.code === plain)!;
        expect(found.body).toEqual(body);
        expect(found).toMatchObject({
          supplierCode: null,
          updatedBy: null,
          currency: "CAD",
          effectiveDate: "2026-01-31",
          active: true,
        });
        expect(found.updatedAt).toEqual(new Date("2026-07-15T03:04:05.678Z"));
        const other = books.find((b) => b.code === linked)!;
        expect(other.supplierCode).toBe(supplier);
        expect(other.updatedAt).toEqual(new Date("2026-01-15T03:04:05.678Z"));
      }),
    ),
  );

  it.effect("keeps stored settings and rates as they were typed", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const setup = yield* QuotingSetupRepo;
        const stored = { fxUSDCAD: 1.3812345678901234, oversPct: 0 };
        const rates = {
          price: 0.1,
          tiny: 0.0000001,
          none: null,
          list: [1.005, null],
          text: "1.10",
        };
        yield* sql`
            INSERT INTO quoting_settings (id, value) VALUES (1, ${JSON.stringify(stored)}::jsonb)
            ON CONFLICT (id) DO UPDATE SET value = excluded.value
          `;
        yield* sql`
            INSERT INTO quoting_rates (rates_key, value)
            VALUES ('zzsetup', ${JSON.stringify(rates)}::jsonb)
          `;
        const got = yield* setup.get();
        expect(got.settings).toMatchObject(stored);
        expect(got.rates.zzsetup).toEqual(rates);
        const [day] = yield* sql<{ today: string }>`SELECT current_date::text AS today`;
        expect((yield* setup.context()).ctx.today).toBe(day!.today);
      }),
    ),
  );

  it.effect("refuses rates edited from a table someone else has saved over", () =>
    rolledBack(
      Effect.gen(function* () {
        const setup = yield* QuotingSetupRepo;
        const sql = yield* SqlClient.SqlClient;
        const engines = yield* QuoteEngines;
        const key = [...engines.ratesKeys()][0]!;
        yield* sql`DELETE FROM quoting_rates WHERE rates_key = ${key}`;
        const first = { b: 0.5, a: [1, null] };
        const refused = { _tag: "InvalidState", key };
        yield* setup.setRates(key, first, null);
        // Somebody who opened the page before there was a table, then the same save again.
        expect(yield* Effect.flip(setup.setRates(key, { b: 9 }, null))).toMatchObject(refused);
        // Compared by value: the order of the fields says nothing.
        yield* setup.setRates(key, { b: 0.7 }, { a: [1, null], b: 0.5 });
        expect(yield* Effect.flip(setup.setRates(key, { b: 9 }, first))).toMatchObject(refused);
        yield* setup.setRates(key, { b: 0.7 }, first);
        const rows = yield* sql`SELECT value FROM quoting_rates WHERE rates_key = ${key}`;
        expect(rows).toEqual([{ value: { b: 0.7 } }]);
      }),
    ),
  );

  it.effect("costs a row on the machine it names, and saves the row's own figures ahead", () =>
    rolledBack(
      Effect.gen(function* () {
        const setup = yield* QuotingSetupRepo;
        const schedule = yield* RatesSchedule;
        const sql = yield* SqlClient.SqlClient;
        const code = zz("").slice(0, 6).toUpperCase();
        yield* sql`
            INSERT INTO machines (code, description, operators, run_speed, setup_minutes,
                                  labour_rate, variable_rate, fixed_rate)
            VALUES (${code}, 'ZZ bench', 2, 90, 15, 30, 5, 5)
          `;
        yield* sql`DELETE FROM quoting_rates WHERE rates_key = 'kitting'`;
        const table = { ratePerPerson: 20, marginPct: 31, machineCode: code };
        yield* setup.setRates("kitting", table);
        expect((yield* setup.get()).rates.kitting).toEqual(table);
        expect((yield* setup.context()).ctx.savedRates("kitting")).toEqual({
          ...table,
          ratePerPerson: 35,
        });
        yield* setup.setRates("kitting", { ...table, marginPct: 40 }, undefined, {
          effectiveDate: "2099-01-01",
        });
        const waiting = (yield* schedule.list()).find((w) => w.effectiveDate === "2099-01-01");
        expect(waiting?.changes).toEqual({ marginPct: 40 });
      }),
    ),
  );

  it.effect("reads the defaults, the rates and the books with no settings stored", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const setup = yield* QuotingSetupRepo;
        const code = zz("D");
        yield* saveBook(code);
        yield* sql`UPDATE quoting_settings SET value = '{}'::jsonb WHERE id = 1`;
        const { machines: _before, books: _books, ...defaults } = yield* setup.get();
        yield* sql`DELETE FROM quoting_settings WHERE id = 1`;
        // Other tests save machines and price books while this one runs, between the two reads.
        const { machines: _after, books, ...got } = yield* setup.get();
        expect(got).toEqual(defaults);
        expect(books.map((b) => b.code)).toContain(code);
        expect((yield* setup.context()).ctx.today).toBe(businessDate());
      }),
    ),
  );

  it.effect("leaves out a book that does not read, and keeps the rest", () =>
    rolledBack(
      Effect.gen(function* () {
        const setup = yield* QuotingSetupRepo;
        const [bad, good] = [zz("E"), zz("F")];
        yield* saveBook(bad, { body: { tiers: "ZZ not a list" } });
        yield* saveBook(good);
        const codes = (yield* setup.get()).books.map((b) => b.code);
        expect(codes).toContain(good);
        expect(codes).not.toContain(bad);
      }),
    ),
  );
});
