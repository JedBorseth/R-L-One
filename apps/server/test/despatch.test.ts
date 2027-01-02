import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { maxQuantityFor } from "../src/despatch/DespatchService.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import {
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

const Rows = <S extends Schema.Top>(schema: S) => Schema.decodeUnknownEffect(Schema.Array(schema));
const decodeIds = Rows(Schema.Struct({ id: Schema.Int }));

/** A customer with a 13% tax code and a finished part; returns both. */
const customerWithPart = (options: { creditStatus?: string } = {}) =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    if (options.creditStatus) {
      yield* sql`UPDATE customers SET credit_status = ${options.creditStatus} WHERE code = ${customerCode}`;
    }
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    return { customerCode, partId, taxCode };
  });

/** A sales order with lines (and a job per line when asked). */
const salesOrder = (
  customerCode: string,
  lines: ReadonlyArray<{
    partId: number;
    quantity: number;
    price: number;
    priceUnitCode?: string;
    dueOn?: string;
    withJob?: boolean;
    orderType?: string;
  }>,
  charges: ReadonlyArray<{ description: string; value: number; recurring: boolean }> = [],
  deliveryAddressId: number | null = null,
) =>
  Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po, delivery_address_id)
      VALUES (${orderNo}, ${customerCode}, 'PO-ZZ1', ${deliveryAddressId})
    `;
    const result: Array<{ lineId: number; woNo: number | null }> = [];
    for (const [index, line] of lines.entries()) {
      const lineNo = index + 1;
      const [row] = yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       price_unit_code, cost_price, due_on)
        VALUES (${orderNo}, ${lineNo}, ${line.partId}, ${line.orderType ?? "sales_and_works"},
                ${line.quantity},
                ${line.price}, ${line.priceUnitCode ?? "EAC"}, 0.5,
                ${line.dueOn ?? "2026-12-01"}::date)
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      let woNo: number | null = null;
      if (line.withJob) {
        woNo = orderNo * 100 + lineNo;
        yield* sql`
          INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
          VALUES (${woNo}, ${row!.id}, ${line.partId}, ${line.quantity}, '2026-12-01')
        `;
      }
      result.push({ lineId: row!.id, woNo });
    }
    for (const charge of charges) {
      yield* sql`
        INSERT INTO sales_order_charges (order_no, description, value, recurring)
        VALUES (${orderNo}, ${charge.description}, ${charge.value}, ${charge.recurring})
      `;
    }
    return { orderNo, lines: result };
  }).pipe(Effect.orDie);

/** A delivery address of the customer, named `name` ("" for none). */
const deliveryAddress = (customerCode: string, number: number, name: string) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city, region)
      VALUES (${customerCode}, ${number}, ${name}, ${["1 ZZ Road"]}, 'Testville', 'BC')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return row!.id;
  }).pipe(Effect.orDie);

const pallet = (partId: number, quantity: number, worksOrderNo: number | null = null) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo,
    });
  });

/** Finished goods job `woNo` booked to stock, held for it. */
const madePallet = (partId: number, quantity: number, woNo: number) =>
  Effect.gen(function* () {
    const [receipt] = yield* sql`
      INSERT INTO job_receipts (wo_no, quantity) VALUES (${woNo}, ${quantity}) RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: woNo,
      sourceJobReceiptId: receipt!.id,
    });
  }).pipe(Effect.orDie);

const palletQty = (palletId: number) =>
  Effect.gen(function* () {
    return (yield* (yield* StockLedger).lockPallet(palletId)).quantity;
  }).pipe(Effect.orDie);

const lineState = (lineId: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql`
      SELECT despatched_qty::float8 AS qty, status FROM sales_order_lines WHERE id = ${lineId}
    `.pipe(Effect.flatMap(Rows(Schema.Struct({ qty: Schema.Number, status: Schema.String }))));
    return row!;
  }).pipe(Effect.orDie);

const orderStatus = (orderNo: number) =>
  Effect.gen(function* () {
    const [row] = yield* sql`SELECT status FROM sales_orders WHERE order_no = ${orderNo}`.pipe(
      Effect.flatMap(Rows(Schema.Struct({ status: Schema.String }))),
    );
    return row!.status;
  }).pipe(Effect.orDie);

const date = (value: string) => value as IsoDate;

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))("despatch RPCs", (it) => {
  it("lists despatchable lines with job and free stock", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, price: 2, withJob: true },
      { partId, quantity: 500, price: 2, dueOn: "2026-12-20" },
    ]);
    yield* pallet(partId, 300, order.lines[0]!.woNo);
    yield* pallet(partId, 120);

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

    const dueSoon = yield* rpc.listDespatchableLines({
      customerCode,
      dueTo: date("2026-12-10"),
    });
    expect(dueSoon).toHaveLength(1);

    // A part with no stock is listed only on request.
    const other = yield* customerWithPart();
    yield* salesOrder(other.customerCode, [{ partId: other.partId, quantity: 10, price: 1 }]);
    expect(yield* rpc.listDespatchableLines({ customerCode: other.customerCode })).toEqual([]);
    const all = yield* rpc.listDespatchableLines({
      customerCode: other.customerCode,
      includeWithoutStock: true,
    });
    expect(all).toHaveLength(1);
  });

  it("despatches, takes stock, closes lines and invoices goods, charges and tax", function* () {
    const { customerCode, partId, taxCode } = yield* customerWithPart();
    const order = yield* salesOrder(
      customerCode,
      [
        { partId, quantity: 1000, price: 1500, priceUnitCode: "THO", withJob: true },
        { partId, quantity: 500, price: 2.5 },
      ],
      [
        { description: "Tooling", value: 250, recurring: false },
        { description: "Carriage", value: 40, recurring: true },
      ],
    );
    const jobPallet = yield* pallet(partId, 600, order.lines[0]!.woNo);
    const freeOld = yield* pallet(partId, 700);
    const freeNew = yield* pallet(partId, 500);

    const despatch = yield* rpc.createDespatch({
      customerCode,
      despatchDate: date("2026-12-11"),
      narrative: "Gate 3",
      haulier: "ZZ Haulage",
      lines: [
        { salesOrderLineId: order.lines[0]!.lineId, quantity: 1000 },
        { salesOrderLineId: order.lines[1]!.lineId, quantity: 200 },
      ],
    });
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
    const tag = zz("N");
    yield* sql`UPDATE customers SET name = ${`${tag} Cartons`} WHERE code = ${customerCode}`;
    for (const search of [customerCode.slice(2).toLowerCase(), `${tag.toLowerCase()} cart`]) {
      const found = yield* rpc.pageDespatches({ search, limit: 500 });
      expect(found.rows.map((d) => d.despatchNo)).toEqual([despatch.despatchNo]);
    }
    expect((yield* rpc.pageDespatches({ search: `${tag} Nowhere` })).rows).toEqual([]);
    yield* sql`UPDATE customers SET name = 'Test Customer' WHERE code = ${customerCode}`;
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
    expect(despatch.lines.map((l) => l.woNo)).toEqual([order.lines[0]!.woNo, null]);
    expect(yield* palletQty(jobPallet)).toBe(0);
    expect(yield* palletQty(freeOld)).toBe(100);
    expect(yield* palletQty(freeNew)).toBe(500);

    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* lineState(order.lines[1]!.lineId)).toEqual({ qty: 200, status: "open" });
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
    expect(
      invoice.lines.map((l) => [l.description, l.quantity, l.goodsValue, l.taxValue, l.isCharge]),
    ).toEqual([
      ["Test RSC", 1000, 1500, 195, false],
      ["Test RSC", 200, 500, 65, false],
      ["Tooling", 1, 250, 32.5, true],
      ["Carriage", 1, 40, 5.2, true],
    ]);
    // The charges print apart from the goods: a gap above the first one only.
    expect(invoice.lines.map((l) => l.spaceBefore)).toEqual([false, false, true, false]);
    expect(invoice.lines[0]!.taxCode).toBe(taxCode);
    expect(invoice.goodsTotal).toBe(2290);
    expect(invoice.taxTotal).toBe(297.7);
    expect(invoice.total).toBe(2587.7);

    // The rest of line 2: the order completes; only the recurring charge comes again.
    const second = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[1]!.lineId, quantity: 300 }],
    });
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
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }]);
    const a = yield* pallet(partId, 50);
    const b = yield* pallet(partId, 50);
    const [address] = yield* sql`
        INSERT INTO delivery_addresses
          (customer_code, number, name, address_lines, city, region, postcode)
        VALUES (${customerCode}, 1, 'Site', ${["1 Test Road"]}, 'Testville', 'BC', 'ZZ1 1ZZ')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
    const key = zz("K");
    const request = {
      customerCode,
      deliveryAddressId: address!.id,
      idempotencyKey: key,
      lines: [
        {
          salesOrderLineId: order.lines[0]!.lineId,
          quantity: 30,
          completeLine: true,
          pallets: [{ palletId: b, quantity: 30 }],
        },
      ],
    };
    const first = yield* rpc.createDespatch(request);
    const again = yield* rpc.createDespatch(request);
    expect(again.despatchNo).toBe(first.despatchNo);
    expect(yield* palletQty(a)).toBe(50);
    expect(yield* palletQty(b)).toBe(20);
    expect(first.deliveryAddress).toMatchObject({
      number: 1,
      addressLines: ["1 Test Road"],
      city: "Testville",
      region: "BC",
      country: "CA",
    });
    // completeLine closes a short line.
    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 30, status: "complete" });
    expect(yield* orderStatus(order.orderNo)).toBe("complete");
  });

  it("records a line closed short on its BOL as the order's own menu does", function* () {
    const sql = yield* SqlClient.SqlClient;
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 1250, price: 1 },
      { partId, quantity: 100, price: 1 },
    ]);
    const [short, full] = order.lines.map((l) => l.lineId);
    yield* pallet(partId, 2000);
    const entries = sql<{ lineId: number; note: string; from: number; to: number }>`
        SELECT sales_order_line_id AS "lineId", note, old_quantity::float8 AS "from",
               new_quantity::float8 AS "to"
        FROM sales_order_line_amendments
        WHERE sales_order_line_id IN ${sql.in([short!, full!])}`;

    // Shipped in part with the rest to follow: the line has not ended.
    yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: short!, quantity: 1000, completeLine: false }],
    });
    expect(yield* entries).toEqual([]);

    yield* rpc.createDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: short!, quantity: 100, completeLine: true },
        { salesOrderLineId: full!, quantity: 100 },
      ],
    });
    expect(yield* entries).toEqual([
      { lineId: short, note: "Closed 150 short of 1,250", from: 1250, to: 1250 },
    ]);
  });

  it("ships whole and part quantities from several pallets, oldest first", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 1000, price: 1 }]);
    const pallets = [
      yield* pallet(partId, 312),
      yield* pallet(partId, 0.56),
      yield* pallet(partId, 90),
    ];
    const despatch = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 350 }],
    });
    const taken = yield* sql`
        SELECT dp.pallet_id AS id, dp.quantity::float8 AS quantity
        FROM despatch_pallets dp JOIN despatch_lines dl ON dl.id = dp.despatch_line_id
        WHERE dl.despatch_no = ${despatch.despatchNo} ORDER BY dp.pallet_id
      `.pipe(Effect.flatMap(Rows(Schema.Struct({ id: Schema.Int, quantity: Schema.Number }))));
    expect(taken).toEqual([
      { id: pallets[0], quantity: 312 },
      { id: pallets[1], quantity: 0.56 },
      { id: pallets[2], quantity: 37.44 },
    ]);
    expect(yield* palletQty(pallets[2]!)).toBe(52.56);
  });

  it("refuses foreign lines and short stock", function* () {
    const stopped = yield* customerWithPart({ creditStatus: "on_stop" });
    const stoppedOrder = yield* salesOrder(stopped.customerCode, [
      { partId: stopped.partId, quantity: 10, price: 1 },
    ]);
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1, withJob: true },
    ]);
    yield* rpc
      .createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: stoppedOrder.lines[0]!.lineId, quantity: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    const free = yield* pallet(partId, 500);

    // Stock allocated to another job is not available.
    const other = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1, withJob: true },
    ]);
    const otherJobPallet = yield* pallet(partId, 100, other.lines[0]!.woNo);
    yield* rpc
      .createDespatch({
        customerCode,
        lines: [
          {
            salesOrderLineId: order.lines[0]!.lineId,
            quantity: 10,
            pallets: [{ palletId: otherJobPallet, quantity: 10 }],
          },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));

    // Take the free stock down to 40 and ask for 60.
    yield* (yield* StockLedger)
      .take({ type: "adjustment", palletId: free, quantity: 460, reference: "test" })
      .pipe(Effect.orDie);
    yield* rpc
      .createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 60 }],
      })
      .pipe(refusedAs("InsufficientStock", { requested: 60, available: 40 }));
    // Nothing changed.
    expect(yield* palletQty(free)).toBe(40);
    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 0, status: "open" });
  });

  it("cancels a despatch while its invoice is pending, not once it is issued", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 100, price: 1 }],
      [{ description: "Tooling", value: 75, recurring: false }],
    );
    const stock = yield* pallet(partId, 100);
    const despatch = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }],
    });
    expect(yield* orderStatus(order.orderNo)).toBe("complete");
    expect(yield* palletQty(stock)).toBe(0);

    const cancelled = yield* rpc.cancelDespatch({
      despatchNo: despatch.despatchNo,
      reason: "Wrong lorry",
    });
    expect(cancelled).toMatchObject({ status: "cancelled", invoiceStatus: "void" });
    expect(yield* palletQty(stock)).toBe(100);
    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 0, status: "open" });
    expect(yield* orderStatus(order.orderNo)).toBe("open");
    const [charge] = yield* sql`
        SELECT invoiced FROM sales_order_charges WHERE order_no = ${order.orderNo}
      `.pipe(Effect.flatMap(Rows(Schema.Struct({ invoiced: Schema.Boolean }))));
    expect(charge!.invoiced).toBe(false);
    yield* rpc
      .cancelDespatch({ despatchNo: despatch.despatchNo, reason: "again" })
      .pipe(refusedAs("InvalidState"));

    // Despatch again (the charge comes back), issue, then cancelling is refused.
    const redo = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }],
    });
    expect(redo.invoiceTotal).toBeCloseTo((100 + 75) * 1.13, 2);
    yield* rpc.issueInvoices({ invoiceNos: [redo.invoiceNo!] });
    yield* rpc
      .cancelDespatch({ despatchNo: redo.despatchNo, reason: "late" })
      .pipe(refusedAs("InvalidState"));

    yield* rpc.getDespatch({ despatchNo: 1 }).pipe(refusedAs("NotFound"));
  });

  it("reopens a line closed by a later despatch when an earlier one is cancelled", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 1000, price: 1 }]);
    const lineId = order.lines[0]!.lineId;
    const stock = yield* pallet(partId, 1000);
    const first = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 600 }],
    });
    expect(yield* lineState(lineId)).toEqual({ qty: 600, status: "open" });
    yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 400 }],
    });
    expect(yield* lineState(lineId)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* orderStatus(order.orderNo)).toBe("complete");
    expect(yield* palletQty(stock)).toBe(0);

    // Cancel the first: 600 come back to the pallet and are left to ship again.
    yield* rpc.cancelDespatch({ despatchNo: first.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* lineState(lineId)).toEqual({ qty: 400, status: "open" });
    expect(yield* orderStatus(order.orderNo)).toBe("open");
    expect(yield* palletQty(stock)).toBe(600);
    const [due] = yield* rpc.listDespatchableLines({ customerCode });
    expect(due).toMatchObject({ salesOrderLineId: lineId, outstanding: 600 });
  });

  it("frees what a finished job made over its order once the line has shipped", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 1000, price: 1, withJob: true },
    ]);
    const { lineId, woNo } = order.lines[0]!;
    const first = yield* madePallet(partId, 600, woNo!);
    const over = yield* madePallet(partId, 440, woNo!);
    const heldFor = (palletId: number) =>
      sql<{ job: number | null }>`
          SELECT works_order_no AS job FROM pallets WHERE id = ${palletId}
        `.pipe(
        Effect.map(([row]) => row!.job),
        Effect.orDie,
      );
    yield* rpc.createDespatch({
      customerCode,
      lines: [
        {
          salesOrderLineId: lineId,
          quantity: 600,
          pallets: [{ palletId: first, quantity: 600 }],
        },
      ],
    });
    yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${woNo}`;
    // The line still waits for 400, so the job keeps what it made.
    expect(yield* heldFor(over)).toBe(woNo);

    const last = yield* rpc.createDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: lineId, quantity: 400, pallets: [{ palletId: over, quantity: 400 }] },
      ],
    });
    expect(yield* lineState(lineId)).toEqual({ qty: 1000, status: "complete" });
    expect(yield* palletQty(over)).toBe(40);
    expect(yield* heldFor(over)).toBeNull();

    // Cancelled, the line is open again: what its job made is its again.
    yield* rpc.cancelDespatch({ despatchNo: last.despatchNo, reason: "ZZ wrong truck" });
    expect(yield* palletQty(over)).toBe(440);
    expect(yield* heldFor(over)).toBe(woNo);
  });

  it("keeps the leftovers of a job still running when its line has shipped", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1, withJob: true },
    ]);
    const { lineId, woNo } = order.lines[0]!;
    const stock = yield* pallet(partId, 130, woNo);
    yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 100 }],
    });
    // Completing the job asks where they go: stock, or waste.
    const [row] = yield* sql<{ job: number | null }>`
        SELECT works_order_no AS job FROM pallets WHERE id = ${stock}`;
    expect(row!.job).toBe(woNo);
  });

  it("invoices each line of a despatch of several orders with its own order and PO", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const one = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 100, price: 1 }],
      [{ description: "ZZ plates", value: 50, recurring: false }],
    );
    const two = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }]);
    yield* sql`UPDATE sales_orders SET customer_po = 'PO-ZZ2' WHERE order_no = ${two.orderNo}`;
    // A line's own PO wins over its order's.
    yield* sql`UPDATE sales_order_lines SET customer_po = 'PO-ZZ2-L1' WHERE id = ${two.lines[0]!.lineId}`;
    yield* pallet(partId, 200);
    const despatch = yield* rpc.createDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: one.lines[0]!.lineId, quantity: 100 },
        { salesOrderLineId: two.lines[0]!.lineId, quantity: 100 },
      ],
    });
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
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1, orderType: "works_only" },
      { partId, quantity: 100, price: 2 },
    ]);
    const makeOnly = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 50, price: 1, orderType: "works_only" }],
      [{ description: "ZZ tooling", value: 80, recurring: false }],
    );
    yield* pallet(partId, 250);

    // A despatch of both: only the sales line is invoiced.
    const mixed = yield* rpc.createDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: order.lines[0]!.lineId, quantity: 100 },
        { salesOrderLineId: order.lines[1]!.lineId, quantity: 100 },
      ],
    });
    expect(mixed.lines).toHaveLength(2);
    const invoice = yield* rpc.getInvoice({ invoiceNo: mixed.invoiceNo! });
    expect(invoice.lines.map((l) => l.salesOrderLineId)).toEqual([order.lines[1]!.lineId]);
    expect(invoice.goodsTotal).toBe(200);
    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 100, status: "complete" });

    // Nothing to bill: the despatch raises no invoice, and its order's charges wait.
    const none = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: makeOnly.lines[0]!.lineId, quantity: 50 }],
    });
    expect(none).toMatchObject({ status: "confirmed", invoiceNo: null, invoiceStatus: null });
    const cancelled = yield* rpc.cancelDespatch({
      despatchNo: none.despatchNo,
      reason: "ZZ test",
    });
    expect(cancelled.status).toBe("cancelled");
    expect(yield* lineState(makeOnly.lines[0]!.lineId)).toEqual({ qty: 0, status: "open" });
  });

  it("leaves a cancelled order line cancelled when its despatch is cancelled", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1 },
      { partId, quantity: 100, price: 1 },
    ]);
    yield* pallet(partId, 200);
    const despatch = yield* rpc.createDespatch({
      customerCode,
      lines: [
        { salesOrderLineId: order.lines[0]!.lineId, quantity: 40 },
        { salesOrderLineId: order.lines[1]!.lineId, quantity: 100 },
      ],
    });
    yield* sql`UPDATE sales_order_lines SET status = 'cancelled' WHERE id = ${order.lines[0]!.lineId}`;
    yield* rpc.cancelDespatch({ despatchNo: despatch.despatchNo, reason: "ZZ test" });
    expect(yield* lineState(order.lines[0]!.lineId)).toEqual({ qty: 0, status: "cancelled" });
    expect(yield* lineState(order.lines[1]!.lineId)).toEqual({ qty: 0, status: "open" });
  });

  it("bills a lot price once, on the line's first despatch, taxed where the goods go", function* () {
    const { customerCode, partId, taxCode } = yield* customerWithPart();
    const lowTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const [address] = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, region, tax_code)
        VALUES (${customerCode}, 1, 'Other province', 'AB', ${lowTax})
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 250, priceUnitCode: "LOT" },
    ]);
    yield* pallet(partId, 100);

    // To the account's own address: the customer's tax code.
    const home = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 40 }],
    });
    const homeInvoice = yield* rpc.getInvoice({ invoiceNo: home.invoiceNo! });
    expect(homeInvoice.lines[0]).toMatchObject({ goodsValue: 250, taxCode, taxValue: 32.5 });

    // To the delivery address: its own tax code wins. The lot is already billed.
    const away = yield* rpc.createDespatch({
      customerCode,
      deliveryAddressId: address!.id,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 60 }],
    });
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

    const [stamp] = yield* sql`
        SELECT d.created_by AS "despatchBy", i.created_by AS "invoiceBy"
        FROM despatch_notes d JOIN invoices i ON i.despatch_no = d.despatch_no
        WHERE d.despatch_no = ${away.despatchNo}
      `.pipe(
      Effect.flatMap(Rows(Schema.Struct({ despatchBy: Schema.String, invoiceBy: Schema.String }))),
    );
    expect(stamp).toEqual({ despatchBy: testUser.id, invoiceBy: testUser.id });
  });

  it("ships over the order quantity up to the over/under %, no further", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 1000, price: 1 }]);
    const lineId = order.lines[0]!.lineId;
    yield* pallet(partId, 2000);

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
    yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 400 }],
    });
    const tooMuch = yield* rpc
      .createDespatch({ customerCode, lines: [{ salesOrderLineId: lineId, quantity: 1000 }] })
      .pipe(refusedAs("OverShipment"));
    if (tooMuch._tag !== "OverShipment") return;
    expect(tooMuch).toMatchObject({
      orderNo: order.orderNo,
      lineNo: 1,
      requested: 1000,
      orderedQty: 1000,
    });
    expect(tooMuch.allowed).toBe(Math.floor(10 * (100 + tooMuch.overUnderPct)) - 400);
    expect(yield* lineState(lineId)).toEqual({ qty: 400, status: "open" });

    // 5% over the order quantity is within any allowance the settings hold during tests
    // (other test files change the setting for a moment, so this does not rely on 10%).
    const rest = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 650 }],
    });
    expect(rest.lines[0]!.completeLine).toBe(true);
    expect(yield* lineState(lineId)).toEqual({ qty: 1050, status: "complete" });
    // The invoice charges what shipped, over the order quantity included.
    expect(rest.invoiceTotal).toBeCloseTo(650 * 1.13, 2);
  });

  it("ships whole boxes, but clears the part of one an old shipment left", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 20, price: 1 }]);
    const lineId = order.lines[0]!.lineId;
    yield* pallet(partId, 100);
    const ship = (quantity: number) =>
      rpc.createDespatch({ customerCode, lines: [{ salesOrderLineId: lineId, quantity }] });
    expect(yield* ship(2.5).pipe(Effect.flip)).toMatchObject({
      _tag: "ValidationFailed",
      message: expect.stringContaining("2.5 is not a whole number"),
    });
    yield* sql`UPDATE sales_order_lines SET despatched_qty = 2.5 WHERE id = ${lineId}`;
    expect((yield* ship(17.5)).despatchNo).toBeGreaterThan(0);
  });

  it("ships an exact-quantity line no further than its order quantity", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }]);
    const lineId = order.lines[0]!.lineId;
    yield* sql`
        UPDATE sales_order_lines SET exact_qty = true, disposable_pallets = true
        WHERE id = ${lineId}
      `;
    yield* pallet(partId, 200);
    const [ready] = yield* rpc.listDespatchableLines({ customerCode });
    expect(ready).toMatchObject({ exactQty: true, overUnderPct: 0, maxQuantity: 100 });
    yield* rpc
      .createDespatch({ customerCode, lines: [{ salesOrderLineId: lineId, quantity: 101 }] })
      .pipe(refusedAs("OverShipment", { allowed: 100, overUnderPct: 0 }));
    const shipped = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: lineId, quantity: 100 }],
    });
    expect(shipped.lines[0]).toMatchObject({ completeLine: true, disposablePallets: true });
  });

  it("bills a lot again once its goods have all come back and been credited", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 250, priceUnitCode: "LOT" },
      { partId, quantity: 100, price: 300, priceUnitCode: "LOT" },
      { partId, quantity: 100, price: 500, priceUnitCode: "LOT" },
      { partId, quantity: 100, price: 600, priceUnitCode: "LOT" },
    ]);
    yield* pallet(partId, 400);
    const ship = (quantity: number) =>
      rpc.createDespatch({
        customerCode,
        lines: order.lines.map((l) => ({ salesOrderLineId: l.lineId, quantity })),
      });
    const first = yield* ship(40);
    yield* rpc.issueInvoices({ invoiceNos: [first.invoiceNo!] });
    const billed = yield* rpc.getInvoice({ invoiceNo: first.invoiceNo! });
    expect(billed.lines.map((l) => l.goodsValue)).toEqual([250, 300, 500, 600]);
    // $50 off the third and fourth lines, before their goods come back.
    yield* rpc.createCreditNote({
      invoiceNo: first.invoiceNo!,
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
      invoiceNo: first.invoiceNo!,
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
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 250, priceUnitCode: "LOT" },
    ]);
    const lineId = order.lines[0]!.lineId;
    yield* pallet(partId, 100);
    const ship = (quantity: number) =>
      rpc.createDespatch({ customerCode, lines: [{ salesOrderLineId: lineId, quantity }] });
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
    expect(moved.lines[0]).toMatchObject({ taxValue: 32.5 });
    expect(moved.lines[0]!.description).not.toContain("already invoiced");
    expect(moved.total).toBe(282.5);

    // With no other delivery to carry it, the next one bills it.
    yield* rpc.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ test" });
    const third = yield* ship(100);
    expect(yield* goods(third.invoiceNo!)).toEqual([250, 250, 250]);
  });

  it("prints a BOL blind when asked, and remembers it", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const site = yield* deliveryAddress(customerCode, 1, "ZZ End Customer");
    const order = yield* salesOrder(
      customerCode,
      [
        { partId, quantity: 100, price: 1 },
        { partId, quantity: 100, price: 1 },
      ],
      [],
      site,
    );
    yield* pallet(partId, 200);
    const blind = yield* rpc.createDespatch({
      customerCode,
      blind: true,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }],
    });
    expect(blind.blind).toBe(true);
    // The despatch goes to the order's delivery address without being told.
    expect(blind.deliveryAddress?.name).toBe("ZZ End Customer");
    const plain = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[1]!.lineId, quantity: 100 }],
    });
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
    const { customerCode, partId } = yield* customerWithPart();
    yield* sql`
        UPDATE customers
        SET delivery_method = 'carrier', delivery_window = '07:00-11:30',
            freight_terms = 'collect', call_ahead = true,
            call_ahead_note = 'Call the ZZ dock 30 min out'
        WHERE code = ${customerCode}
      `;
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1 },
      { partId, quantity: 100, price: 1 },
    ]);
    yield* pallet(partId, 200);
    const copied = yield* rpc.createDespatch({
      customerCode,
      haulier: "ZZ Freight",
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }],
    });
    expect(copied).toMatchObject({
      haulier: "ZZ Freight",
      deliveryMethod: "carrier",
      deliveryWindow: "07:00-11:30",
      freightTerms: "collect",
      callAhead: true,
      callAheadNote: "Call the ZZ dock 30 min out",
    });
    // The despatch can go another way than the customer's usual one.
    const own = yield* rpc.createDespatch({
      customerCode,
      deliveryMethod: "own_truck",
      deliveryWindow: "am",
      callAhead: false,
      lines: [{ salesOrderLineId: order.lines[1]!.lineId, quantity: 100 }],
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
    const { customerCode, partId } = yield* customerWithPart();
    const site = yield* deliveryAddress(customerCode, 1, "ZZ End Customer");
    yield* sql`UPDATE delivery_addresses SET always_blind = true WHERE id = ${site}`;
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }], [], site);
    yield* pallet(partId, 100);
    const lines = [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 20 }];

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
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 1000, price: 1 }]);
    yield* pallet(partId, 1000);
    const ship = (quantity: number, completeLine = false) =>
      rpc.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity, completeLine }],
      });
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
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }]);
    const po = zz("PO");
    yield* sql`
        UPDATE sales_orders
        SET special_instructions = 'Tail lift. Ring 604-555-0142.', customer_po = ${po}
        WHERE order_no = ${order.orderNo}
      `;
    yield* sql`
        UPDATE sales_order_lines SET delivery_ref = 'ZZ-DOCK-9' WHERE order_no = ${order.orderNo}
      `;
    yield* pallet(partId, 100);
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
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }],
    });
    const { despatchNo } = yield* rpc.confirmDraftDespatch({ draftNo: draft.draftNo });
    const bol = yield* rpc.getDespatch({ despatchNo });
    expect(bol).toMatchObject({
      proNumber: pro,
      freightBillTo: "ZZ Freight Payers",
      freightClass: "70",
      declaredValue: 1250.5,
      customerPos: [po],
      orderInstructions: [{ orderNo: order.orderNo, text: "Tail lift. Ring 604-555-0142." }],
    });
    expect(bol.lines[0]!.deliveryRef).toBe("ZZ-DOCK-9");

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
    const { customerCode, partId } = yield* customerWithPart();
    const unnamed = yield* deliveryAddress(customerCode, 1, "");
    const home = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 1 }]);
    const away = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 100, price: 1 }],
      [],
      unnamed,
    );
    yield* pallet(partId, 200);

    // To the account's own address, or a delivery address with no name: refused blind.
    for (const order of [home, away]) {
      yield* rpc
        .createDespatch({
          customerCode,
          blind: true,
          lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 50 }],
        })
        .pipe(refusedAs("ValidationFailed", "delivery address with a name"));
    }
    const plain = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: home.lines[0]!.lineId, quantity: 50 }],
    });
    yield* rpc
      .setDespatchBlind({ despatchNo: plain.despatchNo, blind: true })
      .pipe(refusedAs("InvalidState"));
    // Turning blind off is always allowed.
    const off = yield* rpc.setDespatchBlind({ despatchNo: plain.despatchNo, blind: false });
    expect(off.blind).toBe(false);
  });

  it("ships one delivery address per despatch, and taxes at that address", function* () {
    const { customerCode, partId, taxCode } = yield* customerWithPart();
    const lowTax = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const depot = yield* deliveryAddress(customerCode, 1, "ZZ Depot");
    yield* sql`UPDATE delivery_addresses SET tax_code = ${lowTax} WHERE id = ${depot}`;
    const other = yield* deliveryAddress(customerCode, 2, "ZZ Other");
    const home = yield* salesOrder(customerCode, [{ partId, quantity: 10, price: 1 }]);
    const toDepot = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 10, price: 1 }],
      [],
      depot,
    );
    const toOther = yield* salesOrder(
      customerCode,
      [{ partId, quantity: 10, price: 1 }],
      [],
      other,
    );
    yield* pallet(partId, 100);

    const listed = yield* rpc.listDespatchableLines({ customerCode });
    const depotLine = listed.find((l) => l.salesOrderLineId === toDepot.lines[0]!.lineId);
    expect(depotLine).toMatchObject({
      deliveryAddressId: depot,
      deliveryAddressName: "ZZ Depot",
    });
    const homeLine = listed.find((l) => l.salesOrderLineId === home.lines[0]!.lineId);
    expect(homeLine).toMatchObject({ deliveryAddressId: null, deliveryAddressName: null });

    // Lines for different addresses (or an address and the account's own) are refused.
    for (const pair of [
      [home, toDepot],
      [toDepot, toOther],
    ] as const) {
      yield* rpc
        .createDespatch({
          customerCode,
          lines: pair.map((o) => ({ salesOrderLineId: o.lines[0]!.lineId, quantity: 5 })),
        })
        .pipe(refusedAs("ValidationFailed", "different delivery addresses"));
    }
    // Naming another address than the lines go to is refused too.
    yield* rpc
      .createDespatch({
        customerCode,
        deliveryAddressId: other,
        lines: [{ salesOrderLineId: toDepot.lines[0]!.lineId, quantity: 5 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    // Without naming it, the despatch and its invoice go to the lines' address and its tax.
    const shipped = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: toDepot.lines[0]!.lineId, quantity: 10 }],
    });
    expect(shipped.deliveryAddressId).toBe(depot);
    const invoice = yield* rpc.getInvoice({ invoiceNo: shipped.invoiceNo! });
    expect(invoice.lines[0]).toMatchObject({ taxCode: lowTax });
    expect(invoice.lines[0]!.taxCode).not.toBe(taxCode);
  });

  it("stores the signed proof of delivery and lists despatches still without one", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [
      { partId, quantity: 100, price: 1 },
      { partId, quantity: 100, price: 1 },
    ]);
    yield* pallet(partId, 200);
    const ship = (lineId: number) =>
      rpc.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: lineId, quantity: 100 }],
      });
    const first = yield* ship(order.lines[0]!.lineId);
    const second = yield* ship(order.lines[1]!.lineId);
    expect(first.proofOfDelivery).toBeNull();
    expect(first.proofUploadedAt).toBeNull();
    const missingBefore = yield* rpc.listDespatches({ customerCode, missingProof: true });
    expect(missingBefore.map((d) => d.despatchNo)).toEqual([second.despatchNo, first.despatchNo]);
    const pagedBefore = yield* rpc.pageDespatches({ customerCode, missingProof: true });
    expect(pagedBefore.rows.map((d) => d.despatchNo)).toEqual([
      second.despatchNo,
      first.despatchNo,
    ]);
    const ofOrder = yield* rpc.pageDespatches({ orderNo: order.orderNo });
    expect(ofOrder.rows.map((d) => d.despatchNo)).toEqual([second.despatchNo, first.despatchNo]);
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
    const missingAfter = yield* rpc.listDespatches({ customerCode, missingProof: true });
    expect(missingAfter.map((d) => d.despatchNo)).toEqual([second.despatchNo]);
    const pagedAfter = yield* rpc.pageDespatches({ customerCode, missingProof: true });
    expect(pagedAfter.rows.map((d) => d.despatchNo)).toEqual([second.despatchNo]);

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
    const upload = (despatchNo: number, data: Uint8Array, contentType = "image/png" as const) =>
      rpc
        .uploadProofOfDelivery({ despatchNo, fileName: "x.png", contentType, data })
        .pipe(Effect.flip);
    expect((yield* upload(second.despatchNo, pdf))._tag).toBe("ValidationFailed");
    expect((yield* upload(second.despatchNo, new Uint8Array()))._tag).toBe("ValidationFailed");
    const big = new Uint8Array(5 * 1024 * 1024 + 1);
    big.set(png);
    expect((yield* upload(second.despatchNo, big))._tag).toBe("ValidationFailed");
    expect((yield* upload(1, png))._tag).toBe("NotFound");
    yield* rpc.cancelDespatch({ despatchNo: second.despatchNo, reason: "ZZ test" });
    expect((yield* upload(second.despatchNo, png))._tag).toBe("InvalidState");
    // A cancelled despatch is not waiting for a proof of delivery.
    expect(yield* rpc.listDespatches({ customerCode, missingProof: true })).toEqual([]);
    yield* rpc.getProofOfDelivery({ despatchNo: second.despatchNo }).pipe(refusedAs("NotFound"));
  });

  it("shows BOLs without the invoice total to staff who can't see prices", function* () {
    const { customerCode, partId } = yield* customerWithPart();
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 100, price: 2 }]);
    yield* pallet(partId, 100);
    const lines = [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 100 }];

    yield* rpc
      .createDespatch({ customerCode, lines })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden", { permission: "despatch.edit" }));

    const { despatchNo } = yield* rpc.createDespatch({ customerCode, lines });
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
    const { customerCode, partId } = yield* customerWithPart({ creditStatus: "refer" });
    yield* sql`
        UPDATE customers
        SET address_lines = ${["9 ZZ Account St"]}, city = 'Zedton', postcode = 'Z9Z 9Z9',
            phone = '604-555-0100',
            delivery_instructions = 'Dock 2 only. Call 604-555-0199 or zz@example.com first.'
        WHERE code = ${customerCode}
      `;
    const site = yield* deliveryAddress(customerCode, 1, "ZZ Site");
    yield* sql`
        UPDATE delivery_addresses
        SET phone = '604-555-0111', contact_name = 'Zed Dock', contact_email = 'dock@zz.example'
        WHERE id = ${site}
      `;
    const order = yield* salesOrder(customerCode, [{ partId, quantity: 50, price: 1 }], [], site);
    yield* pallet(partId, 50);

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

    const { despatchNo } = yield* rpc.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: order.lines[0]!.lineId, quantity: 50 }],
    });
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
