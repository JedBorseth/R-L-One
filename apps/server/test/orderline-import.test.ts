/**
 * The OrderlineBOX import, end to end: a made-up snapshot (ZZ codes) in the extractor's
 * format is loaded, read back through the RPC handlers, loaded again (nothing changes),
 * and its numbers move the number series on.
 *
 * Tests share the database and never clean up, so document numbers are taken near each
 * series' next number: a little past it for open-ended series (the import must move the
 * series past them), and reserved with next_number() for the capped ranges, so repeated
 * runs never use a range up.
 */
import * as NodeFs from "node:fs";
import * as NodeOs from "node:os";
import * as NodePath from "node:path";
import { NodeServices } from "@effect/platform-node";
import { expect, it, layer } from "@effect/vitest";
import {
  CustomerRpcs,
  DespatchRpcs,
  InvoiceRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  SalesOrderRpcs,
  SpecRpcs,
  StockRpcs,
  SupplierRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { type ImportOptions, OrderlineImport } from "../src/orderline-import/Importer.ts";
import { SPEC_SIZE_WARNING } from "../src/orderline-import/Run.ts";
import { markupOf } from "../src/orderline-import/specs.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { SupplierHandlers } from "../src/suppliers/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

// ---- a made-up snapshot ----------------------------------------------------------------
const Next = Schema.Array(Schema.Struct({ next_value: Schema.Int }));
const nextValue = (name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT next_value FROM number_sequences WHERE name = ${name}`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Next)),
      Effect.orDie,
    );
    return rows[0]!.next_value;
  });
const reserve = (name: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql`SELECT next_number(${name}) AS next_value`.pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(Next)),
      Effect.orDie,
    );
    return rows[0]!.next_value;
  });
const ahead = (name: string) =>
  Effect.map(nextValue(name), (n) => n + 500 + Math.floor(Math.random() * 500));

/** Codes and numbers of one made-up snapshot. */
const makeIds = Effect.gen(function* () {
  const digits = (n: number) => String(Math.floor(Math.random() * 10 ** n)).padStart(n, "0");
  // Both at random: customers of earlier runs stay, and no two may share letters.
  const letter = () => String.fromCharCode(65 + Math.floor(Math.random() * 26));
  const letters = `ZZ${letter()}${letter()}${letter()}`;
  return {
    /** The letters RL Packaging numbered this customer's items with; its code starts with them. */
    letters,
    customer: `${letters}${digits(5)}`,
    /** The item number staff wrote in the spec's customer reference. */
    itemNo: `${letters}${1 + Math.floor(Math.random() * 99_999)}B`,
    prospect: zz("P"),
    supplier: zz("S"),
    rep: zz("R"),
    tax: zz("T"),
    taskType: zz("K"),
    lotUnit: zz("L"),
    caseUnit: zz("U"),
    taskKey: zz("Q"),
    machine: zz("M").slice(0, 6),
    /** A supplier's process, routed through a work centre of the same code (RL's OP1). */
    outside: zz("O").slice(0, 6),
    flute: zz("F").slice(0, 6),
    style: zz("Y"),
    grade: zz("G"),
    specNo: 300_000_000 + Math.floor(Math.random() * 600_000_000),
    orderNo: yield* ahead("sales_order"),
    boardPo: yield* ahead("purchase"),
    grnNo: yield* ahead("grn"),
    sundryPo: yield* Effect.sync(() => 50_000 + Math.floor(Math.random() * 20_000)),
    despatchNo: yield* reserve("invoice"),
    manualInvoiceNo: yield* reserve("manual_invoice"),
  };
});
type Ids = Effect.Success<typeof makeIds>;

const writeSnapshot = (ids: Ids, options: { complete?: boolean; customerName?: string } = {}) => {
  const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "zz-orderline-"));
  const now = new Date().toISOString();
  const put = (stage: string, key: string, data: unknown) => {
    NodeFs.mkdirSync(NodePath.join(dir, stage), { recursive: true });
    NodeFs.writeFileSync(
      NodePath.join(dir, stage, `${key}.json`),
      JSON.stringify({ key, fetched_at: now, complete: true, data }),
    );
  };
  const part = `${ids.specNo}.001`;
  const board = `${ids.grade}-0768x1280`;
  const job1 = ids.orderNo;
  const job2 = ids.orderNo * 100 + 2;

  NodeFs.writeFileSync(
    NodePath.join(dir, "manifest.json"),
    JSON.stringify({
      format: "rl-one-orderline-snapshot",
      version: 1,
      created_at: now,
      updated_at: now,
      complete: options.complete ?? true,
      stages: {},
    }),
  );

  put("reference", "reps", { table: "reps", rows: [{ code: ids.rep, description: "ZZ Rep" }] });
  put("reference", "units", {
    table: "units",
    rows: [
      { code: ids.lotUnit, description: "ZZ lot", per_value: 99999 },
      { code: ids.caseUnit, description: "ZZ case", per_value: 0 },
    ],
  });
  put("reference", "outside-processes", {
    table: "outside-processes",
    rows: [{ code: ids.outside, description: "ZZ digital printing" }],
  });
  put("reference", "flutes", {
    table: "flutes",
    rows: [{ code: ids.flute, description: "ZZ flute" }],
  });

  const list = (key: string, rows: ReadonlyArray<object>) => put("lists", key, { rows });
  list("machines", [
    { code: ids.machine, description: "ZZ folder gluer" },
    { code: ids.outside, description: "ZZ outside digital printing" },
  ]);
  list("styles", [{ style: ids.style, flute: ids.flute, description: "ZZ RSC" }]);
  list("materials", [
    { material: ids.grade, flute: ids.flute, description: "ZZ board", supplier: ids.supplier },
  ]);
  list("specifications", [{ spec_ref: String(ids.specNo), date: "2031-05-06" }]);
  list("stock-board", [
    {
      part_no: board,
      material: ids.grade,
      description: "ZZ sheet",
      deckle: 48,
      chop: 80,
      sheet_cost: 3.2,
      stock: 600,
    },
  ]);
  list("crm-task-types", [{ task: ids.taskType, description: "ZZ follow-up call" }]);
  list("crm-tasks-outstanding", [
    {
      task_key: ids.taskKey,
      due_date: "2033-01-15",
      user: "ZZUSER",
      customer: ids.customer,
      spec_ref: String(ids.specNo),
      task: "ZZ follow-up call",
    },
  ]);
  list("crm-tasks-complete", []);
  list("po-order-book", [{ purchase_order: String(ids.boardPo), kind: "board" }]);
  list("invoices-awaiting-printing", [{ invoice_no: String(ids.manualInvoiceNo) }]);
  list("invoices-not-updated", [{ invoice_no: String(ids.despatchNo) }]);

  put("customers", ids.customer, {
    code: ids.customer,
    name: options.customerName ?? "ZZ Test Box Co",
    address: ["1 Test Road", "Red Deer AB"],
    postcode: "T0T 0T0",
    phone: "555-0100",
    rep_code: ids.rep,
    tax_code: ids.tax,
    credit_status: "",
    credit_limit: 5000,
    contacts: [
      {
        surname: "Tester",
        forename: "Zed",
        job_title: "Buyer",
        position: "Head of purchasing",
        fax: "555-0199",
        email: "zed@example.test",
      },
    ],
    delivery_addresses: [
      { number: 1, name: "ZZ Main plant", address: ["2 Test Road", "Red Deer AB"], default: true },
    ],
  });
  put("prospects", ids.prospect, {
    code: ids.prospect,
    name: "ZZ Maybe Ltd",
    address: ["3 Test Road", "Calgary, AB"],
    contact_surname: "Prospect",
  });
  put("suppliers", ids.supplier, {
    code: ids.supplier,
    name: "ZZ Board Mill",
    address: ["4 Test Road", "Toronto ON"],
    currency: "CAD",
    contacts: [{ surname: "Seller", fax: "555-0198" }],
  });
  put("specs", String(ids.specNo), {
    spec: {
      spec_ref: String(ids.specNo),
      version: 1,
      customer: ids.customer,
      customer_ref: `12-3456 - ${ids.itemNo}`,
      status: "Live",
      style: ids.style,
      flute: ids.flute,
      material: ids.grade,
      supplier: ids.supplier,
      length: 12,
      width: 10,
      depth: 8,
      routing: `${ids.machine} ~ ISM ~ ${ids.outside}`,
      quantities: [500, 1000],
      price_unit: "EAC",
      // Two boxes across, trim included; two such blanks from each 48 x 80 sheet.
      blank_width: 37.625,
      blank_length: 39.1875,
      blanks_per_sheet: 2,
      glue_flap: 1.625,
      trim_deckle: 1,
      trim_chop: 1.1875,
      number_out_deckle: 2,
      number_out_chop: 1,
      scores_first_way: [5.125, 8.0625, 5.125],
      // An inch short of the blank: imported as it is, and reported.
      scores_second_way: [1.625, 8, 10, 8, 9.375],
      stock_board: board,
      hand_holes: "full_cut",
      labels_per_pallet: 2,
      straps: 4,
      max_height_in: 60,
      overhang: true,
      shrinkwrap: true,
      base_shroud: "base_and_top",
    },
    prices: {
      prices: [
        { quantity: 500, total_cost_per_1000: 1300, markup_pct: 50, sell_price_each: 2 },
        { quantity: 1000, total_cost_per_1000: 1000, markup_pct: 50, sell_price_each: 1.5 },
      ],
    },
    notes: { job_notes: "ZZ handle with care", full_description: "ZZ 12x10x8 RSC" },
  });
  put("sales_orders", String(ids.orderNo), {
    sales_order: String(ids.orderNo),
    customer: ids.customer,
    order_date: "2033-01-02",
    customer_order: "ZZPO-1",
    delivery_address_no: 1,
    charges: [
      { description: "ZZ pallets", recurring: true, value: 12 },
      { description: "ZZ steel die", recurring: false, value: 465 },
      // OrderlineBOX clears a one-off charge once it is invoiced.
      { description: "ZZ print plate", recurring: false, value: 0 },
    ],
    lines: [
      {
        line: 1,
        part_no: part,
        quantity: 1000,
        despatched_qty: 400,
        price: 1.5,
        price_per: 1,
        cost_price: 1,
        due_date: "2033-02-01",
        routing: ids.machine,
      },
      {
        line: 2,
        part_no: part,
        quantity: 500,
        despatched_qty: 0,
        price: 2,
        price_per: 1,
        due_date: "2033-02-15",
        routing: ids.machine,
      },
    ],
  });
  put("jobs", `${ids.orderNo}-1`, {
    sales_order: String(ids.orderNo),
    line: 1,
    job: {
      works_order: String(job1),
      job_sheet_printed: true,
      job_notes: "ZZ run on the night shift",
      special_requirements: "ZZ no strapping",
      operations: [
        {
          sequence: 10,
          machine: ids.machine,
          planned_date: "2033-01-20",
          planned_qty: 1000,
          booked_qty: 400,
        },
        { sequence: 20, machine: "ISM", planned_qty: 1000 },
        { sequence: 30, machine: ids.outside, planned_date: "2033-01-21", planned_qty: 1000 },
      ],
    },
  });
  put("jobs", `${ids.orderNo}-2`, {
    sales_order: String(ids.orderNo),
    line: 2,
    job: { works_order: String(job2), operations: [] },
  });
  put("despatches", `${ids.orderNo}-1`, {
    sales_order: String(ids.orderNo),
    line: 1,
    line_complete: false,
    despatches: [
      { despatch_note: String(ids.despatchNo), despatch_date: "2033-01-25", quantity: 400 },
    ],
  });
  put("purchase_orders", String(ids.boardPo), {
    purchase_order: String(ids.boardPo),
    supplier: ids.supplier,
    order_date: "2033-01-03",
    lines: [
      {
        line: 1,
        part_no: board,
        quantity: 1000,
        outstanding: 400,
        price: 250,
        price_unit: "MSF",
        due_date: "2033-01-10",
      },
    ],
    receipts: [
      {
        grn_no: String(ids.grnNo),
        receipt_date: "2033-01-09",
        advice_note: "ZZADV1",
        product: board,
        quantity: 600,
      },
    ],
  });
  put("purchase_orders", String(ids.sundryPo), {
    purchase_order: String(ids.sundryPo),
    supplier: ids.supplier,
    order_date: "2033-01-04",
    lines: [
      {
        line: 1,
        description: "ZZ tape",
        quantity: 10,
        outstanding: 10,
        price: 5,
        price_unit: "EAC",
        sundry: true,
      },
    ],
  });
  put("stock", `finished-${part}`, {
    part_no: part,
    kind: "finished",
    unit_cost: 1,
    pallets: [
      { pallet_key: "P1", quantity: 300, works_order: String(job1) },
      { pallet_key: "P2", quantity: 200 },
    ],
  });
  put("stock", `board-${ids.grade}`, {
    part_no: board,
    kind: "board",
    unit_cost: 3.2,
    pallets: [{ pallet_key: "B1", quantity: 600 }],
  });
  put("invoices", String(ids.despatchNo), {
    invoice: {
      invoice_no: String(ids.despatchNo),
      customer: ids.customer,
      sales_order: String(ids.orderNo),
      invoice_date: "2033-01-25",
      lines: [
        {
          item: 1,
          part_no: part,
          quantity: 400,
          price: 1.5,
          per: 1,
          goods_value: 600,
          tax_value: 30,
        },
      ],
      goods_total: 600,
      tax_total: 30,
      total: 630,
    },
    status: {
      status: "PRINTED",
      delivery_address_no: 1,
      lines: [{ item: 1, tax_code: ids.tax, tax_rate: 5, cost_price: 1 }],
    },
  });
  put("invoices", String(ids.manualInvoiceNo), {
    invoice: {
      invoice_no: String(ids.manualInvoiceNo),
      customer: ids.customer,
      invoice_date: "2033-01-26",
      lines: [
        {
          item: 1,
          description: "ZZ tooling",
          quantity: 1,
          price: 100,
          per: 1,
          goods_value: 100,
          tax_value: 5,
        },
      ],
      goods_total: 100,
      tax_total: 5,
      total: 105,
    },
  });
  put("calendars", `${ids.machine}-2033`, {
    machine: ids.machine,
    year: 2033,
    days: [
      { date: "2033-01-03", hours: 7.5, working: true },
      { date: "2033-01-04", hours: 7.5, working: true },
      { date: "2033-01-05", hours: 7.5, working: true },
      { date: "2033-01-06", hours: 0, working: false, marker: "holiday" },
      { date: "2033-01-08", hours: 4, working: true },
    ],
  });
  return dir;
};

const runImport = (options: Partial<ImportOptions> & { input: string }) =>
  OrderlineImport.use((s) => s.run({ dryRun: false, allowIncomplete: false, ...options })).pipe(
    Effect.provide(NodeServices.layer),
  );

const refused = (report: {
  warnings: ReadonlyArray<{ category: string; examples: ReadonlyArray<string> }>;
}) => report.warnings.find((w) => w.category === "Records the database refused")?.examples ?? [];

const Count = Schema.Array(Schema.Struct({ n: Schema.Number }));
/** Rows the snapshot's records own, counted per table. */
const footprint = (ids: Ids) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const q = (query: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
      query.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Count)),
        Effect.map((r) => r[0]!.n),
        Effect.orDie,
      );
    return {
      customers: yield* q(
        sql`SELECT count(*)::int AS n FROM customers WHERE code IN (${ids.customer}, ${ids.prospect})`,
      ),
      contacts: yield* q(
        sql`SELECT count(*)::int AS n FROM contacts WHERE customer_code IN (${ids.customer}, ${ids.prospect})`,
      ),
      lines: yield* q(
        sql`SELECT count(*)::int AS n FROM sales_order_lines WHERE order_no = ${ids.orderNo}`,
      ),
      ops: yield* q(
        sql`SELECT count(*)::int AS n FROM job_operations WHERE wo_no = ${ids.orderNo}`,
      ),
      poLines: yield* q(
        sql`SELECT count(*)::int AS n FROM purchase_order_lines WHERE po_no IN (${ids.boardPo}, ${ids.sundryPo})`,
      ),
      grnLines: yield* q(
        sql`SELECT count(*)::int AS n FROM goods_receipt_lines WHERE grn_no = ${ids.grnNo}`,
      ),
      pallets: yield* q(sql`
        SELECT count(*)::int AS n FROM pallets p JOIN parts t ON t.id = p.part_id
        WHERE t.part_no IN (${ids.itemNo}, ${`${ids.grade}-0768x1280`})`),
      movements: yield* q(sql`
        SELECT count(*)::int AS n FROM stock_movements m JOIN parts t ON t.id = m.part_id
        WHERE t.part_no IN (${ids.itemNo}, ${`${ids.grade}-0768x1280`})`),
      despatchLines: yield* q(
        sql`SELECT count(*)::int AS n FROM despatch_lines WHERE despatch_no = ${ids.despatchNo}`,
      ),
      invoiceLines: yield* q(sql`
        SELECT count(*)::int AS n FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
        WHERE i.invoice_no IN (${ids.despatchNo}, ${ids.manualInvoiceNo})`),
      crmTasks: yield* q(
        sql`SELECT count(*)::int AS n FROM crm_tasks WHERE customer_code = ${ids.customer}`,
      ),
      calendarDays: yield* q(
        sql`SELECT count(*)::int AS n FROM calendar_days WHERE machine_code = ${ids.machine}`,
      ),
    };
  });

const Handlers = Layer.mergeAll(
  CustomerHandlers,
  SupplierHandlers,
  SpecHandlers,
  SalesOrderHandlers,
  ProductionHandlers,
  PurchasingHandlers,
  StockHandlers,
  DespatchHandlers,
  InvoiceHandlers,
  OrderlineImport.layer,
);

it("works out an old item's markup that lost its thousands from its cost and price", () => {
  const at = (cost: number, markup: number | null, price: number | null) =>
    markupOf({ total_cost_per_1000: cost, markup_pct: markup, sell_price_each: price });
  // 1,269% over a $1,000 cost, which the old system's three digits held as 269.
  expect(at(1000, 269, 13.69)).toBe(1269);
  expect(at(1000, 13, 11.128)).toBe(1012.8);
  // As typed when it agrees with the price, give or take rounding, or there is no price to go by.
  expect(at(1300, 50, 2)).toBe(50);
  expect(at(1000, 269, null)).toBe(269);
  expect(at(0, 269, 13.69)).toBe(269);
  // Out by something other than whole thousands: not the lost digit, so left as it came.
  expect(at(1000, 269, 16.2)).toBe(269);
});

layer(testLayer(Handlers), { timeout: 60_000 })("OrderlineBOX import", (it) => {
  it.effect("loads a snapshot that reads back through the RPCs, and loads again unchanged", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);

      const report = yield* runImport({ input });
      expect(refused(report)).toEqual([]);
      expect(report.dryRun).toBe(false);

      // OrderlineBOX's lot (per 99999) is RL One's lot (per 0); a case (per 0 there) is per one.
      const sql = yield* SqlClient.SqlClient;
      const Units = Schema.Array(Schema.Struct({ code: Schema.String, per: Schema.Number }));
      const units = yield* sql`
        SELECT code, (attributes ->> 'perValue')::float8 AS per FROM reference_codes
        WHERE kind = 'unit' AND code IN (${ids.lotUnit}, ${ids.caseUnit}) ORDER BY code`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Units)),
        Effect.orDie,
      );
      expect(Object.fromEntries(units.map((u) => [u.code, u.per]))).toEqual({
        [ids.lotUnit]: 0,
        [ids.caseUnit]: 1,
      });

      // Accounts.
      const customers = yield* RpcTest.makeClient(CustomerRpcs);
      const customer = yield* customers.getCustomer({ code: ids.customer as never });
      expect(customer.name).toBe("ZZ Test Box Co");
      expect(customer.repCode).toBe(ids.rep);
      expect(customer.taxCode).toBe(ids.tax);
      expect(customer.creditLimit).toBe(5000);
      expect(customer.addressLines).toEqual(["1 Test Road"]);
      const [contact] = yield* customers.listContacts({ customerCode: ids.customer as never });
      expect([contact?.jobTitle, contact?.position, contact?.fax]).toEqual([
        "Buyer",
        "Head of purchasing",
        "555-0199",
      ]);
      const prospect = yield* customers.getCustomer({ code: ids.prospect as never });
      expect(prospect.accountType).toBe("prospect");
      const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
      expect((yield* suppliers.getSupplier({ code: ids.supplier as never })).name).toBe(
        "ZZ Board Mill",
      );
      const [seller] = yield* suppliers.listSupplierContacts({
        supplierCode: ids.supplier as never,
      });
      expect([seller?.surname, seller?.fax]).toEqual(["Seller", "555-0198"]);

      // The spec, its prices and route (the ISM pseudo-machine is dropped).
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const spec = yield* specs.getSpec({ specNo: ids.itemNo });
      expect(spec.legacySpecNo).toBe(ids.specNo);
      expect(spec.qtyBreaks.map((b) => [b.quantity, b.priceEach])).toEqual([
        [500, 2],
        [1000, 1.5],
      ]);
      expect(spec.route.map((op) => [op.machineCode, op.outsideProcessCode])).toEqual([
        [ids.machine, null],
        [ids.outside, ids.outside],
      ]);

      // Its blank, scores (in sixteenths), stock board and packing.
      expect(spec).toMatchObject({
        blankWidth16ths: 293,
        blankLength16ths: 608,
        glueFlap16ths: 26,
        trimDeckle16ths: 16,
        trimChop16ths: 19,
        numberOutDeckle: 2,
        numberOutChop: 2,
        sheetDeckle16ths: 0,
        millScores16ths: [82, 129, 82],
        crossScores16ths: [26, 128, 160, 128, 150],
        handHoles: "full_cut",
        labelsPerPallet: 2,
        straps: 4,
        maxPalletHeight16ths: 960,
        overhang: true,
        shrinkWrap: true,
        shroud: "both",
      });
      expect(spec.stockBoardPartId).not.toBeNull();
      const sizes = report.warnings.find((w) => w.category === SPEC_SIZE_WARNING)?.examples ?? [];
      expect(sizes).toEqual([`${ids.specNo}: length scores total 37", blank is 38"`]);

      // The order keeps OrderlineBOX's number, prices, despatched quantities and jobs.
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const order = yield* orders.getSalesOrder({ orderNo: ids.orderNo as never });
      expect(order.customerPo).toBe("ZZPO-1");
      expect(order.orderDate).toBe("2033-01-02");
      expect(order.deliveryAddressId).not.toBeNull();
      expect(
        order.lines.map((l) => [
          l.lineNo,
          l.partNo,
          l.quantity,
          l.price,
          l.despatchedQty,
          l.worksOrderNo,
        ]),
      ).toEqual([
        [1, ids.itemNo, 1000, 1.5, 400, ids.orderNo],
        [2, ids.itemNo, 500, 2, 0, ids.orderNo * 100 + 2],
      ]);
      // Its charges: the one-off with a value is still to bill, the one at 0 has been.
      const charges = () =>
        Effect.map(orders.getSalesOrder({ orderNo: ids.orderNo as never }), (o) =>
          o.charges.map((c) => [c.description, c.value, c.recurring, c.invoiced]),
        );
      expect(yield* charges()).toEqual([
        ["ZZ pallets", 12, true, false],
        ["ZZ steel die", 465, false, false],
        ["ZZ print plate", 0, false, true],
      ]);
      // RL One bills the die; loading the snapshot again must not make it billable twice.
      yield* sql`UPDATE sales_order_charges SET invoiced = true
                 WHERE order_no = ${ids.orderNo} AND description = 'ZZ steel die'`.pipe(
        Effect.orDie,
      );
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const job = yield* production.getWorksOrder({ woNo: ids.orderNo } as never);
      expect(job.status).toBe("in_progress");
      expect([job.jobNotes, job.specialRequirements]).toEqual([
        "ZZ run on the night shift",
        "ZZ no strapping",
      ]);
      expect(
        job.operations.map((op) => [op.seq, op.machineCode, op.bookedQty, op.outsideProcessCode]),
      ).toEqual([
        [10, ids.machine, 400, null],
        [30, ids.outside, 0, ids.outside],
      ]);
      expect(job.operations[1]!.plannedOn).toBeNull();

      // Purchasing and goods-in.
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const po = yield* purchasing.getPurchaseOrder({ poNo: ids.boardPo as never });
      expect(po.type).toBe("board");
      expect(po.lines.map((l) => [l.priceBasis, l.quantity, l.receivedQty, l.status])).toEqual([
        ["per_msf", 1000, 600, "part_received"],
      ]);
      expect(po.receipts.map((r) => r.grnNo)).toEqual([ids.grnNo]);
      const sundry = yield* purchasing.getPurchaseOrder({ poNo: ids.sundryPo as never });
      expect(sundry.type).toBe("sundry");
      expect(sundry.lines[0]!.partId).toBeNull();

      // Stock: two finished pallets and one of board, with opening movements.
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const pallets = yield* stock.listPallets({ partId: order.lines[0]!.partId } as never);
      expect(pallets.map((p) => p.quantity).sort()).toEqual([200, 300]);

      // The despatch and the invoice that shares its number.
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const note = yield* despatch.getDespatch({ despatchNo: ids.despatchNo as never });
      expect(note.lines.map((l) => [l.orderNo, l.lineNo, l.quantity])).toEqual([
        [ids.orderNo, 1, 400],
      ]);
      const invoicing = yield* RpcTest.makeClient(InvoiceRpcs);
      const invoice = yield* invoicing.getInvoice({ invoiceNo: ids.despatchNo as never });
      expect([invoice.type, invoice.status, invoice.total]).toEqual(["invoice", "issued", 630]);
      expect(
        invoice.lines.map((l) => [l.taxCode, l.taxRatePct, l.despatchLineId !== null]),
      ).toEqual([[ids.tax, 5, true]]);
      // The customer's code, made with no rate, takes the rate its invoices charged, so new
      // invoices on it are taxed (issuing refuses a code with no rate).
      const [taxCode] = yield* sql`
        SELECT (attributes ->> 'ratePct')::float8 AS rate FROM reference_codes
        WHERE kind = 'tax_code' AND code = ${ids.tax}`.pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Array(Schema.Struct({ rate: Schema.NullOr(Schema.Number) })),
          ),
        ),
        Effect.orDie,
      );
      expect(taxCode?.rate).toBe(5);
      const manual = yield* invoicing.getInvoice({ invoiceNo: ids.manualInvoiceNo as never });
      expect([manual.type, manual.status]).toEqual(["manual_invoice", "pending"]);

      // Loading the same snapshot again changes nothing.
      const before = yield* footprint(ids);
      expect(before).toMatchObject({
        customers: 2,
        contacts: 2,
        lines: 2,
        ops: 2,
        poLines: 2,
        grnLines: 1,
        pallets: 3,
        movements: 3,
        despatchLines: 1,
        invoiceLines: 2,
        crmTasks: 1,
        // Only the days that differ from the usual 7.5 hours: the holiday and a Saturday.
        calendarDays: 2,
      });
      const again = yield* runImport({ input });
      expect(refused(again)).toEqual([]);
      expect(yield* footprint(ids)).toEqual(before);
      const inserted = (entity: string) =>
        again.tallies.find((t) => t.entity === entity)?.inserted ?? 0;
      for (const entity of [
        "customers",
        "sales_orders",
        "sales_order_lines",
        "pallets",
        "invoices",
      ])
        expect(inserted(entity)).toBe(0);
      // The die RL One billed stays billed.
      expect(yield* charges()).toEqual([
        ["ZZ pallets", 12, true, false],
        ["ZZ steel die", 465, false, true],
        ["ZZ print plate", 0, false, true],
      ]);
      // A charge staff take off the order stays off, and so does a CRM task they delete.
      yield* sql`DELETE FROM sales_order_charges
                 WHERE order_no = ${ids.orderNo} AND description = 'ZZ pallets'`.pipe(Effect.orDie);
      yield* sql`DELETE FROM crm_tasks WHERE customer_code = ${ids.customer}`.pipe(Effect.orDie);
      yield* runImport({ input });
      expect((yield* charges()).map(([description]) => description)).toEqual([
        "ZZ steel die",
        "ZZ print plate",
      ]);
      expect((yield* footprint(ids)).crmTasks).toBe(0);
    }),
  );

  it.effect("moves every number series past the numbers it imports", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const report = yield* runImport({ input: writeSnapshot(ids) });
      expect(refused(report)).toEqual([]);
      expect(yield* nextValue("sales_order")).toBeGreaterThan(ids.orderNo);
      expect(yield* nextValue("purchase")).toBeGreaterThan(ids.boardPo);
      expect(yield* nextValue("grn")).toBeGreaterThan(ids.grnNo);
      // The next number each series hands out is free.
      const sql = yield* SqlClient.SqlClient;
      const orderNo = yield* reserve("sales_order");
      const taken = yield* sql`SELECT 1 FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
        Effect.orDie,
      );
      expect(taken).toEqual([]);
    }),
  );

  it.effect(
    "numbers specs with no clear old item number, and leaves every number alone after",
    () =>
      Effect.gen(function* () {
        const ids = yield* makeIds;
        const input = writeSnapshot(ids);
        const addSpec = (specNo: number, version: number, customerRef: string) =>
          NodeFs.writeFileSync(
            NodePath.join(input, "specs", `${specNo}.json`),
            JSON.stringify({
              key: String(specNo),
              fetched_at: "",
              complete: true,
              data: {
                spec: {
                  spec_ref: String(specNo),
                  version,
                  customer: ids.customer,
                  customer_ref: customerRef,
                },
                prices: { prices: [] },
              },
            }),
          );
        // Two parts of one set share a number, and one spec has only the customer's own.
        const [plain, top, bottom] = [1, 2, 3].map((n) => ids.specNo + n) as [
          number,
          number,
          number,
        ];
        addSpec(plain, 3, "98765 Pad");
        addSpec(top, 1, `${ids.letters}7C Top`);
        addSpec(bottom, 1, `${ids.letters}7C Bottom`);

        const sql = yield* SqlClient.SqlClient;
        const numbers = sql<{ specNo: number; itemNo: string; partNo: string }>`
        SELECT s.spec_no AS "specNo", s.item_no AS "itemNo", p.part_no AS "partNo"
        FROM specs s JOIN spec_versions v ON v.spec_id = s.id
        JOIN parts p ON p.spec_version_id = v.id
        WHERE s.spec_no BETWEEN ${ids.specNo} AND ${bottom} ORDER BY s.spec_no
      `.pipe(Effect.orDie);
        const expected = [
          { specNo: ids.specNo, itemNo: ids.itemNo, partNo: ids.itemNo },
          // Version 3 is the second decimal.
          { specNo: plain, itemNo: `${ids.letters}1000`, partNo: `${ids.letters}1000.2` },
          { specNo: top, itemNo: `${ids.letters}7C-001`, partNo: `${ids.letters}7C-001` },
          { specNo: bottom, itemNo: `${ids.letters}7C-002`, partNo: `${ids.letters}7C-002` },
        ];
        const report = yield* runImport({ input });
        expect(refused(report)).toEqual([]);
        expect(yield* numbers).toEqual(expected);
        const listed = (category: string) =>
          report.warnings.find((w) => w.category.startsWith(category))?.examples;
        expect(listed("Specs with no clear old item number")).toEqual([
          `${plain}: ${ids.letters}1000`,
        ]);
        expect(listed("Specs sharing one old item number")).toHaveLength(2);

        // New items carry on with the customer's letters, past the number just given.
        const specs = yield* RpcTest.makeClient(SpecRpcs);
        const next = yield* specs.createSpec({ customerCode: ids.customer as never });
        expect(next.specNo).toBe(`${ids.letters}1001`);

        // Loading again changes no number, and one left from before items had numbers gets its own.
        yield* sql`UPDATE specs SET item_no = spec_no::text WHERE spec_no = ${top}`.pipe(
          Effect.orDie,
        );
        yield* sql`UPDATE parts SET part_no = ${`${top}`} WHERE part_no = ${`${ids.letters}7C-001`}`.pipe(
          Effect.orDie,
        );
        expect(refused(yield* runImport({ input }))).toEqual([]);
        expect(yield* numbers).toEqual(expected);
      }),
  );

  it.effect("a dry run reports the load and leaves nothing behind", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const report = yield* runImport({ input: writeSnapshot(ids), dryRun: true });
      expect(report.dryRun).toBe(true);
      expect(refused(report)).toEqual([]);
      expect(report.tallies.find((t) => t.entity === "sales_orders")?.inserted).toBe(1);
      expect(yield* footprint(ids)).toMatchObject({ customers: 0, lines: 0, pallets: 0 });
      expect(yield* nextValue("sales_order")).toBeLessThanOrEqual(ids.orderNo);
    }),
  );

  it.effect("never overwrites a record made in RL One", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      yield* fixtures.customer(ids.customer, { name: "Made in RL One" });
      const report = yield* runImport({
        input: writeSnapshot(ids, { customerName: "From OrderlineBOX" }),
      });
      const customers = yield* RpcTest.makeClient(CustomerRpcs);
      expect((yield* customers.getCustomer({ code: ids.customer as never })).name).toBe(
        "Made in RL One",
      );
      const left = report.warnings.find(
        (w) => w.category === "Already in RL One, not from an import (left as is)",
      );
      expect(left?.examples).toContain(`customer ${ids.customer}`);

      // OrderlineBOX's records are on that account all the same. Its code changed in RL One, the
      // next import still finds it: no second account under the old code takes them back.
      const sql = yield* SqlClient.SqlClient;
      const Codes = Schema.Array(Schema.Struct({ code: Schema.String }));
      const orderCustomer = sql`
        SELECT customer_code AS code FROM sales_orders WHERE order_no = ${ids.orderNo}`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Codes)),
        Effect.orDie,
      );
      expect(yield* orderCustomer).toEqual([{ code: ids.customer }]);
      const newCode = zz("N");
      yield* customers.renameCustomer({ code: ids.customer as never, newCode: newCode as never });
      yield* runImport({ input: writeSnapshot(ids, { customerName: "From OrderlineBOX" }) });
      expect(yield* orderCustomer).toEqual([{ code: newCode }]);
      expect((yield* customers.getCustomer({ code: newCode as never })).name).toBe(
        "Made in RL One",
      );
      expect(
        (yield* customers.getCustomer({ code: ids.customer as never }).pipe(Effect.flip))._tag,
      ).toBe("CustomerNotFound");
    }),
  );

  it.effect("finds an account again after its code was changed in RL One", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);
      yield* runImport({ input });
      const before = yield* footprint(ids);
      const sql = yield* SqlClient.SqlClient;
      const count = (query: Effect.Effect<ReadonlyArray<unknown>, unknown>) =>
        query.pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(Count)),
          Effect.map((r) => r[0]!.n),
          Effect.orDie,
        );
      const supplierRows = (code: string) =>
        Effect.all({
          suppliers: count(sql`SELECT count(*)::int AS n FROM suppliers WHERE code = ${code}`),
          contacts: count(
            sql`SELECT count(*)::int AS n FROM supplier_contacts WHERE supplier_code = ${code}`,
          ),
          orders: count(
            sql`SELECT count(*)::int AS n FROM purchase_orders WHERE supplier_code = ${code}`,
          ),
        });
      const supplierBefore = yield* supplierRows(ids.supplier);
      expect(supplierBefore.suppliers).toBe(1);
      expect(supplierBefore.orders).toBeGreaterThan(0);

      // Staff correct both codes in RL One; OrderlineBOX goes on sending the old ones.
      const customers = yield* RpcTest.makeClient(CustomerRpcs);
      const suppliers = yield* RpcTest.makeClient(SupplierRpcs);
      const renamed = { ...ids, customer: zz("N"), supplier: zz("W") };
      yield* customers.renameCustomer({
        code: ids.customer as never,
        newCode: renamed.customer as never,
      });
      yield* suppliers.renameSupplier({
        code: ids.supplier as never,
        newCode: renamed.supplier as never,
      });

      const again = yield* runImport({ input: writeSnapshot(ids, { customerName: "ZZ Renamed" }) });
      expect(refused(again)).toEqual([]);
      // Still one account each, under the new code, with nothing added to it or left behind.
      expect(yield* footprint(renamed)).toEqual(before);
      expect(yield* footprint(ids)).toMatchObject({ customers: 1, contacts: 1, crmTasks: 0 });
      expect(yield* supplierRows(renamed.supplier)).toEqual(supplierBefore);
      expect(yield* supplierRows(ids.supplier)).toEqual({ suppliers: 0, contacts: 0, orders: 0 });
      const inserted = (entity: string) =>
        again.tallies.find((t) => t.entity === entity)?.inserted ?? 0;
      for (const entity of ["customers", "suppliers", "contacts", "supplier_contacts"])
        expect(inserted(entity)).toBe(0);
      // The old system's details still reach the renamed account, and its records stay on it.
      expect((yield* customers.getCustomer({ code: renamed.customer as never })).name).toBe(
        "ZZ Renamed",
      );
      const Codes = Schema.Array(Schema.Struct({ code: Schema.String }));
      const order = yield* sql`
        SELECT customer_code AS code FROM sales_orders WHERE order_no = ${ids.orderNo}`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Codes)),
        Effect.orDie,
      );
      expect(order).toEqual([{ code: renamed.customer }]);
      const renames = again.warnings.find(
        (w) => w.category === "Accounts renamed in RL One (imported under their new code)",
      );
      expect(renames?.examples).toEqual(
        expect.arrayContaining([
          `customer ${ids.customer} -> ${renamed.customer}`,
          `supplier ${ids.supplier} -> ${renamed.supplier}`,
        ]),
      );

      // Renamed once more, the first code still leads to the account; renamed back, it is its own.
      const third = { ...ids, customer: zz("N") };
      yield* customers.renameCustomer({
        code: renamed.customer as never,
        newCode: third.customer as never,
      });
      yield* runImport({ input });
      expect(yield* footprint(third)).toEqual(before);
      expect((yield* footprint(renamed)).customers).toBe(1);
      yield* customers.renameCustomer({
        code: third.customer as never,
        newCode: ids.customer as never,
      });
      yield* runImport({ input });
      expect(yield* footprint(ids)).toEqual(before);
      expect((yield* footprint(third)).customers).toBe(1);

      // A prospect RL One made a customer, under a new code, stays that customer: OrderlineBOX
      // goes on sending it as a prospect under the old code.
      const converted = zz("C");
      yield* customers.convertProspect({
        code: ids.prospect as never,
        newCode: converted as never,
        overrideMissingChecks: true,
        taxCode: ids.tax as never,
      });
      const afterConvert = yield* runImport({ input });
      expect(refused(afterConvert)).toEqual([]);
      const account = yield* customers.getCustomer({ code: converted as never });
      expect([account.accountType, account.taxCode]).toEqual(["customer", ids.tax]);
      expect(
        yield* count(sql`SELECT count(*)::int AS n FROM customers WHERE code = ${ids.prospect}`),
      ).toBe(0);
      expect(
        afterConvert.warnings.find(
          (w) => w.category === "Prospects made customers in RL One (left as customers)",
        )?.examples,
      ).toContain(`prospect ${ids.prospect}`);
    }),
  );

  it.effect("reads the archive stages and checks the load against OrderlineBOX's reports", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);
      const put = (stage: string, key: string, data: unknown) => {
        NodeFs.mkdirSync(NodePath.join(input, stage), { recursive: true });
        NodeFs.writeFileSync(
          NodePath.join(input, stage, `${key}.json`),
          JSON.stringify({ key, fetched_at: "", complete: true, data }),
        );
      };
      const part = `${ids.specNo}.001`;
      const hashed = zz("H");
      const missingPo = ids.boardPo + 1;

      // Line 2 closed short: 100 of 500 despatched, so the order screen shows no due date
      // while the order list still does.
      put("sales_orders", String(ids.orderNo), {
        sales_order: String(ids.orderNo),
        customer: ids.customer,
        order_date: "2033-01-02",
        delivery_address_no: 1,
        lines: [
          {
            line: 1,
            part_no: part,
            quantity: 1000,
            despatched_qty: 400,
            price: 1.5,
            price_per: 1,
            due_date: "2033-02-01",
            routing: ids.machine,
          },
          {
            line: 2,
            part_no: part,
            quantity: 500,
            despatched_qty: 100,
            price: 2,
            price_per: 1,
            due_date: null,
            routing: ids.machine,
          },
        ],
      });
      put("lists", "orders-by-date", {
        rows: [
          { order_item: `${ids.orderNo}/01`, due_date: "2033-02-01" },
          { order_item: `${ids.orderNo}/02`, due_date: "2033-02-15" },
        ],
      });
      // An account code RL One can't hold as it is.
      put("customers", `_${hashed}`, { code: `#${hashed}`, name: "ZZ Hashed Code Ltd" });
      // A board sheet with no stock now, and a part's minimum stock.
      put("stock_history", `board-${ids.grade}-0640x0768`, {
        part_no: `${ids.grade}-0640x0768`,
        kind: "board",
        unit_cost: 1,
        pallets: [],
        movements: [{ date: "2033-01-01", quantity: -10 }],
      });
      put("other_reports", "customer-stock-status", {
        rows: [{ spec_ref: part, min_stock: "250" }],
      });
      put("other_reports", "material-wip-valuation", { filename: "x.pdf", pdf_base64: "JVBERi0=" });
      // Stages RL One has no table for.
      put("trips", "list-delivery", { kind: "delivery", trips: [] });
      put("quality", "00000001", { report_no: "1", customer: ids.customer });
      // OrderlineBOX's own view: what is open, in stock and awaiting print.
      put("other_reports", "outstanding-orders-by-customer", {
        rows: [{ order: String(ids.orderNo), item: "1", quantity: "600", value: "900.00" }],
      });
      put("other_reports", "outstanding-purchase-orders", {
        rows: [
          // 250 per 1000 ft² of a 48 x 80 sheet is 6.6667 each, printed cut to the cent.
          {
            p_order: String(ids.boardPo),
            product: `${ids.grade}-0768x1280`,
            out_qty: "400",
            price_per: "6.66/EAC",
          },
          {
            p_order: String(ids.sundryPo),
            product: "ZZ tape",
            out_qty: "10",
            price_per: "5.00/EAC",
          },
        ],
      });
      put("lists", "stock", {
        rows: [
          { part_no: part, kind: "finished", stock: 500 },
          { part_no: `${ids.grade}-48.0000 x80.0000`, kind: "material", stock: 600 },
        ],
      });
      put("account_history", `orders-by-customer_${ids.customer}`, {
        rows: [
          {
            sales_order: String(ids.orderNo),
            order_item: `${ids.orderNo}/01`,
            purchase_order: String(missingPo),
          },
        ],
      });

      const report = yield* runImport({ input });
      expect(refused(report)).toEqual([]);

      const sql = yield* SqlClient.SqlClient;
      const Line = Schema.Array(
        Schema.Struct({ line_no: Schema.Int, status: Schema.String, due: Schema.String }),
      );
      const lines = yield* sql`
        SELECT line_no, status, due_on::text AS due FROM sales_order_lines
        WHERE order_no = ${ids.orderNo} ORDER BY line_no`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Line)),
        Effect.orDie,
      );
      expect(lines).toEqual([
        { line_no: 1, status: "open", due: "2033-02-01" },
        { line_no: 2, status: "complete", due: "2033-02-15" },
      ]);

      const customers = yield* RpcTest.makeClient(CustomerRpcs);
      expect((yield* customers.getCustomer({ code: hashed as never })).name).toBe(
        "ZZ Hashed Code Ltd",
      );
      expect(
        report.warnings.find((w) => w.category === "Account codes changed to fit RL One")?.examples,
      ).toContain(`customer #${hashed} -> ${hashed}`);

      const Part = Schema.Array(
        Schema.Struct({ part_no: Schema.String, min_stock: Schema.Number }),
      );
      const parts = yield* sql`
        SELECT part_no, min_stock::float8 AS min_stock FROM parts
        WHERE part_no IN (${ids.itemNo}, ${`${ids.grade}-0640x0768`}) ORDER BY min_stock DESC`.pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(Part)),
        Effect.orDie,
      );
      expect(parts).toEqual([
        { part_no: ids.itemNo, min_stock: 250 },
        { part_no: `${ids.grade}-0640x0768`, min_stock: 0 },
      ]);

      expect(report.snapshot.archiveOnly).toEqual(
        expect.arrayContaining([
          { stage: "trips", records: 1 },
          { stage: "quality", records: 1 },
        ]),
      );
      expect(report.snapshot.invalidRecords).toEqual([]);

      const checked = (label: string) => report.reconciliation.find((r) => r.label === label);
      expect(checked("Open order lines")).toMatchObject({ orderline: 1, rlOne: 1, differences: 0 });
      expect(checked("Open order value")).toMatchObject({
        orderline: 900,
        rlOne: 900,
        differences: 0,
      });
      expect(checked("Open purchase orders")).toMatchObject({
        orderline: 2,
        rlOne: 2,
        differences: 0,
      });
      expect(checked("Open purchase order value")?.differences).toBe(0);
      expect(checked("Stock (units, all parts)")).toMatchObject({
        orderline: 1100,
        rlOne: 1100,
        differences: 0,
      });
      expect(checked("Invoices awaiting print")).toMatchObject({
        orderline: 1,
        rlOne: 1,
        differences: 0,
      });
      expect(checked("Customers and prospects")).toMatchObject({
        orderline: 3,
        rlOne: 3,
        differences: 0,
      });
      expect(checked("POs named on order lines")?.examples).toEqual([
        `PO ${missingPo} not read (named on ${ids.orderNo}/01)`,
      ]);
    }),
  );

  it.effect("refuses a snapshot whose extraction did not finish", () =>
    Effect.gen(function* () {
      const ids = yield* makeIds;
      const error = yield* runImport({ input: writeSnapshot(ids, { complete: false }) }).pipe(
        Effect.flip,
      );
      expect(error._tag).toBe("OrderlineImportError");
    }),
  );
});
