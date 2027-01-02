import * as SQL from "@alchemy.run/sql/Postgres";
import { PgClient } from "@effect/sql-pg";
import { expect, type Vitest, layer as withLayer } from "@effect/vitest";
import {
  Authentication,
  CurrentUser,
  type CustomerCode,
  type IsoDate,
  RlOneRpcs,
  type Role,
  type RpcName,
  STAFF_USER_HEADER,
  type StaffUser,
  staffUserWithRoles,
} from "@rl-one/domain";
import * as Config from "effect/Config";
import * as Data from "effect/Data";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { RpcClient, RpcGroup, RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type { Connection, Row } from "effect/sql/SqlConnection";
import * as Tracer from "effect/Tracer";
import { AuthenticationLive, asActor } from "../src/Authentication.ts";
import { HYPERDRIVE_CLIENT } from "../src/databaseClient.ts";
import { FileStorage } from "../src/files/FileStorage.ts";
import { RpcHandlers } from "../src/handlers.ts";
import { PushSender } from "../src/notifications/PushSender.ts";
import { holdNumbers, SharedLive } from "../src/shared/index.ts";
import { ChangeNotices } from "../src/watching/ChangeNotices.ts";

/**
 * Test plumbing. Tests run against DATABASE_URL (CI's database, or locally a new one made for
 * each run: vitest.config.ts) and never clean up: every fixture gets a fresh random `ZZ` code,
 * so files running side by side never collide.
 */
export const SqlLive = PgClient.layerConfig({
  url: Config.Redacted("DATABASE_URL"),
  // As the worker connects.
  prepare: Config.succeed(HYPERDRIVE_CLIENT.prepare),
});

/**
 * The client the worker itself uses. It wraps the one above, and a nested `withTransaction` works
 * another way in it, so what touches a transaction's connection (`fewerTrips`) is tested on both.
 */
export const WorkerSqlLive = Layer.unwrap(
  Effect.map(Config.Redacted("DATABASE_URL"), (url) =>
    SQL.PostgresLayer({ url, ...HYPERDRIVE_CLIENT }),
  ),
);

/**
 * Tells `seen` of each trip `effect` takes to the database, as its statements. Inside a
 * transaction, whose connection it changes in place: a new level would not reach a nested save.
 */
export const watchTrips =
  (sql: SqlClient.SqlClient, seen: (statements: ReadonlyArray<string>) => void) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.gen(function* () {
      const level = Option.getOrThrow(
        yield* Effect.serviceOption(sql.transactionService),
      ) as unknown as [connection: Connection, depth: number];
      const [connection] = level;
      level[0] = Object.assign(Object.create(connection) as Connection, {
        execute: (...of: Parameters<Connection["execute"]>) => {
          seen([of[0]]);
          return connection.execute(...of);
        },
        executeUnprepared: (...of: Parameters<Connection["executeUnprepared"]>) => {
          seen([of[0]]);
          return connection.executeUnprepared(...of);
        },
        executeBatch: (statements: Parameters<NonNullable<Connection["executeBatch"]>>[0]) => {
          seen(statements.map(([text]) => text));
          return connection.executeBatch!(statements);
        },
      });
      return yield* effect.pipe(
        Effect.ensuring(
          Effect.sync(() => {
            level[0] = connection;
          }),
        ),
      );
    });

type Shared = Layer.Success<typeof SharedLive>;

/** The member of staff domain tests run as. */
export const testUser = staffUserWithRoles(
  {
    id: "zz-test-user",
    email: "zz-test@rlpackaging.ca",
    name: "ZZ Test",
  },
  ["admin"],
);

/**
 * Signs every call in as `testUser` (an admin), so domain tests need no headers. A call
 * made `as(user)` runs as that user instead, through the real `AuthenticationLive`, so
 * their permissions are enforced and handlers see them as `CurrentUser`.
 */
export const TestAuthentication = Layer.effect(
  Authentication,
  Effect.gen(function* () {
    const live = yield* Authentication.pipe(Effect.provide(AuthenticationLive));
    const sql = yield* SqlClient.SqlClient;
    const changes = yield* ChangeNotices;
    return Authentication.of((effect, options) =>
      options.headers[STAFF_USER_HEADER] === undefined
        ? Effect.provideService(effect, CurrentUser, testUser).pipe(
            asActor(sql, changes, testUser, options.rpc._tag as RpcName),
          )
        : live(effect, options),
    );
  }),
).pipe(Layer.provide(ChangeNotices.layer));

/**
 * Runs calls as a made-up member of staff holding `roles` (or as `user`), with their
 * permissions enforced. `created_by` needs an `auth_user` row, so use it for reads and for
 * writes expected to be refused; `testUser` has the row.
 *
 * ```ts
 * const order = yield* client.getSalesOrder({ orderNo }).pipe(asRoles(["shopfloor"]));
 * ```
 */
export const as = (user: StaffUser) =>
  RpcClient.withHeaders({ [STAFF_USER_HEADER]: JSON.stringify(user) });

export const asRoles = (roles: ReadonlyArray<Role>) =>
  as(staffUserWithRoles({ id: testUser.id, email: testUser.email, name: testUser.name }, roles));

/** A new member of staff with `roles` and a sign-in row, to run calls `as` and to be told things. */
export const staffNamed = (name: string, roles: ReadonlyArray<Role>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const email = `${id}@rlpackaging.ca`;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified) VALUES (${id}, ${name}, ${email}, true)
    `;
    for (const role of roles) {
      yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    }
    return staffUserWithRoles({ id, email, name }, roles);
  }).pipe(Effect.orDie);

/**
 * `testUser`'s Better Auth row, so `created_by` (a foreign key to `auth_user`) holds for
 * what tests create. A real member of staff has one from signing in.
 */
const TestUserRow = Layer.effectDiscard(
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${testUser.id}, ${testUser.name}, ${testUser.email}, true)
      ON CONFLICT DO NOTHING
    `;
  }),
);

/**
 * Someone who enters orders, to be an order's `created_by` where a test's delivery goes wrong.
 * With nobody to tell of it, everyone in Sales is told, those of tests running beside it too.
 */
export const orderEntry = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const id = "zz-order-entry";
  yield* sql`
    INSERT INTO auth_user (id, name, email, email_verified)
    VALUES (${id}, 'ZZ Order entry', 'zz-order-entry@rlpackaging.ca', true)
    ON CONFLICT DO NOTHING
  `;
  yield* sql`
    INSERT INTO staff_roles (user_id, role) VALUES (${id}, 'readonly') ON CONFLICT DO NOTHING
  `;
  return id;
}).pipe(Effect.orDie);

/** Calls made as `testUser`, the way the website's `/rpc` proxy sends them. */
export const signedIn = RpcClient.withHeaders({
  [STAFF_USER_HEADER]: JSON.stringify(testUser),
});

/**
 * Handlers under test, signed in as `testUser`, with the shared services (Sequences,
 * References, StockLedger), `CurrentUser`, file storage and push (in memory) and the SqlClient provided and also exposed to
 * the test body, for `layer(testLayer(...))`.
 */
export const testLayer = <A, E>(
  handlers: Layer.Layer<A, E, SqlClient.SqlClient | Shared>,
  sql: typeof SqlLive | typeof WorkerSqlLive = SqlLive,
) =>
  Layer.mergeAll(
    handlers,
    TestAuthentication,
    Layer.succeed(CurrentUser, testUser),
    TestUserRow,
    FileStorage.memory,
    PushSender.memory,
  ).pipe(Layer.provideMerge(SharedLive), Layer.provideMerge(sql));

class RollBack extends Data.TaggedError("RollBack")<{ readonly value: unknown }> {}

/**
 * Runs `effect` in a transaction that is always rolled back. For a test that changes a
 * company-wide setting other test files read in parallel (they share one database): no
 * other connection ever sees the change, and it is undone even when an assertion fails.
 * Make RPC clients inside it, so their handlers run in the transaction too.
 */
export const rolledBack = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* effect.pipe(
      Effect.flatMap((value) => Effect.fail(new RollBack({ value }))),
      sql.withTransaction,
      Effect.catchIf(
        (error): error is RollBack => error instanceof RollBack,
        (rollBack) => Effect.succeed(rollBack.value as A),
      ),
    );
  });

/**
 * `rolledBack` with no accounting calendar, whatever the database holds: only the test sees it gone.
 * Takes the lock that changing the calendar takes before anything else: one such test takes its
 * numbers first and another its calendar, and side by side they deadlocked.
 */
export const withoutCalendar = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`SELECT pg_advisory_xact_lock(hashtext('accounting_calendar'))`;
    yield* sql`DELETE FROM accounting_current_period`;
    yield* sql`UPDATE invoices SET period_year_no = NULL, period_no = NULL WHERE period_no IS NOT NULL`;
    yield* sql`DELETE FROM accounting_period_closes`;
    yield* sql`DELETE FROM accounting_period_reopens`;
    yield* sql`DELETE FROM accounting_years`;
    return yield* effect;
  }).pipe(rolledBack);

/**
 * First in a `rolledBack` test that locks a row other files want (the transport settings) and also
 * makes orders, purchase orders, BOLs or trips. The whole test is one transaction, so it keeps
 * every number it takes to its end; two such tests taking theirs in different orders deadlock.
 */
export const takeNumbers = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* holdNumbers(sql, "sales_order", "purchase", "trip", "bol", "invoice");
});

/**
 * `rolledBack`, seeing the database as it stood at the start and its own changes only. For
 * comparing a count over every record before and after a change: other test files add and change
 * theirs meanwhile. No other file takes a number (`next_number`) until it ends, as one that did
 * would leave this unable to, so keep it short. A customer that gets a quote or an item here needs a
 * name no other test uses: its letters come from the name, and letters another file took meanwhile
 * don't show.
 */
export const inSnapshot = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
    // Before the first read, which fixes what is seen; the lock itself does not.
    yield* sql`LOCK TABLE number_sequences IN EXCLUSIVE MODE`;
    return yield* effect;
  }).pipe(rolledBack);

/** Runs `effect` and counts the SQL statements it sent, from the span each one makes. */
export const countStatements = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.suspend(() => {
    const spans: Array<Tracer.Span> = [];
    const tracer = Tracer.make({
      span: (options) => {
        const span = new Tracer.NativeSpan(options);
        spans.push(span);
        return span;
      },
    });
    return effect.pipe(
      Effect.withTracer(tracer),
      Effect.map((value) => ({
        value,
        statements: spans.filter((s) => s.attributes.has("db.query.text")).length,
      })),
    );
  });

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
/** A fresh test code: "ZZ" + `prefix` + random characters, 10 chars total. */
export const zz = (prefix = "") => {
  let code = `ZZ${prefix}`.toUpperCase();
  while (code.length < 10) code += alphabet[Math.floor(Math.random() * alphabet.length)];
  return code.slice(0, 10);
};

/**
 * A board grade no quote asks for, for a price book a test commits. A quote with no supplier
 * chosen takes the cheapest active book that lists its grade, so a committed book for a real
 * grade reprices the quotes of every test file running beside it.
 */
export const ZZ_GRADE = "ECT9996";

/**
 * An edge crush test no board grade on this database has, for a board nobody lists. Any free one:
 * two files asking at once would both be given the first.
 */
export const freeEct = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const rows = yield* sql<{ grade: string }>`SELECT upper(grade) AS grade FROM materials`;
  const taken = new Set(rows.map((r) => r.grade.replace(/\s/g, "")));
  const free = Array.from({ length: 100 }, (_, i) => 100 + i).filter(
    (ect) => ![...taken].some((g) => g.includes(`ECT${ect}`) || g.includes(`${ect}ECT`)),
  );
  if (free.length === 0) return yield* Effect.die("every ECT is taken");
  return free[Math.floor(Math.random() * free.length)]!;
}).pipe(Effect.orDie);

/** A plain date, as the contract types it. */
export const day = (date: string) => date as IsoDate;

/** The ids a statement returned, and the first of them. */
export const decodeIds = Schema.decodeUnknownEffect(
  Schema.Array(Schema.Struct({ id: Schema.Int })),
);
export const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** Records `customerCode`'s BOLs as delivered at noon on their ship dates, those nobody did yet. */
export const deliveredAsShipped = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO stop_deliveries (despatch_no, outcome, receiver_name, captured_at,
                                   idempotency_key)
      SELECT despatch_no, 'delivered', 'ZZ Receiver',
             (despatch_date + time '12:00') AT TIME ZONE 'America/Vancouver',
             'zz-as-shipped-' || despatch_no
      FROM despatch_notes WHERE customer_code = ${customerCode} AND status = 'confirmed'
      ON CONFLICT (despatch_no) DO NOTHING
    `;
  }).pipe(Effect.orDie);

const referenceCode = (kind: string, code: string, attributes: object = {}) =>
  // Pallet types with the same description are one size: an import's test running meanwhile
  // retires all but one of them (`merge_pallet_type_duplicates`). So each has its own.
  sql`
    INSERT INTO reference_codes (kind, code, description, attributes)
    VALUES (${kind}, ${code}, ${kind === "pallet_type" ? `Test pallet ${code}` : `Test ${kind}`},
            ${JSON.stringify(attributes)}::jsonb)
    ON CONFLICT (kind, code) DO NOTHING
  `.pipe(Effect.as(code));

/**
 * A machine with costing figures; returns its code. Machine codes are at most 6
 * characters, so a random one ("ZZ" + 4) can clash with an earlier test's: without a
 * given code, it draws again until the insert lands.
 */
const machine = (code?: string) =>
  Effect.gen(function* () {
    for (;;) {
      const candidate = code ?? zz("").slice(0, 6);
      const rows = yield* sql`
        INSERT INTO machines (code, description, operators, run_speed, setup_minutes, labour_rate)
        VALUES (${candidate}, 'Test machine', 2, 1000, 30, 80)
        ON CONFLICT (code) DO NOTHING
        RETURNING code
      `;
      if (rows.length > 0) return candidate;
      if (code !== undefined) return yield* Effect.die(`Machine ${code} already exists`);
    }
  });

/**
 * SQL-level fixtures, so a domain's tests do not depend on another domain's RPCs. Each
 * returns the natural key or id it created. What is made of several of them, such as a job or an
 * order with its stock, is in `records.ts`.
 */
export const fixtures = {
  referenceCode,
  machine,

  /** A machine of its own with these columns set: its operation code, standards, place in the plan. */
  machineWith: (columns: Columns) =>
    Effect.tap(machine(), (code) => update("machines", { code }, columns)),

  /** A customer, charged `taxPct` when given, with any other columns of theirs. */
  customer: (
    code = zz("C"),
    { taxPct, ...columns }: Columns & { taxPct?: number | undefined } = {},
  ) =>
    Effect.gen(function* () {
      const taxCode =
        taxPct === undefined
          ? null
          : yield* referenceCode("tax_code", zz("TX"), { ratePct: taxPct });
      yield* insert("customers", { code, name: "Test Customer", taxCode, ...columns });
      return code as CustomerCode;
    }),

  supplier: (code = zz("S")) =>
    insert("suppliers", { code, name: "Test Supplier" }).pipe(Effect.as(code)),

  /**
   * A spec (version 1) for a customer with quantity breaks 500 and 1000 priced 2.00 and
   * 1.50 each, and a route at seq 20, 30, ... of the `machines` named, or of so many new ones.
   * Status defaults to approved. A bought-in spec is bought in to receive to stock unless
   * `boughtInType` says otherwise. `version` sets any other columns of the version.
   */
  spec: (
    customerCode: string,
    options: {
      machines?: number | ReadonlyArray<string>;
      status?: string;
      boughtIn?: boolean;
      boughtInType?: "receive_to_stock" | "supplier_despatch";
      version?: Columns;
    } = {},
  ) =>
    Effect.gen(function* () {
      const [spec] = yield* sql<{ id: number; specNo: string }>`
        INSERT INTO specs (item_no, customer_code)
        VALUES ('ZZS' || (1000 + nextval(pg_get_serial_sequence('specs', 'id'))), ${customerCode})
        RETURNING id, item_no AS "specNo"
      `;
      const specVersionId = yield* insert("spec_versions", {
        specId: spec!.id,
        versionNo: 1,
        status: options.status ?? "approved",
        description: "Test RSC",
        length16ths: 192,
        width16ths: 160,
        depth16ths: 128,
        blankWidth16ths: 293,
        blankLength16ths: 736,
        boughtIn: options.boughtIn ?? false,
        boughtInType: options.boughtIn ? (options.boughtInType ?? "receive_to_stock") : null,
        ...options.version,
      });
      yield* sql`
        INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000, markup_pct, price_each)
        VALUES (${specVersionId}, 1, 500, 1300, 53.85, 2.00), (${specVersionId}, 2, 1000, 1000, 50, 1.50)
      `;
      const { machines: wanted = [] } = options;
      const machines =
        typeof wanted === "number" ? yield* Effect.replicateEffect(machine(), wanted) : wanted;
      for (const [i, machineCode] of machines.entries()) {
        const standard = { setupMinutes: 30, runSpeed: 1000, operators: 2 };
        yield* insert("spec_route_ops", {
          specVersionId,
          seq: 20 + 10 * i,
          machineCode,
          ...standard,
        });
      }
      const [m1, m2] = machines as [string, string];
      return { specId: spec!.id, specVersionId, specNo: spec!.specNo, machines, m1, m2 };
    }),

  /** A finished part for a spec version ("ZZS1001", or "ZZS1001.1" for version 2). */
  finishedPart: (specVersionId: number, customerCode: string) =>
    firstId(sql`
      INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
      SELECT item_number(s.item_no, v.version_no), 'finished', v.description, v.id, ${customerCode}
      FROM spec_versions v JOIN specs s ON s.id = v.spec_id WHERE v.id = ${specVersionId}
      RETURNING id
    `),

  /** The supplier supplies the board grade (`supplier_materials`), so board POs may order it. */
  supplies: (supplierCode: string, materialId: number) =>
    firstId(sql`
      INSERT INTO supplier_materials (material_id, supplier_code)
      VALUES (${materialId}, ${supplierCode})
      ON CONFLICT (material_id, supplier_code) DO UPDATE SET active = true
      RETURNING id
    `),

  /** A board material and a stock-board part of it (48" x 80" by default, $3.22 a sheet). */
  boardPart: (grade = zz("G"), deckle16ths = 768, chop16ths = 1280, sheetCost = 3.22) =>
    Effect.gen(function* () {
      const materialId = yield* insert("materials", { grade, description: "Test board" });
      const size = [deckle16ths, chop16ths].map((side) => String(side).padStart(4, "0")).join("x");
      const partId = yield* insert("parts", {
        partNo: `${grade}-${size}`,
        kind: "board",
        description: "Test sheet",
        materialId,
        deckle16ths,
        chop16ths,
        isStockBoard: true,
        sheetCost,
      });
      return { materialId, partId };
    }),
};

/** The database, for what a test sets up or looks at. A statement that fails fails the test. */
export const sql = <A extends object = Row>(
  text: TemplateStringsArray,
  ...values: ReadonlyArray<unknown>
): Effect.Effect<ReadonlyArray<A>, never, SqlClient.SqlClient> =>
  Effect.flatMap(SqlClient.SqlClient, (client) => client<A>(text, ...values)).pipe(Effect.orDie);

/** Columns by the names the contract gives them: `dueOn` is the column `due_on`. */
export type Columns = { readonly [column: string]: unknown };
const inDatabase = (columns: Columns) =>
  Object.fromEntries(
    Object.entries(columns)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => [
        name.replace(/[A-Z]|(?<![0-9])[0-9](?=[0-9]*ths)/g, (c) => `_${c.toLowerCase()}`),
        value,
      ]),
  );

/** Adds a row straight to the database, for a state or a speed no RPC gives, and gives its id. */
export const insert = (table: string, row: Columns) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (client) => sql<{ id: number }>`
      INSERT INTO ${client(table)} ${client.insert(inDatabase(row))} RETURNING *
    `,
  ).pipe(Effect.map(([added]) => added!.id));

/** Sets columns of the row, or rows, with this key: `update("parts", { id }, { sheetCost: 2 })`. */
export const update = (table: string, key: Columns, columns: Columns) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (client) => sql`
      UPDATE ${client(table)} SET ${client.update(inDatabase(columns))}
      WHERE ${client.and(Object.entries(inDatabase(key)).map(([name, is]) => client`${client(name)} = ${is}`))}
    `,
  );

type Call = (payload: unknown, options: unknown) => Effect.Effect<unknown, unknown, unknown>;

/**
 * Every RPC. Each call goes through a client made for it, so its handler runs in the transaction of
 * whoever calls. One the test's layer has no handler for dies with "Service not found".
 */
export const rpc = new Proxy({} as Record<string, Call>, {
  get: (made, tag: string) =>
    (made[tag] ??= (payload, options) =>
      Effect.flatMap(RpcTest.makeClient(RpcGroup.make(RlOneRpcs.requests.get(tag)!)), (client) =>
        (client as unknown as Record<string, Call>)[tag]!(payload, options),
      )),
}) as unknown as RpcClient.FromGroup<typeof RlOneRpcs>;

/**
 * Expects to be refused with the error `tag`, which says `saying` or has these fields, and gives it.
 *
 * ```ts
 * yield* rpc.cancelSalesOrder({ orderNo }).pipe(refusedAs("InvalidState", "already shipped"));
 * ```
 */
export const refusedAs =
  <const Tag extends string>(tag: Tag, saying: string | object = {}) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.map(Effect.flip(effect), (refusal) => {
      expect(refusal).toMatchObject({
        _tag: tag,
        ...(typeof saying === "string" ? { message: expect.stringContaining(saying) } : saying),
      });
      return refusal as Extract<E, { readonly _tag: Tag }>;
    });

type Test = Effect.Effect<unknown, unknown, unknown>;

/** Declares a test by its generator: `it("does this", function* () { … })`. */
type Declare<R> = <Needs extends Effect.Effect<unknown, unknown, R | Scope.Scope>, A>(
  name: string,
  body: () => Generator<Needs, A, never>,
  timeout?: number,
) => void;

/**
 * `layer` of @effect/vitest, with an `it` whose tests are the generator itself. `it.rolledBack` runs
 * one in a transaction that is undone, `it.within(f)` inside anything else, such as other settings.
 * One that needs no effect is a plain function, as in any test.
 */
export const layer =
  <R, E>(live: Layer.Layer<R, E>, options?: { readonly timeout?: Duration.Input }) =>
  (
    name: string,
    define: (
      it: Declare<R> &
        ((name: string, body: () => void) => void) &
        Pick<Vitest.MethodsNonLive<R>, "each" | "effect" | "prop"> & {
          readonly rolledBack: Declare<R>;
          readonly within: (
            around: <A, E>(
              test: Effect.Effect<A, E, R | Scope.Scope>,
            ) => Effect.Effect<unknown, unknown, R | Scope.Scope>,
          ) => Declare<R>;
        },
    ) => void,
  ) =>
    withLayer(live, options)(name, (it) => {
      const within =
        (around: (test: Test) => Test): Declare<never> =>
        (test, body, timeout) =>
          it.effect(test, () => around(Effect.gen(body)) as Effect.Effect<unknown>, timeout);
      const inEffect = within((test) => test);
      const declare = (
        test: string,
        body: () => Generator<never, void, never>,
        timeout?: number,
      ) =>
        body.constructor.name === "GeneratorFunction"
          ? inEffect(test, body, timeout)
          : it(test, body as () => void, timeout);
      const more = {
        effect: it.effect,
        each: it.each.bind(it),
        prop: it.prop,
        rolledBack: within(rolledBack),
        within,
      };
      define(Object.assign(declare, more) as never);
    });

/** A file's tests, with the handlers of every RPC, signed in as `testUser`. */
export const suite = layer(testLayer(RpcHandlers), { timeout: "60 seconds" });
