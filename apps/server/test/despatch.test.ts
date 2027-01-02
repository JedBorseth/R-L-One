import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { maxQuantityFor } from "../src/despatch/shipping.ts";
import { StockLedger } from "../src/shared/index.ts";
import {
  deliveryAddress,
  intoStock,
  madeIntoStock,
  newItem,
  readyToShip,
  salesOrder,
  shipLines,
} from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
  zz,
} from "./support.ts";

const palletQty = (palletId: number) =>
  StockLedger.use((ledger) => ledger.lockPallet(palletId)).pipe(Effect.map((p) => p.quantity));

const lineState = (lineId: number) =>
  sql<{ qty: number; status: string }>`
    SELECT despatched_qty::float8 AS qty, status FROM sales_order_lines WHERE id = ${lineId}
  `.pipe(Effect.map(([line]) => line!));

const jobOn = (palletId: number) =>
  sql<{ job: number | null }>`
    SELECT works_order_no AS job FROM pallets WHERE id = ${palletId}
  `.pipe(Effect.map(([pallet]) => pallet!.job));

const orderStatus = (orderNo: number) =>
  sql<{ status: string }>`SELECT status FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
    Effect.map(([order]) => order!.status),
  );

suite("despatch RPCs", (it) => {
  it("lists despatchable lines with job and free stock", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, price: 2, job: [] },
      { partId, quantity: 500, price: 2, dueOn: "2026-12-20" },
    ]);
    yield* intoStock(partId, 300, { worksOrderNo: order.woNo });
    yield* intoStock(partId, 120);

    const lines = yield* rpc.listDespatchableLines({ customerCode });
    expect(lines.map((l) => l.salesOrderLineId)).toEqual(order.lines.map((l) => l.lineId));
    expect(lines[0]).toMatchObject({
      orderNo: order.orderNo,
      lineNo: 1,
      customerPo: "PO-ZZ1",
      outstanding: 1000,
      worksOrderNo: order.orderNo * 100 + 1,
      allocatedStock: 300,
      freeStock: 120,
      dueOn: "2026-12-01",
    });
    expect(lines[1]).toMatchObject({ allocatedStock: 0, freeStock: 120 });

    const dueSoon = yield* rpc.listDespatchableLines({ customerCode, dueTo: day("2026-12-10") });
    expect(dueSoon).toHaveLength(1);

    // A part with no stock is listed only on request.
    const other = yield* newItem({ taxPct: 5 });
    yield* salesOrder(other.customerCode, [{ partId: other.partId }]);
    expect(yield* rpc.listDespatchableLines({ customerCode: other.customerCode })).toEqual([]);
    const all = yield* rpc.listDespatchableLines({
      customerCode: other.customerCode,
      includeWithoutStock: true,
    });
    expect(all).toHaveLength(1);
  });

  it("despatches, takes stock, closes lines and invoices goods, charges and tax", function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const tag = zz("N");
    const { customerCode, partId } = yield* newItem({
      taxPct: 5,
      customer: { taxCode, name: `${tag} Cartons` },
    });
    const order = yield* salesOrder(
      customerCode,
      [
        { partId, quantity: 1000, price: 1500, priceUnitCode: "THO", job: [] },
        { partId, quantity: 500, price: 2.5 },
      ],
      {
        charges: [
          { description: "Tooling", value: 250, recurring: false },
          { description: "Carriage", value: 40, recurring: true },
        ],
      },
    );
    const [first, rest] = order.lines.map((l) => l.lineId) as [number, number];
    const jobPallet = yield* intoStock(partId, 600, { worksOrderNo: order.woNo });
    const freeOld = yield* intoStock(partId, 700);
    const freeNew = yield* intoStock(partId, 500);

    const despatch = yield* shipLines(
      customerCode,
      [
        [first, 1000],
        [rest, 200],
      ],
      { despatchDate: day("2026-12-11"), narrative: "Gate 3", haulier: "ZZ Haulage" },
    );
    expect(despatch.despatchNo).toBeGreaterThanOrEqual(600001);
    expect(despatch.invoiceNo).toBeGreaterThanOrEqual(500000);
    expect(despatch.invoiceNo).toBeLessThan(600000);
    expect(despatch).toMatchObject({
      status: "confirmed",
      despatchDate: "2026-12-11",
      totalQuantity: 1200,
      lineCount: 2,
      invoiceStatus: "pending",
    });
    // Found on the despatch list by part of the customer's code or name.
    for (const search of [customerCode.slice(2).toLowerCase(), `${tag.toLowerCase()} cart`]) {
      const found = yield* rpc.pageDespatches({ search, limit: 500 });
      expect(found.rows.map((d) => d.despatchNo)).toEqual([despatch.despatchNo]);
    }
    expect((yield* rpc.pageDespatches({ search: `${tag} Nowhere` })).rows).toEqual([]);
    // Job pallet first, then the oldest free pallet.
    // What is left on each pallet: the old free pallet, shipped in part, needs a new load tag.
    // No job booked either in (one is only held for the job), so no job's labels have them.
    expect(despatch.lines[0]!.pallets).toEqual([
      { palletId: jobPallet, quantity: 600, leftOnPallet: 0, madeByWoNo: null },
      { palletId: freeOld, quantity: 400, leftOnPallet: 100, madeByWoNo: null },
    ]);
    expect(despatch.lines[0]!.completeLine).toBe(true);
    expect(despatch.lines[1]!.pallets).toEqual([
      { palletId: freeOld, quantity: 200, leftOnPallet: 100, madeByWoNo: null },
    ]);
    // The despatch note's Job #: the order line's works order, none for a line without one.
    expect(despatch.lines.map((l) => l.woNo)).toEqual([order.woNo, null]);
    expect(yield* palletQty(jobPallet)).toBe(0);
    expect(yield* palletQty(freeOld)).toBe(100);
    expect(yield* palletQty(freeNew)).toBe(500);

    expect(yield* lineState(first)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* lineState(rest)).toEqual({ qty: 200, status: "open" });
    expect(yield* orderStatus(order.orderNo)).toBe("open");

    const invoice = yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! });
    expect(invoice).toMatchObject({
      type: "invoice",
      despatchNo: despatch.despatchNo,
      salesOrderNo: order.orderNo,
      customerPo: "PO-ZZ1",
      invoiceDate: "2026-12-11",
      currencyCode: "CAD",
    });
    expect(invoice.lines).toMatchObject([
      { description: "Test RSC", quantity: 1000, goodsValue: 1500, taxValue: 195, isCharge: false },
      { description: "Test RSC", quantity: 200, goodsValue: 500, taxValue: 65, isCharge: false },
      { description: "Tooling", quantity: 1, goodsValue: 250, taxValue: 32.5, isCharge: true },
      { description: "Carriage", quantity: 1, goodsValue: 40, taxValue: 5.2, isCharge: true },
    ]);
    // The charges print apart from the goods: a gap above the first one only.
    expect(invoice.lines.map((l) => l.spaceBefore)).toEqual([false, false, true, false]);
    expect(invoice.lines[0]!.taxCode).toBe(taxCode);
    expect(invoice).toMatchObject({ goodsTotal: 2290, taxTotal: 297.7, total: 2587.7 });

    // The rest of line 2: the order completes; only the recurring charge comes again.
    const second = yield* shipLines(customerCode, [[rest, 300]]);
    expect(yield* orderStatus(order.orderNo)).toBe("complete");
    const secondInvoice = yield* rpc.getInvoice({ invoiceNo: second.invoiceNo! });
    expect(secondInvoice.lines.map((l) => l.description)).toEqual(["Test RSC", "Carriage"]);
    expect(secondInvoice.goodsTotal).toBe(790);

    const history = yield* rpc.listDespatches({ orderNo: order.orderNo });
    expect(history.map((d) => d.despatchNo)).toEqual([second.despatchNo, despatch.despatchNo]);
    const fetched = yield* rpc.getDespatch({ despatchNo: despatch.despatchNo });
    // What the despatch note prints: the order line's quantity beside what shipped, and the
    // account address the goods went to (no delivery address was named).
    expect(fetched.lines.map((l) => [l.orderedQty, l.quantity])).toEqual([
      [1000, 1000],
      [500, 200],
    ]);
    expect(fetched.deliveryAddress).toBeNull();
    expect(fetched.invoiceAddress.name).toBe(fetched.customerName);
  });

  it("takes the pallets named and returns the same despatch for a retried key", function* () {
    const {
      customerCode,
      partId,
      orderNo,
      lineId,
      palletId: a,
    } = yield* readyToShip([{}], { stock: 50 });
    const b = yield* intoStock(partId, 50);
    const request = shipLines(
      customerCode,
      [[lineId, 30, { completeLine: true, pallets: [{ palletId: b, quantity: 30 }] }]],
      {
        deliveryAddressId: yield* deliveryAddress(customerCode, 1),
        idempotencyKey: zz("K"),
      },
    );
    const first = yield* request;
    expect(yield* request).toMatchObject({ despatchNo: first.despatchNo });
    expect(yield* palletQty(a)).toBe(50);
    expect(yield* palletQty(b)).toBe(20);
    expect(first.deliveryAddress).toMatchObject({
      number: 1,
      addressLines: ["1 ZZ Road"],
      city: "Testville",
      region: "BC",
      country: "CA",
    });
    // completeLine closes a short line.
    expect(yield* lineState(lineId)).toEqual({ qty: 30, status: "complete" });
    expect(yield* orderStatus(orderNo)).toBe("complete");
  });

  it("records a line closed short on its BOL as the order's own menu does", function* () {
    const { customerCode, orderNo, lines } = yield* readyToShip([{ quantity: 1250 }, {}]);
    const [short, full] = lines.map((l) => l.lineId);
    const entries = sql<{ lineId: number; note: string; from: number; to: number }>`
      SELECT a.sales_order_line_id AS "lineId", a.note, a.old_quantity::float8 AS "from",
             a.new_quantity::float8 AS "to"
      FROM sales_order_line_amendments a JOIN sales_order_lines l ON l.id = a.sales_order_line_id
      WHERE l.order_no = ${orderNo}
    `;

    // Shipped in part with the rest to follow: the line has not ended.
    yield* shipLines(customerCode, [[short!, 1000, { completeLine: false }]]);
    expect(yield* entries).toEqual([]);

    yield* shipLines(customerCode, [
      [short!, 100, { completeLine: true }],
      [full!, 100],
    ]);
    expect(yield* entries).toEqual([
      { lineId: short, note: "Closed 150 short of 1,250", from: 1250, to: 1250 },
    ]);
  });

  it("ships whole and part quantities from several pallets, oldest first", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const { lineId } = yield* salesOrder(customerCode, [{ partId, quantity: 1000 }]);
    const pallets = [
      yield* intoStock(partId, 312),
      yield* intoStock(partId, 0.56),
      yield* intoStock(partId, 90),
    ];
    const despatch = yield* shipLines(customerCode, [[lineId, 350]]);
    const taken = yield* sql`
      SELECT dp.pallet_id AS id, dp.quantity::float8 AS quantity
      FROM despatch_pallets dp JOIN despatch_lines dl ON dl.id = dp.despatch_line_id
      WHERE dl.despatch_no = ${despatch.despatchNo} ORDER BY dp.pallet_id
    `;
    expect(taken).toEqual([
      { id: pallets[0], quantity: 312 },
      { id: pallets[1], quantity: 0.56 },
      { id: pallets[2], quantity: 37.44 },
    ]);
    expect(yield* palletQty(pallets[2]!)).toBe(52.56);
  });

  it("refuses foreign lines and short stock", function* () {
    const stopped = yield* newItem({ taxPct: 5, customer: { creditStatus: "on_stop" } });
    const foreign = yield* salesOrder(stopped.customerCode, [{ partId: stopped.partId }]);
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const { lineId } = yield* salesOrder(customerCode, [{ partId, job: [] }]);
    yield* shipLines(customerCode, [[foreign.lineId, 1]]).pipe(refusedAs("ValidationFailed"));

    const free = yield* intoStock(partId, 500);

    // Stock allocated to another job is not available.
    const other = yield* salesOrder(customerCode, [{ partId, job: [] }]);
    const otherJobPallet = yield* intoStock(partId, 100, { worksOrderNo: other.woNo });
    yield* shipLines(customerCode, [
      [lineId, 10, { pallets: [{ palletId: otherJobPallet, quantity: 10 }] }],
    ]).pipe(refusedAs("ValidationFailed"));

    // Take the free stock down to 40 and ask for 60.
    yield* StockLedger.use((ledger) =>
      ledger.take({ type: "adjustment", palletId: free, quantity: 460, reference: "test" }),
    );
    yield* shipLines(customerCode, [[lineId, 60]]).pipe(
      refusedAs("InsufficientStock", { requested: 60, available: 40 }),
    );
    // Nothing changed.
    expect(yield* palletQty(free)).toBe(40);
    expect(yield* lineState(lineId)).toEqual({ qty: 0, status: "open" });
  });

  it("cancels a despatch while its invoice is pending, not once it is issued", function* () {
    const { customerCode, orderNo, lineId, palletId } = yield* readyToShip([{ price: 1 }], {
      taxPct: 13,
      order: { charges: [{ description: "Tooling", value: 75, recurring: false }] },
    });
    const { despatchNo } = yield* shipLines(customerCode, [[lineId, 100]]);
    expect(yield* orderStatus(orderNo)).toBe("complete");
    expect(yield* palletQty(palletId)).toBe(0);

    const cancelled = yield* rpc.cancelDespatch({ despatchNo, reason: "Wrong lorry" });
    expect(cancelled).toMatchObject({ status: "cancelled", invoiceStatus: "void" });
    expect(yield* palletQty(palletId)).toBe(100);
    expect(yield* lineState(lineId)).toEqual({ qty: 0, status: "open" });
    expect(yield* orderStatus(orderNo)).toBe("open");
    expect(
      yield* sql`SELECT invoiced FROM sales_order_charges WHERE order_no = ${orderNo}`,
    ).toEqual([{ invoiced: false }]);
    yield* rpc.cancelDespatch({ despatchNo, reason: "again" }).pipe(refusedAs("InvalidState"));

    // Despatch again (the charge comes back), issue, then cancelling is refused.
    const redo = yield* shipLines(customerCode, [[lineId, 100]]);
    expect(redo.invoiceTotal).toBeCloseTo((100 + 75) * 1.13, 2);
    yield* rpc.issueInvoices({ invoiceNos: [redo.invoiceNo!] });
    yield* rpc
      .cancelDespatch({ despatchNo: redo.despatchNo, reason: "late" })
      .pipe(refusedAs("InvalidState"));

    yield* rpc.getDespatch({ despatchNo: 1 }).pipe(refusedAs("NotFound"));
  });

  it("reopens a line closed by a later despatch when an earlier one is cancelled", function* () {
    const { customerCode, orderNo, lineId, palletId } = yield* readyToShip([{ quantity: 1000 }]);
    const first = yield* shipLines(customerCode, [[lineId, 600]]);
    expect(yield* lineState(lineId)).toEqual({ qty: 600, status: "open" });
    yield* shipLines(customerCode, [[lineId, 400]]);
    expect(yield* lineState(lineId)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* orderStatus(orderNo)).toBe("complete");
    expect(yield* palletQty(palletId)).toBe(0);

    // Cancel the first: 600 come back to the pallet and are left to ship again.
    yield* rpc.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* lineState(lineId)).toEqual({ qty: 400, status: "open" });
    expect(yield* orderStatus(orderNo)).toBe("open");
    expect(yield* palletQty(palletId)).toBe(600);
    const [due] = yield* rpc.listDespatchableLines({ customerCode });
    expect(due).toMatchObject({ salesOrderLineId: lineId, outstanding: 600 });
  });

  it("frees what a finished job made over its order once the line has shipped", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const line = { partId, quantity: 1000, job: [] };
    const { lineId, woNo } = yield* salesOrder(customerCode, [line]);
    const first = yield* madeIntoStock(woNo, partId, 600);
    const over = yield* madeIntoStock(woNo, partId, 440);
    yield* shipLines(customerCode, [
      [lineId, 600, { pallets: [{ palletId: first, quantity: 600 }] }],
    ]);
    yield* update("works_orders", { woNo }, { status: "complete" });
    // The line still waits for 400, so the job keeps what it made.
    expect(yield* jobOn(over)).toBe(woNo);

    const last = yield* shipLines(customerCode, [
      [lineId, 400, { pallets: [{ palletId: over, quantity: 400 }] }],
    ]);
    expect(yield* lineState(lineId)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* palletQty(over)).toBe(40);
    expect(yield* jobOn(over)).toBeNull();

    // Cancelled, the line is open again: what its job made is its again.
    yield* rpc.cancelDespatch({ despatchNo: last.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* palletQty(over)).toBe(440);
    expect(yield* jobOn(over)).toBe(woNo);
  });

  it("keeps the leftovers of a job still running when its line has shipped", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const { lineId, woNo } = yield* salesOrder(customerCode, [{ partId, job: [] }]);
    const stock = yield* intoStock(partId, 130, { worksOrderNo: woNo });
    yield* shipLines(customerCode, [[lineId, 100]]);
    // Completing the job asks where they go: stock, or waste.
    expect(yield* jobOn(stock)).toBe(woNo);
  });

  it("invoices each line of a despatch of several orders with its own order and PO", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const one = yield* salesOrder(customerCode, [{ partId }], {
      charges: [{ description: "ZZ plates", value: 50, recurring: false }],
    });
    // A line's own PO wins over its order's.
    const two = yield* salesOrder(customerCode, [{ partId, customerPo: "PO-ZZ2-L1" }], {
      customerPo: "PO-ZZ2",
    });
    yield* intoStock(partId, 200);
    const despatch = yield* shipLines(customerCode, [
      [one.lineId, 100],
      [two.lineId, 100],
    ]);
    const invoice = yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! });
    expect(invoice).toMatchObject({ salesOrderNo: null, customerPo: "" });
    expect(
      invoice.lines.map((l) => ({ orderNo: l.orderNo, customerPo: l.customerPo, c: l.isCharge })),
    ).toEqual([
      { orderNo: one.orderNo, customerPo: "PO-ZZ1", c: false },
      { orderNo: two.orderNo, customerPo: "PO-ZZ2-L1", c: false },
      { orderNo: one.orderNo, customerPo: "PO-ZZ1", c: true },
    ]);
  });

  it("ships make-only lines without invoicing them", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const order = yield* salesOrder(customerCode, [
      { partId, orderType: "works_only" },
      { partId, price: 2 },
    ]);
    const [made, sold] = order.lines.map((l) => l.lineId) as [number, number];
    const makeOnly = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 50, orderType: "works_only" }],
      { charges: [{ description: "ZZ tooling", value: 80, recurring: false }] },
    );
    yield* intoStock(partId, 250);

    // A despatch of both: only the sales line is invoiced.
    const mixed = yield* shipLines(customerCode, [
      [made, 100],
      [sold, 100],
    ]);
    expect(mixed.lines).toHaveLength(2);
    const invoice = yield* rpc.getInvoice({ invoiceNo: mixed.invoiceNo! });
    expect(invoice.lines.map((l) => l.salesOrderLineId)).toEqual([sold]);
    expect(invoice.goodsTotal).toBe(200);
    expect(yield* lineState(made)).toEqual({ qty: 100, status: "complete" });

    // Nothing to bill: the despatch raises no invoice, and its order's charges wait.
    const none = yield* shipLines(customerCode, [[makeOnly.lineId, 50]]);
    expect(none).toMatchObject({ status: "confirmed", invoiceNo: null, invoiceStatus: null });
    const cancelled = yield* rpc.cancelDespatch({ despatchNo: none.despatchNo, reason: "ZZ test" });
    expect(cancelled.status).toBe("cancelled");
    expect(yield* lineState(makeOnly.lineId)).toEqual({ qty: 0, status: "open" });
  });

  it("leaves a cancelled order line cancelled when its despatch is cancelled", function* () {
    const { customerCode, lines } = yield* readyToShip([{}, {}]);
    const [gone, kept] = lines.map((l) => l.lineId) as [number, number];
    const { despatchNo } = yield* shipLines(customerCode, [
      [gone, 40],
      [kept, 100],
    ]);
    yield* update("sales_order_lines", { id: gone }, { status: "cancelled" });
    yield* rpc.cancelDespatch({ despatchNo, reason: "ZZ test" });
    expect(yield* lineState(gone)).toEqual({ qty: 0, status: "cancelled" });
    expect(yield* lineState(kept)).toEqual({ qty: 0, status: "open" });
  });

  it("bills a lot price once, on the line's first despatch, taxed where the goods go", function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const lowTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const lot = { price: 250, priceUnitCode: "LOT" };
    const { customerCode, lineId } = yield* readyToShip([lot], { customer: { taxCode } });
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, {
      region: "AB",
      taxCode: lowTax,
    });

    // To the account's own address: the customer's tax code.
    const home = yield* shipLines(customerCode, [[lineId, 40]]);
    const homeInvoice = yield* rpc.getInvoice({ invoiceNo: home.invoiceNo! });
    expect(homeInvoice.lines[0]).toMatchObject({ goodsValue: 250, taxCode, taxValue: 32.5 });

    // To the delivery address: its own tax code wins. The lot is already billed.
    const away = yield* shipLines(customerCode, [[lineId, 60]], { deliveryAddressId });
    const awayInvoice = yield* rpc.getInvoice({ invoiceNo: away.invoiceNo! });
    expect(awayInvoice.lines[0]).toMatchObject({
      quantity: 60,
      price: 0,
      goodsValue: 0,
      taxCode: lowTax,
      taxValue: 0,
    });
    expect(awayInvoice.lines[0]!.description).toContain("(lot price already invoiced)");
    expect([homeInvoice.goodsTotal, awayInvoice.goodsTotal]).toEqual([250, 0]);
    expect(awayInvoice).toMatchObject({ status: "pending", issuedAt: null });

    const stamps = yield* sql`
      SELECT d.created_by AS "despatchBy", i.created_by AS "invoiceBy"
      FROM despatch_notes d JOIN invoices i ON i.despatch_no = d.despatch_no
      WHERE d.despatch_no = ${away.despatchNo}
    `;
    expect(stamps).toEqual([{ despatchBy: testUser.id, invoiceBy: testUser.id }]);
  });

  it("ships over the order quantity up to the over/under %, no further", function* () {
    const { customerCode, orderNo, lineId } = yield* readyToShip([{ quantity: 1000, price: 1 }], {
      stock: 2000,
      taxPct: 13,
    });

    // The quoting settings' over/under % (10 unless changed) sets how far over it may go.
    const [ready] = yield* rpc.listDespatchableLines({ customerCode });
    const pct = ready!.overUnderPct;
    expect(pct).toBeGreaterThanOrEqual(0);
    expect(ready!.maxQuantity).toBe(Math.floor(10 * (100 + pct)));
    // Whole boxes ordered: 10% over 85 is 93 boxes, never 93.5.
    expect(maxQuantityFor(85, 0, 10)).toBe(93);
    expect(maxQuantityFor(85, 40, 10)).toBe(53);
    expect(maxQuantityFor(10.5, 0, 10)).toBe(11.55);

    // A part shipment first, then the rest plus the allowance.
    yield* shipLines(customerCode, [[lineId, 400]]);
    const tooMuch = yield* shipLines(customerCode, [[lineId, 1000]]).pipe(
      refusedAs("OverShipment"),
    );
    expect(tooMuch).toMatchObject({ orderNo, lineNo: 1, requested: 1000, orderedQty: 1000 });
    expect(tooMuch.allowed).toBe(Math.floor(10 * (100 + tooMuch.overUnderPct)) - 400);
    expect(yield* lineState(lineId)).toEqual({ qty: 400, status: "open" });

    // 5% over the order quantity is within any allowance the settings hold during tests
    // (other test files change the setting for a moment, so this does not rely on 10%).
    const rest = yield* shipLines(customerCode, [[lineId, 650]]);
    expect(rest.lines[0]!.completeLine).toBe(true);
    expect(yield* lineState(lineId)).toEqual({ qty: 1050, status: "complete" });
    // The invoice charges what shipped, over the order quantity included.
    expect(rest.invoiceTotal).toBeCloseTo(650 * 1.13, 2);
  });

  it("ships whole boxes, but clears the part of one an old shipment left", function* () {
    const { customerCode, lineId } = yield* readyToShip([{ quantity: 20 }], { stock: 100 });
    const ship = (quantity: number) => shipLines(customerCode, [[lineId, quantity]]);
    yield* ship(2.5).pipe(refusedAs("ValidationFailed", "2.5 is not a whole number"));
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 2.5 });
    expect((yield* ship(17.5)).despatchNo).toBeGreaterThan(0);
  });

  it("ships an exact-quantity line no further than its order quantity", function* () {
    const line = { exactQty: true, disposablePallets: true };
    const { customerCode, lineId } = yield* readyToShip([line], { stock: 200 });
    const [ready] = yield* rpc.listDespatchableLines({ customerCode });
    expect(ready).toMatchObject({ exactQty: true, overUnderPct: 0, maxQuantity: 100 });
    yield* shipLines(customerCode, [[lineId, 101]]).pipe(
      refusedAs("OverShipment", { allowed: 100, overUnderPct: 0 }),
    );
    const shipped = yield* shipLines(customerCode, [[lineId, 100]]);
    expect(shipped.lines[0]).toMatchObject({ completeLine: true, disposablePallets: true });
  });

  it("bills a lot again once its goods have all come back and been credited", function* () {
    const { customerCode, lines } = yield* readyToShip(
      [250, 300, 500, 600].map((price) => ({ price, priceUnitCode: "LOT" })),
    );
    const ship = (quantity: number) =>
      shipLines(
        customerCode,
        lines.map((l) => [l.lineId, quantity]),
      );
    const invoiceNo = (yield* ship(40)).invoiceNo!;
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    const billed = yield* rpc.getInvoice({ invoiceNo });
    expect(billed.lines.map((l) => l.goodsValue)).toEqual([250, 300, 500, 600]);
    // $50 off the third and fourth lines, before their goods come back.
    yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ discount",
      goodsBack: "not_returned",
      lines: [
        { invoiceLineId: billed.lines[2]!.id, quantity: 1, price: 50 },
        { invoiceLineId: billed.lines[3]!.id, quantity: 1, price: 50 },
      ],
    });
    // The first and third lines' 40 all come back and are credited in full; the second has
    // its lot price credited (a price credit), with the goods kept; half the fourth's return.
    const credit = yield* rpc.createCreditNote({
      invoiceNo,
      narrative: "ZZ returned",
      goodsBack: "not_returned",
      lines: [
        { invoiceLineId: billed.lines[0]!.id, quantity: 40 },
        { invoiceLineId: billed.lines[1]!.id, quantity: 1, price: 300 },
        { invoiceLineId: billed.lines[2]!.id, quantity: 40 },
        { invoiceLineId: billed.lines[3]!.id, quantity: 20 },
      ],
    });
    expect(credit.lines.map((l) => l.goodsValue)).toEqual([250, 300, 450, 300]);

    const next = yield* ship(60);
    const rebilled = yield* rpc.getInvoice({ invoiceNo: next.invoiceNo! });
    // The returned lots go out for their price again; the price credits stay given.
    expect(rebilled.lines.map((l) => l.goodsValue)).toEqual([250, 0, 500, 0]);
  });

  it("keeps a lot price billed when its first despatch is cancelled", function* () {
    const lot = { price: 250, priceUnitCode: "LOT" };
    const { customerCode, lineId } = yield* readyToShip([lot], { taxPct: 13 });
    const ship = (quantity: number) => shipLines(customerCode, [[lineId, quantity]]);
    const goods = (invoiceNo: number) =>
      rpc
        .getInvoice({ invoiceNo })
        .pipe(Effect.map((i) => [i.lines[0]!.price, i.lines[0]!.goodsValue, i.goodsTotal]));

    const first = yield* ship(30);
    const second = yield* ship(20);
    expect(yield* goods(first.invoiceNo!)).toEqual([250, 250, 250]);
    expect(yield* goods(second.invoiceNo!)).toEqual([0, 0, 0]);

    // The lot moves to the delivery still going out, taxed at its own rate.
    yield* rpc.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ test" });
    expect(yield* goods(second.invoiceNo!)).toEqual([250, 250, 250]);
    const moved = yield* rpc.getInvoice({ invoiceNo: second.invoiceNo! });
    expect(moved).toMatchObject({ lines: [{ taxValue: 32.5 }], total: 282.5 });
    expect(moved.lines[0]!.description).not.toContain("already invoiced");

    // With no other delivery to carry it, the next one bills it.
    yield* rpc.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ test" });
    const third = yield* ship(100);
    expect(yield* goods(third.invoiceNo!)).toEqual([250, 250, 250]);
  });

  it("prints a BOL blind when asked, and remembers it", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, { name: "ZZ End Customer" });
    const order = yield* salesOrder(customerCode, [{ partId }, { partId }], { deliveryAddressId });
    yield* intoStock(partId, 200);
    const blind = yield* shipLines(customerCode, [[order.lineId, 100]], { blind: true });
    // The despatch goes to the order's delivery address without being told.
    expect(blind).toMatchObject({ blind: true, deliveryAddress: { name: "ZZ End Customer" } });
    const plain = yield* shipLines(customerCode, [[order.lines[1]!.lineId, 100]]);
    expect(plain.blind).toBe(false);

    const changed = yield* rpc.setDespatchBlind({ despatchNo: plain.despatchNo, blind: true });
    expect(changed.blind).toBe(true);
    const listed = yield* rpc.listDespatches({ customerCode });
    expect(listed.map((d) => d.blind)).toEqual([true, true]);

    yield* rpc.cancelDespatch({ despatchNo: blind.despatchNo, reason: "ZZ test" });
    yield* rpc
      .setDespatchBlind({ despatchNo: blind.despatchNo, blind: false })
      .pipe(refusedAs("InvalidState"));
    yield* rpc.setDespatchBlind({ despatchNo: 1, blind: true }).pipe(refusedAs("NotFound"));
  });

  it("copies the customer's delivery terms onto a despatch, and changes them there", function* () {
    const customer = {
      deliveryMethod: "carrier",
      deliveryWindow: "07:00-11:30",
      freightTerms: "collect",
      callAhead: true,
      callAheadNote: "Call the ZZ dock 30 min out",
    };
    const { customerCode, lines } = yield* readyToShip([{}, {}], { customer });
    const copied = yield* shipLines(customerCode, [[lines[0]!.lineId, 100]], {
      haulier: "ZZ Freight",
    });
    expect(copied).toMatchObject({ haulier: "ZZ Freight", ...customer });
    // The despatch can go another way than the customer's usual one.
    const own = yield* shipLines(customerCode, [[lines[1]!.lineId, 100]], {
      deliveryMethod: "own_truck",
      deliveryWindow: "am",
      callAhead: false,
    });
    expect(own).toMatchObject({
      deliveryMethod: "own_truck",
      deliveryWindow: "am",
      freightTerms: "collect",
      callAhead: false,
    });
    const ownOnly = yield* rpc.listDespatches({ customerCode, deliveryMethod: "own_truck" });
    expect(ownOnly.map((d) => d.despatchNo)).toEqual([own.despatchNo]);

    const changed = yield* rpc.setDespatchDelivery({
      despatchNo: copied.despatchNo,
      deliveryMethod: "pickup",
      freightTerms: "prepaid",
      haulier: "  ",
    });
    expect(changed).toMatchObject({
      deliveryMethod: "pickup",
      freightTerms: "prepaid",
      haulier: "",
      deliveryWindow: "07:00-11:30",
      callAhead: true,
    });
    // The shop floor sees that a call is needed, not the number.
    yield* rpc.setDespatchDelivery({
      despatchNo: copied.despatchNo,
      callAheadNote: "Call 604-555-0199 first",
    });
    const floor = yield* rpc
      .getDespatch({ despatchNo: copied.despatchNo })
      .pipe(asRoles(["shopfloor"]));
    expect(floor.callAheadNote).toBe("Call [contact hidden] first");
    const [floorRow] = yield* rpc
      .listDespatches({ customerCode, deliveryMethod: "pickup" })
      .pipe(asRoles(["shopfloor"]));
    expect(floorRow?.callAheadNote).toBe("Call [contact hidden] first");
    yield* rpc
      .setDespatchDelivery({ despatchNo: copied.despatchNo, deliveryMethod: "carrier" })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "despatch.edit" }));

    yield* rpc.cancelDespatch({ despatchNo: own.despatchNo, reason: "ZZ test" });
    yield* rpc
      .setDespatchDelivery({ despatchNo: own.despatchNo, deliveryWindow: "pm" })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .setDespatchDelivery({ despatchNo: 1, deliveryWindow: "pm" })
      .pipe(refusedAs("NotFound"));
  });

  it("starts blind for an address that always ships blind", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, { alwaysBlind: true });
    const { lineId } = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId });
    yield* intoStock(partId, 100);
    const lines = [{ salesOrderLineId: lineId, quantity: 20 }];

    expect((yield* rpc.createDespatch({ customerCode, lines })).blind).toBe(true);
    // Staff can still say otherwise for one shipment.
    const plain = yield* rpc.createDespatch({ customerCode, blind: false, lines });
    expect(plain.blind).toBe(false);
    const draft = yield* rpc.createDraftDespatch({ customerCode, lines });
    expect(draft.blind).toBe(true);
    const confirmed = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    expect(confirmed.blind).toBe(true);
  });

  it("says what of a line went before a BOL and what is to follow", function* () {
    const { customerCode, lineId } = yield* readyToShip([{ quantity: 1000 }]);
    const ship = (quantity: number, completeLine = false) =>
      shipLines(customerCode, [[lineId, quantity, { completeLine }]]);
    const progress = (despatchNo: number) =>
      rpc
        .getDespatch({ despatchNo })
        .pipe(Effect.map((d) => [d.lines[0]!.shippedBefore, d.lines[0]!.toFollow]));

    const first = yield* ship(300);
    const second = yield* ship(200);
    expect(yield* progress(first.despatchNo)).toEqual([0, 700]);
    expect(yield* progress(second.despatchNo)).toEqual([300, 500]);

    // A cancelled BOL shipped nothing.
    yield* rpc.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ test" });
    expect(yield* progress(second.despatchNo)).toEqual([0, 800]);

    // Closed 700 short: nothing follows the last, and only it follows the one before.
    const last = yield* ship(100, true);
    expect(yield* progress(last.despatchNo)).toEqual([200, 0]);
    expect(yield* progress(second.despatchNo)).toEqual([0, 100]);
  });

  it("carries the order's shipping notes and the carrier's details onto the BOL", function* () {
    const po = zz("PO");
    const { customerCode, orderNo, lineId } = yield* readyToShip([{ deliveryRef: "ZZ-DOCK-9" }], {
      order: { specialInstructions: "Tail lift. Ring 604-555-0142.", customerPo: po },
    });
    const [shippable] = yield* rpc.listDespatchableLines({ customerCode });
    expect(shippable?.specialInstructions).toBe("Tail lift. Ring 604-555-0142.");

    const pro = zz("PRO");
    const draft = yield* rpc.createDraftDespatch({
      customerCode,
      deliveryMethod: "carrier",
      proNumber: pro,
      freightBillTo: "ZZ Freight Payers",
      freightClass: "70",
      declaredValue: 1250.5,
      lines: [{ salesOrderLineId: lineId, quantity: 100 }],
    });
    const { despatchNo } = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    expect(yield* rpc.getDespatch({ despatchNo })).toMatchObject({
      proNumber: pro,
      freightBillTo: "ZZ Freight Payers",
      freightClass: "70",
      declaredValue: 1250.5,
      customerPos: [po],
      orderInstructions: [{ orderNo, text: "Tail lift. Ring 604-555-0142." }],
      lines: [{ deliveryRef: "ZZ-DOCK-9" }],
    });

    // The carrier's number often comes after it was picked up; the rest stays.
    const changed = yield* rpc.setDespatchDelivery({ despatchNo, proNumber: `${pro}-B` });
    expect(changed).toMatchObject({ proNumber: `${pro}-B`, freightClass: "70" });
    // A form still open on the first number doesn't write over the new one.
    yield* rpc
      .setDespatchDelivery({ despatchNo, proNumber: `${pro}-C`, opened: { proNumber: pro } })
      .pipe(refusedAs("InvalidState", "Someone else changed the PRO number"));
    for (const search of [po, `${pro}-B`]) {
      const found = yield* rpc.pageDespatches({ search });
      expect(found.rows.map((d) => d.despatchNo)).toEqual([despatchNo]);
    }

    const floor = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.orderInstructions[0]?.text).toBe("Tail lift. Ring [contact hidden].");
  });

  it("refuses a blind note that would name the customer", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 5 });
    const unnamed = yield* deliveryAddress(customerCode, 1, { name: "" });
    const home = yield* salesOrder(customerCode, [{ partId }]);
    const away = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId: unnamed });
    yield* intoStock(partId, 200);

    // To the account's own address, or a delivery address with no name: refused blind.
    for (const { lineId } of [home, away]) {
      yield* shipLines(customerCode, [[lineId, 50]], { blind: true }).pipe(
        refusedAs("ValidationFailed", "delivery address with a name"),
      );
    }
    const { despatchNo } = yield* shipLines(customerCode, [[home.lineId, 50]]);
    yield* rpc.setDespatchBlind({ despatchNo, blind: true }).pipe(refusedAs("InvalidState"));
    // Turning blind off is always allowed.
    const off = yield* rpc.setDespatchBlind({ despatchNo, blind: false });
    expect(off.blind).toBe(false);
  });

  it("ships one delivery address per despatch, and taxes at that address", function* () {
    const { customerCode, partId } = yield* newItem({ taxPct: 13 });
    const lowTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const depot = yield* deliveryAddress(customerCode, 1, { name: "ZZ Depot", taxCode: lowTax });
    const other = yield* deliveryAddress(customerCode, 2, { name: "ZZ Other" });
    const home = yield* salesOrder(customerCode, [{ partId }]);
    const toDepot = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId: depot });
    const toOther = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId: other });
    yield* intoStock(partId, 100);

    const listed = yield* rpc.listDespatchableLines({ customerCode });
    const depotLine = listed.find((l) => l.salesOrderLineId === toDepot.lineId);
    expect(depotLine).toMatchObject({ deliveryAddressId: depot, deliveryAddressName: "ZZ Depot" });
    const homeLine = listed.find((l) => l.salesOrderLineId === home.lineId);
    expect(homeLine).toMatchObject({ deliveryAddressId: null, deliveryAddressName: null });

    // Lines for different addresses (or an address and the account's own) are refused.
    for (const second of [home, toOther]) {
      yield* shipLines(customerCode, [
        [toDepot.lineId, 5],
        [second.lineId, 5],
      ]).pipe(refusedAs("ValidationFailed", "different delivery addresses"));
    }
    // Naming another address than the lines go to is refused too.
    yield* shipLines(customerCode, [[toDepot.lineId, 5]], { deliveryAddressId: other }).pipe(
      refusedAs("ValidationFailed"),
    );

    // Without naming it, the despatch and its invoice go to the lines' address and its tax.
    const shipped = yield* shipLines(customerCode, [[toDepot.lineId, 10]]);
    expect(shipped.deliveryAddressId).toBe(depot);
    const invoice = yield* rpc.getInvoice({ invoiceNo: shipped.invoiceNo! });
    expect(invoice.lines[0]).toMatchObject({ taxCode: lowTax });
  });

  it("stores the signed proof of delivery and lists despatches still without one", function* () {
    const { customerCode, orderNo, lines } = yield* readyToShip([{}, {}]);
    const ship = (lineId: number) => shipLines(customerCode, [[lineId, 100]]);
    const first = yield* ship(lines[0]!.lineId);
    const second = yield* ship(lines[1]!.lineId);
    expect(first).toMatchObject({ proofOfDelivery: null, proofUploadedAt: null });
    /** What the list and its pages show without a proof. */
    const missing = Effect.gen(function* () {
      const listed = yield* rpc.listDespatches({ customerCode, missingProof: true });
      const paged = yield* rpc.pageDespatches({ customerCode, missingProof: true });
      return [listed, paged.rows].map((found) => found.map((d) => d.despatchNo));
    });
    const both = [second.despatchNo, first.despatchNo];
    expect(yield* missing).toEqual([both, both]);
    const ofOrder = yield* rpc.pageDespatches({ orderNo });
    expect(ofOrder.rows.map((d) => d.despatchNo)).toEqual(both);
    expect((yield* rpc.pageDespatches({ customerCode, orderNo: 999_999_999 })).rows).toEqual([]);

    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
    const proof = yield* rpc.uploadProofOfDelivery({
      despatchNo: first.despatchNo,
      fileName: "signed-pod.png",
      contentType: "image/png",
      data: png,
    });
    expect(proof).toMatchObject({
      fileName: "signed-pod.png",
      contentType: "image/png",
      sizeBytes: 12,
      uploadedBy: testUser.name,
    });
    const file = yield* rpc.getProofOfDelivery({ despatchNo: first.despatchNo });
    expect(Array.from(file.data)).toEqual(Array.from(png));
    const detail = yield* rpc.getDespatch({ despatchNo: first.despatchNo });
    expect(detail.proofOfDelivery).toMatchObject({ fileName: "signed-pod.png", sizeBytes: 12 });
    expect(detail.proofUploadedAt).toBeInstanceOf(Date);
    expect(yield* missing).toEqual([[second.despatchNo], [second.despatchNo]]);

    // A later upload replaces it.
    const pdf = new TextEncoder().encode("%PDF-1.4 ZZ test");
    yield* rpc.uploadProofOfDelivery({
      despatchNo: first.despatchNo,
      fileName: "rescan.pdf",
      contentType: "application/pdf",
      data: pdf,
    });
    const replaced = yield* rpc.getProofOfDelivery({ despatchNo: first.despatchNo });
    expect(replaced).toMatchObject({ fileName: "rescan.pdf", contentType: "application/pdf" });
    expect(replaced.data.byteLength).toBe(pdf.byteLength);

    // Only real PDFs and images, up to 5 MB, against a despatch that shipped.
    const upload = (despatchNo: number, data: Uint8Array) =>
      rpc.uploadProofOfDelivery({ despatchNo, fileName: "x.png", contentType: "image/png", data });
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(png);
    for (const data of [pdf, new Uint8Array(), big]) {
      yield* upload(second.despatchNo, data).pipe(refusedAs("ValidationFailed"));
    }
    yield* upload(1, png).pipe(refusedAs("NotFound"));
    yield* rpc.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ test" });
    yield* upload(second.despatchNo, png).pipe(refusedAs("InvalidState"));
    // A cancelled despatch is not waiting for a proof of delivery.
    expect(yield* rpc.listDespatches({ customerCode, missingProof: true })).toEqual([]);
    yield* rpc.getProofOfDelivery({ despatchNo: second.despatchNo }).pipe(refusedAs("NotFound"));
  });

  it("shows BOLs without the invoice total to staff who can't see prices", function* () {
    const { customerCode, lineId } = yield* readyToShip([{ price: 2 }], { taxPct: 13 });
    const ship = shipLines(customerCode, [[lineId, 100]]);
    yield* ship.pipe(
      asRoles(["shopfloor"]),
      refusedAs("Forbidden", { permission: "despatch.edit" }),
    );

    const { despatchNo } = yield* ship;
    const floor = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles(["shopfloor"]));
    expect(floor).toMatchObject({ despatchNo, totalQuantity: 100, invoiceTotal: null });
    expect(floor.lines[0]).toMatchObject({ quantity: 100 });
    const [listed] = yield* rpc.listDespatches({ customerCode }).pipe(asRoles(["readonly"]));
    expect(listed).toMatchObject({ despatchNo, invoiceTotal: null });
    // 100 at 2.00 plus 13% tax.
    const office = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles(["accounts"]));
    expect(office.invoiceTotal).toBe(226);
  });

  it("shows the shop floor where goods go by name only, without contact details", function* () {
    const { customerCode, partId } = yield* newItem({
      taxPct: 5,
      customer: {
        creditStatus: "refer",
        addressLines: ["9 ZZ Account St"],
        city: "Zedton",
        postcode: "Z9Z 9Z9",
        phone: "604-555-0100",
        deliveryInstructions: "Dock 2 only. Call 604-555-0199 or zz@example.com first.",
      },
    });
    const deliveryAddressId = yield* deliveryAddress(customerCode, 1, {
      name: "ZZ Site",
      phone: "604-555-0111",
      contactName: "Zed Dock",
      contactEmail: "dock@zz.example",
    });
    const { lineId } = yield* salesOrder(customerCode, [{ partId }], { deliveryAddressId });
    yield* intoStock(partId, 50);

    // The despatch screen's lines: the address's name, no city, no credit standing.
    const floorLines = yield* rpc
      .listDespatchableLines({ customerCode })
      .pipe(asRoles(["shopfloor"]));
    expect(floorLines[0]).toMatchObject({
      customerName: "Test Customer",
      deliveryAddressName: "ZZ Site",
      deliveryAddressCity: "",
      city: "",
      creditStatus: null,
    });
    const officeLines = yield* rpc
      .listDespatchableLines({ customerCode })
      .pipe(asRoles(["purchasing"]));
    expect(officeLines[0]).toMatchObject({
      deliveryAddressCity: "Testville",
      city: "Testville",
      creditStatus: "refer",
    });

    const { despatchNo } = yield* shipLines(customerCode, [[lineId, 50]]);
    yield* rpc.uploadProofOfDelivery({
      despatchNo,
      fileName: "pod.pdf",
      contentType: "application/pdf",
      data: new TextEncoder().encode("%PDF-1.4 ZZ"),
    });

    const floor = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles(["shopfloor"]));
    expect(floor.deliveryAddress).toMatchObject({
      name: "ZZ Site",
      addressLines: [],
      city: "",
      region: "",
      postcode: "",
      phone: "",
      contactName: "",
    });
    expect(floor.invoiceAddress).toMatchObject({
      name: "Test Customer",
      lines: [],
      city: "",
      postcode: "",
      phone: "",
    });
    expect(floor.deliveryInstructions).toBe(
      "Dock 2 only. Call [contact hidden] or [contact hidden] first.",
    );
    // The signed scan can't be blanked, so it isn't sent at all.
    yield* rpc
      .getProofOfDelivery({ despatchNo })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "contacts.view" }));

    // Everyone else, read-only included, still sees them.
    for (const role of ["purchasing", "readonly"] as const) {
      const office = yield* rpc.getDespatch({ despatchNo }).pipe(asRoles([role]));
      expect(office.deliveryAddress).toMatchObject({
        addressLines: ["1 ZZ Road"],
        city: "Testville",
        phone: "604-555-0111",
        contactName: "Zed Dock",
      });
      expect(office.invoiceAddress).toMatchObject({ city: "Zedton", phone: "604-555-0100" });
      expect(office.deliveryInstructions).toContain("604-555-0199");
      const file = yield* rpc.getProofOfDelivery({ despatchNo }).pipe(asRoles([role]));
      expect(file.fileName).toBe("pod.pdf");
    }
  });
});
