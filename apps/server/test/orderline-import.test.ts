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
import { expect, it } from "@effect/vitest";
import type { CustomerCode } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcHandlers } from "../src/handlers.ts";
import {
  type ImportOptions,
  type ImportReport,
  OrderlineImport,
} from "../src/orderline-import/Importer.ts";
import { SPEC_SIZE_WARNING } from "../src/orderline-import/Run.ts";
import { markupOf } from "../src/orderline-import/specs.ts";
import { fixtures, layer, refusedAs, rpc, sql, testLayer, zz } from "./support.ts";

// ---- a made-up snapshot ----------------------------------------------------------------
const nextValue = (name: string) =>
  Effect.map(
    sql<{ next: number }>`
      SELECT next_value::float8 AS next FROM number_sequences WHERE name = ${name}`,
    ([row]) => row!.next,
  );
const reserve = (name: string) =>
  Effect.map(
    sql<{ next: number }>`SELECT next_number(${name})::float8 AS next`,
    ([row]) => row!.next,
  );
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
    customer: `${letters}${digits(5)}` as CustomerCode,
    /** The item number staff wrote in the spec's customer reference. */
    itemNo: `${letters}${1 + Math.floor(Math.random() * 99_999)}B`,
    prospect: zz("P") as CustomerCode,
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
    flute: zz().slice(0, 6),
    style: zz("Y"),
    grade: zz("G"),
    specNo: 300_000_000 + Math.floor(Math.random() * 600_000_000),
    orderNo: yield* ahead("sales_order"),
    boardPo: yield* ahead("purchase"),
    grnNo: yield* ahead("grn"),
    sundryPo: 50_000 + Math.floor(Math.random() * 20_000),
    despatchNo: yield* reserve("invoice"),
    manualInvoiceNo: yield* reserve("manual_invoice"),
  };
});
type Ids = Effect.Success<typeof makeIds>;

/** Writes records into a snapshot, each in a file of its own, as the extractor does. */
const putInto = (dir: string) => (stage: string, key: string, data: unknown) => {
  NodeFs.mkdirSync(NodePath.join(dir, stage), { recursive: true });
  NodeFs.writeFileSync(
    NodePath.join(dir, stage, `${key}.json`),
    JSON.stringify({ key, fetched_at: new Date().toISOString(), complete: true, data }),
  );
};

const writeSnapshot = (ids: Ids, options: { complete?: boolean; customerName?: string } = {}) => {
  const dir = NodeFs.mkdtempSync(NodePath.join(NodeOs.tmpdir(), "zz-orderline-"));
  const now = new Date().toISOString();
  const put = putInto(dir);
  const part = `${ids.specNo}.001`;
  const board = `${ids.grade}-0768x1280`;
  const [specNo, orderNo, boardPo, sundryPo, despatchNo, manualInvoiceNo] = [
    ids.specNo,
    ids.orderNo,
    ids.boardPo,
    ids.sundryPo,
    ids.despatchNo,
    ids.manualInvoiceNo,
  ].map(String) as [string, string, string, string, string, string];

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

  const codes = (table: string, rows: ReadonlyArray<object>) =>
    put("reference", table, { table, rows });
  codes("reps", [{ code: ids.rep, description: "ZZ Rep" }]);
  codes("units", [
    { code: ids.lotUnit, description: "ZZ lot", per_value: 99999 },
    { code: ids.caseUnit, description: "ZZ case", per_value: 0 },
  ]);
  codes("outside-processes", [{ code: ids.outside, description: "ZZ digital printing" }]);
  codes("flutes", [{ code: ids.flute, description: "ZZ flute" }]);

  const list = (key: string, rows: ReadonlyArray<object>) => put("lists", key, { rows });
  list("machines", [
    { code: ids.machine, description: "ZZ folder gluer" },
    { code: ids.outside, description: "ZZ outside digital printing" },
  ]);
  list("styles", [{ style: ids.style, flute: ids.flute, description: "ZZ RSC" }]);
  list("materials", [
    { material: ids.grade, flute: ids.flute, description: "ZZ board", supplier: ids.supplier },
  ]);
  list("specifications", [{ spec_ref: specNo, date: "2031-05-06" }]);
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
      spec_ref: specNo,
      task: "ZZ follow-up call",
    },
  ]);
  list("crm-tasks-complete", []);
  list("po-order-book", [{ purchase_order: boardPo, kind: "board" }]);
  list("invoices-awaiting-printing", [{ invoice_no: manualInvoiceNo }]);
  list("invoices-not-updated", [{ invoice_no: despatchNo }]);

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
  put("specs", specNo, {
    spec: {
      spec_ref: specNo,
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
  put("sales_orders", orderNo, {
    sales_order: orderNo,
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
  put("jobs", `${orderNo}-1`, {
    sales_order: orderNo,
    line: 1,
    job: {
      works_order: orderNo,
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
  put("jobs", `${orderNo}-2`, {
    sales_order: orderNo,
    line: 2,
    job: { works_order: `${orderNo}02`, operations: [] },
  });
  put("despatches", `${orderNo}-1`, {
    sales_order: orderNo,
    line: 1,
    line_complete: false,
    despatches: [{ despatch_note: despatchNo, despatch_date: "2033-01-25", quantity: 400 }],
  });
  put("purchase_orders", boardPo, {
    purchase_order: boardPo,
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
  put("purchase_orders", sundryPo, {
    purchase_order: sundryPo,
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
      { pallet_key: "P1", quantity: 300, works_order: orderNo },
      { pallet_key: "P2", quantity: 200 },
    ],
  });
  put("stock", `board-${ids.grade}`, {
    part_no: board,
    kind: "board",
    unit_cost: 3.2,
    pallets: [{ pallet_key: "B1", quantity: 600 }],
  });
  put("invoices", despatchNo, {
    invoice: {
      invoice_no: despatchNo,
      customer: ids.customer,
      sales_order: orderNo,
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
  put("invoices", manualInvoiceNo, {
    invoice: {
      invoice_no: manualInvoiceNo,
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

/** What an import's report says of a kind of trouble. */
const warned = (report: ImportReport, category: string) =>
  report.warnings.find((w) => w.category === category)?.examples ?? [];
const refused = (report: ImportReport) => warned(report, "Records the database refused");

/** Which of these an import added records of. */
const added = (report: ImportReport, entities: ReadonlyArray<string>) =>
  report.tallies.filter((t) => entities.includes(t.entity) && t.inserted > 0);

const orderCustomer = (ids: Ids) =>
  sql`SELECT customer_code AS code FROM sales_orders WHERE order_no = ${ids.orderNo}`;

/** Rows the snapshot's records own, counted per table. */
const footprint = (ids: Ids) => {
  const board = `${ids.grade}-0768x1280`;
  return Effect.map(
    sql<{ customers: number; crmTasks: number }>`
      WITH item AS (SELECT id FROM parts WHERE part_no IN (${ids.itemNo}, ${board})),
        invoice AS (SELECT id FROM invoices
                    WHERE invoice_no IN (${ids.despatchNo}, ${ids.manualInvoiceNo}))
      SELECT
        (SELECT count(*)::int FROM customers
         WHERE code IN (${ids.customer}, ${ids.prospect})) AS customers,
        (SELECT count(*)::int FROM contacts
         WHERE customer_code IN (${ids.customer}, ${ids.prospect})) AS contacts,
        (SELECT count(*)::int FROM sales_order_lines WHERE order_no = ${ids.orderNo}) AS lines,
        (SELECT count(*)::int FROM job_operations WHERE wo_no = ${ids.orderNo}) AS ops,
        (SELECT count(*)::int FROM purchase_order_lines
         WHERE po_no IN (${ids.boardPo}, ${ids.sundryPo})) AS "poLines",
        (SELECT count(*)::int FROM goods_receipt_lines WHERE grn_no = ${ids.grnNo}) AS "grnLines",
        (SELECT count(*)::int FROM pallets WHERE part_id IN (TABLE item)) AS pallets,
        (SELECT count(*)::int FROM stock_movements WHERE part_id IN (TABLE item)) AS movements,
        (SELECT count(*)::int FROM despatch_lines
         WHERE despatch_no = ${ids.despatchNo}) AS "despatchLines",
        (SELECT count(*)::int FROM invoice_lines WHERE invoice_id IN (TABLE invoice)) AS "invoiceLines",
        (SELECT count(*)::int FROM crm_tasks WHERE customer_code = ${ids.customer}) AS "crmTasks",
        (SELECT count(*)::int FROM calendar_days
         WHERE machine_code = ${ids.machine}) AS "calendarDays"`,
    ([counts]) => counts!,
  );
};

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

layer(testLayer(Layer.merge(RpcHandlers, OrderlineImport.layer)), { timeout: 60_000 })(
  "OrderlineBOX import",
  (it) => {
    it("loads a snapshot that reads back through the RPCs, and loads again unchanged", function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);

      const report = yield* runImport({ input });
      expect(refused(report)).toEqual([]);
      expect(report.dryRun).toBe(false);

      // OrderlineBOX's lot (per 99999) is RL One's lot (per 0); a case (per 0 there) is per one.
      const units = yield* sql<{ code: string; per: number }>`
      SELECT code, (attributes ->> 'perValue')::float8 AS per FROM reference_codes
      WHERE kind = 'unit' AND code IN (${ids.lotUnit}, ${ids.caseUnit})`;
      expect(Object.fromEntries(units.map((u) => [u.code, u.per]))).toEqual({
        [ids.lotUnit]: 0,
        [ids.caseUnit]: 1,
      });

      // Accounts.
      expect(yield* rpc.getCustomer({ code: ids.customer })).toMatchObject({
        name: "ZZ Test Box Co",
        repCode: ids.rep,
        taxCode: ids.tax,
        creditLimit: 5000,
        addressLines: ["1 Test Road"],
      });
      const [contact] = yield* rpc.listContacts({ customerCode: ids.customer });
      expect(contact).toMatchObject({
        jobTitle: "Buyer",
        position: "Head of purchasing",
        fax: "555-0199",
      });
      const prospect = yield* rpc.getCustomer({ code: ids.prospect });
      expect(prospect.accountType).toBe("prospect");
      expect((yield* rpc.getSupplier({ code: ids.supplier })).name).toBe("ZZ Board Mill");
      const [seller] = yield* rpc.listSupplierContacts({ supplierCode: ids.supplier });
      expect([seller?.surname, seller?.fax]).toEqual(["Seller", "555-0198"]);

      // The spec, its prices and route (the ISM pseudo-machine is dropped).
      const spec = yield* rpc.getSpec({ specNo: ids.itemNo });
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
      expect(warned(report, SPEC_SIZE_WARNING)).toEqual([
        `${ids.specNo}: length scores total 37", blank is 38"`,
      ]);

      // The order keeps OrderlineBOX's number, prices, despatched quantities and jobs.
      const order = yield* rpc.getSalesOrder({ orderNo: ids.orderNo });
      expect(order).toMatchObject({ customerPo: "ZZPO-1", orderDate: "2033-01-02" });
      expect(order.deliveryAddressId).not.toBeNull();
      const partNo = ids.itemNo;
      const [job1, job2] = [ids.orderNo, ids.orderNo * 100 + 2];
      expect(order.lines).toMatchObject([
        { lineNo: 1, partNo, quantity: 1000, price: 1.5, despatchedQty: 400, worksOrderNo: job1 },
        { lineNo: 2, partNo, quantity: 500, price: 2, despatchedQty: 0, worksOrderNo: job2 },
      ]);
      // Its charges: the one-off with a value is still to bill, the one at 0 has been.
      const charges = () =>
        Effect.map(rpc.getSalesOrder({ orderNo: ids.orderNo }), (o) =>
          o.charges.map((c) => [c.description, c.value, c.recurring, c.invoiced]),
        );
      expect(yield* charges()).toEqual([
        ["ZZ pallets", 12, true, false],
        ["ZZ steel die", 465, false, false],
        ["ZZ print plate", 0, false, true],
      ]);
      // RL One bills the die; loading the snapshot again must not make it billable twice.
      yield* sql`UPDATE sales_order_charges SET invoiced = true
                 WHERE order_no = ${ids.orderNo} AND description = 'ZZ steel die'`;
      const job = yield* rpc.getWorksOrder({ woNo: job1 });
      expect(job).toMatchObject({
        status: "in_progress",
        jobNotes: "ZZ run on the night shift",
        specialRequirements: "ZZ no strapping",
      });
      expect(job.operations).toMatchObject([
        { seq: 10, machineCode: ids.machine, bookedQty: 400, outsideProcessCode: null },
        { seq: 30, machineCode: ids.outside, bookedQty: 0, outsideProcessCode: ids.outside },
      ]);
      expect(job.operations[1]!.plannedOn).toBeNull();

      // Purchasing and goods-in.
      const po = yield* rpc.getPurchaseOrder({ poNo: ids.boardPo });
      expect(po.type).toBe("board");
      expect(po.lines.map((l) => [l.priceBasis, l.quantity, l.receivedQty, l.status])).toEqual([
        ["per_msf", 1000, 600, "part_received"],
      ]);
      expect(po.receipts.map((r) => r.grnNo)).toEqual([ids.grnNo]);
      const sundry = yield* rpc.getPurchaseOrder({ poNo: ids.sundryPo });
      expect(sundry.type).toBe("sundry");
      expect(sundry.lines[0]!.partId).toBeNull();

      // Stock: two finished pallets and one of board, with opening movements.
      const pallets = yield* rpc.listPallets({ partId: order.lines[0]!.partId });
      expect(pallets.map((p) => p.quantity).sort()).toEqual([200, 300]);

      // The despatch and the invoice that shares its number.
      const note = yield* rpc.getDespatch({ despatchNo: ids.despatchNo });
      expect(note.lines).toMatchObject([{ orderNo: ids.orderNo, lineNo: 1, quantity: 400 }]);
      const invoice = yield* rpc.getInvoice({ invoiceNo: ids.despatchNo });
      expect(invoice).toMatchObject({ type: "invoice", status: "issued", total: 630 });
      expect(
        invoice.lines.map((l) => [l.taxCode, l.taxRatePct, l.despatchLineId !== null]),
      ).toEqual([[ids.tax, 5, true]]);
      // The customer's code, made with no rate, takes the rate its invoices charged, so new
      // invoices on it are taxed (issuing refuses a code with no rate).
      const taxCode = yield* sql`
      SELECT (attributes ->> 'ratePct')::float8 AS rate FROM reference_codes
      WHERE kind = 'tax_code' AND code = ${ids.tax}`;
      expect(taxCode).toEqual([{ rate: 5 }]);
      expect(yield* rpc.getInvoice({ invoiceNo: ids.manualInvoiceNo })).toMatchObject({
        type: "manual_invoice",
        status: "pending",
      });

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
      const counted = ["customers", "sales_orders", "sales_order_lines", "pallets", "invoices"];
      expect(added(again, counted)).toEqual([]);
      // The die RL One billed stays billed.
      expect(yield* charges()).toEqual([
        ["ZZ pallets", 12, true, false],
        ["ZZ steel die", 465, false, true],
        ["ZZ print plate", 0, false, true],
      ]);
      // A charge staff take off the order stays off, and so does a CRM task they delete.
      yield* sql`DELETE FROM sales_order_charges
                 WHERE order_no = ${ids.orderNo} AND description = 'ZZ pallets'`;
      yield* sql`DELETE FROM crm_tasks WHERE customer_code = ${ids.customer}`;
      yield* runImport({ input });
      expect((yield* charges()).map(([description]) => description)).toEqual([
        "ZZ steel die",
        "ZZ print plate",
      ]);
      expect((yield* footprint(ids)).crmTasks).toBe(0);
    });

    it("moves every number series past the numbers it imports", function* () {
      const ids = yield* makeIds;
      const report = yield* runImport({ input: writeSnapshot(ids) });
      expect(refused(report)).toEqual([]);
      expect(yield* nextValue("sales_order")).toBeGreaterThan(ids.orderNo);
      expect(yield* nextValue("purchase")).toBeGreaterThan(ids.boardPo);
      expect(yield* nextValue("grn")).toBeGreaterThan(ids.grnNo);
      // The next number each series hands out is free.
      const orderNo = yield* reserve("sales_order");
      expect(yield* sql`SELECT 1 FROM sales_orders WHERE order_no = ${orderNo}`).toEqual([]);
    });

    it("numbers specs with no clear old item number, and leaves every number alone after", function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);
      const addSpec = (specNo: number, version: number, customer_ref: string) =>
        putInto(input)("specs", String(specNo), {
          spec: { spec_ref: String(specNo), version, customer: ids.customer, customer_ref },
          prices: { prices: [] },
        });
      // Two parts of one set share a number, and one spec has only the customer's own.
      const [plain, top, bottom] = [1, 2, 3].map((n) => ids.specNo + n) as [number, number, number];
      addSpec(plain, 3, "98765 Pad");
      addSpec(top, 1, `${ids.letters}7C Top`);
      addSpec(bottom, 1, `${ids.letters}7C Bottom`);

      const numbers = sql<{ specNo: number; itemNo: string; partNo: string }>`
        SELECT s.spec_no AS "specNo", s.item_no AS "itemNo", p.part_no AS "partNo"
        FROM specs s JOIN spec_versions v ON v.spec_id = s.id
        JOIN parts p ON p.spec_version_id = v.id
        WHERE s.spec_no BETWEEN ${ids.specNo} AND ${bottom} ORDER BY s.spec_no
      `;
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
      const next = yield* rpc.createSpec({ customerCode: ids.customer });
      expect(next.specNo).toBe(`${ids.letters}1001`);

      // Loading again changes no number, and one left from before items had numbers gets its own.
      yield* sql`UPDATE specs SET item_no = spec_no::text WHERE spec_no = ${top}`;
      yield* sql`UPDATE parts SET part_no = ${`${top}`} WHERE part_no = ${`${ids.letters}7C-001`}`;
      expect(refused(yield* runImport({ input }))).toEqual([]);
      expect(yield* numbers).toEqual(expected);
    });

    it("a dry run reports the load and leaves nothing behind", function* () {
      const ids = yield* makeIds;
      const report = yield* runImport({ input: writeSnapshot(ids), dryRun: true });
      expect(report.dryRun).toBe(true);
      expect(refused(report)).toEqual([]);
      expect(report.tallies.find((t) => t.entity === "sales_orders")?.inserted).toBe(1);
      expect(yield* footprint(ids)).toMatchObject({ customers: 0, lines: 0, pallets: 0 });
      expect(yield* nextValue("sales_order")).toBeLessThanOrEqual(ids.orderNo);
    });

    it("never overwrites a record made in RL One", function* () {
      const ids = yield* makeIds;
      yield* fixtures.customer(ids.customer, { name: "Made in RL One" });
      const report = yield* runImport({
        input: writeSnapshot(ids, { customerName: "From OrderlineBOX" }),
      });
      expect((yield* rpc.getCustomer({ code: ids.customer })).name).toBe("Made in RL One");
      expect(warned(report, "Already in RL One, not from an import (left as is)")).toContain(
        `customer ${ids.customer}`,
      );

      // OrderlineBOX's records are on that account all the same. Its code changed in RL One, the
      // next import still finds it: no second account under the old code takes them back.
      expect(yield* orderCustomer(ids)).toEqual([{ code: ids.customer }]);
      const newCode = zz("N") as CustomerCode;
      yield* rpc.renameCustomer({ code: ids.customer, newCode });
      yield* runImport({ input: writeSnapshot(ids, { customerName: "From OrderlineBOX" }) });
      expect(yield* orderCustomer(ids)).toEqual([{ code: newCode }]);
      expect((yield* rpc.getCustomer({ code: newCode })).name).toBe("Made in RL One");
      yield* rpc.getCustomer({ code: ids.customer }).pipe(refusedAs("CustomerNotFound"));
    });

    it("finds an account again after its code was changed in RL One", function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);
      yield* runImport({ input });
      const before = yield* footprint(ids);
      const supplierRows = (code: string) =>
        Effect.map(
          sql<{ suppliers: number; contacts: number; orders: number }>`SELECT
          (SELECT count(*)::int FROM suppliers WHERE code = ${code}) AS suppliers,
          (SELECT count(*)::int FROM supplier_contacts WHERE supplier_code = ${code}) AS contacts,
          (SELECT count(*)::int FROM purchase_orders WHERE supplier_code = ${code}) AS orders`,
          ([counts]) => counts!,
        );
      const supplierBefore = yield* supplierRows(ids.supplier);
      expect(supplierBefore.suppliers).toBe(1);
      expect(supplierBefore.orders).toBeGreaterThan(0);

      // Staff correct both codes in RL One; OrderlineBOX goes on sending the old ones.
      const renamed = { ...ids, customer: zz("N") as CustomerCode, supplier: zz("W") };
      yield* rpc.renameCustomer({ code: ids.customer, newCode: renamed.customer });
      yield* rpc.renameSupplier({ code: ids.supplier, newCode: renamed.supplier });

      const again = yield* runImport({ input: writeSnapshot(ids, { customerName: "ZZ Renamed" }) });
      expect(refused(again)).toEqual([]);
      // Still one account each, under the new code, with nothing added to it or left behind.
      expect(yield* footprint(renamed)).toEqual(before);
      expect(yield* footprint(ids)).toMatchObject({ customers: 1, contacts: 1, crmTasks: 0 });
      expect(yield* supplierRows(renamed.supplier)).toEqual(supplierBefore);
      expect(yield* supplierRows(ids.supplier)).toEqual({ suppliers: 0, contacts: 0, orders: 0 });
      const accounts = ["customers", "suppliers", "contacts", "supplier_contacts"];
      expect(added(again, accounts)).toEqual([]);
      // The old system's details still reach the renamed account, and its records stay on it.
      expect((yield* rpc.getCustomer({ code: renamed.customer })).name).toBe("ZZ Renamed");
      expect(yield* orderCustomer(ids)).toEqual([{ code: renamed.customer }]);
      const renames = warned(again, "Accounts renamed in RL One (imported under their new code)");
      expect(renames).toEqual(
        expect.arrayContaining([
          `customer ${ids.customer} -> ${renamed.customer}`,
          `supplier ${ids.supplier} -> ${renamed.supplier}`,
        ]),
      );

      // Renamed once more, the first code still leads to the account; renamed back, it is its own.
      const third = { ...ids, customer: zz("N") as CustomerCode };
      yield* rpc.renameCustomer({
        code: renamed.customer,
        newCode: third.customer,
      });
      yield* runImport({ input });
      expect(yield* footprint(third)).toEqual(before);
      expect((yield* footprint(renamed)).customers).toBe(1);
      yield* rpc.renameCustomer({ code: third.customer, newCode: ids.customer });
      yield* runImport({ input });
      expect(yield* footprint(ids)).toEqual(before);
      expect((yield* footprint(third)).customers).toBe(1);

      // A prospect RL One made a customer, under a new code, stays that customer: OrderlineBOX
      // goes on sending it as a prospect under the old code.
      const converted = zz("C") as CustomerCode;
      yield* rpc.convertProspect({
        code: ids.prospect,
        newCode: converted,
        overrideMissingChecks: true,
        taxCode: ids.tax,
      });
      const afterConvert = yield* runImport({ input });
      expect(refused(afterConvert)).toEqual([]);
      const account = yield* rpc.getCustomer({ code: converted });
      expect(account).toMatchObject({ accountType: "customer", taxCode: ids.tax });
      expect(yield* sql`SELECT code FROM customers WHERE code = ${ids.prospect}`).toEqual([]);
      expect(
        warned(afterConvert, "Prospects made customers in RL One (left as customers)"),
      ).toContain(`prospect ${ids.prospect}`);
    });

    it("reads the archive stages and checks the load against OrderlineBOX's reports", function* () {
      const ids = yield* makeIds;
      const input = writeSnapshot(ids);
      const put = putInto(input);
      const part = `${ids.specNo}.001`;
      const hashed = zz("H") as CustomerCode;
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

      const lines = yield* sql`
      SELECT line_no, status, due_on::text AS due FROM sales_order_lines
      WHERE order_no = ${ids.orderNo} ORDER BY line_no`;
      expect(lines).toEqual([
        { line_no: 1, status: "open", due: "2033-02-01" },
        { line_no: 2, status: "complete", due: "2033-02-15" },
      ]);

      expect((yield* rpc.getCustomer({ code: hashed })).name).toBe("ZZ Hashed Code Ltd");
      expect(warned(report, "Account codes changed to fit RL One")).toContain(
        `customer #${hashed} -> ${hashed}`,
      );

      const parts = yield* sql`
      SELECT part_no, min_stock::float8 AS min_stock FROM parts
      WHERE part_no IN (${ids.itemNo}, ${`${ids.grade}-0640x0768`}) ORDER BY min_stock DESC`;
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
      const bothSay = (n: number) => ({ orderline: n, rlOne: n, differences: 0 });
      expect(checked("Open order lines")).toMatchObject(bothSay(1));
      expect(checked("Open order value")).toMatchObject(bothSay(900));
      expect(checked("Open purchase orders")).toMatchObject(bothSay(2));
      expect(checked("Open purchase order value")?.differences).toBe(0);
      expect(checked("Stock (units, all parts)")).toMatchObject(bothSay(1100));
      expect(checked("Invoices awaiting print")).toMatchObject(bothSay(1));
      expect(checked("Customers and prospects")).toMatchObject(bothSay(3));
      expect(checked("POs named on order lines")?.examples).toEqual([
        `PO ${missingPo} not read (named on ${ids.orderNo}/01)`,
      ]);
    });

    it("refuses a snapshot whose extraction did not finish", function* () {
      const ids = yield* makeIds;
      yield* runImport({ input: writeSnapshot(ids, { complete: false }) }).pipe(
        refusedAs("OrderlineImportError"),
      );
    });
  },
);
