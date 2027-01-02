import { expect, layer } from "@effect/vitest";
import {
  Authentication,
  businessDate,
  CurrentUser,
  CustomerRpcs,
  type IsoDate,
  type PageQuotesInput,
  ProductionRpcs,
  type Quote,
  type QuoteFilter,
  QuoteRpcs,
  type QuoteSort,
  type QuoteSummary,
  quoteSorts,
  type Role,
  SalesOrderRpcs,
  SpecRpcs,
  StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import {
  type BaseInputs,
  type CalcResult,
  DEFAULT_SETTINGS,
  emptyResult,
  marginOf,
  priceCautions,
  priceFromMargin,
  QUOTE_ENGINES,
  type QuoteEngine,
  roundUnitPrice,
  sheetOrder,
} from "@rl-one/domain/quoting";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import {
  loggingMailer,
  Mailer,
  type MailerService,
  MailFailed,
  type MailMessage,
  NOT_SET_UP,
} from "../src/mail/Mailer.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import {
  BankOfCanada,
  BankOfCanadaUnavailable,
  type BankRate,
} from "../src/quoting/BankOfCanada.ts";
import { placeOnSheet } from "../src/quoting/ConvertQuote.ts";
import { todo } from "../src/quoting/handler-types.ts";
import { QuoteEngines } from "../src/quoting/QuoteEngines.ts";
import { QuotesServices, quotesHandlers } from "../src/quoting/quotes-handlers.ts";
import { redactQuote, redactQuoteListSummary } from "../src/quoting/redact.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SharedLive } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { itemRebuildSuite } from "./item-rebuild.suite.ts";
import { palletChargeSuite } from "./pallet-charge.suite.ts";
import { quoteConversionSuite } from "./quote-conversion.suite.ts";
import { quoteNumbersSuite } from "./quote-numbers.suite.ts";
import { fixtures, rolledBack, SqlLive, testUser, zz } from "./support.ts";

// ---------------------------------------------------------------------------------------
// A tiny engine with known prices: every column costs `unitCost` a piece and sells at
// `gpPct` gross profit, so a test can check the server's pricing and storage by hand.

interface FakeInputs extends BaseInputs {
  readonly unitCost: number;
  readonly gpPct: number;
  /** A one-time die charge when > 0. */
  readonly die: number;
  /** Freight per piece when > 0 (as the box engine's truck freight). */
  readonly freightPc: number;
  readonly machineCode: string | null;
  /** A laminated box: scores off the 1/16" grid, an inner sleeve, its step marked inner. */
  readonly laminated?: boolean;
  /**
   * Board bought in US$, per piece, when > 0: costed at the buying rate (`fxUSDCAD`), and the
   * US$ price (`values.usd`) at the selling divisor, as the real engines do.
   */
  readonly usdBoard?: number;
}

const FAKE_DEFAULTS: FakeInputs = {
  columns: { mode: "qty", values: [500, 1000] },
  unitCost: 1,
  gpPct: 50,
  die: 0,
  freightPc: 0,
  machineCode: null,
};

const numberOr = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d);

const fakeEngine: QuoteEngine<FakeInputs> = {
  id: "custom",
  title: "ZZ box",
  sub: "Test engine",
  group: "Other",
  order: 1,
  ratesKey: "zzfake",
  columnModes: ["qty"],
  unit: "boxes",
  defaults: () => FAKE_DEFAULTS,
  normalize: (raw) => {
    const r = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const cols = r.columns as { values?: unknown } | undefined;
    const values = Array.isArray(cols?.values)
      ? cols.values.filter((v): v is number => typeof v === "number" && v > 0)
      : FAKE_DEFAULTS.columns.values;
    return {
      columns: { mode: "qty", values },
      unitCost: numberOr(r.unitCost, FAKE_DEFAULTS.unitCost),
      gpPct: numberOr(r.gpPct, FAKE_DEFAULTS.gpPct),
      die: numberOr(r.die, 0),
      freightPc: numberOr(r.freightPc, 0),
      machineCode: typeof r.machineCode === "string" ? r.machineCode : null,
      ...(r.laminated === true ? { laminated: true } : {}),
      ...(typeof r.usdBoard === "number" && r.usdBoard > 0 ? { usdBoard: r.usdBoard } : {}),
    };
  },
  calc: (inputs, ctx): CalcResult => ({
    ...emptyResult(),
    columns: inputs.columns.values.map((qty) => {
      const usdBoard = inputs.usdBoard ?? 0;
      const cost = inputs.unitCost + usdBoard * ctx.settings.fxUSDCAD;
      const price = roundUnitPrice(priceFromMargin(cost, inputs.gpPct));
      return {
        key: String(qty),
        label: String(qty),
        qty,
        sqft: null,
        msf: null,
        costPerPc: cost,
        pricePerPc: price,
        total: price * qty,
        marginPct: marginOf(price, cost),
        gpPct: inputs.gpPct,
        labourHrs: qty / 1000,
        values: {
          ...(inputs.freightPc > 0 ? { freightPc: inputs.freightPc } : {}),
          ...(usdBoard > 0 ? { usd: price / ctx.settings.usdSell } : {}),
        },
        orderSheets: [
          sheetOrder(
            {
              key: "blank",
              label: "Blank",
              sheetW: 24,
              sheetL: 48,
              up: 2,
              piecesPerUnit: 1,
              oversPct: 0,
              boardLabel: "ZZ 32 ECT",
              scores: "3 – 8 – 3",
            },
            qty,
          ),
        ],
      };
    }),
    oneTime:
      inputs.die > 0
        ? [{ key: "die", label: "ZZ cutting die", amount: inputs.die, kind: "die" }]
        : [],
  }),
  describe: () => ({
    title: "ZZ box 12 × 10 × 8",
    dims: { length: 12, width: 10, depth: 8 },
    dimsAre: "ID",
    lines: [],
    boardLabel: "ZZ 32 ECT",
  }),
  toSpec: (inputs, column) => ({
    style: "RSC",
    description: "ZZ RSC 12 × 10 × 8",
    lengthIn: 12,
    widthIn: 10,
    depthIn: 8,
    blankWidthIn: 23.5,
    blankLengthIn: 47.25,
    numberUp: 2,
    dieCut: false,
    printed: true,
    colours: 2,
    board: null,
    boardLabel: "ZZ 32 ECT",
    route: [
      {
        machineKey: "flexo",
        label: "Flexo",
        setupMinutes: 30,
        runPerHour: 2000,
        basis: "sheets",
        operators: 2,
        machineCode: inputs.machineCode,
        ...(inputs.laminated ? { piece: "inner" as const } : {}),
      },
      {
        machineKey: "glue",
        label: "Hand glue",
        setupMinutes: 10,
        runPerHour: 300,
        basis: "pieces",
        operators: 1,
        machineCode: null,
      },
    ],
    sheets: column.orderSheets,
    jobNotes: ["Slotter: 3 – 8 – 3"],
    // Parts that each round off the grid: rounded one by one they would miss 47 1/4 by 1/16.
    ...(inputs.laminated
      ? {
          scores: { mill: [7.75, 8, 7.75], cross: [1.625, 10.2, 12.2, 10.2, 13.025] },
          innerSleeve: true,
        }
      : {}),
  }),
  defaultRates: () => ({}),
  rates: () => ({}),
};

const registry = { ...QUOTE_ENGINES, custom: fakeEngine };

// ---------------------------------------------------------------------------------------
// Users: the author (testUser), a sales rep and an approver. Calls run as `actingAs`.

const rep = staffUserWithRoles(
  {
    id: "zz-quote-rep",
    email: "zz-quote-rep@rlpackaging.ca",
    name: "ZZ Rep",
  },
  ["admin"],
);
const approver = staffUserWithRoles(
  {
    id: "zz-quote-approver",
    email: "zz-quote-approver@rlpackaging.ca",
    name: "ZZ Approver",
  },
  ["admin"],
);

/** `testUser` holding only `roles`, for checking what each role sees. */
const withRoles = (roles: ReadonlyArray<Role>) =>
  staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, roles);
/** Named approvers in the settings: one without `quotes.approve`, one with it. */
const salesApprover = staffUserWithRoles(
  { id: "zz-quote-sales-approver", email: "zz-sales-approver@rlpackaging.ca", name: "ZZ Sales" },
  ["sales"],
);
const estimatingApprover = staffUserWithRoles(
  { id: "zz-quote-est-approver", email: "zz-est-approver@rlpackaging.ca", name: "ZZ Estimator" },
  ["estimating"],
);

let actingAs: StaffUser = testUser;

const ActingAuthentication = Layer.succeed(Authentication, (effect) =>
  Effect.suspend(() => Effect.provideService(effect, CurrentUser, actingAs)),
);

/** Runs `effect` with calls made as `user`. */
const as =
  (user: StaffUser) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const before = actingAs;
        actingAs = user;
        return before;
      }),
      () => effect,
      (before) =>
        Effect.sync(() => {
          actingAs = before;
        }),
    );

const Users = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    for (const u of [testUser, rep, approver, salesApprover, estimatingApprover]) {
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${u.id}, ${u.name}, ${u.email}, true)
        ON CONFLICT DO NOTHING
      `;
    }
    // The approvers' roles are read from the database too: whether anyone named can approve.
    yield* sql`
      INSERT INTO staff_roles (user_id, role)
      VALUES (${approver.id}, 'admin'), (${salesApprover.id}, 'sales'),
             (${estimatingApprover.id}, 'estimating')
      ON CONFLICT DO NOTHING
    `;
  }),
);

// A stand-in Bank of Canada: each test sets what it answers (no network).
let bankAnswer: Effect.Effect<BankRate, BankOfCanadaUnavailable> = new BankOfCanadaUnavailable({
  message: "Couldn't reach the Bank of Canada: no answer set",
});
const bankSays = (rateDate: string, rate: number) => {
  bankAnswer = Effect.succeed({ rateDate: rateDate as IsoDate, rate });
};

// A stand-in mailer: each test sets what it does (no network). It logs only by default, as on
// a site without the mail keys.
let mailer: MailerService = loggingMailer;
const TestMailer = Layer.succeed(Mailer, {
  send: (message: MailMessage) => Effect.suspend(() => mailer.send(message)),
});

const QuoteTestHandlers = QuoteRpcs.toLayer(
  Effect.map(quotesHandlers, (h) => ({
    ...h,
    listPriceBooks: todo("listPriceBooks"),
    addBoard: todo("addBoard"),
    upsertPriceBook: todo("upsertPriceBook"),
    listPriceBookHistory: todo("listPriceBookHistory"),
    restorePriceBook: todo("restorePriceBook"),
    listScheduledPriceBooks: todo("listScheduledPriceBooks"),
    cancelScheduledPriceBook: todo("cancelScheduledPriceBook"),
    priceBookImpact: todo("priceBookImpact"),
    listScheduledQuotingRates: todo("listScheduledQuotingRates"),
    cancelScheduledQuotingRates: todo("cancelScheduledQuotingRates"),
    quotingRatesImpact: todo("quotingRatesImpact"),
    listPriceIncreases: todo("listPriceIncreases"),
    savePriceIncrease: todo("savePriceIncrease"),
    deletePriceIncrease: todo("deletePriceIncrease"),
    priceIncreaseLetters: todo("priceIncreaseLetters"),
    priceIncreaseImpact: todo("priceIncreaseImpact"),
    listStockSheets: todo("listStockSheets"),
    applyPriceIncrease: todo("applyPriceIncrease"),
    undoPriceIncrease: todo("undoPriceIncrease"),
    listIncreaseOrderLines: todo("listIncreaseOrderLines"),
    raiseOrderLinePrices: todo("raiseOrderLinePrices"),
    keepOrderLinePrices: todo("keepOrderLinePrices"),
  })),
).pipe(
  Layer.provide(QuotesServices),
  Layer.provide(QuoteEngines.layerFrom(registry)),
  Layer.provide(BankOfCanada.layerTest(Effect.suspend(() => bankAnswer))),
);

const TestLayer = Layer.mergeAll(
  QuoteTestHandlers,
  CustomerHandlers,
  SpecHandlers,
  SalesOrderHandlers,
  ProductionHandlers,
  ActingAuthentication,
  Users,
  TestMailer,
).pipe(Layer.provideMerge(SharedLive), Layer.provideMerge(SqlLive));

const quoteClient = RpcTest.makeClient(QuoteRpcs);
const customerClient = RpcTest.makeClient(CustomerRpcs);

const AZ = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
/**
 * `n` sets of item letters no customer uses yet, at random: the database is shared by every
 * run, and letters are unique across customers.
 */
const freeLetters = (n: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ code: string }>`
      SELECT item_prefix AS code FROM customers WHERE item_prefix IS NOT NULL
      UNION SELECT substring(item_no from '^[A-Z]+') FROM quotes WHERE item_no IS NOT NULL
      UNION SELECT substring(item_no from '^[A-Z]+') FROM specs WHERE item_no ~ '^[A-Z]'
    `.pipe(Effect.orDie);
    const taken = new Set(rows.map((r) => r.code));
    const out: Array<string> = [];
    while (out.length < n) {
      const code = Array.from({ length: 3 }, () => AZ[Math.floor(Math.random() * 26)]).join("");
      if (code !== "XXX" && !taken.has(code) && !out.includes(code)) out.push(code);
    }
    return out;
  });

/** A made-up customer with these item letters. */
const customerWithLetters = (code: string, name = "Test Customer") =>
  Effect.gen(function* () {
    const customers = yield* customerClient;
    const customerCode = yield* fixtures.customer(undefined, { name });
    const saved = yield* customers.updateCustomer({
      code: customerCode as never,
      itemPrefix: code.toLowerCase(),
    });
    expect(saved.itemPrefix).toBe(code);
    return customerCode;
  }).pipe(Effect.orDie);

/**
 * Runs `effect` with only these settings stored, the rest at their defaults, and clears them
 * afterwards. The settings row is shared by everything on this database and starts empty: a run
 * that is cut short leaves its own behind (an approver who no longer exists, say), so what is
 * found there is not put back.
 */
const withSettings =
  (patch: Record<string, unknown>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      return yield* Effect.acquireUseRelease(
        sql`
          UPDATE quoting_settings SET value = ${JSON.stringify(patch)}::jsonb WHERE id = 1
        `.pipe(Effect.orDie),
        () => effect,
        () => sql`UPDATE quoting_settings SET value = '{}'::jsonb WHERE id = 1`.pipe(Effect.orDie),
      );
    });

const APPROVAL_OFF = {
  approval: { required: "off", approvers: [], autoApproveUnder: 0, minMarginPct: 0 },
};
const approvalBy = (approvers: ReadonlyArray<string>, autoApproveUnder = 0) => ({
  approval: { required: "all", approvers, autoApproveUnder, minMarginPct: 0 },
});

const contact = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ id: number }>`
      INSERT INTO contacts (customer_code, surname) VALUES (${customerCode}, 'Buyer') RETURNING id
    `;
    return rows[0]!.id;
  }).pipe(Effect.orDie);

const prices = (q: Quote) => q.breaks.map((b) => [b.quantity, b.unitPrice, b.total]);

/** Opens a quote, and says which SQL statements that ran. */
const openCounting = (quoteNo: number) =>
  Effect.gen(function* () {
    const spans: Array<Tracer.NativeSpan> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    const rpc = yield* quoteClient;
    const quote = yield* rpc.getQuote({ quoteNo }).pipe(Effect.withTracer(tracer));
    const statements = spans.flatMap((s) => s.attributes.get("db.query.text") ?? []);
    return { quote, statements };
  });

/** The day `n` weekdays after `day` (ISO dates). */
const addWeekdays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) left -= 1;
  }
  return d.toISOString().slice(0, 10);
};

layer(TestLayer)("quote RPCs", (it) => {
  it.effect("reads the settings merged over the defaults and validates changes", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE quoting_settings SET value = '{"oversPct": 4}'::jsonb WHERE id = 1`;

      const setup = yield* rpc.getQuotingSetup();
      expect(setup.settings.oversPct).toBe(4);
      expect(setup.settings.defaultValidDays).toBe(30);
      expect(setup.settings.approval.required).toBe("all");

      const updated = yield* rpc.updateQuotingSettings({
        settings: {
          fxAuto: false,
          fxUSDCAD: 1.5,
          approval: { approvers: [approver.email, approver.email] },
        },
      });
      expect(updated.settings.fxUSDCAD).toBe(1.5);
      expect(updated.settings.oversPct).toBe(4);
      // An object setting takes the keys given over its current value.
      expect(updated.settings.approval).toEqual({
        required: "all",
        approvers: [approver.email],
        autoApproveUnder: 0,
        minMarginPct: 0,
      });
      const [stamp] = yield* sql<{ updatedBy: string; value: Record<string, unknown> }>`
        SELECT updated_by AS "updatedBy", value FROM quoting_settings WHERE id = 1
      `;
      expect(stamp!.updatedBy).toBe(testUser.id);
      expect(Object.keys(stamp!.value).sort()).toEqual([
        "approval",
        "fxAuto",
        "fxUSDCAD",
        "oversPct",
      ]);

      for (const settings of [
        { nope: 1 },
        { fxUSDCAD: -1 },
        { oversPct: -1 },
        { benefits: { cpp: -0.01 } },
        { approval: { approvers: ["someone@example.com"] } },
      ]) {
        const error = yield* rpc.updateQuotingSettings({ settings }).pipe(Effect.flip);
        expect(error._tag).toBe("ValidationFailed");
      }
      expect((yield* rpc.getQuotingSetup()).settings.fxUSDCAD).toBe(1.5);
      // Rolled back: the roll-purchasing tests price partitions with the shared overs %.
    }).pipe(rolledBack),
  );

  it.effect("saves rate tables only for keys an engine uses", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const setup = yield* rpc.setQuotingRates({ ratesKey: "zzfake", value: { wage: 20 } });
      expect(setup.rates.zzfake).toEqual({ wage: 20 });
      const [row] = yield* sql<{ updatedBy: string }>`
        SELECT updated_by AS "updatedBy" FROM quoting_rates WHERE rates_key = 'zzfake'
      `;
      expect(row!.updatedBy).toBe(testUser.id);

      const unknown = yield* rpc.setQuotingRates({ ratesKey: "nope", value: {} }).pipe(Effect.flip);
      expect(unknown._tag).toBe("ValidationFailed");
      const scalar = yield* rpc.setQuotingRates({ ratesKey: "zzfake", value: 3 }).pipe(Effect.flip);
      expect(scalar._tag).toBe("ValidationFailed");
      const array = yield* rpc.setQuotingRates({ ratesKey: "zzfake", value: [] }).pipe(Effect.flip);
      expect(array._tag).toBe("ValidationFailed");
      yield* sql`DELETE FROM quoting_rates WHERE rates_key = 'zzfake'`;
    }),
  );

  it.effect("follows the Bank of Canada's USD/CAD rate while fxAuto is on", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM fx_rates`;
      yield* sql`
        UPDATE quoting_settings SET value = '{"fxUSDCAD": 1.2, "usdSell": 1.3}'::jsonb
        WHERE id = 1
      `;
      expect(yield* rpc.latestFxRate()).toBeNull();
      expect((yield* rpc.getQuotingSetup()).fx).toBeNull();

      bankSays("2026-12-15", 1.447);
      const fetched = yield* rpc.refreshFxRate();
      expect(fetched.fx).toMatchObject({ rateDate: "2026-12-15", rate: 1.447 });
      expect(fetched.settings.fxAuto).toBe(true);
      expect(fetched.settings.fxUSDCAD).toBe(1.447);
      // The selling divisor is always typed by hand.
      expect(fetched.settings.usdSell).toBe(1.3);
      const [stamp] = yield* sql<{ updatedBy: string | null }>`
        SELECT updated_by AS "updatedBy" FROM quoting_settings WHERE id = 1
      `;
      expect(stamp!.updatedBy).toBe(testUser.id);
      expect(yield* rpc.latestFxRate()).toMatchObject({ rateDate: "2026-12-15", rate: 1.447 });

      // The same day fetched again keeps the new read, in the one row.
      bankSays("2026-12-15", 1.45);
      expect((yield* rpc.refreshFxRate()).settings.fxUSDCAD).toBe(1.45);
      const rows = yield* sql<{ rate: number }>`SELECT rate::float8 AS rate FROM fx_rates`;
      expect(rows).toEqual([{ rate: 1.45 }]);

      // A rate typed in while the bank's is followed is ignored; the rest of the patch saves.
      const patched = yield* rpc.updateQuotingSettings({
        settings: { fxUSDCAD: 1.6, usdSell: 1.31 },
      });
      expect(patched.settings.fxUSDCAD).toBe(1.45);
      expect(patched.settings.usdSell).toBe(1.31);

      // A move of more than 10% in a day is a bad read: refused, nothing saved.
      bankSays("2026-12-16", 1.7);
      const jump = yield* rpc.refreshFxRate().pipe(Effect.flip);
      expect(jump._tag).toBe("ValidationFailed");
      expect(jump.message).toContain("more than 10%");
      expect(yield* rpc.latestFxRate()).toMatchObject({ rateDate: "2026-12-15", rate: 1.45 });
      expect((yield* rpc.getQuotingSetup()).settings.fxUSDCAD).toBe(1.45);

      // The bank out of reach: a plain message, nothing changed.
      bankAnswer = new BankOfCanadaUnavailable({
        message: "Couldn't reach the Bank of Canada: timed out",
      });
      const down = yield* rpc.refreshFxRate().pipe(Effect.flip);
      expect(down).toMatchObject({
        _tag: "ValidationFailed",
        message: "Couldn't reach the Bank of Canada: timed out",
      });

      // A later business day within 10% is followed.
      bankSays("2026-12-16", 1.44);
      const next = yield* rpc.refreshFxRate();
      expect(next.fx).toMatchObject({ rateDate: "2026-12-16", rate: 1.44 });
      expect(next.settings).toMatchObject({ fxUSDCAD: 1.44, usdSell: 1.31 });

      // After a long gap the dollar may really have moved that far: followed.
      bankSays("2027-02-01", 1.6);
      expect((yield* rpc.refreshFxRate()).settings.fxUSDCAD).toBe(1.6);
    }).pipe(rolledBack),
  );

  it.effect(
    "leaves the buying FX to staff while fxAuto is off, and applies the bank's when on",
    () =>
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const sql = yield* SqlClient.SqlClient;
        yield* sql`DELETE FROM fx_rates`;
        yield* sql`
        UPDATE quoting_settings
        SET value = '{"fxAuto": false, "fxUSDCAD": 1.2, "usdSell": 1.3}'::jsonb
        WHERE id = 1
      `;
        // Turning it on before the first fetch keeps the rate there is.
        const early = yield* rpc.updateQuotingSettings({ settings: { fxAuto: true } });
        expect(early.settings).toMatchObject({ fxAuto: true, fxUSDCAD: 1.2 });
        yield* rpc.updateQuotingSettings({ settings: { fxAuto: false } });

        bankSays("2026-12-15", 1.44);
        const fetched = yield* rpc.refreshFxRate();
        expect(fetched.fx?.rate).toBe(1.44);
        expect(fetched.settings).toMatchObject({ fxAuto: false, fxUSDCAD: 1.2, usdSell: 1.3 });

        const typed = yield* rpc.updateQuotingSettings({ settings: { fxUSDCAD: 1.25 } });
        expect(typed.settings.fxUSDCAD).toBe(1.25);

        // Switched on: the latest saved rate at once, whatever the form sent.
        const on = yield* rpc.updateQuotingSettings({ settings: { fxAuto: true, fxUSDCAD: 1.3 } });
        expect(on.settings).toMatchObject({ fxAuto: true, fxUSDCAD: 1.44, usdSell: 1.3 });

        // Staff who don't see costs get no bank rate in the setup, but may still read it.
        const shopfloor = withRoles(["shopfloor"]);
        expect((yield* rpc.getQuotingSetup().pipe(as(shopfloor))).fx).toBeNull();
        expect((yield* rpc.latestFxRate().pipe(as(shopfloor)))?.rate).toBe(1.44);
        // Setup's buying rate, as the bank's is over a week old; none of it for the shop floor.
        yield* sql`UPDATE fx_rates SET rate_date = current_date - 30`;
        const now = (yield* rpc.getQuotingSetup()).settings;
        expect(yield* rpc.getExchangeRates()).toMatchObject({
          buying: now.fxUSDCAD,
          selling: now.usdSell,
          usdPalletPrice: null,
        });
        yield* rpc.updateQuotingSettings({ settings: { usdPalletPrice: 15 } });
        expect((yield* rpc.getExchangeRates()).usdPalletPrice).toBe(15);
        yield* sql`UPDATE fx_rates SET rate_date = current_date`;
        expect((yield* rpc.getExchangeRates()).buying).toBe(1.44);
        expect(yield* rpc.getExchangeRates().pipe(as(shopfloor))).toMatchObject({
          buying: null,
          selling: null,
          usdPalletPrice: null,
        });
        expect((yield* rpc.getQuotingSetup().pipe(as(withRoles(["estimating"])))).fx?.rate).toBe(
          1.44,
        );
      }).pipe(rolledBack),
  );

  it.effect("adds Setup's buffer to the Bank of Canada's rate while fxAuto is on", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM fx_rates`;
      yield* sql`
        UPDATE quoting_settings
        SET value = '{"fxUSDCAD": 1.2, "usdSell": 1.3, "fxBufferPct": 2}'::jsonb
        WHERE id = 1
      `;
      // The daily update: the bank's 1.4449 plus 2% is 1.4738; the bank's own rate is kept.
      bankSays("2026-12-15", 1.4449);
      const fetched = yield* rpc.refreshFxRate();
      expect(fetched.fx?.rate).toBe(1.4449);
      expect(fetched.settings).toMatchObject({
        fxAuto: true,
        fxBufferPct: 2,
        fxUSDCAD: 1.4738,
        usdSell: 1.3,
      });

      // A new buffer applies at once; none follows the bank's rate exactly.
      const three = yield* rpc.updateQuotingSettings({ settings: { fxBufferPct: 3 } });
      expect(three.settings.fxUSDCAD).toBe(1.4882);
      const none = yield* rpc.updateQuotingSettings({ settings: { fxBufferPct: 0 } });
      expect(none.settings.fxUSDCAD).toBe(1.4449);

      // Off: the typed rate stands whatever the buffer; on again: the bank's plus the buffer.
      yield* rpc.updateQuotingSettings({ settings: { fxAuto: false, fxUSDCAD: 1.5 } });
      const typed = yield* rpc.updateQuotingSettings({ settings: { fxBufferPct: 2 } });
      expect(typed.settings).toMatchObject({ fxAuto: false, fxBufferPct: 2, fxUSDCAD: 1.5 });
      bankSays("2026-12-16", 1.45);
      expect((yield* rpc.refreshFxRate()).settings.fxUSDCAD).toBe(1.5);
      const on = yield* rpc.updateQuotingSettings({ settings: { fxAuto: true } });
      expect(on.settings.fxUSDCAD).toBe(1.479);

      // A buffer out of range is refused.
      for (const fxBufferPct of [-1, 25]) {
        const bad = yield* rpc
          .updateQuotingSettings({ settings: { fxBufferPct } })
          .pipe(Effect.flip);
        expect(bad._tag).toBe("ValidationFailed");
      }
    }).pipe(rolledBack),
  );

  it.effect("prices a quote at its own exchange rates, saved with it", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const setRates = (fxUSDCAD: number, usdSell: number) =>
        sql`
          UPDATE quoting_settings
          SET value = value || ${JSON.stringify({ fxAuto: false, fxUSDCAD, usdSell })}::jsonb
          WHERE id = 1
        `;
      yield* setRates(1.4, 1.25);
      const customerCode = yield* fixtures.customer();
      // $1 of our own costs plus US$1 of board a piece, at 50% margin.
      const inputs = {
        columns: { mode: "qty", values: [1000] },
        unitCost: 1,
        gpPct: 50,
        usdBoard: 1,
      };
      const usdOf = (q: Quote) => (q.results as CalcResult).columns[0]!.values.usd;

      // A new quote starts with Setup's rates and keeps them.
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode, inputs });
      expect(quote).toMatchObject({ fxUSDCAD: 1.4, usdSell: 1.25 });
      expect(prices(quote)).toEqual([[1000, 4.8, 4800]]);
      expect(usdOf(quote)).toBeCloseTo(4.8 / 1.25, 6);

      // The quoter's own buying rate costs the board at it; their divisor moves the US$ price.
      const own = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, fxUSDCAD: 1.5 });
      expect(own).toMatchObject({ fxUSDCAD: 1.5, usdSell: 1.25 });
      expect(prices(own)).toEqual([[1000, 5, 5000]]);
      const sell = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, usdSell: 1.35 });
      expect(sell).toMatchObject({ fxUSDCAD: 1.5, usdSell: 1.35 });
      expect(prices(sell)).toEqual([[1000, 5, 5000]]);
      expect(usdOf(sell)).toBeCloseTo(5 / 1.35, 6);

      // Setup's rates move: the quote, saved again for something else, prices as before.
      yield* setRates(1.6, 1.3);
      const later = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, title: "ZZ later" });
      expect(later).toMatchObject({ fxUSDCAD: 1.5, usdSell: 1.35 });
      expect(prices(later)).toEqual([[1000, 5, 5000]]);
      expect(usdOf(later)).toBeCloseTo(5 / 1.35, 6);

      // Sent, it keeps them; a requote takes Setup's now unless the quoter keeps the quote's.
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: ["zz@example.com"] });
      const refused = yield* rpc
        .saveQuote({ quoteNo: sent.quoteNo, usdSell: 1.4 })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const fresh = yield* rpc.requoteQuote({
        quoteNo: sent.quoteNo,
        reason: "pricing",
        prices: "today",
      });
      expect(fresh).toMatchObject({ fxUSDCAD: 1.6, usdSell: 1.3 });
      expect(prices(fresh)).toEqual([[1000, 5.2, 5200]]);
      const copy = yield* rpc.duplicateQuote({ quoteNo: sent.quoteNo });
      expect(copy).toMatchObject({ fxUSDCAD: 1.6, usdSell: 1.3 });
      const kept = yield* rpc.duplicateQuote({ quoteNo: sent.quoteNo, keepRates: true });
      expect(kept).toMatchObject({ fxUSDCAD: 1.5, usdSell: 1.35 });
      expect(prices(kept)).toEqual([[1000, 5, 5000]]);

      // A quote from before quotes kept their rates follows Setup's until one is typed.
      yield* sql`UPDATE quotes SET fx_usdcad = NULL, usd_sell = NULL WHERE quote_no = ${copy.quoteNo}`;
      const old = yield* rpc.saveQuote({ quoteNo: copy.quoteNo, title: "ZZ old" });
      expect(old).toMatchObject({ fxUSDCAD: null, usdSell: null });
      expect(prices(old)).toEqual([[1000, 5.2, 5200]]);
      const typed = yield* rpc.saveQuote({ quoteNo: copy.quoteNo, usdSell: 1.28 });
      expect(typed).toMatchObject({ fxUSDCAD: 1.6, usdSell: 1.28 });

      // The buying rate goes with the workings, the divisor with the prices.
      expect(redactQuote(withRoles(["shopfloor"]), later)).toMatchObject({
        fxUSDCAD: null,
        usdSell: null,
      });
      expect(redactQuote(withRoles(["sales"]), later).usdSell).toBe(1.35);
    }).pipe(withSettings(APPROVAL_OFF), rolledBack),
  );

  it.effect("creates a quote priced by the engine, checking customer and contact", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const other = yield* fixtures.customer();
      const contactId = yield* contact(customerCode);
      const otherContact = yield* contact(other);

      const blank = yield* rpc.createQuote({ quoteType: "custom" });
      // No customer yet, so no item number: XXX and the quote's key, at least four digits.
      expect(blank.reference).toBe(`XXX${String(blank.quoteNo).padStart(4, "0")}`);
      expect(blank).toMatchObject({
        status: "draft",
        approvalStatus: "none",
        needsApproval: false,
        customerCode: null,
        validDays: 30,
        description: "ZZ box 12 × 10 × 8 · ZZ 32 ECT",
        topTotal: 2000,
        minMarginPct: 50,
        createdBy: testUser.id,
        createdByName: testUser.name,
      });
      expect(prices(blank)).toEqual([
        [500, 2, 1000],
        [1000, 2, 2000],
      ]);
      expect(blank.inputs).toEqual(FAKE_DEFAULTS);
      expect((blank.results as CalcResult).columns).toHaveLength(2);
      expect(blank.events.map((e) => [e.action, e.createdByName])).toEqual([
        ["created", testUser.name],
      ]);
      const [dates] = yield* sql<{ until: string }>`
        SELECT (quote_date + 30)::text AS until FROM quotes WHERE quote_no = ${blank.quoteNo}
      `;
      expect(blank.validUntil).toBe(dates!.until);

      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        contactId,
        title: "ZZ shipper",
        inputs: { columns: { mode: "qty", values: [100] }, unitCost: 3, gpPct: 25 },
      });
      expect(quote).toMatchObject({ customerCode, contactId, title: "ZZ shipper" });
      expect(quote.customerName).toBe("Test Customer");
      expect(prices(quote)).toEqual([[100, 4, 400]]);

      const wrongContact = yield* rpc
        .createQuote({ quoteType: "custom", customerCode, contactId: otherContact })
        .pipe(Effect.flip);
      expect(wrongContact._tag).toBe("ValidationFailed");
      const noCustomer = yield* rpc
        .createQuote({ quoteType: "custom", contactId })
        .pipe(Effect.flip);
      expect(noCustomer._tag).toBe("ValidationFailed");
      const unknownCustomer = yield* rpc
        .createQuote({ quoteType: "custom", customerCode: "ZZNOBODY" })
        .pipe(Effect.flip);
      expect(unknownCustomer).toMatchObject({ _tag: "UnknownReference", field: "customerCode" });
      const unknownContact = yield* rpc
        .createQuote({ quoteType: "custom", customerCode, contactId: 999_999_999 })
        .pipe(Effect.flip);
      expect(unknownContact).toMatchObject({ _tag: "UnknownReference", field: "contactId" });
      const missing = yield* rpc.getQuote({ quoteNo: 999_999_999 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("recalculates on save and keeps manual prices with their quantity", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const other = yield* fixtures.customer();
      const contactId = yield* contact(customerCode);
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode, contactId });

      const saved = yield* rpc.saveQuote({
        quoteNo: quote.quoteNo,
        inputs: { columns: { mode: "qty", values: [1000, 2500] }, unitCost: 1, gpPct: 50 },
        priceOverrides: { "1000": 1.5 },
        title: "ZZ resaved",
        validDays: 45,
        customerNotes: "Plain kraft",
        notesDoc: [{ id: "a", type: "p", text: "Ships flat" }],
      });
      expect(
        saved.breaks.map((b) => [
          b.quantity,
          b.calcUnitPrice,
          b.unitPrice,
          b.priceOverride,
          b.total,
        ]),
      ).toEqual([
        [1000, 2, 1.5, true, 1500],
        [2500, 2, 2, false, 5000],
      ]);
      expect(saved.breaks[0]!.marginPct).toBeCloseTo(33.33, 2);
      expect(saved).toMatchObject({
        title: "ZZ resaved",
        validDays: 45,
        customerNotes: "Plain kraft",
        priceOverrides: { "1000": 1.5 },
        updatedBy: testUser.id,
      });
      expect(saved.notesDoc).toEqual([{ id: "a", type: "p", text: "Ships flat" }]);

      // The override follows quantity 1000 to its new column.
      const moved = yield* rpc.saveQuote({
        quoteNo: quote.quoteNo,
        inputs: { columns: { mode: "qty", values: [250, 1000] }, unitCost: 2, gpPct: 50 },
      });
      expect(moved.breaks.map((b) => [b.seq, b.quantity, b.unitPrice, b.priceOverride])).toEqual([
        [1, 250, 4, false],
        [2, 1000, 1.5, true],
      ]);

      // Another customer: the contact (not theirs) is dropped.
      const moved2 = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, customerCode: other });
      expect(moved2).toMatchObject({ customerCode: other, contactId: null });
      const bad = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, contactId }).pipe(Effect.flip);
      expect(bad._tag).toBe("ValidationFailed");

      // An extreme low override on a high-cost quote does not overflow quote_breaks.margin_pct.
      const extreme = yield* rpc.saveQuote({
        quoteNo: quote.quoteNo,
        inputs: { columns: { mode: "qty", values: [100] }, unitCost: 100, gpPct: 50 },
        priceOverrides: { "100": 0.001 },
      });
      expect(extreme.breaks[0]!.marginPct).toBe(-999999.99);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("finds a size in decimals or fractions, and leaves saved text as it was", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const old = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        title: "ZZ box 12 1/4 × 10 × 8",
      });
      const now = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        title: "ZZ box 12.25 × 10 × 8",
      });
      for (const search of [
        "12 1/4",
        "12.25",
        "12-1/4",
        "12.25x10x8",
        "12 1/4X10X8",
        '12.25" x 10"',
        "12.25*10",
      ]) {
        const found = yield* rpc.listQuotes({ customerCode, search });
        expect(
          found.map((q) => q.quoteNo),
          search,
        ).toEqual([now.quoteNo, old.quoteNo]);
      }
      expect(yield* rpc.listQuotes({ customerCode, search: "12.5" })).toEqual([]);
      const saved = yield* rpc.saveQuote({ quoteNo: old.quoteNo, customerNotes: "ZZ 5/8 gap" });
      expect(saved.title).toBe("ZZ box 12 1/4 × 10 × 8");
      expect(saved.customerNotes).toBe("ZZ 5/8 gap");
    }),
  );

  it.effect("finds quotes not yet made into items by size, closest first (PCKe027)", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      // A board price typed by hand: no price book is on file, and an unpriced quote
      // cannot be marked sent.
      const box = (L: number, W: number, D: number) =>
        rpc.createQuote({
          quoteType: "slotted",
          customerCode,
          inputs: { L, W, D, msfOverride: 100 },
        });
      const far = yield* box(8, 8, 3);
      const near = yield* box(8, 6.75, 3);
      const exact = yield* box(8, 6, 3);
      // No size: a kit, and a box nothing is typed on yet.
      yield* rpc.createQuote({ quoteType: "kitting", customerCode });
      yield* rpc.createQuote({ quoteType: "slotted", customerCode, inputs: { L: 0, W: 0, D: 0 } });
      const at = { length16ths: 8 * 16, width16ths: 6 * 16, depth16ths: 3 * 16, customerCode };

      // Within an inch on every side unless told otherwise, closest first.
      const found = yield* rpc.searchQuotesBySize(at);
      expect(found.map((m) => [m.quoteNo, m.difference16ths])).toEqual([
        [exact.quoteNo, 0],
        [near.quoteNo, 12],
      ]);
      expect(found[1]).toMatchObject({
        reference: near.reference,
        quoteType: "slotted",
        customerCode,
        status: "draft",
        length16ths: 128,
        width16ths: 108,
        depth16ths: 48,
      });
      const only = yield* rpc.searchQuotesBySize({ ...at, tolerance16ths: 0 });
      expect(only.map((m) => m.quoteNo)).toEqual([exact.quoteNo]);
      const wide = yield* rpc.searchQuotesBySize({ ...at, tolerance16ths: 32 });
      expect(wide.map((m) => m.quoteNo)).toEqual([exact.quoteNo, near.quoteNo, far.quoteNo]);
      // Another customer's search doesn't see them.
      const other = yield* fixtures.customer();
      expect(yield* rpc.searchQuotesBySize({ ...at, customerCode: other })).toEqual([]);

      // Saving a new size moves the quote; a lost quote is still found.
      yield* rpc.saveQuote({
        quoteNo: near.quoteNo,
        inputs: { L: 20, W: 6, D: 3, msfOverride: 100 },
      });
      yield* rpc.setQuoteStatus({ quoteNo: exact.quoteNo, status: "sent" });
      yield* rpc.setQuoteStatus({
        quoteNo: exact.quoteNo,
        status: "lost",
        lostReasonCode: "PRICE" as never,
      });
      expect((yield* rpc.searchQuotesBySize(at)).map((m) => [m.quoteNo, m.status])).toEqual([
        [exact.quoteNo, "lost"],
      ]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect(
    "the size search lists a requote for the quote it replaces, and an item for its quote",
    () =>
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const specs = yield* RpcTest.makeClient(SpecRpcs);
        const customerCode = yield* fixtures.customer();
        // The test engine's box is 12 x 10 x 8.
        const big = { length16ths: 192, width16ths: 160, depth16ths: 128, customerCode };
        const first = yield* rpc.createQuote({
          quoteType: "custom",
          customerCode,
          title: "ZZ size search",
          inputs: { columns: { mode: "qty", values: [500] }, unitCost: 1, gpPct: 50 },
        });
        const sent = yield* rpc.sendQuote({
          quoteNo: first.quoteNo,
          recipients: ["zz@example.com"],
        });
        const again = yield* rpc.requoteQuote({
          quoteNo: sent.quoteNo,
          reason: "pricing",
          prices: "today",
        });
        const found = Effect.map(rpc.searchQuotesBySize(big), (all) => all.map((m) => m.quoteNo));
        // Until the new version goes out, the customer holds the first: both are live.
        expect(yield* found).toEqual([again.quoteNo, first.quoteNo]);
        yield* rpc.sendQuote({ quoteNo: again.quoteNo, recipients: ["zz@example.com"] });
        expect(yield* found).toEqual([again.quoteNo]);
        const converted = yield* rpc.convertQuote({ quoteNo: again.quoteNo });
        expect(yield* rpc.searchQuotesBySize(big)).toEqual([]);
        const items = yield* specs.searchSpecsBySize(big);
        expect(items.map((m) => m.spec.specNo)).toEqual([converted.specNo]);
      }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("lists quotes by status, type, customer, author, date and search", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Listing Co" });
      const title = `ZZ list ${zz()}`;
      const a = yield* rpc.createQuote({ quoteType: "custom", customerCode, title });
      const b = yield* rpc
        .createQuote({ quoteType: "custom", customerCode, title: `${title} B` })
        .pipe(as(rep));
      yield* rpc.setQuoteStatus({ quoteNo: b.quoteNo, status: "sent" });

      const all = yield* rpc.listQuotes({ customerCode });
      expect(all.map((q) => q.quoteNo)).toEqual([b.quoteNo, a.quoteNo]);
      expect(all[0]).toMatchObject({ createdByName: rep.name, status: "sent", topTotal: 2000 });
      expect(all[0]!.breaks).toHaveLength(2);
      expect(
        (yield* rpc.listQuotes({ customerCode, status: "draft" })).map((q) => q.quoteNo),
      ).toEqual([a.quoteNo]);
      expect((yield* rpc.listQuotes({ customerCode, quoteType: "slotted" })).length).toBe(0);
      const mine = yield* rpc.listQuotes({ customerCode, mine: true }).pipe(as(rep));
      expect(mine.map((q) => q.quoteNo)).toEqual([b.quoteNo]);
      expect((yield* rpc.listQuotes({ search: title })).map((q) => q.quoteNo)).toEqual([
        b.quoteNo,
        a.quoteNo,
      ]);
      expect((yield* rpc.listQuotes({ search: `${title} b` })).map((q) => q.quoteNo)).toEqual([
        b.quoteNo,
      ]);
      expect(
        (yield* rpc.listQuotes({ customerCode, search: "listing co" })).map((q) => q.quoteNo),
      ).toEqual([b.quoteNo, a.quoteNo]);
      // A quote number as typed: the exact quote comes first.
      expect((yield* rpc.listQuotes({ search: a.reference }))[0]!.quoteNo).toBe(a.quoteNo);
      expect((yield* rpc.listQuotes({ search: a.reference.toLowerCase() }))[0]!.quoteNo).toBe(
        a.quoteNo,
      );
      expect(
        (yield* rpc.listQuotes({ search: a.reference.slice(0, 3) })).map((q) => q.quoteNo),
      ).toEqual(expect.arrayContaining([a.quoteNo, b.quoteNo]));
      const day = a.quoteDate;
      expect((yield* rpc.listQuotes({ customerCode, from: day, to: day })).length).toBe(2);
      expect((yield* rpc.listQuotes({ customerCode, to: "2000-01-01" as IsoDate })).length).toBe(0);
      // What the customer calls the item finds the quote too.
      const named = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        title: `${title} C`,
        yourRef: " ZZBOX32 ",
      });
      expect(named.copy.yourRef).toBe("ZZBOX32");
      const byRef = yield* rpc.listQuotes({ customerCode, search: "zzbox3" });
      expect(byRef.map((q) => [q.quoteNo, q.yourRef])).toEqual([[named.quoteNo, "ZZBOX32"]]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("refuses a save made on a quote someone has saved since", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const opened = yield* rpc.createQuote({ quoteType: "custom", title: "ZZ two editors" });
      const seenUpdatedAt = opened.updatedAt;
      yield* rpc.saveQuote({
        quoteNo: opened.quoteNo,
        seenUpdatedAt,
        inputs: { columns: { mode: "qty", values: [1000] }, unitCost: 2, gpPct: 50 },
      });
      const refused = yield* rpc
        .saveQuote({ quoteNo: opened.quoteNo, seenUpdatedAt, title: "ZZ over it" })
        .pipe(as(rep), Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("Someone else saved this quote"),
      });
      const now = yield* rpc.getQuote({ quoteNo: opened.quoteNo });
      expect(now.title).toBe("ZZ two editors");
      expect(now.inputs).toMatchObject({ unitCost: 2 });
    }),
  );

  it.effect("a save that changes no price leaves the saved ones, whatever costs have done", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        title: "ZZ saved price",
        inputs: { columns: { mode: "qty", values: [1000] }, unitCost: 1, gpPct: 50 },
      });
      expect(quote.breaks[0]!.unitPrice).toBe(2);
      // As it was saved before costs went up.
      yield* sql`
        UPDATE quote_breaks b SET unit_price = 1.8, calc_unit_price = 1.8
        FROM quotes q WHERE q.id = b.quote_id AND q.quote_no = ${quote.quoteNo}
      `;
      const noted = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, internalNotes: "ZZ rang them" });
      expect(noted.breaks[0]!.unitPrice).toBe(1.8);
      const repriced = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, inputs: quote.inputs });
      expect(repriced.breaks[0]!.unitPrice).toBe(2);
    }),
  );

  it.effect("pages the quotes list past any cap, searched, filtered and sorted on the server", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Paging B" });
      const other = yield* fixtures.customer(undefined, { name: "ZZ Paging A" });
      const tag = `ZZ page ${zz()}`;
      const make = (
        title: string,
        values: ReadonlyArray<number>,
        overrides: Record<string, number> = {},
        code: string | null = customerCode,
      ) =>
        Effect.gen(function* () {
          const q = yield* rpc.createQuote({
            quoteType: "custom",
            customerCode: code,
            title: `${tag} ${title}`,
            inputs: { columns: { mode: "qty", values }, unitCost: 1, gpPct: 50 },
          });
          return yield* rpc.saveQuote({ quoteNo: q.quoteNo, priceOverrides: overrides });
        });
      // Typed out of order: the list still shows the smallest quantity.
      const a = yield* make("d", [5000, 250, 1000], { "250": 4, "5000": 1.1 });
      const b = yield* make("a", [1000], { "1000": 1.25 });
      const c = yield* make("c", [250, 2500], { "250": 1.6 }, other);
      const d = yield* make("b", [500.5], {}).pipe(as(rep));
      const unpriced = yield* make("e", [], {}, null);
      yield* rpc.setQuoteStatus({ quoteNo: b.quoteNo, status: "sent" });
      yield* rpc.rateQuote({ quoteNo: b.quoteNo, winRatingPct: 75 });
      yield* rpc.rateQuote({ quoteNo: c.quoteNo, winRatingPct: 25 });
      // Submitted while approval was required; it is off now.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE quotes SET approval_status = 'submitted' WHERE quote_no = ${c.quoteNo}`;

      const pages = (input: PageQuotesInput, limit = 2) =>
        Effect.gen(function* () {
          const rows: Array<QuoteSummary> = [];
          let after: string | undefined;
          do {
            const page: { rows: ReadonlyArray<QuoteSummary>; next: string | null } =
              yield* rpc.pageQuotes({ search: tag, ...input, limit, ...(after ? { after } : {}) });
            expect(page.rows.length).toBeLessThanOrEqual(limit);
            rows.push(...page.rows);
            after = page.next ?? undefined;
          } while (after !== undefined);
          return rows.map((q) => q.quoteNo);
        });
      const nos = (...quotes: ReadonlyArray<{ quoteNo: number }>) => quotes.map((q) => q.quoteNo);

      // Newest first, every quote once, as `listQuotes` has them.
      const newest = nos(unpriced, d, c, b, a);
      expect(yield* pages({})).toEqual(newest);
      expect((yield* rpc.listQuotes({ search: tag })).map((q) => q.quoteNo)).toEqual(newest);

      // Each sort, up and down. The prices are the ones at the smallest quantity, where a has
      // $4.00 at 250 (75%), b $1.25 at 1,000 (20%), c $1.60 at 250 (37.5%) and d $2.00 at
      // 500.5 (50%). A quote with nothing in the column comes last both ways.
      const ascending: Record<QuoteSort, ReadonlyArray<number>> = {
        reference: nos(a, b, c, d, unpriced),
        customer: nos(c, a, b, d, unpriced),
        title: nos(b, d, c, a, unpriced),
        quoteType: nos(a, b, c, d, unpriced),
        minQty: nos(a, c, d, b, unpriced),
        unitPrice: nos(b, c, d, a, unpriced),
        margin: nos(b, c, d, a, unpriced),
        total: nos(c, a, d, b, unpriced),
        winRating: nos(c, b, a, d, unpriced),
        status: nos(a, c, d, unpriced, b),
        approval: nos(a, b, d, unpriced, c),
        quoteDate: nos(a, b, c, d, unpriced),
        author: nos(d, a, b, c, unpriced),
      };
      const blanks: Partial<Record<QuoteSort, number>> = {
        customer: 1,
        minQty: 1,
        unitPrice: 1,
        margin: 1,
        total: 1,
        winRating: 3,
      };
      for (const by of quoteSorts) {
        const up = yield* pages({ sort: { by, desc: false } });
        expect(up, by).toEqual(
          by === "author" && testUser.name < rep.name ? nos(a, b, c, unpriced, d) : ascending[by],
        );
        const filled = up.length - (blanks[by] ?? 0);
        expect(yield* pages({ sort: { by, desc: true } }), `${by} down`).toEqual([
          ...up.slice(0, filled).toReversed(),
          ...up.slice(filled).toReversed(),
        ]);
      }

      // Filters run on the server, together.
      expect(yield* pages({ statuses: ["draft"] })).toEqual(nos(unpriced, d, c, a));
      expect(yield* pages({ statuses: ["draft"], customerCodes: [customerCode] })).toEqual(
        nos(d, a),
      );
      expect(yield* pages({ customerCodes: [other, ""] })).toEqual(nos(unpriced, c));
      expect(yield* pages({ authors: [rep.id] })).toEqual(nos(d));
      expect(yield* pages({ quoteTypes: ["partition"] })).toEqual([]);
      expect(yield* pages({ approvals: ["submitted"] })).toEqual(nos(c));

      // A quote number typed exactly comes first; a sort the user picked comes before that.
      const byNumber = yield* rpc.pageQuotes({ search: a.reference, limit: 1 });
      expect(byNumber.rows.map((q) => q.quoteNo)).toEqual(nos(a));

      // A quote raised while somebody scrolls neither repeats a row nor pushes one past.
      const first = yield* rpc.pageQuotes({ search: tag, limit: 2 });
      yield* make("late", [100]);
      const second = yield* rpc.pageQuotes({ search: tag, limit: 3, after: first.next! });
      expect([...first.rows, ...second.rows].map((q) => q.quoteNo)).toEqual(newest);
      expect(second.next).toBeNull();

      // The filters name everyone with a quote, whichever page it is on.
      const options = yield* rpc.listQuoteFilterOptions();
      expect(options.customers).toContainEqual({ code: other, name: "ZZ Paging A" });
      expect(options.authors).toContainEqual({ id: rep.id, name: rep.name });
      const quoteless = yield* fixtures.customer();
      expect(options.customers.map((o) => o.code)).not.toContain(quoteless);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("filters quotes by the customer's rep, and to the ones that have expired", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const tag = zz("REP");
      const repCode = yield* fixtures.referenceCode("rep", zz("R"));
      const ours = yield* fixtures.customer(undefined, { name: `${tag} A` });
      const other = yield* fixtures.customer(undefined, { name: `${tag} B` });
      yield* sql`UPDATE customers SET rep_code = ${repCode} WHERE code = ${ours}`;
      const make = (customerCode: string) => rpc.createQuote({ quoteType: "custom", customerCode });
      const old = yield* make(ours);
      const fresh = yield* make(ours);
      const elsewhere = yield* make(other);
      const lost = yield* make(ours);
      yield* rpc.setQuoteStatus({ quoteNo: lost.quoteNo, status: "lost", lostReasonCode: "OTHER" });
      yield* sql`
        UPDATE quotes SET quote_date = quote_date - 400
        WHERE quote_no IN ${sql.in([old.quoteNo, lost.quoteNo])}
      `;
      const page = (input: PageQuotesInput) =>
        rpc
          .pageQuotes({ search: tag, ...input })
          .pipe(Effect.map((p) => p.rows.map((q) => q.quoteNo).sort()));
      expect(yield* page({ repCodes: [repCode as never] })).toEqual(
        [old.quoteNo, fresh.quoteNo, lost.quoteNo].sort(),
      );
      expect(yield* page({ repCodes: [""] as never })).toEqual([elsewhere.quoteNo]);
      // An old lost quote is over, not expired.
      expect(yield* page({ expired: true })).toEqual([old.quoteNo]);
      const options = yield* rpc.listQuoteFilterOptions();
      expect(options.reps.map((r) => r.code)).toContain(repCode);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("sorts quotes by a price or margin only for staff who may see it", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const make = (price: number) =>
        Effect.gen(function* () {
          const { quoteNo } = yield* rpc.createQuote({
            quoteType: "custom",
            customerCode,
            inputs: { columns: { mode: "qty", values: [1000, 500] } },
          });
          yield* rpc.saveQuote({ quoteNo, priceOverrides: { "500": price } });
          return quoteNo;
        });
      const dear = yield* make(3);
      const cheap = yield* make(1.2);
      const middle = yield* make(2);
      const newest = [middle, cheap, dear];
      const sorted = (by: QuoteSort, roles: ReadonlyArray<Role>) =>
        Effect.gen(function* () {
          const page = yield* rpc
            .pageQuotes({ customerCode, sort: { by, desc: false }, limit: 2 })
            .pipe(as(withRoles(roles)));
          const rest = yield* rpc
            .pageQuotes({ customerCode, sort: { by, desc: false }, limit: 2, after: page.next! })
            .pipe(as(withRoles(roles)));
          return { page, order: [...page.rows, ...rest.rows].map((q) => q.quoteNo) };
        });
      for (const by of ["unitPrice", "margin", "total"] as const) {
        expect((yield* sorted(by, ["estimating"])).order, by).toEqual([cheap, middle, dear]);
      }

      // Sales see margins too, not the costs behind them.
      const sales = yield* sorted("margin", ["sales"]);
      expect(sales.order).toEqual([cheap, middle, dear]);
      expect(sales.page.rows[0]!.minMarginPct).toBe(16.67);
      expect(sales.page.rows.flatMap((q) => q.breaks).every((b) => b.unitCost === null)).toBe(true);

      // Read-only staff see neither: the sort is dropped, and nothing sent tells them.
      const blind = yield* sorted("margin", ["readonly"]);
      expect(Buffer.from(blind.page.next!, "base64url").toString()).not.toContain("16.67");
      for (const by of ["unitPrice", "margin", "total"] as const) {
        const { page, order } = yield* sorted(by, ["readonly"]);
        expect(order, by).toEqual(newest);
        expect(page.rows[0]).toMatchObject({ topTotal: null, minMarginPct: null });
        expect(page.rows[0]!.breaks.map((b) => [b.quantity, b.unitPrice, b.total])).toEqual([
          [1000, null, null],
          [500, null, null],
        ]);
      }
      // Purchasing see costs but not prices, so no margins either.
      expect((yield* sorted("margin", ["purchasing"])).order).toEqual(newest);
      expect((yield* sorted("minQty", ["readonly"])).order).toEqual([dear, cheap, middle]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("pages and counts approvals under today's rules", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const make = (user: StaffUser, quantity: number) =>
        rpc
          .createQuote({
            quoteType: "custom",
            customerCode,
            inputs: { columns: { mode: "qty", values: [quantity] } },
          })
          .pipe(as(user));
      const waiting = yield* make(rep, 1000);
      const needs = yield* make(rep, 1000);
      // Under the auto-approve limit ($500), and by an approver: neither needs approval.
      const small = yield* make(rep, 100);
      const own = yield* make(approver, 1000);
      yield* rpc.submitQuote({ quoteNo: waiting.quoteNo }).pipe(as(rep));
      // Submitted before the limit was raised over it.
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE quotes SET approval_status = 'submitted' WHERE quote_no = ${small.quoteNo}`;

      const page = (input: PageQuotesInput, user: StaffUser = approver) =>
        rpc.pageQuotes({ customerCode, ...input }).pipe(
          as(user),
          Effect.map((p) => p.rows.map((q) => q.quoteNo)),
        );
      const list = (input: QuoteFilter, user: StaffUser = approver) =>
        rpc.listQuotes({ customerCode, ...input }).pipe(
          as(user),
          Effect.map((rows) => rows.map((q) => q.quoteNo)),
        );
      expect(yield* page({ awaitingMyApproval: true })).toEqual([waiting.quoteNo]);
      expect(yield* page({ awaitingMyApproval: true }, rep)).toEqual([]);
      expect(yield* page({ approvals: ["needs"] })).toEqual([needs.quoteNo]);
      expect(yield* page({ approvals: ["none"] })).toEqual([own.quoteNo]);
      expect(yield* page({ approvals: ["needs", "submitted"] })).toEqual([
        small.quoteNo,
        needs.quoteNo,
        waiting.quoteNo,
      ]);
      expect(yield* page({ readyToSend: true })).toEqual([own.quoteNo]);
      // none, then needs, then submitted.
      expect(yield* page({ sort: { by: "approval", desc: false } })).toEqual([
        needs.quoteNo,
        own.quoteNo,
        waiting.quoteNo,
        small.quoteNo,
      ]);
      for (const filter of [{ awaitingMyApproval: true }, { readyToSend: true }]) {
        expect(yield* page(filter)).toEqual(yield* list(filter));
        const counted = yield* rpc.summarizeQuotes({ customerCode, ...filter }).pipe(as(approver));
        expect(counted.draftCount).toBe(1);
      }

      // The counts on the view tabs, whatever part of the list is loaded.
      const counts = (user: StaffUser) =>
        rpc.summarizeQuotes({ customerCode }).pipe(
          as(user),
          Effect.map((s) => [s.draftCount, s.awaitingMyApprovalCount, s.aiUnreviewedCount]),
        );
      expect(yield* counts(approver)).toEqual([4, 1, 0]);
      expect(yield* counts(rep)).toEqual([4, 0, 0]);
      const ai = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        aiConversion: { sourceFile: "ZZ old quote.pdf", confidence: "low" },
      });
      // Counted as waiting for a check, not as a draft, and left out of the drafts.
      expect(yield* counts(rep)).toEqual([4, 0, 1]);
      expect(yield* page({ aiUnreviewed: true })).toEqual([ai.quoteNo]);
      const drafts = yield* page({ status: "draft", aiUnreviewed: false });
      expect(drafts).toHaveLength(4);
      expect(drafts).not.toContain(ai.quoteNo);
    }).pipe(withSettings(approvalBy([approver.email], 500))),
  );

  it.effect("gives a quote the customer's next item number, counted from 1000", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const sql = yield* SqlClient.SqlClient;
      const [a, b] = yield* freeLetters(2);
      const ca = yield* customerWithLetters(a!);
      const cb = yield* customerWithLetters(b!);

      const q1 = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      const q2 = yield* rpc.createQuote({ quoteType: "custom", customerCode: cb });
      const q3 = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      expect([q1, q2, q3].map((q) => q.reference)).toEqual([`${a}1000`, `${b}1000`, `${a}1001`]);

      // Items entered without a quote share the customer's count, and a number already on an
      // old item is passed over.
      yield* sql`INSERT INTO specs (item_no, customer_code) VALUES (${`${a}1003`}, ${ca})`;
      const item = yield* specs.createSpec({ customerCode: ca });
      expect(item.specNo).toBe(`${a}1002`);
      const q4 = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      expect(q4.reference).toBe(`${a}1004`);

      // Quotes from before item numbers keep what was sent to the customer.
      const big = 900_000_000 + Math.floor(Math.random() * 99_999_999);
      const shown = yield* sql<{ reference: string }>`
        INSERT INTO quotes (quote_no, quote_type, quote_code)
        VALUES (${big}, 'custom', ${a!}), (${big + 1}, 'custom', NULL)
        RETURNING reference
      `;
      expect(shown.map((r) => r.reference)).toEqual([`${a}${big}`, String(big + 1)]);
      yield* sql`DELETE FROM quotes WHERE quote_no IN (${big}, ${big + 1})`;

      // A copy is a new item, numbered for the customer it is for.
      const copy = yield* rpc.duplicateQuote({ quoteNo: q1.quoteNo, customerCode: cb });
      expect(copy.reference).toBe(`${b}1001`);
      expect(copy.title).toBe(`Copy of quote ${q1.reference}`);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("does not send a box with a size missing", () =>
    Effect.gen(function* () {
      const rpc = yield* RpcTest.makeClient(QuoteRpcs);
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({
        quoteType: "slotted",
        customerCode,
        inputs: { L: 0, W: 9, D: 13 },
      });
      const refused = yield* rpc
        .sendQuote({ quoteNo: quote.quoteNo, recipients: ["zz@example.com"] })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo })).status).toBe("draft");
    }),
  );

  it.effect("a draft's number follows its customer; sent, won and lost quotes keep theirs", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const [a, b, c] = yield* freeLetters(3);
      const ca = yield* customerWithLetters(a!);
      const cb = yield* customerWithLetters(b!);

      const draft = yield* rpc.createQuote({ quoteType: "custom" });
      expect(draft.reference).toMatch(/^XXX\d{4,}$/);
      const picked = yield* rpc.saveQuote({ quoteNo: draft.quoteNo, customerCode: ca });
      expect(picked.reference).toBe(`${a}1000`);
      const moved = yield* rpc.saveQuote({ quoteNo: draft.quoteNo, customerCode: cb });
      expect(moved.reference).toBe(`${b}1000`);
      const dropped = yield* rpc.saveQuote({ quoteNo: draft.quoteNo, customerCode: null });
      expect(dropped.reference).toBe(draft.reference);

      const draftA = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      const sent = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      yield* rpc.setQuoteStatus({ quoteNo: sent.quoteNo, status: "sent" });
      const won = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      yield* rpc.setQuoteStatus({ quoteNo: won.quoteNo, status: "won" });
      const lost = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      yield* rpc.setQuoteStatus({ quoteNo: lost.quoteNo, status: "lost", lostReasonCode: "OTHER" });

      // One read from an old letter: its number is what the letter says.
      const old = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode: ca,
        aiConversion: { sourceFile: "04 Quotes/ZZ old.xlsx", confidence: "high" },
      });

      // New letters for the customer: its drafts take them at once, the others keep theirs.
      yield* customers.updateCustomer({ code: ca as never, itemPrefix: c! });
      const refOf = (quoteNo: number) => Effect.map(rpc.getQuote({ quoteNo }), (q) => q.reference);
      expect(yield* refOf(draftA.quoteNo)).toBe(`${c}1001`);
      for (const q of [sent, won, lost, old]) expect(yield* refOf(q.quoteNo)).toBe(q.reference);
      // The customer has seen a sent quote's number, so it stays when the quote is reopened.
      const reopened = yield* rpc.setQuoteStatus({ quoteNo: sent.quoteNo, status: "draft" });
      expect(reopened.reference).toBe(sent.reference);
      // The count carries on under the new letters.
      const next = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      expect(next.reference).toBe(`${c}1006`);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("checks a customer's item letters: two to five, not XXX, no one else's", () =>
    Effect.gen(function* () {
      const customers = yield* customerClient;
      const rpc = yield* quoteClient;
      const [a, c] = yield* freeLetters(2);
      const ca = yield* customerWithLetters(a!);
      const other = yield* fixtures.customer();

      for (const bad of ["A", "ABCDEF", "A1C", "XXX", "xxx", "ÉTÉ"]) {
        const error = yield* customers
          .updateCustomer({ code: other as never, itemPrefix: bad })
          .pipe(Effect.flip);
        expect(error._tag).toBe("ValidationFailed");
      }
      const taken = yield* customers
        .updateCustomer({ code: other as never, itemPrefix: ` ${a!.toLowerCase()} ` })
        .pipe(Effect.flip);
      expect(taken).toMatchObject({ _tag: "ItemPrefixTaken", itemPrefix: a, customerCode: ca });

      // Letters on a customer's sent quotes stay theirs after the customer takes new letters.
      const sent = yield* rpc.createQuote({ quoteType: "custom", customerCode: ca });
      yield* rpc.setQuoteStatus({ quoteNo: sent.quoteNo, status: "sent" });
      yield* customers.updateCustomer({ code: ca as never, itemPrefix: c! });
      const stillTaken = yield* customers
        .updateCustomer({ code: other as never, itemPrefix: a! })
        .pipe(Effect.flip);
      expect(stillTaken).toMatchObject({ _tag: "ItemPrefixTaken", customerCode: ca });

      // A customer may keep its own letters, and clear them.
      for (const [typed, saved] of [
        [c!, c],
        ["", null],
        [null, null],
      ] as const) {
        const customer = yield* customers.updateCustomer({ code: ca as never, itemPrefix: typed });
        expect(customer.itemPrefix).toBe(saved);
      }

      // On a new account too.
      const created = yield* customers.createCustomer({
        code: zz("C") as never,
        name: "ZZ New Co",
        itemPrefix: c!,
      });
      expect(created.itemPrefix).toBe(c);
      const clash = yield* customers
        .createCustomer({ code: zz("C") as never, name: "ZZ Clash Co", itemPrefix: c! })
        .pipe(Effect.flip);
      expect(clash._tag).toBe("ItemPrefixTaken");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("picks letters for a customer with none, and keeps them", () =>
    Effect.gen(function* () {
      const customers = yield* customerClient;
      const rpc = yield* quoteClient;
      const name = `ZZ ${zz()} Packaging`;
      const cust = yield* fixtures.customer(undefined, { name });
      const other = yield* fixtures.customer(undefined, { name });
      const lettersOf = (code: string) =>
        Effect.map(customers.getCustomer({ code: code as never }), (c) => c.itemPrefix);

      const preview = yield* customers.suggestItemPrefix({ code: cust as never });
      // A preview keeps nothing.
      expect(yield* lettersOf(cust)).toBe(null);

      const first = yield* rpc.createQuote({ quoteType: "custom", customerCode: cust });
      expect(first.reference).toBe(`${preview}1000`);
      expect(yield* lettersOf(cust)).toBe(preview);

      // Another customer of the same name never gets the same letters.
      const otherLetters = yield* customers.suggestItemPrefix({ code: other as never });
      expect(otherLetters).not.toBe(preview);
      const otherQuote = yield* rpc.createQuote({ quoteType: "custom", customerCode: other });
      expect(otherQuote.reference).toBe(`${otherLetters}1000`);

      const missing = yield* customers
        .suggestItemPrefix({ code: "ZZNOBODY" as never })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("CustomerNotFound");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("takes a customer's letters from its account code when nobody has them", () =>
    Effect.gen(function* () {
      const customers = yield* customerClient;
      const [letters] = yield* freeLetters(1);
      const first = yield* fixtures.customer(`${letters}001`, { name: "ZZ Widgets" });
      const second = yield* fixtures.customer(`${letters}002`, { name: "ZZ Widgets" });
      expect(yield* customers.suggestItemPrefix({ code: first as never })).toBe(letters);
      yield* customers.updateCustomer({ code: first as never, itemPrefix: letters! });
      expect(yield* customers.suggestItemPrefix({ code: second as never })).not.toBe(letters);
    }),
  );

  it.effect("duplicates a quote, optionally for another customer", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const other = yield* fixtures.customer();
      const contactId = yield* contact(customerCode);
      const source = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        contactId,
        title: "ZZ tray",
      });
      yield* rpc.saveQuote({
        quoteNo: source.quoteNo,
        priceOverrides: { "500": 3 },
        internalNotes: "Rush",
        validDays: 60,
      });

      const copy = yield* rpc.duplicateQuote({ quoteNo: source.quoteNo });
      expect(copy.quoteNo).not.toBe(source.quoteNo);
      expect(copy).toMatchObject({
        title: "Copy of ZZ tray",
        customerCode,
        contactId,
        status: "draft",
        approvalStatus: "none",
        internalNotes: "Rush",
        validDays: 60,
        priceOverrides: {},
      });
      expect(prices(copy)).toEqual([
        [500, 2, 1000],
        [1000, 2, 2000],
      ]);
      expect(copy.events.map((e) => [e.action, e.note])).toEqual([
        [
          "duplicated",
          `Copied from quote ${source.reference}. Prices are worked out afresh: the one typed at 500 stayed on ${source.reference}`,
        ],
      ]);

      const forOther = yield* rpc.duplicateQuote({ quoteNo: source.quoteNo, customerCode: other });
      expect(forOther).toMatchObject({ customerCode: other, contactId: null });
      const unknown = yield* rpc
        .duplicateQuote({ quoteNo: source.quoteNo, customerCode: "ZZNOBODY" })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");
      const missing = yield* rpc.duplicateQuote({ quoteNo: 999_999_999 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("deletes only drafts that were never sent", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const draft = yield* rpc.createQuote({ quoteType: "custom" });
      yield* rpc.deleteQuote({ quoteNo: draft.quoteNo });
      expect((yield* rpc.getQuote({ quoteNo: draft.quoteNo }).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );

      const sent = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.setQuoteStatus({ quoteNo: sent.quoteNo, status: "sent" });
      expect((yield* rpc.deleteQuote({ quoteNo: sent.quoteNo }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );
      yield* rpc.setQuoteStatus({ quoteNo: sent.quoteNo, status: "draft" });
      expect((yield* rpc.deleteQuote({ quoteNo: sent.quoteNo }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );
      expect((yield* rpc.deleteQuote({ quoteNo: 999_999_999 }).pipe(Effect.flip))._tag).toBe(
        "NotFound",
      );
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("moves through sent, won, lost and back to draft", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const reason = yield* fixtures.referenceCode("lost_reason", zz("L").slice(0, 8));

      const noCustomer = yield* rpc.createQuote({ quoteType: "custom" });
      const refused = yield* rpc
        .setQuoteStatus({ quoteNo: noCustomer.quoteNo, status: "sent" })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");

      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const sent = yield* rpc.setQuoteStatus({
        quoteNo: quote.quoteNo,
        status: "sent",
        note: "By email",
      });
      expect(sent.status).toBe("sent");
      expect(sent.sentAt).not.toBeNull();
      const again = yield* rpc
        .setQuoteStatus({ quoteNo: quote.quoteNo, status: "sent" })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");

      const badReason = yield* rpc
        .setQuoteStatus({ quoteNo: quote.quoteNo, status: "lost", lostReasonCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(badReason).toMatchObject({ _tag: "UnknownReference", field: "lostReasonCode" });
      const noReason = yield* rpc
        .setQuoteStatus({ quoteNo: quote.quoteNo, status: "lost" })
        .pipe(Effect.flip);
      expect(noReason).toMatchObject({
        _tag: "InvalidState",
        message: "Pick why the quote was lost",
      });
      const lost = yield* rpc.setQuoteStatus({
        quoteNo: quote.quoteNo,
        status: "lost",
        lostReasonCode: reason,
        note: "Cheaper elsewhere",
      });
      expect(lost).toMatchObject({
        status: "lost",
        lostReasonCode: reason,
        lostNote: "Cheaper elsewhere",
      });
      const editLost = yield* rpc
        .saveQuote({ quoteNo: quote.quoteNo, title: "x" })
        .pipe(Effect.flip);
      expect(editLost._tag).toBe("InvalidState");
      const lostToWon = yield* rpc
        .setQuoteStatus({ quoteNo: quote.quoteNo, status: "won" })
        .pipe(Effect.flip);
      expect(lostToWon._tag).toBe("InvalidState");

      // Marked lost by mistake: out with the customer again, without the reason.
      const notLost = yield* rpc.setQuoteStatus({ quoteNo: quote.quoteNo, status: "sent" });
      expect(notLost).toMatchObject({ status: "sent", lostReasonCode: null, lostNote: "" });
      yield* rpc.setQuoteStatus({
        quoteNo: quote.quoteNo,
        status: "lost",
        lostReasonCode: reason,
      });
      // One the customer never had goes back to being a draft instead.
      const neverSent = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.setQuoteStatus({
        quoteNo: neverSent.quoteNo,
        status: "lost",
        lostReasonCode: reason,
      });
      const refusedSent = yield* rpc
        .setQuoteStatus({ quoteNo: neverSent.quoteNo, status: "sent" })
        .pipe(Effect.flip);
      expect(refusedSent._tag).toBe("InvalidState");

      const reopened = yield* rpc.setQuoteStatus({ quoteNo: quote.quoteNo, status: "draft" });
      expect(reopened).toMatchObject({ status: "draft", lostReasonCode: null, lostNote: "" });
      const won = yield* rpc.setQuoteStatus({ quoteNo: quote.quoteNo, status: "won" });
      expect(won.status).toBe("won");
      expect(won.events.map((e) => e.action)).toEqual([
        "created",
        "sent",
        "lost",
        "reopened",
        "lost",
        "reopened",
        "won",
      ]);
      expect(won.events[1]!.note).toBe("By email");
      expect(won.events[2]!.note).toBe("Test lost_reason: Cheaper elsewhere");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("needs an approver's approval before the quote reaches the customer", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();

      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(rep));
      expect(quote).toMatchObject({
        needsApproval: true,
        canApprove: false,
        approvalStatus: "none",
      });
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo }).pipe(as(approver))).canApprove).toBe(
        true,
      );
      const q = { quoteNo: quote.quoteNo };

      // Gated until approved.
      for (const status of ["sent", "won"] as const) {
        const error = yield* rpc.setQuoteStatus({ ...q, status }).pipe(as(rep), Effect.flip);
        expect(error._tag).toBe("InvalidState");
      }
      expect((yield* rpc.convertQuote(q).pipe(as(rep), Effect.flip))._tag).toBe("InvalidState");
      expect(
        (yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(rep), Effect.flip))._tag,
      ).toBe("InvalidState");

      // Submitted: only an approver may edit or delete.
      const submitted = yield* rpc.submitQuote({ ...q, note: "Target $2" }).pipe(as(rep));
      expect(submitted.approvalStatus).toBe("submitted");
      expect((yield* rpc.submitQuote(q).pipe(as(rep), Effect.flip))._tag).toBe("InvalidState");
      expect((yield* rpc.saveQuote({ ...q, title: "x" }).pipe(as(rep), Effect.flip))._tag).toBe(
        "InvalidState",
      );
      expect((yield* rpc.deleteQuote(q).pipe(as(rep), Effect.flip))._tag).toBe("InvalidState");
      const byApprover = yield* rpc.saveQuote({ ...q, title: "Checked" }).pipe(as(approver));
      expect(byApprover).toMatchObject({ title: "Checked", approvalStatus: "submitted" });

      const waiting = yield* rpc.listQuotes({ awaitingMyApproval: true }).pipe(as(approver));
      expect(waiting.map((w) => w.quoteNo)).toContain(quote.quoteNo);
      expect((yield* rpc.listQuotes({ awaitingMyApproval: true }).pipe(as(rep))).length).toBe(0);

      // Sent back and rejected need a comment.
      expect(
        (yield* rpc.decideQuote({ ...q, decision: "changes" }).pipe(as(approver), Effect.flip))
          ._tag,
      ).toBe("InvalidState");
      const changes = yield* rpc
        .decideQuote({ ...q, decision: "changes", note: "Raise the margin" })
        .pipe(as(approver));
      expect(changes.approvalStatus).toBe("changes");
      expect(changes.needsApproval).toBe(true);
      yield* rpc.submitQuote(q).pipe(as(rep));
      const rejected = yield* rpc
        .decideQuote({ ...q, decision: "rejected", note: "Not for us" })
        .pipe(as(approver));
      expect(rejected.approvalStatus).toBe("rejected");
      yield* rpc.submitQuote(q).pipe(as(rep));
      const approved = yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      expect(approved).toMatchObject({
        approvalStatus: "approved",
        needsApproval: false,
        canApprove: false,
      });
      expect(
        (yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver), Effect.flip))
          ._tag,
      ).toBe("InvalidState");

      // Notes don't need approval again; prices or customer changes do.
      const otherCustomer = yield* fixtures.customer();
      const notes = yield* rpc.saveQuote({ ...q, customerNotes: "Ships flat" }).pipe(as(rep));
      expect(notes.approvalStatus).toBe("approved");
      const repriced = yield* rpc.saveQuote({ ...q, priceOverrides: { "500": 1.9 } }).pipe(as(rep));
      expect(repriced).toMatchObject({ approvalStatus: "none", needsApproval: true });
      yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      const switchedCustomer = yield* rpc
        .saveQuote({ ...q, customerCode: otherCustomer })
        .pipe(as(rep));
      expect(switchedCustomer).toMatchObject({ approvalStatus: "none", needsApproval: true });
      yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      const approverEdit = yield* rpc
        .saveQuote({ ...q, inputs: { ...FAKE_DEFAULTS, gpPct: 40 } })
        .pipe(as(approver));
      expect(approverEdit.approvalStatus).toBe("approved");

      const sent = yield* rpc.setQuoteStatus({ ...q, status: "sent" }).pipe(as(rep));
      expect(sent.status).toBe("sent");
      expect(sent.events.map((e) => [e.action, e.createdByName])).toEqual([
        ["created", rep.name],
        ["submitted", rep.name],
        ["changes", approver.name],
        ["submitted", rep.name],
        ["rejected", approver.name],
        ["submitted", rep.name],
        ["approved", approver.name],
        ["edited_after_approval", rep.name],
        ["approved", approver.name],
        ["edited_after_approval", rep.name],
        ["approved", approver.name],
        ["sent", rep.name],
      ]);
      expect(sent.events[1]!.note).toBe("Target $2");
    }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect("holds a quote converted by AI back until someone checks it", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc
        .createQuote({
          quoteType: "custom",
          customerCode,
          title: "ZZ read by AI",
          aiConversion: { sourceFile: "ZZ Quotes/ZZ2 Pads.pdf", confidence: "medium" },
        })
        .pipe(as(rep));
      expect(quote.aiUnreviewed).toBe(true);
      expect(quote.aiConversion).toMatchObject({
        sourceFile: "ZZ Quotes/ZZ2 Pads.pdf",
        confidence: "medium",
        notes: "",
        reviewedAt: null,
      });
      const q = { quoteNo: quote.quoteNo };
      const refusal = <A, E extends { readonly _tag: string }, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(as(rep), Effect.flip);

      // Nothing takes it anywhere: approval, the customer or an item.
      const refused = [
        yield* refusal(rpc.submitQuote(q)),
        yield* refusal(rpc.setQuoteStatus({ ...q, status: "sent" })),
        yield* refusal(rpc.setQuoteStatus({ ...q, status: "won" })),
        yield* refusal(rpc.sendQuote({ ...q, recipients: [] })),
        yield* refusal(rpc.convertQuote(q)),
        yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver), Effect.flip),
      ];
      for (const error of refused) {
        expect(error).toMatchObject({ _tag: "InvalidState" });
        expect((error as { message: string }).message).toContain("converted by AI");
      }

      // A copy is no more checked than the quote it copies.
      const copy = yield* rpc.duplicateQuote(q).pipe(as(rep));
      expect(copy.aiConversion?.sourceFile).toBe("ZZ Quotes/ZZ2 Pads.pdf");
      expect(copy.aiUnreviewed).toBe(true);
      const waiting = yield* rpc.listQuotes({ customerCode, aiUnreviewed: true });
      expect(waiting.map((w) => w.quoteNo).sort()).toEqual([q.quoteNo, copy.quoteNo].sort());

      const checked = yield* rpc.markQuoteAiReviewed(q).pipe(as(rep));
      expect(checked.aiUnreviewed).toBe(false);
      expect(checked.aiConversion).toMatchObject({
        sourceFile: "ZZ Quotes/ZZ2 Pads.pdf",
        reviewedByName: rep.name,
      });
      expect(checked.aiConversion?.reviewedAt).toBeInstanceOf(Date);
      expect(checked.events.at(-1)).toMatchObject({
        action: "ai_reviewed",
        note: "Checked against ZZ Quotes/ZZ2 Pads.pdf",
        createdByName: rep.name,
      });
      expect((yield* refusal(rpc.markQuoteAiReviewed(q)))._tag).toBe("InvalidState");
      expect(
        (yield* rpc.listQuotes({ customerCode, aiUnreviewed: true })).map((w) => w.quoteNo),
      ).toEqual([copy.quoteNo]);

      // Checked, it goes through approval as any other quote.
      yield* rpc.submitQuote(q).pipe(as(rep));
      yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      const sent = yield* rpc.setQuoteStatus({ ...q, status: "sent" }).pipe(as(rep));
      expect(sent.status).toBe("sent");
      // A copy of a checked quote copies clean.
      expect((yield* rpc.duplicateQuote(q).pipe(as(rep))).aiConversion).toBeNull();

      // A quote a person made has nothing to check.
      const made = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(rep));
      expect(made).toMatchObject({ aiConversion: null, aiUnreviewed: false });
      const nothing = yield* refusal(rpc.markQuoteAiReviewed({ quoteNo: made.quoteNo }));
      expect(nothing._tag).toBe("InvalidState");
    }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect("goes by whoever last changed the prices, not who made the quote", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const make = rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(approver));
      // The list's condition in SQL answers as the quote itself does.
      const needs = (quoteNo: number) =>
        Effect.gen(function* () {
          const quote = yield* rpc.getQuote({ quoteNo });
          const page = (input: PageQuotesInput) =>
            rpc.pageQuotes({ customerCode, ...input }).pipe(
              as(approver),
              Effect.map((p) => p.rows.some((r) => r.quoteNo === quoteNo)),
            );
          const waiting = quote.approvalStatus === "submitted" ? "submitted" : "needs";
          expect(yield* page({ approvals: [waiting] })).toBe(quote.needsApproval);
          expect(yield* page({ readyToSend: true })).toBe(!quote.needsApproval);
          return quote.needsApproval;
        });

      // An approver's own quote, and one a rep changed only the notes of.
      const { quoteNo } = yield* make;
      const q = { quoteNo };
      yield* rpc.saveQuote({ ...q, title: "ZZ notes", customerNotes: "Flat" }).pipe(as(rep));
      expect(yield* needs(quoteNo)).toBe(false);

      // Each kind of change to what it charges makes the prices the rep's.
      const otherCustomer = yield* fixtures.customer();
      for (const change of [
        { priceOverrides: { "500": 1.9 } },
        { inputs: { ...FAKE_DEFAULTS, gpPct: 10 } },
        { usdSell: 0.9 },
        { customerCode: otherCustomer },
      ]) {
        const made = yield* make;
        const saved = yield* rpc.saveQuote({ quoteNo: made.quoteNo, ...change }).pipe(as(rep));
        expect(saved, JSON.stringify(change)).toMatchObject({
          needsApproval: true,
          pricedBy: rep.id,
          createdBy: approver.id,
        });
      }

      yield* rpc.saveQuote({ ...q, priceOverrides: { "500": 1.9 } }).pipe(as(rep));
      expect(yield* needs(quoteNo)).toBe(true);
      const refused = [
        yield* rpc.setQuoteStatus({ ...q, status: "sent" }).pipe(as(rep), Effect.flip),
        yield* rpc.sendQuote({ ...q, recipients: [] }).pipe(as(rep), Effect.flip),
        yield* rpc.convertQuote(q).pipe(as(rep), Effect.flip),
      ];
      expect(refused.map((e) => e._tag)).toEqual(refused.map(() => "InvalidState"));

      // The rep submits it, and can take it back; someone else can't.
      yield* rpc.submitQuote(q).pipe(as(rep));
      expect(yield* needs(quoteNo)).toBe(true);
      expect((yield* rpc.withdrawQuote(q).pipe(Effect.flip))._tag).toBe("InvalidState");
      yield* rpc.withdrawQuote(q).pipe(as(rep));
      yield* rpc.submitQuote(q).pipe(as(rep));

      // An approver's change while it waits doesn't stand for approving it.
      const nudged = yield* rpc
        .saveQuote({ ...q, priceOverrides: { "500": 2.1 } })
        .pipe(as(approver));
      expect(nudged).toMatchObject({ needsApproval: true, canApprove: true, pricedBy: rep.id });
      const approved = yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      expect(approved).toMatchObject({ approvalStatus: "approved", needsApproval: false });

      // The rep's next change needs approval again.
      const again = yield* rpc.saveQuote({ ...q, priceOverrides: { "500": 1.5 } }).pipe(as(rep));
      expect(again).toMatchObject({ approvalStatus: "none", needsApproval: true });
      yield* rpc.decideQuote({ ...q, decision: "approved" }).pipe(as(approver));
      expect((yield* rpc.setQuoteStatus({ ...q, status: "sent" }).pipe(as(rep))).status).toBe(
        "sent",
      );
    }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect("lets the author or an approver withdraw a submitted quote", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(rep));
      const q = { quoteNo: quote.quoteNo };

      // Nothing to withdraw before it is submitted.
      expect((yield* rpc.withdrawQuote(q).pipe(as(rep), Effect.flip))._tag).toBe("InvalidState");

      yield* rpc.submitQuote(q).pipe(as(rep));
      // Someone who is neither the author nor an approver cannot.
      expect((yield* rpc.withdrawQuote(q).pipe(Effect.flip))._tag).toBe("InvalidState");

      const byAuthor = yield* rpc.withdrawQuote({ ...q, note: "Wrong board" }).pipe(as(rep));
      expect(byAuthor).toMatchObject({ approvalStatus: "none", needsApproval: true });
      // Editable again by its author.
      const edited = yield* rpc.saveQuote({ ...q, title: "Fixed" }).pipe(as(rep));
      expect(edited.title).toBe("Fixed");

      yield* rpc.submitQuote(q).pipe(as(rep));
      const byApprover = yield* rpc.withdrawQuote(q).pipe(as(approver));
      expect(byApprover.approvalStatus).toBe("none");

      // Marking a submitted quote lost clears its pending approval so reopening starts fresh.
      yield* rpc.submitQuote(q).pipe(as(rep));
      const lostWhileSubmitted = yield* rpc
        .setQuoteStatus({ ...q, status: "lost", lostReasonCode: "OTHER", note: "Cancelled" })
        .pipe(as(approver));
      expect(lostWhileSubmitted).toMatchObject({ status: "lost", approvalStatus: "none" });
      expect((yield* rpc.withdrawQuote(q).pipe(as(approver), Effect.flip))._tag).toBe(
        "InvalidState",
      );
      const reopened = yield* rpc.setQuoteStatus({ ...q, status: "draft" }).pipe(as(rep));
      expect(reopened).toMatchObject({ status: "draft", approvalStatus: "none" });

      expect(byApprover.events.map((e) => [e.action, e.createdByName, e.note])).toEqual([
        ["created", rep.name, ""],
        ["submitted", rep.name, ""],
        ["withdrawn", rep.name, "Wrong board"],
        ["submitted", rep.name, ""],
        ["withdrawn", approver.name, ""],
      ]);
    }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect(
    "exempts approvers' own quotes, small quotes, and everything when nobody approves",
    () =>
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const customerCode = yield* fixtures.customer();

        const own = yield* rpc
          .createQuote({ quoteType: "custom", customerCode })
          .pipe(as(approver));
        expect(own).toMatchObject({ needsApproval: false, canApprove: false });
        yield* rpc.setQuoteStatus({ quoteNo: own.quoteNo, status: "sent" });

        const big = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(rep));
        expect(big.needsApproval).toBe(true);

        // Under the auto-approve limit (largest break total 2,000).
        const small = yield* withSettings(approvalBy([approver.email], 2500))(
          rpc.getQuote({ quoteNo: big.quoteNo }),
        );
        expect(small.needsApproval).toBe(false);
        const atLimit = yield* withSettings(approvalBy([approver.email], 2000))(
          rpc.getQuote({ quoteNo: big.quoteNo }),
        );
        expect(atLimit.needsApproval).toBe(true);

        const nobody = yield* withSettings(approvalBy([]))(rpc.getQuote({ quoteNo: big.quoteNo }));
        expect(nobody.needsApproval).toBe(false);
        const off = yield* withSettings({
          approval: { ...approvalBy([approver.email]).approval, required: "off" },
        })(rpc.getQuote({ quoteNo: big.quoteNo }));
        expect(off.needsApproval).toBe(false);
        // Off, or with nobody named, there is no one to submit it to.
        for (const approval of [
          approvalBy([]).approval,
          { ...approvalBy([approver.email]).approval, required: "off" as const },
        ]) {
          const refused = yield* withSettings({ approval })(
            rpc.submitQuote({ quoteNo: big.quoteNo }).pipe(as(rep), Effect.flip),
          );
          expect(refused._tag).toBe("InvalidState");
        }
        const sentWhenOff = yield* withSettings(approvalBy([]))(
          rpc.setQuoteStatus({ quoteNo: big.quoteNo, status: "sent" }).pipe(as(rep)),
        );
        expect(sentWhenOff.status).toBe("sent");
      }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect("converts a quote into an item and an order", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const contactId = yield* contact(customerCode);
      const machine = yield* fixtures.machine();

      const unpriced = yield* rpc.createQuote({ quoteType: "custom" });
      expect((yield* rpc.convertQuote({ quoteNo: unpriced.quoteNo }).pipe(Effect.flip))._tag).toBe(
        "InvalidState",
      );

      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        contactId,
        title: "ZZ convert",
        inputs: {
          columns: { mode: "qty", values: [500, 1000, 2500] },
          unitCost: 1,
          gpPct: 50,
          die: 150,
          machineCode: machine,
        },
      });
      yield* rpc.saveQuote({ quoteNo: quote.quoteNo, customerNotes: "Print 2 colours" });
      const badSeq = yield* rpc
        .convertQuote({ quoteNo: quote.quoteNo, breakSeqs: [9] })
        .pipe(Effect.flip);
      expect(badSeq._tag).toBe("ValidationFailed");

      const result = yield* rpc.convertQuote({
        quoteNo: quote.quoteNo,
        breakSeqs: [2, 1],
        order: { breakSeq: 2, requiredDate: "2033-03-04" as IsoDate, customerOrderRef: "PO-ZZ9" },
      });
      expect(result.quote).toMatchObject({
        status: "won",
        specNo: result.specNo,
        salesOrderNo: result.salesOrderNo,
      });
      expect(result.quote.events.map((e) => e.action)).toEqual(["created", "won", "converted"]);
      expect(result.quote.events[2]!.note).toBe(
        `Item ${result.specNo}, sales order ${result.salesOrderNo}`,
      );

      // The item takes its quote's number.
      expect(result.specNo).toBe(quote.reference);
      const spec = yield* specs.getSpec({ specNo: result.specNo });
      expect(spec).toMatchObject({
        customerCode,
        contactId,
        description: "ZZ convert, ZZ box 12 × 10 × 8",
        altRef: `Quote ${quote.reference}`,
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        blankWidth16ths: 376,
        blankLength16ths: 756,
        numberOutDeckle: 2,
        printed: true,
        dieCut: false,
        externalNotes: "Print 2 colours",
        status: "live",
      });
      expect(
        spec.qtyBreaks.map((b) => [b.quantity, b.totalCostPer1000, b.priceEach, b.priceFixed]),
      ).toEqual([
        [500, 1000, 2, true],
        [1000, 1000, 2, true],
      ]);
      expect(spec.charges.map((c) => [c.description, c.unitCode, c.price])).toEqual([
        ["ZZ cutting die", "LOT", 150],
      ]);
      expect(
        spec.route.map((op) => [
          op.seq,
          op.machineCode,
          op.setupMinutes,
          op.runSpeed,
          op.operators,
        ]),
      ).toEqual([[10, machine, 30, 4000, 2]]);
      expect(spec.internalNotes).toContain(`From quote ${quote.reference}: ZZ convert`);
      expect(spec.internalNotes).toContain("Board: ZZ 32 ECT");
      expect(spec.internalNotes).toContain("Print: 2 colours");
      expect(spec.internalNotes).toContain("Slotter: 3 – 8 – 3");
      expect(spec.internalNotes).toContain("Sheets to order for 1,000:");
      expect(spec.internalNotes).toContain(
        "- Blank: 24 × 48 · 2 up → 500 · ZZ 32 ECT · scores 3 – 8 – 3",
      );
      expect(spec.internalNotes).toContain("- Hand glue: set-up 10 min, 300 pieces/h, 1 operator");
      // The job sheet prints only the step with no machine, not the quote's workings.
      expect(spec.jobNotes).toBe("Not on the route (no RL One machine): Hand glue");

      const order = yield* orders.getSalesOrder({ orderNo: result.salesOrderNo! });
      expect(order).toMatchObject({ customerCode, customerPo: "PO-ZZ9" });
      expect(order.lines.map((l) => [l.quantity, l.price, l.dueOn, l.specNo])).toEqual([
        [1000, 2, "2033-03-04", result.specNo],
      ]);

      const again = yield* rpc.convertQuote({ quoteNo: quote.quoteNo }).pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");
      const reopen = yield* rpc
        .setQuoteStatus({ quoteNo: quote.quoteNo, status: "draft" })
        .pipe(Effect.flip);
      expect(reopen._tag).toBe("InvalidState");

      // Without an order the spec stays pending for review; every break is carried.
      const plain = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const converted = yield* rpc.convertQuote({ quoteNo: plain.quoteNo });
      expect(converted.salesOrderNo).toBeNull();
      const plainSpec = yield* specs.getSpec({ specNo: converted.specNo });
      expect(plainSpec.status).toBe("pending");
      expect(plainSpec.qtyBreaks.map((b) => b.quantity)).toEqual([500, 1000]);
      expect(plainSpec.route).toEqual([]);
      expect(plainSpec.charges).toEqual([]);

      // At most ten breaks.
      const many = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        inputs: {
          ...FAKE_DEFAULTS,
          columns: { mode: "qty", values: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] },
        },
      });
      expect((yield* rpc.convertQuote({ quoteNo: many.quoteNo }).pipe(Effect.flip))._tag).toBe(
        "ValidationFailed",
      );
      const fewer = yield* rpc.convertQuote({ quoteNo: many.quoteNo, breakSeqs: [1, 11] });
      expect(
        (yield* specs.getSpec({ specNo: fewer.specNo })).qtyBreaks.map((b) => b.quantity),
      ).toEqual([1, 11]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("carries the quote's sheet layout, ordered sheet and glue flap to the job", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const customerCode = yield* fixtures.customer();
      // A stock board part of another size: the ordered sheet still sets the docket's sheet.
      const board = yield* fixtures.boardPart(zz("QSL"), 800, 1600);
      const priced = { msfOverride: 500, columns: { mode: "qty", values: [1000] } };

      /** Converts a quote with an order for its first break; its spec and job sheet. */
      const convert = (quoteType: "pad" | "diecut" | "slotted", inputs: object) =>
        Effect.gen(function* () {
          const quote = yield* rpc.createQuote({
            quoteType,
            customerCode,
            inputs: { ...priced, ...inputs },
          });
          const { specNo, salesOrderNo } = yield* rpc.convertQuote({
            quoteNo: quote.quoteNo,
            stockBoardPartId: board.partId,
            order: { breakSeq: 1, customerOrderRef: "PO-ZZ-SHEET" },
          });
          const spec = yield* specs.getSpec({ specNo });
          const line = (yield* orders.getSalesOrder({ orderNo: salesOrderNo! })).lines[0]!;
          const sheet = yield* production.getJobSheet({ woNo: line.worksOrderNo! });
          return { spec, sheet };
        });
      const layoutOf = (s: {
        readonly blankWidth16ths: number;
        readonly blankLength16ths: number;
        readonly numberOutDeckle: number;
        readonly numberOutChop: number;
        readonly sheetDeckle16ths: number;
        readonly sheetChop16ths: number;
        readonly sheetCustom: boolean;
      }) => ({
        blank: [s.blankWidth16ths, s.blankLength16ths],
        out: [s.numberOutDeckle, s.numberOutChop],
        sheet: [s.sheetDeckle16ths, s.sheetChop16ths],
        custom: s.sheetCustom,
      });

      // Pads 11 × 11, 28 up (4 × 7) on the 48 × 80 stock sheet (rl-erp boxpad padLayout):
      // 1,000 ÷ 28 = 36 sheets, no overs. Before: 28 × 1, a 308" × 11" sheet.
      const pad = yield* convert("pad", {
        L: 11,
        W: 11,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
      });
      expect(layoutOf(pad.spec)).toEqual({
        blank: [176, 176],
        out: [4, 7],
        sheet: [768, 1280],
        custom: false,
      });
      expect(pad.sheet.board).toMatchObject({
        sheetDeckle16ths: 768,
        sheetChop16ths: 1280,
        numberUp: 28,
        sheetsRequired: 36,
      });

      // 12 long × 25 wide fits better turned: 4 across (the 12") × 3 along (the 25") is 12 up.
      // The spec keeps the blank as it sits on the sheet: 12" across the deckle.
      const turned = yield* convert("pad", {
        L: 12,
        W: 25,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
      });
      expect(layoutOf(turned.spec)).toMatchObject({
        blank: [192, 400],
        out: [4, 3],
        sheet: [768, 1280],
      });
      // 1,000 ÷ 12 = 84 sheets.
      expect(turned.sheet.board).toMatchObject({ numberUp: 12, sheetsRequired: 84 });

      // Die cut 12 × 20 saved before a die had trim: 4 × 4 = 16 up on 48 × 80, 63 sheets.
      const diecut = yield* convert("diecut", {
        L: 20,
        W: 12,
        padSheet: { mode: "stock", stockW: 48, stockL: 80 },
      });
      expect(layoutOf(diecut.spec)).toMatchObject({
        blank: [192, 320],
        out: [4, 4],
        sheet: [768, 1280],
        custom: false,
      });
      expect(diecut.sheet.board).toMatchObject({ numberUp: 16, sheetsRequired: 63 });

      // The same piece 2 × 2 out: a 24 × 40 die and an inch of trim on a 25 × 41 sheet.
      const fourOut = yield* convert("diecut", {
        L: 20,
        W: 12,
        dieSheet: { across: 2, along: 2, trimW: 1, trimL: 1 },
      });
      expect(layoutOf(fourOut.spec)).toEqual({
        blank: [192, 320],
        out: [2, 2],
        sheet: [400, 656],
        custom: true,
      });
      expect(fourOut.spec).toMatchObject({
        dieCutType: "full",
        dieWidth16ths: 384,
        dieLength16ths: 640,
        trimDeckle16ths: 16,
        trimChop16ths: 16,
      });
      expect(fourOut.sheet.board).toMatchObject({ numberUp: 4, sheetsRequired: 250 });

      // A plain glued RSC: one blank, ordered to size, joined on its 1 5/8" glue tab.
      const rsc = yield* convert("slotted", {});
      expect(layoutOf(rsc.spec)).toEqual({
        blank: [rsc.spec.blankWidth16ths, rsc.spec.blankLength16ths],
        out: [1, 1],
        sheet: [rsc.spec.blankWidth16ths, rsc.spec.blankLength16ths],
        custom: true,
      });
      expect([rsc.spec.glueFlap16ths, rsc.spec.closure]).toEqual([26, "glue"]);
      expect([rsc.sheet.glueFlap16ths, rsc.sheet.closure]).toEqual([26, "glue"]);
      expect(rsc.sheet.board).toMatchObject({ numberUp: 1, sheetsRequired: 1000 });

      // Two up on a sheet set by hand: end to end.
      const w = rsc.spec.blankWidth16ths / 16;
      const l = rsc.spec.blankLength16ths / 16;
      const endToEnd = yield* convert("slotted", {
        orderSheets: [{ auto: false, sheetW: w, sheetL: 2 * l, up: 2, oversPct: null }],
      });
      expect(layoutOf(endToEnd.spec)).toMatchObject({ out: [1, 2] });
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it("places blanks on an ordered sheet: the fewest rows; turned only if allowed", () => {
    // A scored blank keeps its width across, so it fills the sheet as best it can unturned.
    expect(placeOnSheet(2, 25, 12, 48, 80, false)).toEqual({ across: 1, along: 2, turned: false });
    // Fewer than a full grid: as many across as fit, in whole rows.
    expect(placeOnSheet(6, 10, 10, 48, 80, false)).toEqual({ across: 3, along: 2, turned: false });
    // Nothing known, or nothing fits: all across the deckle, as before.
    expect(placeOnSheet(3, 0, 0, 0, 0, true)).toEqual({ across: 3, along: 1, turned: false });
    expect(placeOnSheet(3, 50, 50, 48, 80, true)).toEqual({ across: 3, along: 1, turned: false });
  });

  it.effect("converts a laminated quote: the item has an inner sleeve", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const customerCode = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        inputs: { ...FAKE_DEFAULTS, machineCode: machine, laminated: true },
      });
      const { specNo } = yield* rpc.convertQuote({ quoteNo: quote.quoteNo });
      const spec = yield* specs.getSpec({ specNo });
      expect(spec.innerSleeve).toBe(true);
      expect(spec.route.map((op) => [op.machineCode, op.piece])).toEqual([[machine, "inner"]]);
      // Scores placed on the running total, so they add up to the blank to the sixteenth.
      expect(spec.millScores16ths).toEqual([124, 128, 124]);
      expect(spec.crossScores16ths).toEqual([26, 163, 195, 164, 208]);
      expect([spec.blankWidth16ths, spec.blankLength16ths]).toEqual([376, 756]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("converts a box quote with scores set by hand: the item keeps them as typed", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const customerCode = yield* fixtures.customer();
      const board = yield* fixtures.boardPart(zz("QSO"), 800, 1600);
      const quote = yield* rpc.createQuote({
        quoteType: "slotted",
        customerCode,
        inputs: {
          msfOverride: 500,
          columns: { mode: "qty", values: [1000] },
          scoreOverride: {
            mill: [4.625, 6.6875, 6.6875, 4.5625],
            cross: [1.625, 9.1875, 12.1875, 9.1875, 12.0625],
            reverse: [2, 4],
          },
        },
      });
      const { specNo } = yield* rpc.convertQuote({
        quoteNo: quote.quoteNo,
        stockBoardPartId: board.partId,
      });
      const spec = yield* specs.getSpec({ specNo });
      expect(spec.millScores16ths).toEqual([74, 107, 107, 73]);
      expect(spec.crossScores16ths).toEqual([26, 147, 195, 147, 193]);
      expect(spec.crossReverseScores).toEqual([2, 4]);
      expect(spec.scoresManual).toBe(true);
      expect([spec.blankWidth16ths, spec.blankLength16ths]).toEqual([361, 708]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect(
    "a box quote's sheet size set by hand is in its history and goes to the item as Manual",
    () =>
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const specs = yield* RpcTest.makeClient(SpecRpcs);
        const customerCode = yield* fixtures.customer();
        const board = yield* fixtures.boardPart(zz("QSB"), 800, 1600);
        const inputs = { msfOverride: 500, columns: { mode: "qty", values: [1000] } };
        const quote = yield* rpc.createQuote({ quoteType: "slotted", customerCode, inputs });

        // Set by hand (worked out 22.5625 × 44.25), changed, then reset: each in its history.
        yield* rpc.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: { ...inputs, blankOverride: { width: 23.5, length: 44.25 } },
        });
        yield* rpc.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: { ...inputs, blankOverride: { width: 23, length: 44.25 } },
        });
        const reset = yield* rpc.saveQuote({ quoteNo: quote.quoteNo, inputs });
        expect(reset.events.filter((e) => e.action === "sheet_size").map((e) => e.note)).toEqual([
          "Sheet size set by hand: 23.5 × 44.25 in",
          "Sheet size set by hand: 23 × 44.25 in (was 23.5 × 44.25)",
          "Sheet size reset to the calculated one",
        ]);
        // Saving the same size again adds nothing.
        const set = yield* rpc.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: { ...inputs, blankOverride: { width: 23, length: 44.25 } },
        });
        const again = yield* rpc.saveQuote({
          quoteNo: quote.quoteNo,
          inputs: { ...inputs, blankOverride: { width: 23, length: 44.25 } },
        });
        expect(again.events.length).toBe(set.events.length);

        // The item takes that blank, Manual, with the worked-out scores (which no longer add up).
        const { specNo } = yield* rpc.convertQuote({
          quoteNo: quote.quoteNo,
          stockBoardPartId: board.partId,
        });
        const spec = yield* specs.getSpec({ specNo });
        expect([spec.blankWidth16ths, spec.blankLength16ths]).toEqual([368, 708]);
        expect(spec.blankManual).toBe(true);
        expect(spec.millScores16ths).toEqual([74, 214, 73]);
      }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("puts one-time quote charges on its order as non-recurring, not on a later one", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        title: "ZZ plates and dies",
        inputs: { ...FAKE_DEFAULTS, die: 150 },
      });
      const result = yield* rpc.convertQuote({
        quoteNo: quote.quoteNo,
        order: { breakSeq: 1, customerOrderRef: "PO-ZZ-DIE" },
      });
      const orderNo = result.salesOrderNo!;
      const order = yield* orders.getSalesOrder({ orderNo });
      expect(order.charges.map((c) => [c.description, c.value, c.recurring, c.invoiced])).toEqual([
        ["ZZ cutting die", 150, false, false],
      ]);
      const line = order.lines[0]!;
      expect([line.quantity, line.price, line.lineValue]).toEqual([500, 2, 1000]);

      // A later order from the same spec pays no die again.
      const later = yield* orders.createOrderFromSpec({
        specNo: result.specNo,
        quantity: 1000,
        dueOn: "2033-05-06" as IsoDate,
      });
      expect(later.order.charges).toEqual([]);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("acknowledges an order: PO, quote, lines, one-time charges, over/under, sent", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode,
        title: "ZZ acknowledged",
        inputs: { ...FAKE_DEFAULTS, die: 150 },
      });
      const result = yield* rpc.convertQuote({
        quoteNo: quote.quoteNo,
        order: { breakSeq: 2, requiredDate: "2033-03-04" as IsoDate },
      });
      const orderNo = result.salesOrderNo!;

      const ack = yield* orders.getOrderAcknowledgement({ orderNo });
      expect(ack).toMatchObject({
        orderNo,
        customerCode,
        customerPo: "",
        quoteNos: [quote.reference],
        shipBy: "2033-03-04",
        deliveryAddress: null,
        overUnderPct: 12,
        total: 2150,
        ackSentAt: null,
        ackSentBy: null,
      });
      expect(ack.invoiceAddress.name).toBe(ack.customerName);
      expect(ack.lines).toHaveLength(1);
      expect(ack.lines[0]).toMatchObject({
        lineNo: 1,
        description: "ZZ acknowledged, ZZ box 12 × 10 × 8",
        quantity: 1000,
        price: 2,
        priceUnitText: "each",
        lineValue: 2000,
        dueOn: "2033-03-04",
      });
      expect(ack.lines[0]!.quoteDescription).toContain("ZZ box");
      expect(ack.charges.map((c) => [c.description, c.value, c.recurring])).toEqual([
        ["ZZ cutting die", 150, false],
      ]);

      // A recurring charge is listed but not in the total.
      yield* orders.setOrderCharges({
        orderNo,
        charges: [
          { description: "ZZ cutting die", value: 150 },
          { description: "ZZ pallets", value: 20, recurring: true },
        ],
      });
      expect((yield* orders.getOrderAcknowledgement({ orderNo })).total).toBe(2150);

      // The customer's PO, once given, is on the order and the acknowledgement.
      yield* orders.updateSalesOrder({ orderNo, customerPo: "PO-ZZ-LATE" });
      const sent = yield* orders.markOrderAcknowledgementSent({ orderNo });
      expect(sent.customerPo).toBe("PO-ZZ-LATE");
      expect(sent.ackSentAt).toBeInstanceOf(Date);
      expect(sent.ackSentBy).toBe(testUser.name);
      const order = yield* orders.getSalesOrder({ orderNo });
      expect(order.ackSentAt?.getTime()).toBe(sent.ackSentAt?.getTime());
      expect(order.ackSentBy).toBe(testUser.name);
      expect(order.lines[0]!.customerPo).toBe("PO-ZZ-LATE");

      // A later order from the spec names the same quote; a cancelled order can't be sent.
      const later = yield* orders.createOrderFromSpec({
        specNo: result.specNo,
        quantity: 500,
        dueOn: "2033-05-06" as IsoDate,
      });
      const laterAck = yield* orders.getOrderAcknowledgement({ orderNo: later.order.orderNo });
      expect(laterAck.quoteNos).toEqual([quote.reference]);
      expect(laterAck.charges).toEqual([]);
      expect(laterAck.total).toBe(1000);
      yield* orders.cancelOrderLine({ lineId: later.line.id });
      // A cancelled order's says so to the customer, and is marked sent like any other.
      const cancelled = yield* orders.markOrderAcknowledgementSent({
        orderNo: later.order.orderNo,
      });
      expect(cancelled).toMatchObject({ status: "cancelled", changedSinceSent: false });
      expect(cancelled.ackSentAt).not.toBeNull();
      expect(
        (yield* orders.getOrderAcknowledgement({ orderNo: 2_000_000_000 }).pipe(Effect.flip))._tag,
      ).toBe("NotFound");
    }).pipe(withSettings({ ...APPROVAL_OFF, overUnderPct: 12 })),
  );

  it.effect("logs each send and keeps a sent quote as sent", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });

      const bad = yield* rpc
        .sendQuote({ quoteNo: quote.quoteNo, recipients: ["zz-buyer@"] })
        .pipe(Effect.flip);
      expect(bad._tag).toBe("ValidationFailed");
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo })).status).toBe("draft");

      const sent = yield* rpc.sendQuote({
        quoteNo: quote.quoteNo,
        recipients: [" zz@example.com", "ZZ@example.com", "other.zz@example.com"],
        note: "ZZ first send",
      });
      expect(sent.status).toBe("sent");
      expect(sent.sends).toHaveLength(1);
      expect(sent.sends[0]).toMatchObject({
        recipients: ["zz@example.com", "other.zz@example.com"],
        note: "ZZ first send",
        sentByName: expect.any(String),
      });
      expect(sent.sends[0]!.prices.map((p) => [p.quantity, p.unitPrice, p.total])).toEqual(
        prices(sent),
      );
      expect(sent.events.at(-1)).toMatchObject({ action: "sent" });

      // Who it went to are customer emails, and the prices it went out at are selling prices.
      const as = (role: "shopfloor" | "readonly" | "sales") =>
        redactQuote(
          staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, [
            role,
          ]),
          sent,
        );
      expect(as("shopfloor").sends[0]).toMatchObject({ recipients: [], prices: [] });
      expect(as("readonly").sends[0]).toMatchObject({
        recipients: ["zz@example.com", "other.zz@example.com"],
        prices: [],
      });
      expect(as("sales").sends[0]!.prices).toEqual(sent.sends[0]!.prices);

      // The customer's copy stays as it went: only internal notes and requirements change.
      for (const change of [
        { title: "ZZ changed" },
        { customerNotes: "ZZ new terms" },
        { priceOverrides: { "1000": 9 } },
        { inputs: { ...(sent.inputs as object), qty: 7 } },
      ]) {
        const refused = yield* rpc
          .saveQuote({ quoteNo: quote.quoteNo, ...change })
          .pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }
      const noted = yield* rpc.saveQuote({
        quoteNo: quote.quoteNo,
        internalNotes: "ZZ chased by phone",
      });
      expect(noted.internalNotes).toBe("ZZ chased by phone");
      expect(prices(noted)).toEqual(prices(sent));

      // Sending again adds to the log; a lost quote can't be sent.
      const again = yield* rpc.sendQuote({
        quoteNo: quote.quoteNo,
        recipients: ["zz@example.com"],
      });
      expect(again.sends.map((s) => s.recipients)).toEqual([
        ["zz@example.com", "other.zz@example.com"],
        ["zz@example.com"],
      ]);
      yield* rpc.setQuoteStatus({
        quoteNo: quote.quoteNo,
        status: "lost",
        lostReasonCode: "OTHER",
      });
      const refused = yield* rpc
        .sendQuote({ quoteNo: quote.quoteNo, recipients: ["zz@example.com"] })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("records a quote given by hand, and one only marked sent, as every other send", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const customerCode = yield* fixtures.customer(undefined, { name: "ZZ Prospect" });
      const code = customerCode as never;
      yield* customers.updateCustomer({ code, pipelineStage: "lead" });
      const byHand = yield* rpc.createQuote({ quoteType: "custom", customerCode });

      // To a person, not an address: the log says who and how, and the lead is now Quoted.
      const given = yield* rpc.sendQuote({
        quoteNo: byHand.quoteNo,
        method: "in_person",
        recipients: ["ZZ Pat Buyer"],
        note: "ZZ left at the dock",
      });
      expect(given.status).toBe("sent");
      expect(given.sends).toMatchObject([
        { method: "in_person", recipients: ["ZZ Pat Buyer"], note: "ZZ left at the dock" },
      ]);
      expect((yield* customers.getCustomer({ code })).pipelineStage).toBe("quoted");

      // Marked sent without saying how: the same row, contact log entry and follow-up.
      const marked = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const sent = yield* rpc.setQuoteStatus({ quoteNo: marked.quoteNo, status: "sent" });
      expect(sent.sends).toMatchObject([{ method: "other", recipients: [] }]);
      expect(sent.sends[0]!.prices.map((p) => p.quantity)).toEqual([500, 1000]);
      expect(sent.followUp).not.toBeNull();

      // Emailed: the contact log is open to staff who see no addresses, so it names none.
      const emailed = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* customers.updateCustomer({ code, pipelineStage: "follow_up" });
      yield* rpc.sendQuote({ quoteNo: emailed.quoteNo, recipients: ["zz@example.com"] });
      const log = yield* customers.listCustomerActivities({ customerCode: code });
      expect(log.map((a) => a.notes).sort()).toEqual(
        [
          `Quote ${given.reference} sent in person to ZZ Pat Buyer: ZZ left at the dock`,
          `Quote ${sent.reference} sent`,
          `Quote ${emailed.reference} sent by email`,
        ].sort(),
      );
      expect(log.every((a) => a.occurredOn === businessDate())).toBe(true);
      // A stage further on stays.
      expect((yield* customers.getCustomer({ code })).pipelineStage).toBe("follow_up");
    }).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 0,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("emails a quote from orders@ and records the send only once it has gone", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const email = (recipients: ReadonlyArray<string>, note?: string, pdf?: Uint8Array) =>
        rpc.emailQuote({
          quoteNo: quote.quoteNo,
          recipients,
          subject: ` Quote  ${quote.reference} `,
          body: "ZZ quote text",
          ...(note === undefined ? {} : { note }),
          ...(pdf === undefined ? {} : { pdf }),
        });

      // A site without the mail keys sends nothing: only the attempt is kept.
      const logged = yield* email(["zz.buyer@example.com"]);
      expect(logged.email).toMatchObject({
        outcome: "logged",
        sendId: null,
        recipients: ["zz.buyer@example.com"],
        subject: `Quote ${quote.reference}`,
        detail: NOT_SET_UP,
        sentByName: expect.any(String),
      });
      expect(logged.quote).toMatchObject({ status: "draft", sends: [] });
      expect(logged.quote.events.some((e) => e.action === "sent")).toBe(false);

      // Microsoft refuses: nothing is recorded on the quote, and the attempt says why.
      mailer = { send: () => Effect.fail(new MailFailed({ message: "ZZ refused" })) };
      const failed = yield* email(["zz.buyer@example.com"]);
      expect(failed.email).toMatchObject({ outcome: "failed", sendId: null });
      expect(failed.email.detail).toContain("ZZ refused");
      expect(failed.quote).toMatchObject({ status: "draft", sends: [] });

      // Sent: recorded as Mark sent records it, in the same call.
      const sent: Array<MailMessage> = [];
      mailer = {
        send: (message) =>
          Effect.sync(() => {
            sent.push(message);
            return { outcome: "sent", sentTo: [...message.to], withheld: [], detail: "" } as const;
          }),
      };
      const bad = yield* email(["zz-buyer"]).pipe(Effect.flip);
      expect(bad._tag).toBe("ValidationFailed");
      // The customer's copy the browser made goes with it, named for the quote.
      const pdf = new TextEncoder().encode("%PDF-1.7 ZZ customer copy");
      const ok = yield* email([" zz.buyer@example.com", "ZZ.Buyer@example.com"], "ZZ emailed", pdf);
      expect(sent).toEqual([
        {
          to: ["zz.buyer@example.com"],
          // Whoever sends it sees what went out, and gets the replies.
          cc: ["zz-test@rlpackaging.ca"],
          replyTo: "zz-test@rlpackaging.ca",
          subject: `Quote ${quote.reference}`,
          text: "ZZ quote text",
          attachments: [
            { name: `Quote ${quote.reference}.pdf`, contentType: "application/pdf", content: pdf },
          ],
        },
      ]);
      expect(ok.quote.status).toBe("sent");
      expect(ok.quote.sends).toHaveLength(1);
      expect(ok.quote.sends[0]).toMatchObject({
        recipients: ["zz.buyer@example.com"],
        note: "ZZ emailed",
      });
      expect(ok.quote.sends[0]!.prices.map((p) => [p.quantity, p.unitPrice, p.total])).toEqual(
        prices(ok.quote),
      );
      expect(ok.quote.events.at(-1)).toMatchObject({ action: "sent" });
      expect(ok.email).toMatchObject({ outcome: "sent", sendId: ok.quote.sends[0]!.id });
      expect(ok.quote.emails.map((e) => e.outcome)).toEqual(["logged", "failed", "sent"]);

      // Staging held some back: the send names only who got it.
      mailer = {
        send: (message) =>
          Effect.succeed({
            outcome: "sent",
            sentTo: message.to.filter((a) => a.endsWith("@rlpackaging.ca")),
            withheld: message.to.filter((a) => !a.endsWith("@rlpackaging.ca")),
            detail: "ZZ held back",
          } as const),
      };
      const again = yield* email(["zz.buyer@example.com", "zz.staff@rlpackaging.ca"]);
      expect(again.quote.sends.map((s) => s.recipients)).toEqual([
        ["zz.buyer@example.com"],
        ["zz.staff@rlpackaging.ca"],
      ]);
      expect(again.email).toMatchObject({
        recipients: ["zz.buyer@example.com", "zz.staff@rlpackaging.ca"],
        withheld: ["zz.buyer@example.com"],
        detail: "ZZ held back",
      });

      // Who it was addressed to are customer emails.
      const blind = redactQuote(withRoles(["shopfloor"]), again.quote);
      expect(blind.emails.flatMap((e) => [...e.recipients, ...e.cc, ...e.withheld])).toEqual([]);

      // A quote that can't be sent is refused before anything is emailed.
      yield* rpc.setQuoteStatus({
        quoteNo: quote.quoteNo,
        status: "lost",
        lostReasonCode: "OTHER",
      });
      const refused = yield* email(["zz.buyer@example.com"]).pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      expect(sent).toHaveLength(1);
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo })).emails).toHaveLength(4);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          mailer = loggingMailer;
        }),
      ),
      withSettings(APPROVAL_OFF),
    ),
  );

  it.effect("requotes a sent quote as a new version, at the prices sent or today's", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const draft = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const notYet = yield* rpc
        .requoteQuote({ quoteNo: draft.quoteNo, reason: "pricing", prices: "today" })
        .pipe(Effect.flip);
      expect(notYet._tag).toBe("InvalidState");

      yield* rpc.saveQuote({ quoteNo: draft.quoteNo, title: "ZZ trays", internalNotes: "ZZ" });
      const sent = yield* rpc.sendQuote({ quoteNo: draft.quoteNo, recipients: ["zz@example.com"] });

      const v2 = yield* rpc.requoteQuote({
        quoteNo: sent.quoteNo,
        reason: "pricing",
        detail: "ZZ wants it sharper",
        prices: "as_sent",
      });
      expect(v2.quoteNo).not.toBe(sent.quoteNo);
      expect(v2).toMatchObject({
        status: "draft",
        customerCode,
        title: "ZZ trays",
        // The same item's next version.
        reference: `${sent.reference}.1`,
        requoteOf: sent.reference,
        versionNo: 2,
        versionCount: 2,
        replacedBy: null,
        sends: [],
      });
      // The prices sent come across as typed prices, ready to adjust.
      expect(prices(v2)).toEqual(prices(sent));
      expect(v2.breaks.every((b) => b.quantity === 0 || b.priceOverride)).toBe(true);
      // Each says it was carried over, against what the quote worked out when it went.
      expect(v2.priceOverrides).toEqual({
        "500": 2,
        "worked:500": 2,
        "sent:500": 1,
        "1000": 2,
        "worked:1000": 2,
        "sent:1000": 1,
      });
      expect(priceCautions(v2.breaks, v2.priceOverrides)).toEqual([]);
      // A dearer job leaves the prices alone and says they are old, saved again or not.
      yield* rpc.saveQuote({
        quoteNo: v2.quoteNo,
        inputs: { ...(v2.inputs as object), unitCost: 1.5 },
      });
      const dearer = yield* rpc.saveQuote({ quoteNo: v2.quoteNo, title: "ZZ bigger trays" });
      expect(prices(dearer)).toEqual(prices(sent));
      expect(priceCautions(dearer.breaks, dearer.priceOverrides)).toMatchObject([
        { kind: "stale", quantities: [500, 1000] },
      ]);
      expect(v2.versions.map((v) => v.quoteNo)).toEqual([sent.quoteNo, v2.quoteNo]);
      expect(v2.versions[1]!.reason).toContain("ZZ wants it sharper");

      // The original stays as sent, and is what the customer holds until the new one goes out.
      const original = yield* rpc.getQuote({ quoteNo: sent.quoteNo });
      expect(original).toMatchObject({
        status: "sent",
        versionNo: 1,
        versionCount: 2,
        replacedBy: null,
      });
      expect(prices(original)).toEqual(prices(sent));
      expect(original.events.at(-1)).toMatchObject({ action: "requoted" });
      yield* rpc.sendQuote({ quoteNo: v2.quoteNo, recipients: ["zz@example.com"] });
      const listed = (yield* rpc.listQuotes({ customerCode })).find(
        (q) => q.quoteNo === sent.quoteNo,
      );
      expect(listed).toMatchObject({ versionCount: 2, replacedBy: v2.reference });

      // Requoting the newer version, at today's costs, extends the same family.
      const v3 = yield* rpc.requoteQuote({
        quoteNo: v2.quoteNo,
        reason: "expired",
        prices: "today",
      });
      expect(v3).toMatchObject({ versionNo: 3, versionCount: 3, requoteOf: v2.reference });
      expect(v3.reference).toBe(`${sent.reference}.2`);
      expect(v3.breaks.some((b) => b.priceOverride)).toBe(false);
      expect(v3.versions.map((v) => v.quoteNo)).toEqual([sent.quoteNo, v2.quoteNo, v3.quoteNo]);
      expect(v3.versions[1]!.status).toBe("sent");
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect(
    "requotes with the customer's price increases since, only those applied and in effect",
    () =>
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const sql = yield* SqlClient.SqlClient;
        const customerCode = yield* fixtures.customer();
        const otherCode = yield* fixtures.customer();
        const day = (offset: number) =>
          sql<{ d: string }>`SELECT (${businessDate()}::date + ${offset}::int)::text AS d`.pipe(
            Effect.map((r) => r[0]!.d),
          );
        const increase = (
          name: string,
          effective: number,
          status: "applied" | "draft",
          pcts: ReadonlyArray<readonly [string, number]>,
        ) =>
          Effect.gen(function* () {
            const [row] = yield* sql<{ id: number }>`
            INSERT INTO price_increases (kind, name, status, effective_date, default_pct)
            VALUES ('customer', ${name}, ${status}, ${yield* day(effective)}::date, 0)
            RETURNING id
          `;
            for (const [code, pct] of pcts) {
              yield* sql`
              INSERT INTO price_increase_customers (increase_id, customer_code, pct)
              VALUES (${row!.id}, ${code}, ${pct})
            `;
            }
            return row!.id;
          });

        // 1.37 a piece at 50% GP sells at 2.74.
        const draft = yield* rpc.createQuote({ quoteType: "custom", customerCode });
        yield* rpc.saveQuote({
          quoteNo: draft.quoteNo,
          title: "ZZ cartons",
          inputs: { columns: { mode: "qty", values: [500] }, unitCost: 1.37, gpPct: 50 },
        });
        expect((yield* rpc.getQuote({ quoteNo: draft.quoteNo })).priceIncreaseSince).toBeNull();
        const sent = yield* rpc.sendQuote({ quoteNo: draft.quoteNo, recipients: [] });
        expect(prices(sent)).toEqual([[500, 2.74, 1370]]);
        expect(sent.priceIncreaseSince).toBeNull();
        const noIncrease = yield* rpc
          .requoteQuote({
            quoteNo: sent.quoteNo,
            reason: "price_increase",
            prices: "with_increase",
          })
          .pipe(Effect.flip);
        expect(noIncrease._tag).toBe("InvalidState");

        // Quoted 60 days ago. Counted: two approved increases dated after it and by today.
        // Not counted: one dated before the quote, one not yet in effect, an undone one (a
        // draft again), and another customer's.
        yield* sql`UPDATE quotes SET quote_date = ${yield* day(-60)}::date WHERE quote_no = ${sent.quoteNo}`;
        const first = yield* increase("ZZ spring increase", -40, "applied", [[customerCode, 10]]);
        const second = yield* increase("ZZ fall increase", 0, "applied", [
          [customerCode, 5],
          [otherCode, 30],
        ]);
        yield* increase("ZZ older increase", -90, "applied", [[customerCode, 7]]);
        yield* increase("ZZ next increase", 10, "applied", [[customerCode, 20]]);
        yield* increase("ZZ undone increase", -20, "draft", [[customerCode, 50]]);
        yield* increase("ZZ other increase", -20, "applied", [[otherCode, 15]]);

        const since = (yield* rpc.getQuote({ quoteNo: sent.quoteNo })).priceIncreaseSince;
        expect(since?.increases.map((i) => [i.id, i.pct])).toEqual([
          [first, 10],
          [second, 5],
        ]);
        expect(since?.factor).toBeCloseTo(1.155, 9);
        expect(since?.pct).toBeCloseTo(15.5, 9);

        // The prices sent, raised once by the compound increase and rounded as a unit price:
        // 2.74 × 1.155 = 3.1647 → 3.165.
        const v2 = yield* rpc.requoteQuote({
          quoteNo: sent.quoteNo,
          reason: "price_increase",
          prices: "with_increase",
        });
        expect(prices(v2)).toEqual([[500, 3.165, 1582.5]]);
        expect(v2.breaks[0]!.priceOverride).toBe(true);
        expect(v2.priceIncreaseSince).toBeNull();
        expect(v2.versions[1]!.reason).toBe("Price increase");

        // The version the customer approves carries the date it was won; won with no order, no
        // quantity. Staff without prices.view get no version or send prices.
        yield* rpc.sendQuote({ quoteNo: v2.quoteNo, recipients: [] });
        yield* rpc.setQuoteStatus({ quoteNo: v2.quoteNo, status: "won" });
        const won = yield* rpc.getQuote({ quoteNo: sent.quoteNo });
        expect(won.versions.map((v) => [v.status, v.wonAt !== null, v.wonQuantity])).toEqual([
          ["sent", false, null],
          ["won", true, null],
        ]);
        expect(won.versions[1]!.prices).toEqual([
          { quantity: 500, unitPrice: 3.165, total: 1582.5 },
        ]);
        const blind = yield* rpc
          .getQuote({ quoteNo: sent.quoteNo })
          .pipe(as(withRoles(["readonly"])));
        expect(blind.versions.map((v) => v.prices)).toEqual([[], []]);
        expect(blind.sends.map((x) => x.prices)).toEqual([[]]);
      }).pipe(rolledBack, withSettings(APPROVAL_OFF)),
  );

  it.effect("keeps whole and decimal quantities off the customer's copy together", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const draft = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const saved = yield* rpc.saveQuote({
        quoteNo: draft.quoteNo,
        copy: { hiddenQuantities: [500, 262.5] },
      });
      expect(saved.copy.hiddenQuantities).toEqual([262.5, 500]);
    }).pipe(rolledBack),
  );

  it.effect("stores the customer's copy fields, keeps them as sent and carries them on", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const otherCode = yield* fixtures.customer();
      const address = (code: string, n: number) =>
        sql<{ id: number }>`
          INSERT INTO delivery_addresses (customer_code, number, name)
          VALUES (${code}, ${n}, ${`ZZ dock ${n}`}) RETURNING id
        `.pipe(Effect.map((r) => r[0]!.id));
      const dock = yield* address(customerCode, 1);
      const elsewhere = yield* address(otherCode, 1);

      const draft = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      // 1.37 at 50% GP is 2.74; with 0.0456 freight a piece, 2.7856 → 2.786 delivered.
      const saved = yield* rpc.saveQuote({
        quoteNo: draft.quoteNo,
        inputs: {
          columns: { mode: "qty", values: [500, 1000] },
          unitCost: 1.37,
          gpPct: 50,
          freightPc: 0.0456,
        },
        copy: {
          ourRef: " ZZ200200.001 ",
          yourRef: "ZZ-PART-1",
          join: "Glue",
          printed: "1 colour",
          priceUnit: "per_m",
          shipToAddressId: dock,
          hiddenQuantities: [500],
          showDelivered: true,
          note: "ZZ thanks for the chance to quote",
          attention: "ZZ Buyer",
          specialInstructions: "ZZ bundles of 25",
          approvedBy: "ZZ Estimator",
          palletPrice: null,
        },
      });
      expect({ ...saved.copy }).toEqual({
        ourRef: "ZZ200200.001",
        yourRef: "ZZ-PART-1",
        join: "Glue",
        printed: "1 colour",
        prices: "both",
        priceUnit: "per_m",
        shipToAddressId: dock,
        hiddenQuantities: [500],
        showDelivered: true,
        note: "ZZ thanks for the chance to quote",
        attention: "ZZ Buyer",
        specialInstructions: "ZZ bundles of 25",
        approvedBy: "ZZ Estimator",
        palletPrice: null,
        // No pallet charge, so no pallet either.
        palletSize: "",
      });
      expect(saved.breaks.map((b) => [b.quantity, b.unitPrice, b.deliveredUnitPrice])).toEqual([
        [500, 2.74, 2.786],
        [1000, 2.74, 2.786],
      ]);
      // A patch changes only what it names.
      const patched = yield* rpc.saveQuote({ quoteNo: draft.quoteNo, copy: { printed: "" } });
      expect(patched.copy).toMatchObject({ printed: "", ourRef: "ZZ200200.001" });

      // Ship to must be the customer's own address; changing customer drops it.
      const wrong = yield* rpc
        .saveQuote({ quoteNo: draft.quoteNo, copy: { shipToAddressId: elsewhere } })
        .pipe(Effect.flip);
      expect(wrong._tag).toBe("ValidationFailed");

      // Without prices.view the delivered price goes the way of the other prices.
      const blind = yield* rpc
        .getQuote({ quoteNo: draft.quoteNo })
        .pipe(as(withRoles(["readonly"])));
      expect(blind.breaks.map((b) => b.deliveredUnitPrice)).toEqual([null, null]);

      // Ship to and attention are contact details: blank without contacts.view (the shop
      // floor), as are phone numbers and emails in the note and special instructions.
      const withContact = yield* rpc.saveQuote({
        quoteNo: draft.quoteNo,
        copy: { note: "ZZ call 604-555-0100", specialInstructions: "ZZ mail zz@example.com" },
      });
      const floor = redactQuote(
        staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, [
          "shopfloor",
        ]),
        withContact,
      );
      expect(floor.copy).toMatchObject({
        shipToAddressId: null,
        attention: "",
        note: "ZZ call [contact hidden]",
        specialInstructions: "ZZ mail [contact hidden]",
        ourRef: "ZZ200200.001",
      });
      const sales = redactQuote(
        staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, [
          "sales",
        ]),
        withContact,
      );
      expect(sales.copy).toMatchObject({ shipToAddressId: dock, attention: "ZZ Buyer" });
      yield* rpc.saveQuote({
        quoteNo: draft.quoteNo,
        copy: {
          note: "ZZ thanks for the chance to quote",
          specialInstructions: "ZZ bundles of 25",
        },
      });

      // With no quantity ticked there is nothing to send.
      yield* rpc.saveQuote({ quoteNo: draft.quoteNo, copy: { hiddenQuantities: [500, 1000] } });
      const nothing = yield* rpc
        .sendQuote({ quoteNo: draft.quoteNo, recipients: [] })
        .pipe(Effect.flip);
      expect(nothing).toMatchObject({ _tag: "InvalidState" });
      yield* rpc.saveQuote({ quoteNo: draft.quoteNo, copy: { hiddenQuantities: [500] } });

      // Kept as sent with the quote, and carried to its requote.
      const sent = yield* rpc.sendQuote({ quoteNo: draft.quoteNo, recipients: [] });
      // The send and the version carry only the quantities sent; the quote keeps them all.
      expect(sent.sends[0]!.prices.map((p) => p.quantity)).toEqual([1000]);
      expect(sent.versions[0]!.prices.map((p) => p.quantity)).toEqual([1000]);
      expect(sent.breaks.map((b) => b.quantity)).toEqual([500, 1000]);
      const locked = yield* rpc
        .saveQuote({ quoteNo: sent.quoteNo, copy: { note: "ZZ changed" } })
        .pipe(Effect.flip);
      expect(locked._tag).toBe("InvalidState");
      const v2 = yield* rpc.requoteQuote({
        quoteNo: sent.quoteNo,
        reason: "pricing",
        prices: "today",
      });
      expect({ ...v2.copy }).toEqual({ ...patched.copy });

      // A copy for another customer carries nothing that is this one's.
      yield* rpc.saveQuote({
        quoteNo: v2.quoteNo,
        customerNotes: "ZZ as agreed with your buyer",
        internalNotes: "ZZ they pay late",
        ownTerms: "ZZ net 90 for them alone",
        ordering: { minQty: 700, reorderFrequency: "ZZ monthly", leadTimeDays: 9 },
        copy: { yourRef: "ZZ-THEIR-REF", palletPrice: 99, palletSize: "ZZ 48 × 48" },
      });
      const ours = yield* rpc.duplicateQuote({ quoteNo: v2.quoteNo });
      expect(ours).toMatchObject({
        customerNotes: "ZZ as agreed with your buyer",
        internalNotes: "ZZ they pay late",
        ownTerms: "ZZ net 90 for them alone",
        copy: { yourRef: "ZZ-THEIR-REF", ourRef: "ZZ200200.001", palletPrice: 99 },
      });
      const copied = yield* rpc.duplicateQuote({ quoteNo: v2.quoteNo, customerCode: otherCode });
      expect(copied).toMatchObject({
        customerNotes: "",
        internalNotes: "",
        ownTerms: null,
        ordering: { minQty: null, reorderFrequency: "", leadTimeDays: null },
      });
      expect(copied.copy).toMatchObject({
        ourRef: "",
        yourRef: "",
        shipToAddressId: null,
        attention: "",
        note: "",
        specialInstructions: "",
        approvedBy: "",
        // How the box is made and shown stays.
        join: ours.copy.join,
        printed: ours.copy.printed,
      });
      expect(copied.copy.palletPrice).not.toBe(99);
      expect(copied.copy.palletSize).not.toBe("ZZ 48 × 48");

      // Giving the quote itself to another customer takes their name for it and their terms off.
      const moved = yield* rpc.saveQuote({ quoteNo: v2.quoteNo, customerCode: otherCode });
      expect(moved).toMatchObject({ ownTerms: null, copy: { yourRef: "", attention: "" } });
      const renamed = yield* rpc.saveQuote({
        quoteNo: ours.quoteNo,
        customerCode: otherCode,
        ownTerms: "ZZ net 30",
        copy: { yourRef: "ZZ-NEW-REF" },
      });
      expect(renamed).toMatchObject({ ownTerms: "ZZ net 30", copy: { yourRef: "ZZ-NEW-REF" } });
      expect(moved.copy.shipToAddressId).toBeNull();
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("a won requote is its item's version of the same number", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const requote = Effect.fnUntraced(function* (quoteNo: number) {
        yield* rpc.setQuoteStatus({ quoteNo, status: "sent" });
        return yield* rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "today" });
      });

      // Won on its second version, the item starts there: no version 1 was ever made.
      const first = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const second = yield* requote(first.quoteNo);
      const won = yield* rpc.convertQuote({ quoteNo: second.quoteNo, order: { breakSeq: 1 } });
      expect(won.specNo).toBe(first.reference);
      const item = yield* specs.getSpec({ specNo: won.specNo });
      expect(item.versions.map((v) => v.versionNo)).toEqual([2]);
      const parts = yield* sql<{ partNo: string }>`
        SELECT p.part_no AS "partNo" FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
        JOIN specs s ON s.id = v.spec_id WHERE s.item_no = ${won.specNo}
      `;
      expect(parts.map((p) => p.partNo)).toEqual([second.reference]);

      // A new version raised on the item carries on from the quotes' decimals.
      const raised = yield* specs.raiseSpecVersion({
        specNo: won.specNo,
        versionReason: "ZZ new size",
      });
      expect(raised.versionNo).toBe(3);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("raises one follow-up task per sent quote and closes it when won or lost", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const customerCode = yield* fixtures.customer();
      const tasksFor = () =>
        customers.listCrmTasks({ customerCode: customerCode as never, status: "all" });

      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.saveQuote({ quoteNo: quote.quoteNo, title: "ZZ mailers" });
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      const [task] = yield* tasksFor();
      expect(task).toMatchObject({
        id: sent.followUp!.taskId,
        taskTypeCode: "T1",
        quoteNo: sent.quoteNo,
        quoteReference: sent.reference,
        notes: `Follow up quote ${sent.reference}: ZZ mailers`,
        completedAt: null,
        ratingPct: null,
      });

      // Sending again keeps the one open task; the rating follows the quote.
      yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      const rated = yield* rpc.rateQuote({ quoteNo: quote.quoteNo, winRatingPct: 75 });
      expect(rated.winRatingPct).toBe(75);
      expect(yield* tasksFor()).toMatchObject([{ id: task!.id, ratingPct: 75 }]);

      // A requote takes the rating, and once sent takes over the open task.
      const v2 = yield* rpc.requoteQuote({
        quoteNo: quote.quoteNo,
        reason: "pricing",
        prices: "as_sent",
      });
      expect(v2).toMatchObject({ winRatingPct: 75, followUp: null });
      const v2sent = yield* rpc.sendQuote({ quoteNo: v2.quoteNo, recipients: [] });
      expect(v2sent.followUp?.taskId).toBe(task!.id);
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo })).followUp).toBeNull();
      expect(yield* tasksFor()).toMatchObject([{ id: task!.id, quoteNo: v2.quoteNo }]);

      // Lost closes it, saying why; a lost quote is no longer rated.
      const lost = yield* rpc.setQuoteStatus({
        quoteNo: v2.quoteNo,
        status: "lost",
        lostReasonCode: "PRICE",
      });
      expect(lost).toMatchObject({ followUp: null, lostReasonCode: "PRICE", lostReason: "Price" });
      const notRated = yield* rpc
        .rateQuote({ quoteNo: v2.quoteNo, winRatingPct: 50 })
        .pipe(Effect.flip);
      expect(notRated._tag).toBe("InvalidState");

      // Won closes the follow-up of every version.
      const other = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.sendQuote({ quoteNo: other.quoteNo, recipients: [] });
      const otherV2 = yield* rpc.requoteQuote({
        quoteNo: other.quoteNo,
        reason: "expired",
        prices: "today",
      });
      yield* rpc.setQuoteStatus({ quoteNo: otherV2.quoteNo, status: "won" });
      const all = yield* tasksFor();
      expect(all).toHaveLength(2);
      expect(all.every((t) => t.completedAt !== null)).toBe(true);
      expect(all.find((t) => t.quoteNo === other.quoteNo)?.completionNote).toBe(
        `Quote ${otherV2.reference} won`,
      );
    }).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 0,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("follows a quote up with the task type marked Initial default task (PCKm022)", () =>
    rolledBack(
      Effect.gen(function* () {
        const rpc = yield* quoteClient;
        const customers = yield* customerClient;
        const sql = yield* SqlClient.SqlClient;
        const code = zz("T").slice(0, 6);
        yield* sql`
          UPDATE reference_codes SET attributes = attributes - 'defaultTask'
          WHERE kind = 'crm_task_type'
        `;
        yield* sql`
          INSERT INTO reference_codes (kind, code, description, attributes)
          VALUES ('crm_task_type', ${code}, 'ZZ visit after quote', '{"defaultTask": true}')
        `;
        const customerCode = yield* fixtures.customer();
        const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
        yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
        const [task] = yield* customers.listCrmTasks({
          customerCode: customerCode as never,
          status: "all",
        });
        expect(task?.taskTypeCode).toBe(code);

        // With no task type marked, the quoting settings' one.
        yield* sql`UPDATE reference_codes SET attributes = '{}' WHERE kind = 'crm_task_type'`;
        const other = yield* rpc.createQuote({ quoteType: "custom", customerCode });
        yield* rpc.sendQuote({ quoteNo: other.quoteNo, recipients: [] });
        const tasks = yield* customers.listCrmTasks({
          customerCode: customerCode as never,
          status: "all",
        });
        expect(tasks.find((t) => t.quoteNo === other.quoteNo)?.taskTypeCode).toBe("T1");
      }),
    ).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 0,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("tells the author of a quote someone else sent of its follow-up", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      // Who is told goes by the roles RL One holds for them.
      const id = `zz-${zz("U").toLowerCase()}`;
      const author = staffUserWithRoles({ id, email: `${id}@rlpackaging.ca`, name: "ZZ Author" }, [
        "estimating",
      ]);
      yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${id}, ${author.name}, ${author.email}, true)
      `;
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, 'estimating')`;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(author));
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      expect(sent.followUp?.assignedTo).toBe(author.email);
      const told = yield* sql<{ userId: string; kind: string; path: string }>`
        SELECT user_id AS "userId", kind, path FROM notifications
        WHERE record_kind = 'quote' AND record_key = ${String(quote.quoteNo)}
      `;
      // Of the first follow-up only; the second is reminded when it falls due.
      expect(told).toEqual([
        { userId: author.id, kind: "assigned", path: `/quotes/${quote.quoteNo}` },
      ]);

      // Sending your own quote tells no one.
      const own = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.sendQuote({ quoteNo: own.quoteNo, recipients: [] });
      const none = yield* sql`
        SELECT 1 FROM notifications
        WHERE record_kind = 'quote' AND record_key = ${String(own.quoteNo)}
      `;
      expect(none).toEqual([]);
    }).pipe(withSettings({ ...APPROVAL_OFF, followUpDays: 3, secondFollowUpDays: 6 })),
  );

  it.effect("gives the follow-up to the account's rep, and names the author on the quote", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const sql = yield* SqlClient.SqlClient;
      const staff = (name: string) =>
        Effect.gen(function* () {
          const id = `zz-${zz("U").toLowerCase()}`;
          const repCode = yield* fixtures.referenceCode("rep", zz("R"), { phone: "555-0101" });
          yield* sql`
            INSERT INTO auth_user (id, name, email, email_verified)
            VALUES (${id}, ${name}, ${`${id}@rlpackaging.ca`}, true)
          `;
          yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, 'sales')`;
          yield* sql`INSERT INTO staff_preferences (user_id, rep_code) VALUES (${id}, ${repCode})`;
          return { id, repCode, email: `${id}@rlpackaging.ca` };
        });
      const first = yield* staff("ZZ First Rep");
      const next = yield* staff("ZZ Next Rep");
      const customerCode = yield* fixtures.customer();
      const code = customerCode as never;
      yield* customers.updateCustomer({ code, repCode: first.repCode as never });

      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      expect(quote.author).toMatchObject({ name: testUser.name, email: testUser.email });
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      expect(sent.followUp?.assignedTo).toBe(first.email);
      const theirs = yield* rpc
        .createQuote({ quoteType: "custom", customerCode })
        .pipe(
          as(
            staffUserWithRoles({ id: first.id, email: first.email, name: "ZZ First Rep" }, [
              "sales",
            ]),
          ),
        );
      expect((yield* rpc.getQuote({ quoteNo: theirs.quoteNo })).author).toMatchObject({
        repCode: first.repCode,
        phone: "555-0101",
      });

      // A new rep: the open follow-ups stay put unless they are moved too.
      const [taskType] = yield* sql<{ code: string }>`
        SELECT code FROM reference_codes WHERE kind = 'crm_task_type' ORDER BY code LIMIT 1
      `;
      const add = (assignedTo: string) =>
        customers.createCrmTask({
          customerCode: code,
          taskTypeCode: taskType!.code as never,
          dueOn: "2027-01-10" as IsoDate,
          assignedTo: assignedTo as never,
        });
      const visit = yield* add(first.email);
      const other = yield* add(testUser.email);
      const holders = Effect.map(customers.listCrmTasks({ customerCode: code }), (tasks) =>
        Object.fromEntries(tasks.map((t) => [t.id, t.assignedTo])),
      );
      yield* customers.updateCustomer({ code, repCode: next.repCode as never });
      expect((yield* holders)[visit.id]).toBe(first.email);
      yield* customers.updateCustomer({ code, repCode: first.repCode as never });
      yield* customers.updateCustomer({
        code,
        repCode: next.repCode as never,
        moveFollowUps: true,
      });
      // The quote's follow-up and what the old rep held; not somebody else's task.
      expect(yield* holders).toEqual({
        [sent.followUp!.taskId]: next.email,
        [visit.id]: next.email,
        [other.id]: testUser.email,
      });

      // Nobody is the rep it goes to: refused, and the account keeps the rep it had.
      const nobody = yield* fixtures.referenceCode("rep", zz("R"));
      const refused = yield* customers
        .updateCustomer({ code, repCode: nobody as never, moveFollowUps: true })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
      expect((yield* customers.getCustomer({ code })).repCode).toBe(next.repCode);
    }).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 0,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("completing a quote's follow-up can mark the quote lost", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      const task = { id: sent.followUp!.taskId };

      // A lost reason is needed as everywhere else; refused, the task stays open.
      const noReason = yield* customers
        .completeCrmTask({ ...task, quoteStatus: "lost" })
        .pipe(Effect.flip);
      expect(noReason._tag).toBe("InvalidState");
      expect((yield* rpc.getQuote({ quoteNo: quote.quoteNo })).followUp?.taskId).toBe(task.id);

      const done = yield* customers.completeCrmTask({
        ...task,
        completionNote: "ZZ went elsewhere",
        quoteStatus: "lost",
        lostReasonCode: "PRICE" as never,
      });
      expect(done).toMatchObject({ quoteStatus: "lost", specStatus: null });
      // The task keeps what was typed on it.
      expect(done.completed.completionNote).toBe("ZZ went elsewhere");
      expect(yield* rpc.getQuote({ quoteNo: quote.quoteNo })).toMatchObject({
        status: "lost",
        lostReasonCode: "PRICE",
        followUp: null,
      });

      // A task about no quote has none to lose.
      const plain = yield* customers.createCrmTask({
        customerCode: customerCode as never,
        taskTypeCode: "T1" as never,
        dueOn: "2027-01-10" as IsoDate,
      });
      const refused = yield* customers
        .completeCrmTask({ id: plain.id, quoteStatus: "lost", lostReasonCode: "PRICE" as never })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
    }).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 0,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("raises no follow-up when the setting is 0", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      expect(sent.followUp).toBeNull();
    }).pipe(withSettings({ ...APPROVAL_OFF, followUpDays: 0, secondFollowUpDays: 0 })),
  );

  it.effect("opens with every version, send and the next follow-up, in one or two statements", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const first = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.sendQuote({ quoteNo: first.quoteNo, recipients: ["zz@example.com"] });
      const requote = (quoteNo: number) =>
        rpc.requoteQuote({ quoteNo, reason: "pricing", prices: "as_sent" });
      const second = yield* requote(first.quoteNo);
      yield* rpc.sendQuote({ quoteNo: second.quoteNo, recipients: [] });
      const third = yield* requote(second.quoteNo);
      // Another customer's quote, whose prices, sends and follow-ups must stay its own.
      const stranger = yield* rpc.createQuote({
        quoteType: "custom",
        customerCode: yield* fixtures.customer(),
      });
      yield* rpc.sendQuote({ quoteNo: stranger.quoteNo, recipients: ["zz-other@example.com"] });

      const idOf = (quoteNo: number) =>
        sql<{ id: number }>`SELECT id FROM quotes WHERE quote_no = ${quoteNo}`.pipe(
          Effect.map((rows) => rows[0]!.id),
        );
      const firstId = yield* idOf(first.quoteNo);
      const secondId = yield* idOf(second.quoteNo);
      // Each version its own prices, to the last digit stored, saved out of order, with its
      // own quantities left off the customer's copy.
      for (const id of [firstId, secondId]) {
        yield* sql`DELETE FROM quote_breaks WHERE quote_id = ${id}`;
      }
      yield* sql`
        INSERT INTO quote_breaks (quote_id, seq, quantity, unit_price, total, delivered_unit_price)
        VALUES (${firstId}, 3, 1000, 0.1001, 100.1, NULL),
               (${firstId}, 1, 262.5, 1234567.8901, 324074071.15, 1234567.8999),
               (${firstId}, 2, 500, 3.165, 1582.5, NULL),
               (${secondId}, 2, 500, 2.9999, 1499.95, NULL),
               (${secondId}, 1, 262.5, 3.0001, 787.53, NULL)
      `;
      yield* sql`
        UPDATE quotes SET copy_hidden_quantities = '{500}', sent_at = '2031-02-03 04:05:06.789012+00'
        WHERE id = ${firstId}
      `;
      yield* sql`
        UPDATE quotes SET copy_hidden_quantities = '{262.5}', sent_at = NULL WHERE id = ${secondId}
      `;
      yield* sql`DELETE FROM quote_sends WHERE quote_id = ${firstId}`;
      yield* sql`
        INSERT INTO quote_sends (quote_id, recipients, note, prices, sent_at, sent_by)
        VALUES (${firstId}, '{zz@example.com,zz-two@example.com}', 'ZZ "first" send',
                '[{"quantity": 262.5, "unitPrice": 1234567.8901, "total": 324074071.15}]',
                '2031-02-03 04:05:06.789012+00', ${testUser.id}),
               (${firstId}, '{}', '', '[]', '2031-02-02 23:59:59.999999-05', NULL)
      `;
      // Two follow-ups open, the later one saved first, and one done that was due before both.
      yield* sql`DELETE FROM crm_tasks WHERE quote_id = ${firstId}`;
      yield* sql`
        INSERT INTO crm_tasks (customer_code, task_type_code, assigned_to, due_on, quote_id,
                               quote_follow_up, completed_at)
        SELECT ${customerCode}, 'T1', x.who, x.due::date, ${firstId}, x.round, x.done::timestamptz
        FROM (VALUES (1, 'zz-late@rlpackaging.ca', '2031-03-09', 2, NULL),
                     (2, 'zz-next@rlpackaging.ca', '2031-03-04', 1, NULL),
                     (3, 'zz-done@rlpackaging.ca', '2031-03-01', 1, '2031-03-01 12:00+00'))
          AS x(n, who, due, round, done)
        ORDER BY x.n
      `;

      const { quote: opened, statements } = yield* openCounting(first.quoteNo);
      expect(opened.versions).toMatchObject([
        {
          quoteNo: first.quoteNo,
          status: "sent",
          reason: "",
          sentAt: new Date("2031-02-03T04:05:06.789Z"),
          prices: [
            { quantity: 262.5, unitPrice: 1234567.8901, total: 324074071.15 },
            { quantity: 1000, unitPrice: 0.1001, total: 100.1 },
          ],
          specNo: null,
          wonAt: null,
          wonQuantity: null,
        },
        {
          quoteNo: second.quoteNo,
          status: "sent",
          sentAt: null,
          prices: [{ quantity: 500, unitPrice: 2.9999, total: 1499.95 }],
        },
        { quoteNo: third.quoteNo, status: "draft", sentAt: null },
      ]);
      expect(opened.sends).toMatchObject([
        {
          recipients: ["zz@example.com", "zz-two@example.com"],
          note: 'ZZ "first" send',
          prices: [{ quantity: 262.5, unitPrice: 1234567.8901, total: 324074071.15 }],
          sentAt: new Date("2031-02-03T04:05:06.789Z"),
          sentByName: testUser.name,
        },
        {
          recipients: [],
          note: "",
          prices: [],
          sentAt: new Date("2031-02-03T04:59:59.999Z"),
          sentByName: null,
        },
      ]);
      expect(opened.followUp).toMatchObject({
        assignedTo: "zz-next@rlpackaging.ca",
        dueOn: "2031-03-04",
      });

      // The database is a long trip from the Worker, and this read runs on every open and
      // save: one statement, and once sent a second for the customer's price increases.
      expect(statements).toHaveLength(2);
      const draft = yield* openCounting(third.quoteNo);
      expect(draft.statements).toHaveLength(1);
      expect(draft.quote).toMatchObject({ sends: [], followUp: null });
      expect(draft.quote.versions).toEqual(opened.versions);
      const alone = yield* openCounting(stranger.quoteNo);
      expect(alone.quote.versions.map((v) => v.quoteNo)).toEqual([stranger.quoteNo]);
      expect(alone.quote.sends.map((s) => s.recipients)).toEqual([["zz-other@example.com"]]);
      expect(
        alone.quote.versions[0]!.prices.map((p) => [p.quantity, p.unitPrice, p.total]),
      ).toEqual(prices(alone.quote));
    }).pipe(rolledBack, withSettings(APPROVAL_OFF)),
  );

  it.effect("raises a second follow-up later, lists those due, and closes both", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customers = yield* customerClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const today = (yield* sql<{ today: string }>`SELECT current_date::text AS today`)[0]!.today;
      const tasksFor = () =>
        customers
          .listCrmTasks({ customerCode: customerCode as never, status: "all" })
          .pipe(Effect.map((tasks) => [...tasks].sort((a, b) => a.id - b.id)));

      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.saveQuote({ quoteNo: quote.quoteNo, title: "ZZ trays" });
      const sent = yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      // The quote shows the next one due.
      expect(sent.followUp?.dueOn).toBe(addWeekdays(today, 3));
      const [first, second] = yield* tasksFor();
      expect(first).toMatchObject({
        dueOn: addWeekdays(today, 3),
        notes: `Follow up quote ${sent.reference}: ZZ trays`,
        assignedTo: testUser.email,
      });
      expect(second).toMatchObject({
        dueOn: addWeekdays(today, 6),
        notes: `Second follow-up on quote ${sent.reference}: ZZ trays`,
        assignedTo: testUser.email,
      });

      // A resend, or a requote sent, keeps the same two.
      yield* rpc.sendQuote({ quoteNo: quote.quoteNo, recipients: [] });
      const v2 = yield* rpc.requoteQuote({
        quoteNo: quote.quoteNo,
        reason: "pricing",
        prices: "as_sent",
      });
      yield* rpc.sendQuote({ quoteNo: v2.quoteNo, recipients: [] });
      expect(yield* tasksFor()).toMatchObject([
        { id: first!.id, quoteNo: v2.quoteNo },
        { id: second!.id, quoteNo: v2.quoteNo },
      ]);

      // Not due yet: not listed. Once due, each is listed with its round.
      const mine = () =>
        rpc
          .listMyQuoteFollowUps()
          .pipe(Effect.map((r) => ({ ...r, due: r.due.filter((d) => d.quoteNo === v2.quoteNo) })));
      expect(yield* mine()).toMatchObject({ firstDays: 3, secondDays: 6, due: [] });
      yield* sql`UPDATE crm_tasks SET due_on = current_date - 1 WHERE id = ${first!.id}`;
      expect((yield* mine()).due).toMatchObject([
        { taskId: first!.id, round: 1, reference: v2.reference, title: "ZZ trays" },
      ]);
      yield* sql`UPDATE crm_tasks SET due_on = current_date WHERE id = ${second!.id}`;
      expect((yield* mine()).due.map((d) => d.round).sort()).toEqual([1, 2]);

      // Lost closes both, saying why.
      yield* rpc.setQuoteStatus({ quoteNo: v2.quoteNo, status: "lost", lostReasonCode: "PRICE" });
      const closed = yield* tasksFor();
      expect(closed.every((t) => t.completedAt !== null)).toBe(true);
      expect(closed.map((t) => t.completionNote)).toEqual([
        `Quote ${v2.reference} lost: Price`,
        `Quote ${v2.reference} lost: Price`,
      ]);
      expect((yield* mine()).due).toEqual([]);

      // Won before the second falls due closes it too.
      const other = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      yield* rpc.sendQuote({ quoteNo: other.quoteNo, recipients: [] });
      yield* rpc.setQuoteStatus({ quoteNo: other.quoteNo, status: "won" });
      const won = (yield* tasksFor()).filter((t) => t.quoteNo === other.quoteNo);
      expect(won).toHaveLength(2);
      expect(won.every((t) => t.completedAt !== null)).toBe(true);
    }).pipe(
      withSettings({
        ...APPROVAL_OFF,
        followUpDays: 3,
        secondFollowUpDays: 6,
        followUpTaskType: "T1",
      }),
    ),
  );

  it.effect("keeps the second follow-up after the first in the settings", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const refused = yield* rpc
        .updateQuotingSettings({ settings: { followUpDays: 5, secondFollowUpDays: 5 } })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      const off = yield* rpc.updateQuotingSettings({
        settings: { followUpDays: 5, secondFollowUpDays: 0 },
      });
      expect(off.settings).toMatchObject({ followUpDays: 5, secondFollowUpDays: 0 });
    }).pipe(withSettings({})),
  );

  it.effect("lists the drafts ready to send: priced, and approved or not needing it", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const ready = () =>
        rpc
          .listQuotes({ readyToSend: true, customerCode: customerCode as never })
          .pipe(Effect.map((qs) => qs.map((q) => q.quoteNo)));
      const priced = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const { quoteNo } = priced;
      expect(priced.topTotal).toBeGreaterThan(0);
      expect(yield* ready()).toEqual([quoteNo]);
      // Once sent it is no longer waiting to go.
      yield* rpc.sendQuote({ quoteNo, recipients: [] });
      expect(yield* ready()).toEqual([]);
    }).pipe(withSettings({ ...APPROVAL_OFF, followUpDays: 0, secondFollowUpDays: 0 })),
  );

  it.effect("lists a quote needing approval as ready to send once it is approved", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const ready = () =>
        rpc.listQuotes({ readyToSend: true, customerCode: customerCode as never }).pipe(
          as(rep),
          Effect.map((qs) => qs.map((q) => q.quoteNo)),
        );
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode }).pipe(as(rep));
      expect(quote.needsApproval).toBe(true);
      expect(yield* ready()).toEqual([]);
      yield* rpc.submitQuote({ quoteNo: quote.quoteNo }).pipe(as(rep));
      expect(yield* ready()).toEqual([]);
      yield* rpc.decideQuote({ quoteNo: quote.quoteNo, decision: "approved" }).pipe(as(approver));
      expect(yield* ready()).toEqual([quote.quoteNo]);
    }).pipe(withSettings(approvalBy([approver.email]))),
  );

  it.effect("totals the weighted pipeline and lost quotes by reason", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const make = () => rpc.createQuote({ quoteType: "custom", customerCode });
      const send = (quoteNo: number) => rpc.sendQuote({ quoteNo, recipients: [] });

      const a = yield* make();
      yield* send(a.quoteNo);
      yield* rpc.rateQuote({ quoteNo: a.quoteNo, winRatingPct: 50 });
      const b = yield* make();
      yield* send(b.quoteNo);
      // A requoted quote counts once, as its newest version.
      const c = yield* make();
      yield* send(c.quoteNo);
      const c2 = yield* rpc.requoteQuote({
        quoteNo: c.quoteNo,
        reason: "pricing",
        prices: "as_sent",
      });
      yield* send(c2.quoteNo);
      yield* rpc.rateQuote({ quoteNo: c2.quoteNo, winRatingPct: 10 });
      const draft = yield* make();
      yield* rpc.rateQuote({ quoteNo: draft.quoteNo, winRatingPct: 90 });
      const lostPrice = yield* make();
      yield* rpc.setQuoteStatus({
        quoteNo: lostPrice.quoteNo,
        status: "lost",
        lostReasonCode: "PRICE",
      });
      const lostPrice2 = yield* make();
      yield* rpc.setQuoteStatus({
        quoteNo: lostPrice2.quoteNo,
        status: "lost",
        lostReasonCode: "PRICE",
      });
      const lostTime = yield* make();
      yield* rpc.setQuoteStatus({
        quoteNo: lostTime.quoteNo,
        status: "lost",
        lostReasonCode: "LEADTIME",
      });

      // Null only for staff without `prices.view`; the test user is an admin.
      const top = a.topTotal ?? 0;
      const summary = yield* rpc.summarizeQuotes({ customerCode });
      expect(summary.openCount).toBe(3);
      expect(summary.openValue).toBeCloseTo(top * 3, 2);
      expect(summary.weightedValue).toBeCloseTo(top * 0.5 + top * 0.1, 2);
      expect(summary.unratedCount).toBe(1);
      expect(summary.lostCount).toBe(3);
      expect(summary.lostByReason.map((r) => [r.lostReasonCode, r.description, r.count])).toEqual([
        ["PRICE", "Price", 2],
        ["LEADTIME", "Lead time", 1],
      ]);

      const byReason = yield* rpc.listQuotes({ customerCode, lostReasonCode: "PRICE" });
      expect(byReason.map((q) => q.quoteNo).sort()).toEqual(
        [lostPrice.quoteNo, lostPrice2.quoteNo].sort(),
      );
      expect(byReason[0]).toMatchObject({ status: "lost", lostReason: "Price" });
      const listed = yield* rpc.listQuotes({ customerCode, status: "sent" });
      expect(listed.find((q) => q.quoteNo === a.quoteNo)?.winRatingPct).toBe(50);
      expect(
        (yield* rpc.summarizeQuotes({ customerCode, lostReasonCode: "PRICE" })).lostCount,
      ).toBe(2);

      // Without `prices.view` the pipeline keeps its counts but not its values.
      const blind = redactQuoteListSummary(
        staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, [
          "readonly",
        ]),
        yield* rpc.summarizeQuotes({ customerCode }),
      );
      expect(blind).toMatchObject({ openCount: 3, openValue: 0, weightedValue: 0, lostCount: 3 });
      expect(blind.lostByReason.every((r) => r.value === 0)).toBe(true);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("counts quotes by status for the stat tiles", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const make = () => rpc.createQuote({ quoteType: "custom", customerCode });
      const send = (quoteNo: number) => rpc.sendQuote({ quoteNo, recipients: [] });

      yield* make();
      yield* make();
      const sent = yield* make();
      yield* send(sent.quoteNo);
      // Expired: valid until yesterday.
      const stale = yield* make();
      yield* send(stale.quoteNo);
      yield* sql`
        UPDATE quotes SET quote_date = current_date - valid_days - 1
        WHERE quote_no = ${stale.quoteNo}
      `;
      // A requoted quote and its requote both count as sent.
      const requoted = yield* make();
      yield* send(requoted.quoteNo);
      const requote = yield* rpc.requoteQuote({
        quoteNo: requoted.quoteNo,
        reason: "pricing",
        prices: "as_sent",
      });
      yield* send(requote.quoteNo);
      const won = yield* make();
      yield* send(won.quoteNo);
      yield* rpc.setQuoteStatus({ quoteNo: won.quoteNo, status: "won" });
      const lost = yield* make();
      yield* rpc.setQuoteStatus({ quoteNo: lost.quoteNo, status: "lost", lostReasonCode: "PRICE" });

      const summary = yield* rpc.summarizeQuotes({ customerCode });
      expect(summary).toMatchObject({
        draftCount: 2,
        sentCount: 4,
        expiredCount: 1,
        wonCount: 1,
        lostCount: 1,
      });
      expect(sent.topTotal).toBeGreaterThan(0);
      expect(summary.sentValue).toBeCloseTo((sent.topTotal ?? 0) * 4, 2);

      const blind = redactQuoteListSummary(
        staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, [
          "readonly",
        ]),
        summary,
      );
      expect(blind).toMatchObject({ sentCount: 4, sentValue: 0 });
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("rolls the whole conversion back when the order fails", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const error = yield* rpc
        .convertQuote({ quoteNo: quote.quoteNo, order: { breakSeq: 1 } })
        .pipe(Effect.flip);
      expect(error._tag).toBe("InvalidState");
      const after = yield* rpc.getQuote({ quoteNo: quote.quoteNo });
      expect(after).toMatchObject({ status: "draft", specNo: null });
      const specRows = yield* sql`
        SELECT 1 FROM specs s JOIN spec_versions v ON v.spec_id = s.id
        WHERE s.customer_code = ${customerCode}
      `;
      expect(specRows.length).toBe(0);
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("blanks prices, costs, margins and workings for roles that can't see them", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const sql = yield* SqlClient.SqlClient;
      const customerCode = yield* fixtures.customer();
      const created = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const q = { quoteNo: created.quoteNo };
      yield* rpc.saveQuote({ ...q, priceOverrides: { "500": 1.9 } });
      yield* rpc.setQuotingRates({ ratesKey: "zzfake", value: { wage: 21 } });

      // Read-only: no prices, costs, margins, inputs, results or manual prices.
      const readonly = yield* rpc.getQuote(q).pipe(as(withRoles(["readonly"])));
      expect(readonly.breaks.map((b) => [b.quantity, b.unitPrice, b.total, b.unitCost])).toEqual([
        [500, null, null, null],
        [1000, null, null, null],
      ]);
      expect(readonly).toMatchObject({
        topTotal: null,
        minMarginPct: null,
        inputs: null,
        results: null,
        priceOverrides: {},
      });
      expect(readonly.breaks.every((b) => b.marginPct === null && b.calcUnitPrice === null)).toBe(
        true,
      );
      const listed = yield* rpc.listQuotes({ customerCode }).pipe(as(withRoles(["readonly"])));
      expect(listed.map((l) => [l.topTotal, l.minMarginPct, l.breaks[0]?.unitPrice])).toEqual([
        [null, null, null],
      ]);
      // No rate tables or books, and the defaults for the costing settings.
      const roSetup = yield* rpc.getQuotingSetup().pipe(as(withRoles(["shopfloor"])));
      expect(roSetup.rates).toEqual({});
      expect(roSetup.books).toEqual([]);
      expect(roSetup.settings.benefits).toEqual(DEFAULT_SETTINGS.benefits);

      // Sales: selling prices, margins and the workings (to build quotes), no costs.
      const sales = yield* rpc.getQuote(q).pipe(as(withRoles(["sales"])));
      expect(sales.breaks.map((b) => [b.quantity, b.unitPrice, b.total, b.unitCost])).toEqual([
        [500, 1.9, 950, null],
        [1000, 2, 2000, null],
      ]);
      expect(sales).toMatchObject({
        topTotal: 2000,
        minMarginPct: 47.37,
        priceOverrides: { "500": 1.9 },
      });
      expect(sales.breaks.map((b) => b.marginPct)).toEqual([47.37, 50]);
      expect(sales.inputs).toEqual(created.inputs);
      expect(sales.results).toEqual({ oneTime: [] });
      const salesSetup = yield* rpc.getQuotingSetup().pipe(as(withRoles(["sales"])));
      expect(salesSetup.rates.zzfake).toEqual({ wage: 21 });

      // Purchasing sees costs (and the rate tables) but not selling prices or the workings.
      const purchasing = yield* rpc.getQuote(q).pipe(as(withRoles(["purchasing"])));
      expect(purchasing.breaks.map((b) => [b.unitPrice, b.unitCost, b.marginPct])).toEqual([
        [null, 1, null],
        [null, 1, null],
      ]);
      expect(purchasing).toMatchObject({ inputs: null, results: null });
      expect(
        (yield* rpc.getQuotingSetup().pipe(as(withRoles(["purchasing"])))).rates.zzfake,
      ).toEqual({ wage: 21 });

      // Estimating sees everything.
      const estimating = yield* rpc.getQuote(q).pipe(as(withRoles(["estimating"])));
      expect(estimating.breaks.map((b) => [b.unitPrice, b.unitCost, b.marginPct])).toEqual([
        [1.9, 1, 47.37],
        [2, 1, 50],
      ]);
      expect((estimating.results as CalcResult).columns).toHaveLength(2);

      // Someone who never saw the manual prices can't wipe them by sending none back.
      const noPrices = new StaffUser({
        ...testUser,
        roles: ["sales"],
        permissions: ["quotes.view", "estimating.view", "estimating.edit"],
      });
      const saved = yield* rpc
        .saveQuote({ ...q, title: "ZZ edited", priceOverrides: {} })
        .pipe(as(noPrices));
      expect(saved).toMatchObject({ title: "ZZ edited", priceOverrides: {} });
      expect((yield* rpc.getQuote(q)).priceOverrides).toEqual({ "500": 1.9, "worked:500": 2 });

      // Raising the order with the spec needs orders.edit.
      const refused = yield* rpc
        .convertQuote({ ...q, order: { breakSeq: 1 } })
        .pipe(as(withRoles(["estimating"])), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "orders.edit" });
      yield* sql`DELETE FROM quoting_rates WHERE rates_key = 'zzfake'`;
    }).pipe(withSettings(APPROVAL_OFF)),
  );

  it.effect("lets only approvers holding quotes.approve decide", () =>
    Effect.gen(function* () {
      const rpc = yield* quoteClient;
      const customerCode = yield* fixtures.customer();
      const quote = yield* rpc.createQuote({ quoteType: "custom", customerCode });
      const q = { quoteNo: quote.quoteNo };
      expect((yield* rpc.getQuote(q).pipe(as(salesApprover))).canApprove).toBe(false);
      expect((yield* rpc.getQuote(q).pipe(as(estimatingApprover))).canApprove).toBe(true);

      // A named approver without the permission is treated as anyone else: no queue, and no
      // editing or withdrawing someone else's quote while it waits for approval.
      yield* rpc.submitQuote({ ...q, note: "ZZ check" });
      const salesQueue = yield* rpc
        .listQuotes({ awaitingMyApproval: true })
        .pipe(as(salesApprover));
      expect(salesQueue.map((w) => w.quoteNo)).not.toContain(quote.quoteNo);
      const estQueue = yield* rpc
        .listQuotes({ awaitingMyApproval: true })
        .pipe(as(estimatingApprover));
      expect(estQueue.map((w) => w.quoteNo)).toContain(quote.quoteNo);
      const edit = yield* rpc
        .saveQuote({ ...q, title: "ZZ edited" })
        .pipe(as(salesApprover), Effect.flip);
      expect(edit._tag).toBe("InvalidState");
      const withdraw = yield* rpc.withdrawQuote(q).pipe(as(salesApprover), Effect.flip);
      expect(withdraw._tag).toBe("InvalidState");
    }).pipe(withSettings(approvalBy([salesApprover.email, estimatingApprover.email]))),
  );
});

// Converting each quote type with the real engines: run here, after the tests above, because
// they change the shared quoting settings and rate tables (see quote-conversion.suite.ts).
quoteConversionSuite();
itemRebuildSuite();
palletChargeSuite();
quoteNumbersSuite();
