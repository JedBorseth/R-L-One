import { businessDate, type Role } from "@rl-one/domain";
import { beforeAll, describe, expect, it } from "vitest";
import { addDays } from "../src/lib/format.ts";
import { READ_ONLY_CONNECTION } from "../src/server/mcp/server.ts";
import { callRpc, callTool, handlerAs, pool, rpc, staff, toolJson, zz } from "./support/mcp.ts";

const today = businessDate();
const day = (offset: number) => addDays(today, offset);
const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));

interface Row {
  readonly [key: string]: unknown;
}

const one = async (query: string, params: ReadonlyArray<unknown>) => {
  const { rows } = await pool.query<Row>(query, [...params]);
  return rows[0]!;
};

const referenceCode = async (kind: string, code: string, attributes: object = {}) => {
  await pool.query(
    `INSERT INTO reference_codes (kind, code, description, attributes)
     VALUES ($1, $2, 'ZZ MCP orders', $3) ON CONFLICT (kind, code) DO NOTHING`,
    [kind, code, JSON.stringify(attributes)],
  );
  return code;
};

const customer = async () => {
  const code = zz();
  await pool.query(
    "INSERT INTO customers (code, name, tax_code) VALUES ($1, 'ZZ MCP Orders', $2)",
    [code, await referenceCode("tax_code", "ZZMCPTAX", { ratePct: 5 })],
  );
  return code;
};

/** A machine under a free made-up code (they are at most 6 characters). */
const machine = async () => {
  for (;;) {
    const row = await one(
      `INSERT INTO machines (code, description, operators, run_speed, setup_minutes, labour_rate)
       VALUES ($1, 'ZZ machine', 2, 1000, 30, 80) ON CONFLICT (code) DO NOTHING RETURNING code`,
      [`ZZ${zz().slice(3, 7)}`],
    );
    if (row) return row.code as string;
  }
};

/** An approved item of `customerCode`: 500 at 2.00 each, 1000 at 1.50, made on one machine. */
const item = async (customerCode: string) => {
  const { id: specId, specNo } = await one(
    `INSERT INTO specs (item_no, customer_code)
     VALUES ('ZZS' || (1000 + nextval(pg_get_serial_sequence('specs', 'id'))), $1)
     RETURNING id, item_no AS "specNo"`,
    [customerCode],
  );
  const { id: versionId } = await one(
    `INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths,
                                width_16ths, depth_16ths, blank_width_16ths, blank_length_16ths)
     VALUES ($1, 1, 'approved', 'ZZ MCP box', 192, 160, 128, 293, 736) RETURNING id`,
    [specId],
  );
  await pool.query(
    `INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
                                  markup_pct, price_each)
     VALUES ($1, 1, 500, 1300, 53.85, 2.00), ($1, 2, 1000, 1000, 50, 1.50)`,
    [versionId],
  );
  await pool.query(
    `INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed,
                                 operators) VALUES ($1, 20, $2, 30, 1000, 2)`,
    [versionId, await machine()],
  );
  return specNo as string;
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

const jobOf = (woNo: number) =>
  one(
    `SELECT quantity::float8 AS quantity, due_on::text AS "dueOn" FROM works_orders WHERE wo_no = $1`,
    [woNo],
  );

const ids = (page: { rows: ReadonlyArray<{ id: number }> }) => page.rows.map((r) => r.id);

describe("the MCP order reads", () => {
  let code: string;
  let specNo: string;
  let late: Placed;
  let dueToday: Placed;
  let dueLater: Placed;
  let shipped: Placed;
  beforeAll(async () => {
    code = await customer();
    specNo = await item(code);
    late = await order(specNo, day(-3), { customerPo: `PO${code}` });
    dueToday = await order(specNo, today);
    dueLater = await order(specNo, day(9));
    // Late by its date, but all of it has gone.
    shipped = await order(specNo, day(-5));
    await pool.query("UPDATE sales_order_lines SET despatched_qty = quantity WHERE id = $1", [
      shipped.lineId,
    ]);
  });

  it("lists overdue lines: past their date with something left to ship, and no others", async () => {
    const page = await toolJson(as("sales"), "listOverdueOrderLines", { customerCode: code });
    expect(ids(page)).toEqual([late.lineId]);
    expect(page.rows[0]).toMatchObject({
      orderNo: late.orderNo,
      nextDueOn: day(-3),
      outstandingQty: 1000,
      price: 1.5,
    });
    expect(page.next).toBeNull();
    // What makes it "overdue" can't be argued with.
    const widened = await toolJson(as("sales"), "listOverdueOrderLines", {
      customerCode: code,
      dueTo: day(30),
      outstandingOnly: false,
    });
    expect(ids(widened)).toEqual([late.lineId]);
  });

  it("judges a line with call-offs by its next instalment, not its own date", async () => {
    const other = await customer();
    const otherSpec = await item(other);
    const onSchedule = await order(otherSpec, day(-2));
    const behind = await order(otherSpec, day(20));
    const schedule = (lineId: number, dueOn: string) =>
      callRpc(["sales"], "setCallOffs", { lineId, callOffs: [{ dueOn, quantity: 1000 }] });
    await schedule(onSchedule.lineId, day(6));
    await schedule(behind.lineId, day(-1));
    const page = await toolJson(as("sales"), "listOverdueOrderLines", { customerCode: other });
    expect(ids(page)).toEqual([behind.lineId]);
    // Moving the instalment, not the line, is what makes it on time again.
    await toolJson(as("sales"), "amendOrderLine", { lineId: behind.lineId, dueOn: day(30) });
    const still = await toolJson(as("sales"), "listOverdueOrderLines", { customerCode: other });
    expect(ids(still)).toEqual([behind.lineId]);
  });

  it("lists lines due in a period, and an item's whole history", async () => {
    const due = await toolJson(as("production"), "listOrderLines", {
      customerCode: code,
      dueFrom: today,
      dueTo: day(9),
      outstandingOnly: true,
    });
    expect(ids(due)).toEqual([dueToday.lineId, dueLater.lineId]);
    // Selling prices are hidden from production.
    expect(due.rows[0]).toMatchObject({ price: null, lineValue: null });

    const history = await toolJson(as("sales"), "listOrderLines", { specNo });
    expect(ids(history)).toEqual(
      [shipped, late, dueToday, dueLater].map((placed) => placed.lineId),
    );

    // A page at a time.
    const first = await toolJson(as("sales"), "listOrderLines", { specNo, limit: 3 });
    const rest = await toolJson(as("sales"), "listOrderLines", {
      specNo,
      limit: 3,
      after: first.next,
    });
    expect([...ids(first), ...ids(rest)]).toEqual(ids(history));
  });

  it("returns 80 order lines without going over the size limit", async () => {
    const page = await toolJson(as("admin"), "listOrderLines", { specNo });
    const perLine = JSON.stringify(page.rows).length / page.rows.length;
    expect(perLine * 80).toBeLessThan(100_000);
  });

  it("finds orders by PO or name, and the ones to acknowledge", async () => {
    const byPo = await toolJson(as("sales"), "searchSalesOrders", { search: `po${code}` });
    expect(byPo.rows).toEqual([
      expect.objectContaining({
        orderNo: late.orderNo,
        customerName: "ZZ MCP Orders",
        acknowledgement: "not_sent",
        nextDueOn: day(-3),
        orderValue: 1500,
      }),
    ]);

    const waiting = async () =>
      (
        await toolJson(as("sales"), "searchSalesOrders", {
          customerCode: code,
          awaitingAcknowledgement: true,
        })
      ).rows.map((r: { orderNo: number }) => r.orderNo);
    await callRpc(["sales"], "markOrderAcknowledgementSent", { orderNo: dueLater.orderNo });
    expect(await waiting()).toContain(late.orderNo);
    expect(await waiting()).not.toContain(dueLater.orderNo);
    // Changing what it says puts it back.
    await toolJson(as("sales"), "updateSalesOrder", {
      orderNo: dueLater.orderNo,
      specialInstructions: "ZZ ring the bell",
    });
    expect(await waiting()).toContain(dueLater.orderNo);
  });

  it("gets one order with its lines, and says when there is none", async () => {
    const found = await toolJson(as("sales"), "getSalesOrder", { orderNo: late.orderNo });
    expect(found).toMatchObject({ customerCode: code, customerPo: `PO${code}`, amendments: [] });
    expect(found.lines).toEqual([
      expect.objectContaining({ id: late.lineId, worksOrderNo: late.woNo }),
    ]);
    const missing = await callTool(as("sales"), "getSalesOrder", { orderNo: 999_999_999 });
    expect(missing.isError).toBe(true);
    expect(missing.text).toContain("NotFound");
  });

  it("reports outstanding orders with free stock and where the job is", async () => {
    const other = await customer();
    const placed = await order(await item(other), day(4));
    const { partId } = await one(
      'SELECT part_id AS "partId" FROM sales_order_lines WHERE id = $1',
      [placed.lineId],
    );
    await pool.query(
      `INSERT INTO pallets (part_id, quantity, location_code)
       SELECT $1, 250, code FROM reference_codes WHERE kind = 'location' ORDER BY code LIMIT 1`,
      [partId],
    );
    const mine = { customerFrom: other, customerTo: other };
    const plain = await toolJson(as("production"), "outstandingOrdersReport", mine);
    expect(plain).toEqual([
      expect.objectContaining({
        lineId: placed.lineId,
        customerName: "ZZ MCP Orders",
        freeStock: 250,
        worksOrderStatus: "open",
        outstandingValue: null,
        routing: [],
      }),
    ]);
    const routed = await toolJson(as("sales"), "outstandingOrdersReport", {
      ...mine,
      includeRouting: true,
    });
    expect(routed[0].routing).toEqual([
      expect.objectContaining({ seq: 20, bookedQty: 0, complete: false }),
    ]);
    const part = await toolJson(as("sales"), "outstandingOrdersReport", {
      ...mine,
      partDespatchedOnly: true,
    });
    expect(part).toEqual([]);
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
  const numbers = (rows: ReadonlyArray<{ invoiceNo: number }>) => rows.map((r) => r.invoiceNo);

  it("finds invoices by status and date, and gets one", async () => {
    const code = await customer();
    const older = await raise(code, day(-40));
    const pending = await raise(code, today);
    await callRpc(["accounts"], "issueInvoices", { invoiceNos: [older] });
    const accounts = as("accounts");
    const find = async (args: object) =>
      numbers(await toolJson(accounts, "listInvoices", { customerCode: code, ...args }));
    expect(await find({})).toEqual([pending, older]);
    expect(await find({ status: "pending" })).toEqual([pending]);
    expect(await find({ status: "issued" })).toEqual([older]);
    expect(await find({ from: day(-10) })).toEqual([pending]);

    const invoice = await toolJson(accounts, "getInvoice", { invoiceNo: pending });
    expect(invoice).toMatchObject({ customerCode: code, goodsTotal: 300, status: "pending" });
    expect(invoice.lines).toEqual([expect.objectContaining({ quantity: 2, price: 150 })]);

    // Amounts are selling prices: hidden from production; the shop floor sees no invoices.
    const hidden = await toolJson(as("production"), "getInvoice", { invoiceNo: pending });
    expect(hidden).toMatchObject({ goodsTotal: null, total: null });
    const forbidden = await callTool(as("shopfloor"), "listInvoices", {});
    expect(forbidden.text).toContain('"invoicing.view"');
  });

  it("sums up invoicing without being told the date", async () => {
    await raise(await customer(), today);
    const summary = await toolJson(as("accounts"), "invoiceSummary");
    expect(summary.months).toHaveLength(6);
    expect(summary.months.at(-1)).toMatchObject({ month: today.slice(0, 7) });
    expect(summary.months.at(-1).invoiced).toBeGreaterThanOrEqual(300);
    expect(summary.toIssue.count).toBeGreaterThanOrEqual(1);
    expect(summary.topCustomers.length).toBeLessThanOrEqual(10);
    // Zeros, not nulls, for someone who may not see prices.
    const hidden = await toolJson(as("production"), "invoiceSummary", { months: 2 });
    expect(hidden.months).toHaveLength(2);
    expect(hidden.months.at(-1).invoiced).toBe(0);
    expect(hidden.toIssue.count).toBeGreaterThanOrEqual(1);
    expect(hidden.topCustomers).toEqual([]);
  });
});

describe("the MCP order changes", () => {
  it("hides what they fix, and marks the preview as harmless", async () => {
    const { result } = await rpc(as("sales"), "tools/list");
    const tools = result?.tools as Array<{
      name: string;
      inputSchema: { properties: object; required?: Array<string> };
      annotations: object;
    }>;
    const tool = (name: string) => tools.find((t) => t.name === name)!;
    const overdue = Object.keys(tool("listOverdueOrderLines").inputSchema.properties);
    expect(overdue).toContain("customerCode");
    for (const hidden of ["dueTo", "outstandingOnly", "status", "offset"]) {
      expect(overdue).not.toContain(hidden);
    }
    expect(tool("invoiceSummary").inputSchema.required).toBeUndefined();
    expect(tool("previewOrderLineAmendment").annotations).toMatchObject({
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
    });
  });

  it("preview, then change, a line's quantity and date, with its job", async () => {
    const placed = await order(await item(await customer()), day(10));
    const change = { lineId: placed.lineId, quantity: 500, dueOn: day(17) };
    const preview = await toolJson(as("sales"), "previewOrderLineAmendment", change);
    expect(preview).toMatchObject({
      price: 1.5,
      repricedPrice: 2,
      worksOrderNo: placed.woNo,
      jobQuantity: 1000,
      jobQuantityCanFollow: true,
      jobDueCanFollow: true,
    });
    expect(await jobOf(placed.woNo)).toEqual({ quantity: 1000, dueOn: day(10) });
    const planned = () =>
      one(
        `SELECT array_agg(planned_on::text ORDER BY seq) AS days FROM job_operations WHERE wo_no = $1`,
        [placed.woNo],
      );
    const before = await planned();

    const amended = await toolJson(as("sales"), "amendOrderLine", { ...change, note: "ZZ fewer" });
    // The price stays unless asked.
    expect(amended.lines[0]).toMatchObject({ quantity: 500, dueOn: day(17), price: 1.5 });
    expect(amended.amendments).toEqual([
      expect.objectContaining({ amendedBy: "ZZ MCP", note: "ZZ fewer", jobQuantityTo: 500 }),
    ]);
    expect(await jobOf(placed.woNo)).toEqual({ quantity: 500, dueOn: day(17) });
    expect(await planned()).toEqual(before);

    // Again changes nothing more.
    const again = await toolJson(as("sales"), "amendOrderLine", { ...change, note: "ZZ fewer" });
    expect(again.amendments).toHaveLength(1);
  });

  it("leave a started job alone only when told to", async () => {
    const placed = await order(await item(await customer()), day(10));
    const { id } = await one("SELECT id FROM job_operations WHERE wo_no = $1", [placed.woNo]);
    await callRpc(["production"], "bookProduction", {
      operationId: id,
      goodQty: 10,
      operatorCode: await referenceCode("operator", "ZZMCPOP"),
    });
    const change = { lineId: placed.lineId, quantity: 1200 };
    const refused = await callTool(as("sales"), "amendOrderLine", change);
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("has started");
    const amended = await toolJson(as("sales"), "amendOrderLine", {
      ...change,
      adjustJobQuantity: false,
    });
    expect(amended.lines[0].quantity).toBe(1200);
    expect((await jobOf(placed.woNo)).quantity).toBe(1000);
  });

  it("leave board on order alone unless it is listed, which needs purchasing rights", async () => {
    const placed = await order(await item(await customer()), day(10));
    const supplierCode = zz();
    await pool.query("INSERT INTO suppliers (code, name) VALUES ($1, 'ZZ MCP Supplier')", [
      supplierCode,
    ]);
    const { partId } = await one(
      'SELECT part_id AS "partId" FROM sales_order_lines WHERE id = $1',
      [placed.lineId],
    );
    const { poNo } = await one(
      `INSERT INTO purchase_orders (po_no, type, category, supplier_code)
       VALUES (next_number('purchase'), 'board', 'raw_material', $1) RETURNING po_no AS "poNo"`,
      [supplierCode],
    );
    const { id: poLineId } = await one(
      `INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity,
                                         works_order_no)
       VALUES ($1, 1, $2, 'ZZ board', 1000, $3) RETURNING id`,
      [poNo, partId, placed.woNo],
    );
    const ordered = async () =>
      (
        await one("SELECT quantity::float8 AS quantity FROM purchase_order_lines WHERE id = $1", [
          poLineId,
        ])
      ).quantity;

    const preview = await toolJson(as("sales"), "previewOrderLineAmendment", {
      lineId: placed.lineId,
      quantity: 1500,
    });
    expect(preview.purchaseLines).toEqual([
      expect.objectContaining({ id: poLineId, kind: "board", proposedQuantity: 1500 }),
    ]);
    await toolJson(as("sales"), "amendOrderLine", { lineId: placed.lineId, quantity: 1500 });
    expect(await ordered()).toBe(1000);

    const listed = {
      lineId: placed.lineId,
      quantity: 2000,
      purchaseLines: [{ id: poLineId, quantity: 2000 }],
    };
    const forbidden = await callTool(as("sales"), "amendOrderLine", listed);
    expect(forbidden.text).toContain('"purchasing.edit"');
    await toolJson(as("sales", "purchasing"), "amendOrderLine", listed);
    expect(await ordered()).toBe(2000);
  });

  it("re-price only for someone who may change prices", async () => {
    const placed = await order(await item(await customer()), day(10));
    const change = { lineId: placed.lineId, quantity: 500, priceOption: "reprice" };
    const forbidden = await callTool(as("sales"), "amendOrderLine", change);
    expect(forbidden.text).toContain('"prices.edit"');
    const amended = await toolJson(as("sales", "estimating"), "amendOrderLine", change);
    expect(amended.lines[0]).toMatchObject({ quantity: 500, price: 2 });
  });

  it("change an order's PO on its open lines, and its delivery instructions", async () => {
    const placed = await order(await item(await customer()), day(10), { customerPo: "ZZ-OLD" });
    await callRpc(["sales"], "updateOrderLine", { lineId: placed.lineId, customerPo: "ZZ-OWN" });
    const updated = await toolJson(as("sales"), "updateSalesOrder", {
      orderNo: placed.orderNo,
      customerPo: "ZZ-NEW",
    });
    expect(updated).toMatchObject({ customerPo: "ZZ-NEW", specialInstructions: "" });
    // Even the line that had its own.
    expect(updated.lines[0].customerPo).toBe("ZZ-NEW");
    const forbidden = await callTool(as("production"), "updateSalesOrder", {
      orderNo: placed.orderNo,
      customerPo: "ZZ-NO",
    });
    expect(forbidden.text).toContain('"orders.edit"');
  });

  it("replace a line's whole call-off schedule", async () => {
    const placed = await order(await item(await customer()), day(10));
    const sales = as("sales");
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
    const cut = await callTool(sales, "amendOrderLine", { lineId: placed.lineId, quantity: 900 });
    expect(cut.text).toContain("call-off schedule");
    const forbidden = await callTool(as("production"), "setCallOffs", {
      lineId: placed.lineId,
      callOffs: [],
    });
    expect(forbidden.text).toContain('"orders.edit"');
    expect((await set([])).callOffs).toEqual([]);
  });

  it("add a note to an order", async () => {
    const placed = await order(await item(await customer()), day(10));
    await toolJson(as("purchasing"), "addOrderNote", {
      orderNo: placed.orderNo,
      note: "ZZ ships on the early truck",
    });
    expect(await toolJson(as("sales"), "listOrderNotes", { orderNo: placed.orderNo })).toEqual([
      expect.objectContaining({ note: "ZZ ships on the early truck", createdBy: "ZZ MCP" }),
    ]);
    const forbidden = await callTool(as("sales"), "addOrderNote", {
      orderNo: placed.orderNo,
      note: "ZZ no",
    });
    expect(forbidden.text).toContain('"despatch.edit"');
  });

  it("refuse, preview included, on a connection that may only read", async () => {
    const placed = await order(await item(await customer()), day(10));
    const readOnly = handlerAs(() => staff(["admin"], ["offline_access"]));
    for (const name of ["previewOrderLineAmendment", "amendOrderLine"]) {
      const refused = await callTool(readOnly, name, { lineId: placed.lineId, quantity: 500 });
      expect(refused, name).toEqual({ isError: true, text: READ_ONLY_CONNECTION });
    }
    expect((await jobOf(placed.woNo)).quantity).toBe(1000);
  });
});
