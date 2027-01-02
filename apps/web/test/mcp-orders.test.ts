import { beforeAll, describe, expect, it } from "vitest";
import {
  as,
  callRpc,
  day,
  insert,
  listed,
  newCustomer,
  newItem,
  newMachine,
  newSupplier,
  nextNo,
  one,
  pool,
  refused,
  today,
  toolJson,
} from "./support/mcp.ts";

const referenceCode = async (kind: string, code: string, attributes: object = {}) => {
  await pool.query(
    `INSERT INTO reference_codes (kind, code, description, attributes)
     VALUES ($1, $2, 'ZZ MCP orders', $3) ON CONFLICT (kind, code) DO NOTHING`,
    [kind, code, JSON.stringify(attributes)],
  );
  return code;
};

const taxed = async () =>
  newCustomer({ tax_code: await referenceCode("tax_code", "ZZMCPTAX", { ratePct: 5 }) });

/** An approved item of `customerCode`: 500 at 2.00 each, 1000 at 1.50, made on one machine. */
const item = async (customerCode: string) => {
  const { specNo, versionId } = await newItem(customerCode);
  await pool.query(
    `INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
                                  markup_pct, price_each)
     VALUES ($1, 1, 500, 1300, 53.85, 2.00), ($1, 2, 1000, 1000, 50, 1.50)`,
    [versionId],
  );
  await pool.query(
    `INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed,
                                 operators) VALUES ($1, 20, $2, 30, 1000, 2)`,
    [versionId, await newMachine()],
  );
  return specNo;
};

interface Placed {
  readonly orderNo: number;
  readonly lineId: number;
  readonly woNo: number;
}

/** An order for 1,000 of `specNo` with its job, as the order screen raises it. */
const order = async (specNo: string, dueOn: string, more: object = {}): Promise<Placed> => {
  const { order: made, line } = await callRpc(["sales"], "createOrderFromSpec", {
    specNo,
    quantity: 1000,
    dueOn,
    ...more,
  });
  return { orderNo: made.orderNo, lineId: line.id, woNo: line.worksOrderNo };
};

/** An order of a new customer's new item, due in ten days. */
const newOrder = async (more: object = {}) => order(await item(await taxed()), day(10), more);

const quantityOf = async (table: "sales_order_lines" | "purchase_order_lines", id: number) =>
  (
    await one<{ quantity: number }>(
      `SELECT quantity::float8 AS quantity FROM ${table} WHERE id = $1`,
      [id],
    )
  ).quantity;
const partOf = async (lineId: number) =>
  (await one<{ part_id: number }>("SELECT part_id FROM sales_order_lines WHERE id = $1", [lineId]))
    .part_id;

const jobOf = (woNo: number) =>
  one<{ id: number; quantity: number }>(
    `SELECT quantity::float8 AS quantity, due_on::text AS "dueOn" FROM works_orders WHERE wo_no = $1`,
    [woNo],
  );

const sales = as("sales");

describe("the MCP order reads", () => {
  let code: string;
  let specNo: string;
  let late: Placed;
  let dueToday: Placed;
  let dueLater: Placed;
  let shipped: Placed;
  beforeAll(async () => {
    code = await taxed();
    specNo = await item(code);
    late = await order(specNo, day(-3));
    dueToday = await order(specNo, today);
    dueLater = await order(specNo, day(9));
    // Late by its date, but all of it has gone.
    shipped = await order(specNo, day(-5));
    await pool.query("UPDATE sales_order_lines SET despatched_qty = quantity WHERE id = $1", [
      shipped.lineId,
    ]);
  });

  it("lists overdue lines: past their date with something left to ship, and no others", async () => {
    const page = await toolJson(sales, "listOverdueOrderLines", { customerCode: code });
    expect(page.rows).toHaveLength(1);
    expect(page.rows[0]).toMatchObject({
      id: late.lineId,
      orderNo: late.orderNo,
      nextDueOn: day(-3),
      outstandingQty: 1000,
      price: 1.5,
    });
    expect(page.next).toBeNull();
    // What makes it "overdue" can't be argued with.
    const widened = { customerCode: code, dueTo: day(30), outstandingOnly: false };
    expect(await listed(sales, "listOverdueOrderLines", widened)).toEqual([late.lineId]);
  });

  it("judges a line with call-offs by its next instalment, not its own date", async () => {
    const other = await taxed();
    const otherSpec = await item(other);
    const onSchedule = await order(otherSpec, day(-2));
    const behind = await order(otherSpec, day(20));
    const schedule = (lineId: number, dueOn: string) =>
      callRpc(["sales"], "setCallOffs", { lineId, callOffs: [{ dueOn, quantity: 1000 }] });
    await schedule(onSchedule.lineId, day(6));
    await schedule(behind.lineId, day(-1));
    const overdue = () => listed(sales, "listOverdueOrderLines", { customerCode: other });
    expect(await overdue()).toEqual([behind.lineId]);
    // Moving the instalment, not the line, is what makes it on time again.
    await toolJson(sales, "amendOrderLine", { lineId: behind.lineId, dueOn: day(30) });
    expect(await overdue()).toEqual([behind.lineId]);
  });

  it("lists lines due in a period, and an item's whole history", async () => {
    const due = await toolJson(as("production"), "listOrderLines", {
      customerCode: code,
      dueFrom: today,
      dueTo: day(9),
      outstandingOnly: true,
    });
    // Selling prices are hidden from production.
    expect(due.rows).toEqual([
      expect.objectContaining({ id: dueToday.lineId, price: null, lineValue: null }),
      expect.objectContaining({ id: dueLater.lineId }),
    ]);

    const history = await listed(sales, "listOrderLines", { specNo });
    expect(history).toEqual([shipped, late, dueToday, dueLater].map((placed) => placed.lineId));

    // A page at a time.
    const first = await toolJson(sales, "listOrderLines", { specNo, limit: 3 });
    const rest = { specNo, limit: 3, after: first.next };
    expect([
      ...first.rows.map((r: { id: number }) => r.id),
      ...(await listed(sales, "listOrderLines", rest)),
    ]).toEqual(history);
  });

  it("returns 80 order lines without going over the size limit", async () => {
    const page = await toolJson(as("admin"), "listOrderLines", { specNo });
    const perLine = JSON.stringify(page.rows).length / page.rows.length;
    expect(perLine * 80).toBeLessThan(100_000);
  });

  it("finds the orders to acknowledge", async () => {
    const asked = { customerCode: code, awaitingAcknowledgement: true };
    const waiting = () => listed(sales, "searchSalesOrders", asked, "orderNo");
    await callRpc(["sales"], "markOrderAcknowledgementSent", { orderNo: dueLater.orderNo });
    expect(await waiting()).toContain(late.orderNo);
    expect(await waiting()).not.toContain(dueLater.orderNo);
    // Changing what it says puts it back.
    await toolJson(sales, "updateSalesOrder", {
      orderNo: dueLater.orderNo,
      specialInstructions: "ZZ ring the bell",
    });
    expect(await waiting()).toContain(dueLater.orderNo);
  });

  it("reports outstanding orders with free stock and where the job is", async () => {
    const other = await taxed();
    const placed = await order(await item(other), day(4));
    await pool.query(
      `INSERT INTO pallets (part_id, quantity, location_code)
       SELECT $1, 250, code FROM reference_codes WHERE kind = 'location' ORDER BY code LIMIT 1`,
      [await partOf(placed.lineId)],
    );
    const mine = { customerFrom: other, customerTo: other };
    const plain = await toolJson(as("production"), "outstandingOrdersReport", mine);
    expect(plain).toEqual([
      expect.objectContaining({
        lineId: placed.lineId,
        customerName: "ZZ MCP Customer",
        freeStock: 250,
        worksOrderStatus: "open",
        outstandingValue: null,
        routing: [],
      }),
    ]);
  });
});

describe("the MCP invoice reads", () => {
  const raise = async (customerCode: string, invoiceDate: string) =>
    (
      await callRpc(["accounts"], "createManualInvoice", {
        customerCode,
        invoiceDate,
        lines: [{ description: "ZZ plates", quantity: 2, price: 150 }],
      })
    ).invoiceNo as number;

  it("finds invoices by status and date, and gets one", async () => {
    const code = await taxed();
    const older = await raise(code, day(-40));
    const pending = await raise(code, today);
    await callRpc(["accounts"], "issueInvoices", { invoiceNos: [older] });
    const accounts = as("accounts");
    const find = (args: object) =>
      listed(accounts, "listInvoices", { customerCode: code, ...args }, "invoiceNo");
    expect(await find({})).toEqual([pending, older]);
    expect(await find({ status: "pending" })).toEqual([pending]);
    expect(await find({ status: "issued" })).toEqual([older]);
    expect(await find({ from: day(-10) })).toEqual([pending]);

    const invoice = await toolJson(accounts, "getInvoice", { invoiceNo: pending });
    expect(invoice).toMatchObject({ customerCode: code, goodsTotal: 300, status: "pending" });
    expect(invoice.lines).toEqual([expect.objectContaining({ quantity: 2, price: 150 })]);
  });

  it("sums up invoicing without being told the date", async () => {
    const summary = await toolJson(as("accounts"), "invoiceSummary");
    expect(summary.months).toHaveLength(6);
    expect(summary.months.at(-1)).toMatchObject({ month: today.slice(0, 7) });
  });
});

describe("the MCP order changes", () => {
  it("preview, then change, a line's quantity and date, with its job", async () => {
    const placed = await newOrder();
    const change = { lineId: placed.lineId, quantity: 500, dueOn: day(17) };
    await toolJson(sales, "previewOrderLineAmendment", change);
    expect(await jobOf(placed.woNo)).toEqual({ quantity: 1000, dueOn: day(10) });
    const planned = () =>
      one(
        `SELECT array_agg(planned_on::text ORDER BY seq) AS days FROM job_operations WHERE wo_no = $1`,
        [placed.woNo],
      );
    const before = await planned();

    await toolJson(sales, "amendOrderLine", { ...change, note: "ZZ fewer" });
    expect(await planned()).toEqual(before);

    // Again changes nothing more.
    const again = await toolJson(sales, "amendOrderLine", { ...change, note: "ZZ fewer" });
    expect(again.amendments).toHaveLength(1);
  });

  it("ask the person about a quantity far past any before, and take their yes", async () => {
    const placed = await newOrder();
    const change = { lineId: placed.lineId, quantity: 40_000 };
    const lineQty = () => quantityOf("sales_order_lines", placed.lineId);

    const why = "40,000 is 40 times the most ever ordered";
    const asked = await refused(sales, "amendOrderLine", change, why);
    expect(await lineQty()).toBe(1000);
    // A yes to something else is no yes to this.
    await refused(sales, "amendOrderLine", { ...change, saidYesTo: ["Is that right?"] }, why);

    const question = JSON.parse(/saidYesTo: (\[".*?"\])/.exec(asked)![1]!) as string[];
    await toolJson(sales, "amendOrderLine", { ...change, saidYesTo: question });
    expect(await lineQty()).toBe(40_000);
  });

  it("leave a started job alone only when told to", async () => {
    const placed = await newOrder();
    const { id } = await one("SELECT id FROM job_operations WHERE wo_no = $1", [placed.woNo]);
    await callRpc(["production"], "bookProduction", {
      operationId: id,
      goodQty: 10,
      operatorCode: await referenceCode("operator", "ZZMCPOP"),
    });
    const change = { lineId: placed.lineId, quantity: 1200 };
    await refused(sales, "amendOrderLine", change, "has started");
    const alone = { ...change, adjustJobQuantity: false };
    const amended = await toolJson(sales, "amendOrderLine", alone);
    expect(amended.lines[0].quantity).toBe(1200);
    expect((await jobOf(placed.woNo)).quantity).toBe(1000);
  });

  it("leave board on order alone unless it is listed", async () => {
    const placed = await newOrder();
    const poNo = await nextNo("purchase");
    await insert(
      "purchase_orders",
      {
        po_no: poNo,
        type: "board",
        category: "raw_material",
        supplier_code: await newSupplier(),
      },
      "po_no",
    );
    const poLineId = await insert("purchase_order_lines", {
      po_no: poNo,
      line_no: 1,
      part_id: await partOf(placed.lineId),
      description: "ZZ board",
      quantity: 1000,
      works_order_no: placed.woNo,
    });
    await toolJson(sales, "amendOrderLine", { lineId: placed.lineId, quantity: 1500 });
    expect(await quantityOf("purchase_order_lines", poLineId)).toBe(1000);
  });

  it("change an order's PO on its open lines, and its delivery instructions", async () => {
    const placed = await newOrder({ customerPo: "ZZ-OLD" });
    await callRpc(["sales"], "updateOrderLine", { lineId: placed.lineId, customerPo: "ZZ-OWN" });
    const change = { orderNo: placed.orderNo, customerPo: "ZZ-NEW" };
    expect(await toolJson(sales, "updateSalesOrder", change)).toMatchObject({
      customerPo: "ZZ-NEW",
      specialInstructions: "",
      // Even the line that had its own.
      lines: [{ customerPo: "ZZ-NEW" }],
    });
    await refused(as("production"), "updateSalesOrder", change, '"orders.edit"');
  });

  it("replace a line's whole call-off schedule", async () => {
    const placed = await newOrder();
    expect(await toolJson(sales, "listCallOffs", { orderNo: placed.orderNo })).toEqual([]);
    const set = (callOffs: ReadonlyArray<object>) =>
      toolJson(sales, "setCallOffs", { lineId: placed.lineId, callOffs });
    const made = await set([
      { dueOn: day(10), quantity: 400, reference: "ZZ-R1" },
      { dueOn: day(20), quantity: 300, reference: "ZZ-R2" },
    ]);
    expect(made).toMatchObject({ quantity: 1000, scheduledQty: 700, unscheduledQty: 300 });

    // One kept without its reference, one left out, one new.
    await set([
      { id: made.callOffs[0].id, dueOn: day(12), quantity: 400 },
      { dueOn: day(30), quantity: 600, reference: "ZZ-R3" },
    ]);
    const [schedule] = await toolJson(sales, "listCallOffs", { orderNo: placed.orderNo });
    expect(schedule.callOffs).toEqual([
      expect.objectContaining({ id: made.callOffs[0].id, dueOn: day(12), reference: "" }),
      expect.objectContaining({ dueOn: day(30), quantity: 600, reference: "ZZ-R3" }),
    ]);
    // The line can't be cut below it.
    const cut = { lineId: placed.lineId, quantity: 900 };
    await refused(sales, "amendOrderLine", cut, "call-off schedule");
    const none = { lineId: placed.lineId, callOffs: [] };
    await refused(as("production"), "setCallOffs", none, '"orders.edit"');
    expect((await set([])).callOffs).toEqual([]);
  });

  it("add a note to an order", async () => {
    const placed = await newOrder();
    const note = { orderNo: placed.orderNo, note: "ZZ ships on the early truck" };
    await toolJson(as("production"), "addOrderNote", note);
    expect(await toolJson(sales, "listOrderNotes", { orderNo: placed.orderNo })).toEqual([
      expect.objectContaining({ note: "ZZ ships on the early truck", createdBy: "ZZ MCP" }),
    ]);
    await refused(sales, "addOrderNote", note, '"despatch.edit"');
  });
});
