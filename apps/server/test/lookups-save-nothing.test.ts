import { expect, layer, vi } from "@effect/vitest";
import {
  type CustomerCode,
  type IsoDate,
  READS_ON_WRITE_PERMISSION,
  RlOneRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import * as Tracer from "effect/Tracer";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, signedIn, testLayer, testUser, zz } from "./support.ts";

/**
 * The lookups in `READS_ON_WRITE_PERMISSION` run without the transaction a save gets
 * (`asActor`, docs/change-history.md). A save listed there by mistake would lose its
 * transaction, its name in the record of changes and its notices to watchers with no error, so
 * each one is called here through the real middleware and shown to save nothing. A lookup added
 * to the list fails to compile here until it has a call below.
 */

// Each test makes a whole order, and calls every lookup: room for a busy machine.
vi.setConfig({ testTimeout: 60_000 });

type Lookup = (typeof READS_ON_WRITE_PERMISSION)[number];

const makeClient = RpcTest.makeClient(RlOneRpcs);
type Client = Effect.Success<typeof makeClient>;

const day = (s: string) => s as IsoDate;

/** An order line on version 1 of an item, with its job, and everything else the lookups read. */
const setUp = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* makeClient;
  const id = (rows: ReadonlyArray<unknown>) => (rows[0] as { id: number }).id;

  const supplier = yield* fixtures.supplier();
  const materialId = id(
    yield* sql`
    INSERT INTO materials (grade, description) VALUES (${`${zz("G")} ECT 32 C`}, 'Test board')
    RETURNING id`,
  );
  const supplierMaterialId = yield* fixtures.supplies(supplier, materialId);
  yield* sql`
    INSERT INTO supplier_material_price_bands
      (supplier_material_id, band_no, from_ft2, to_ft2, price_per_msf)
    VALUES (${supplierMaterialId}, 1, 0, 99999, 100)`;

  // An alert nobody was told of: sending one would reach the staff of every test beside this.
  yield* sql`
    INSERT INTO staff_alerts (message, from_system, sent_by)
    VALUES ('ZZ alert', true, ${testUser.id})`;

  // Something given to accounting, older than any other test's: they read the newest first.
  yield* sql`
    INSERT INTO accounting_exports (kind, reason, made_by, made_at)
    VALUES ('invoices', 'file', ${testUser.id}, '2000-01-01')`;

  const customerCode = (yield* fixtures.customer()) as CustomerCode;
  const invoiceId = id(
    yield* sql`
    INSERT INTO invoices (invoice_no, type, customer_code, invoice_date, status, currency_code)
    VALUES (next_number('manual_invoice'), 'manual_invoice', ${customerCode}, '2033-03-04',
            'issued', 'CAD')
    RETURNING id`,
  );
  yield* sql`
    INSERT INTO invoice_lines (invoice_id, line_no, description, quantity, price, goods_value)
    VALUES (${invoiceId}, 1, 'ZZ boxes', 10, 2, 20)`;
  const otherCustomerCode = (yield* fixtures.customer()) as CustomerCode;
  yield* sql`UPDATE customers SET apply_delivery_charge = true WHERE code = ${customerCode}`;
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  yield* sql`
    UPDATE spec_versions
    SET supplier_material_id = ${supplierMaterialId}, number_out_deckle = 2, trim_deckle_16ths = 16
    WHERE id = ${spec.specVersionId}`;
  const { line } = yield* client.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    dueOn: day("2033-03-04"),
  });
  const woNo = line.worksOrderNo!;
  const decision = yield* client.sendForBoardDecision({ woNo });

  // Version 2, for the item change: approved, so the change would make it live, and with another
  // step, so the job's steps would be replaced.
  const secondVersionId = id(
    yield* sql`
    INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths,
                               width_16ths, depth_16ths, blank_width_16ths, blank_length_16ths)
    VALUES (${spec.specId}, 2, 'approved', 'Test RSC corrected', 200, 160, 128, 293, 752)
    RETURNING id`,
  );
  yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${spec.specId}`;
  yield* sql`
    INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000, markup_pct,
                                 price_each)
    VALUES (${secondVersionId}, 1, 500, 1400, 50, 2.10), (${secondVersionId}, 2, 1000, 1100, 45, 1.60)`;
  yield* sql`
    INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed,
                                operators)
    VALUES (${secondVersionId}, 20, ${machine}, 30, 1000, 2),
           (${secondVersionId}, 30, ${machine}, 30, 1000, 2)`;
  // A printed job sheet the change would void, and stock held for the job.
  yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
  yield* (yield* StockLedger).receive({
    type: "adjustment",
    partId: line.partId,
    quantity: 50,
    unitCost: 1.3,
    reference: "ZZ held for the job",
    worksOrderNo: woNo,
  });

  const quote = yield* client.createQuote({
    quoteType: "custom",
    customerCode,
    inputs: { columns: { mode: "qty", values: [1000] }, unitCost: 1, gpPct: 50 },
  });
  const rebuild = yield* client.startItemRebuild({
    specNo: spec.specNo,
    versionNo: 1,
    quoteType: "slotted",
  });
  yield* sql`
    INSERT INTO staff_access_audit (actor_id, user_id, action)
    VALUES (${testUser.id}, ${testUser.id}, 'enable')`;
  yield* sql`
    INSERT INTO expected_staff_roles (email, role, granted_by)
    VALUES (${`zz-${zz("E").toLowerCase()}@rlpackaging.ca`}, 'readonly', ${testUser.id})`;
  return {
    customerCode,
    otherCustomerCode,
    ...spec,
    line,
    woNo,
    decisionId: decision.id,
    quoteNo: quote.quoteNo,
    rebuildQuoteNo: rebuild.quoteNo,
    supplierMaterialId,
  };
}).pipe(Effect.orDie);
type SetUp = Effect.Success<typeof setUp>;

/** One call of each lookup, giving something it found: never empty, so each did its reading. */
const calls: {
  readonly [Name in Lookup]: (client: Client, s: SetUp) => Effect.Effect<unknown, unknown>;
} = {
  getBoardDecisionOptions: (client, s) =>
    client.getBoardDecisionOptions({ id: s.decisionId }).pipe(Effect.map((r) => r.proposal)),
  getStaffPreferences: (client) => client.getStaffPreferences({ userId: testUser.id }),
  getShippingCustomer: (client, s) =>
    client.getShippingCustomer({ customerCode: s.customerCode }).pipe(Effect.map((c) => c.name)),
  invoiceableOrders: (client, s) =>
    client
      .invoiceableOrders({ customerCode: s.customerCode })
      .pipe(Effect.map((orders) => orders.length)),
  listAccessAudit: (client) =>
    client.listAccessAudit({ userId: testUser.id }).pipe(Effect.map((rows) => rows.length)),
  listAccountingExports: (client) =>
    client.listAccountingExports({}).pipe(Effect.map((exports) => exports.length)),
  listExpectedStaff: (client) =>
    client.listExpectedStaff().pipe(Effect.map((people) => people.length)),
  listOrderItems: (client, s) =>
    client.listOrderItems({ customerCode: s.customerCode }).pipe(Effect.map((r) => r.length)),
  listStaffAlerts: (client) => client.listStaffAlerts().pipe(Effect.map((alerts) => alerts.length)),
  listStaffMembers: (client) =>
    client.listStaffMembers().pipe(Effect.map((members) => members.length)),
  manualInvoiceLineDefaults: (client, s) =>
    client
      .manualInvoiceLineDefaults({
        customerCode: s.customerCode,
        partId: s.line.partId,
        quantity: 1000,
        salesOrderNo: s.line.orderNo,
      })
      .pipe(Effect.map((r) => r.price)),
  previewCustomerMerge: (client, s) =>
    client
      .previewCustomerMerge({ code: s.customerCode, intoCode: s.otherCustomerCode })
      .pipe(Effect.map((preview) => preview.moves.length)),
  // 40 of the 50 held for the job: goods with a price, so an invoice was made and undone.
  previewDespatchInvoice: (client, s) =>
    client
      .previewDespatchInvoice({
        customerCode: s.customerCode,
        lines: [{ salesOrderLineId: s.line.id, quantity: 40 }],
      })
      .pipe(Effect.map((r) => (r.goodsTotal ?? 0) > 0)),
  previewItemRebuild: (client, s) =>
    client
      .previewItemRebuild({
        quoteNo: s.rebuildQuoteNo,
        prices: "item",
        approve: true,
        moveStock: false,
        supplierMaterialId: s.supplierMaterialId,
      })
      .pipe(Effect.map((p) => p.refusal === null && p.rows.length > 0)),
  previewOrderLine: (client, s) =>
    client
      .previewOrderLine({
        specNo: s.specNo,
        versionNo: 1,
        customerCode: s.customerCode,
        quantity: 1000,
      })
      .pipe(Effect.map((r) => r.price)),
  previewOrderLineAmendment: (client, s) =>
    client
      .previewOrderLineAmendment({ lineId: s.line.id, quantity: 1500, dueOn: day("2033-03-11") })
      .pipe(Effect.map((r) => r.jobQuantityCanFollow)),
  previewOrderLineItemChange: (client, s) =>
    client
      .previewOrderLineItemChange({ lineId: s.line.id, specNo: s.specNo, versionNo: 2 })
      .pipe(Effect.map((r) => r.refusal === null && r.jobFollows && r.priceDiffers)),
  previewQuoteConversion: (client, s) => client.previewQuoteConversion({ quoteNo: s.quoteNo }),
  previewQuoteTypeChange: (client, s) =>
    client
      .previewQuoteTypeChange({ quoteNos: [s.quoteNo], to: "tray" })
      .pipe(Effect.map((r) => r[0]?.breaks.length)),
  previewSpecArchive: (client, s) =>
    client
      .previewSpecArchive({ customerCode: s.customerCode, notOrderedSince: day("2099-01-01") })
      .pipe(Effect.map((r) => r.candidates.length + r.held)),
  previewSpecDeletion: (client, s) =>
    client.previewSpecDeletion({ specNos: [s.specNo] }).pipe(Effect.map((r) => r[0]?.versions)),
  proposeDespatchFreight: (client, s) =>
    client
      .proposeDespatchFreight({
        customerCode: s.customerCode,
        lines: [{ salesOrderLineId: s.line.id, quantity: 1000, palletCount: 2 }],
      })
      .pipe(Effect.map((r) => r.method)),
  referenceCodeUses: (client) =>
    client.referenceCodeUses({ kind: "currency", code: "CAD" }).pipe(Effect.map((r) => r.length)),
  salesByRep: (client) =>
    client
      .salesByRep({ from: day("2033-03-04"), to: day("2033-03-04") })
      .pipe(Effect.map((r) => r.invoices.length)),
  suggestItemPrefix: (client, s) => client.suggestItemPrefix({ code: s.customerCode }),
};

/**
 * The ones that Postgres would refuse in a read-only transaction though they save nothing: one
 * locks rows, the others write and roll back. They are compared row by row instead.
 */
const NOT_PLAIN_READS: ReadonlyArray<Lookup> = [
  "previewDespatchInvoice",
  "previewItemRebuild",
  "previewOrderLineAmendment",
  "previewOrderLineItemChange",
];

/**
 * The statements a call sent: each query's text, and the `BEGIN`, `COMMIT` or `ROLLBACK` of its
 * transactions. The savepoints of nested ones are left out: they save nothing on their own.
 */
const recordingStatements = () => {
  const spans: Array<Tracer.NativeSpan> = [];
  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);
      return span;
    },
  });
  const controls = () =>
    spans.flatMap((s) => {
      const operation = s.attributes.get("db.operation.name");
      return typeof operation === "string" &&
        !s.attributes.has("db.query.text") &&
        !operation.includes("SAVEPOINT")
        ? [operation]
        : [];
    });
  const queries = () =>
    spans.flatMap((s) => {
      const text = s.attributes.get("db.query.text");
      return typeof text === "string" ? [text.trim()] : [];
    });
  return { tracer, controls, queries };
};

/** Every row the order line's change would touch, with the transaction that last saved each. */
const savedRows = (s: SetUp) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const tables: Record<string, string> = {
      sales_orders: `t.order_no = ${s.line.orderNo}`,
      sales_order_lines: `t.order_no = ${s.line.orderNo}`,
      sales_order_line_amendments: `t.sales_order_line_id = ${s.line.id}`,
      order_line_price_changes: `t.sales_order_line_id = ${s.line.id}`,
      works_orders: `t.wo_no = ${s.woNo}`,
      job_operations: `t.wo_no = ${s.woNo}`,
      job_leftovers: `t.wo_no = ${s.woNo}`,
      quotes: `t.quote_no = ${s.rebuildQuoteNo}`,
      specs: `t.id = ${s.specId}`,
      spec_versions: `t.spec_id = ${s.specId}`,
      parts: `t.spec_version_id IN (SELECT id FROM spec_versions WHERE spec_id = ${s.specId})`,
      pallets: `t.part_id = ${s.line.partId}`,
      stock_movements: `t.part_id = ${s.line.partId}`,
      change_history: `(t.root_table, t.root_id) IN (
        ('sales_orders', '${s.line.orderNo}'), ('works_orders', '${s.woNo}'),
        ('specs', '${s.specId}'))
        OR (t.root_table = 'pallets' AND t.root_id IN (
              SELECT id::text FROM pallets WHERE part_id = ${s.line.partId}))
        OR (t.root_table = 'parts' AND t.root_id IN (
              SELECT p.id::text FROM parts p JOIN spec_versions v ON v.id = p.spec_version_id
              WHERE v.spec_id = ${s.specId}))`,
    };
    const saved: Record<string, ReadonlyArray<string>> = {};
    for (const [table, where] of Object.entries(tables)) {
      const rows = yield* sql<{ row: string }>`
        SELECT t.xmin::text || ' ' || to_jsonb(t)::text AS row
        FROM ${sql.literal(table)} t WHERE ${sql.literal(where)} ORDER BY 1`;
      saved[table] = rows.map((r) => r.row);
    }
    return saved;
  }).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 60_000 })("lookups only those who may save", (it) => {
  it.effect("read and write nothing, in a transaction where Postgres refuses to", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const s = yield* setUp;
      for (const name of READS_ON_WRITE_PERMISSION) {
        if (NOT_PLAIN_READS.includes(name)) continue;
        const found = yield* Effect.gen(function* () {
          // A freight method, so freight is worked out rather than skipped. Undone below.
          yield* sql`UPDATE freight_settings SET method = 'default_cost', single_wall_cost = 20`;
          yield* sql`SET TRANSACTION READ ONLY`;
          const client = yield* makeClient;
          const found = yield* calls[name](client, s).pipe(signedIn);
          return yield* Effect.fail({ found });
        }).pipe(
          sql.withTransaction,
          Effect.catchIf(
            (error): error is { found: unknown } => "found" in (error as object),
            ({ found }) => Effect.succeed(found),
          ),
        );
        expect(found, name).toBeTruthy();
      }
    }),
  );

  it.effect("send no transaction, but for the trial changes that roll themselves back", () =>
    Effect.gen(function* () {
      const s = yield* setUp;
      const sent: Record<string, ReadonlyArray<string>> = {};
      for (const name of READS_ON_WRITE_PERMISSION) {
        const { tracer, controls, queries } = recordingStatements();
        yield* makeClient.pipe(
          Effect.flatMap((client) => calls[name](client, s)),
          signedIn,
          Effect.provideService(Tracer.Tracer, tracer),
        );
        expect(queries().length, name).toBeGreaterThan(0);
        sent[name] = controls();
      }
      expect(sent).toEqual({
        ...Object.fromEntries(READS_ON_WRITE_PERMISSION.map((name) => [name, []])),
        previewDespatchInvoice: ["BEGIN", "ROLLBACK"],
        previewItemRebuild: ["BEGIN", "ROLLBACK"],
        previewOrderLineItemChange: ["BEGIN", "ROLLBACK"],
      });
    }),
  );

  for (const name of NOT_PLAIN_READS) {
    it.effect(`${name} leaves the line, job, versions, stock and history as they were`, () =>
      Effect.gen(function* () {
        const s = yield* setUp;
        const client = yield* makeClient;
        const before = yield* savedRows(s);
        for (const table of ["sales_order_lines", "works_orders", "pallets", "change_history"]) {
          expect(before[table], table).not.toEqual([]);
        }
        expect(yield* calls[name](client, s).pipe(signedIn)).toBe(true);
        expect(yield* savedRows(s)).toEqual(before);
      }),
    );
  }
});
