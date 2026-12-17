import { businessDate, type Role } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { addDays } from "../src/lib/format.ts";
import { callRpc, callTool, handlerAs, pool, staff, toolJson, zz } from "./support/mcp.ts";

// Purchasing's tools over the real handlers. Every list is narrowed to this run's own ZZ
// records, or searched for them, since other tests share the database.

const today = businessDate();
const day = (days: number) => addDays(today, days);
const as = (...roles: ReadonlyArray<Role>) => handlerAs(() => staff(roles));
const buyer = as("purchasing");

const idOf = async (text: string, values: ReadonlyArray<unknown>): Promise<number> =>
  (await pool.query<{ id: number }>(text, [...values])).rows[0]!.id;

const newSupplier = async () => {
  const code = zz();
  await pool.query("INSERT INTO suppliers (code, name) VALUES ($1, 'ZZ MCP Supplier')", [code]);
  return code;
};

/** A sundry PO with a line per due date given (null: none), as the New PO screen raises it. */
const sundryOrder = (supplierCode: string, dueDates: ReadonlyArray<string | null>) =>
  callRpc(["admin"], "createPurchaseOrder", {
    type: "sundry",
    supplierCode,
    lines: dueDates.map((dueOn, i) => ({
      description: `ZZ tape ${i + 1}`,
      quantity: 10,
      price: 4,
      ...(dueOn === null ? {} : { dueOn }),
    })),
  });

/** An approved item of a new customer, its finished part, and how it gets its board. */
const item = async (
  options: { boughtIn?: boolean; supplierMaterialId?: number; quantity?: number } = {},
) => {
  const customerCode = zz();
  await pool.query("INSERT INTO customers (code, name) VALUES ($1, 'ZZ MCP Customer')", [
    customerCode,
  ]);
  const specNo = `ZZP${zz().slice(3)}`;
  const specId = await idOf(
    "INSERT INTO specs (item_no, customer_code) VALUES ($1, $2) RETURNING id",
    [specNo, customerCode],
  );
  const versionId = await idOf(
    `INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths,
                                width_16ths, depth_16ths, blank_width_16ths, blank_length_16ths,
                                bought_in, bought_in_type, supplier_material_id)
     VALUES ($1, 1, 'approved', 'ZZ RSC', 192, 160, 128, 293, 736, $2, $3, $4) RETURNING id`,
    [
      specId,
      options.boughtIn ?? false,
      options.boughtIn ? "receive_to_stock" : null,
      options.supplierMaterialId ?? null,
    ],
  );
  const partId = await idOf(
    `INSERT INTO parts (part_no, kind, description, spec_version_id, customer_code)
     VALUES ($1, 'finished', 'ZZ RSC', $2, $3) RETURNING id`,
    [specNo, versionId, customerCode],
  );
  return { customerCode, specNo, partId };
};

const job = (partId: number, dueOn: string) =>
  idOf(
    `INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
     VALUES (next_number('sales_order'), $1, 700, $2) RETURNING wo_no AS id`,
    [partId, dueOn],
  );

/** A board grade a new supplier sells at $100 per MSF. */
const boardGrade = async () => {
  const supplierCode = await newSupplier();
  const grade = `ZZG${zz().slice(3, 9)}`;
  const materialId = await idOf(
    "INSERT INTO materials (grade, description) VALUES ($1, 'ZZ MCP board') RETURNING id",
    [grade],
  );
  const supplied = await callRpc(["admin"], "upsertSupplierMaterial", {
    materialId,
    supplierCode,
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  return { supplierCode, grade, materialId, supplierMaterialId: supplied.id as number };
};

describe("the purchase order tools", () => {
  it("find a supplier's overdue lines, and leave out those due later or already in", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(-3), day(-2), day(5), null]);
    const [late, received, later, undated] = po.lines;
    await callRpc(["admin"], "receiveGoods", {
      poNo: po.poNo,
      lines: [{ poLineId: received.id, quantity: 10 }],
    });
    const list = async (args: object) =>
      (await toolJson(buyer, "pagePurchaseOrderLines", { supplierCode, ...args })).rows.map(
        (l: { id: number }) => l.id,
      );

    expect(await list({ outstandingOnly: true, dueTo: day(-1) })).toEqual([late.id]);
    expect(await list({ outstandingOnly: true })).toEqual([late.id, later.id, undated.id]);
    expect(await list({})).toEqual([late.id, received.id, later.id, undated.id]);

    // `next` says there is more, and `after` gets it.
    const first = await toolJson(buyer, "pagePurchaseOrderLines", { supplierCode, limit: 3 });
    expect(first.rows).toHaveLength(3);
    const rest = await toolJson(buyer, "pagePurchaseOrderLines", {
      supplierCode,
      limit: 3,
      after: first.next,
    });
    expect(rest).toMatchObject({ rows: [{ id: undated.id, outstandingQty: 10 }], next: null });
  });

  it("fit a full page of purchase order lines in one result", async () => {
    const supplierCode = await newSupplier();
    for (let i = 0; i < 2; i++) await sundryOrder(supplierCode, Array(20).fill(day(1)));
    const answer = await callTool(buyer, "pagePurchaseOrderLines", { supplierCode });
    const page = JSON.parse(answer.text);
    expect(page.rows).toHaveLength(30);
    expect(page.next).not.toBeNull();
    // Room for lines with the long descriptions, jobs and invoices real ones have.
    expect(answer.text.length).toBeLessThan(60_000);
  });

  it("find orders by supplier name or number and status, and open one", async () => {
    const supplierCode = await newSupplier();
    const name = `ZZ Mill ${zz()}`;
    await pool.query("UPDATE suppliers SET name = $2 WHERE code = $1", [supplierCode, name]);
    const open = await sundryOrder(supplierCode, [day(5)]);
    const cancelled = await sundryOrder(supplierCode, [day(5)]);
    await callRpc(["admin"], "cancelPurchaseOrder", { poNo: cancelled.poNo });

    const find = async (args: object) =>
      (await toolJson(buyer, "pagePurchaseOrders", args)).rows.map((o: { poNo: number }) => o.poNo);
    expect(await find({ search: name })).toEqual([cancelled.poNo, open.poNo]);
    expect(await find({ search: name, statuses: ["open", "part_received"] })).toEqual([open.poNo]);
    expect(await find({ search: name, outstandingOnly: true })).toEqual([open.poNo]);

    const order = await toolJson(buyer, "getPurchaseOrder", { poNo: open.poNo });
    expect(order).toMatchObject({ supplierCode, totalValue: 40, printedAt: null });
    expect(order.lines[0]).toMatchObject({ dueOn: day(5), outstandingQty: 10 });
    // Supplier prices are costs: blank for someone who may not see them.
    const blind = await toolJson(as("readonly"), "getPurchaseOrder", { poNo: open.poNo });
    expect(blind).toMatchObject({ totalValue: null, lines: [{ price: null }] });
  });

  it("say whom to call at a supplier, main contact first", async () => {
    const supplierCode = await newSupplier();
    const other = await newSupplier();
    for (const [code, surname, isMain] of [
      [supplierCode, "ZZ Abbott", false],
      [supplierCode, "ZZ Young", true],
      [other, "ZZ Elsewhere", true],
    ] as const) {
      await callRpc(["admin"], "createSupplierContact", {
        supplierCode: code,
        surname,
        isMain,
        phone: "555-0100",
      });
    }
    const contacts = await toolJson(buyer, "listSupplierContacts", { supplierCode });
    expect(contacts.map((c: { surname: string }) => c.surname)).toEqual(["ZZ Young", "ZZ Abbott"]);
    expect(contacts[0]).toMatchObject({ phone: "555-0100", isMain: true });
  });

  it("move a line's due date and nothing else, unless the order is locked", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(-3), day(2)]);
    const id = po.lines[0].id;
    const moved = await toolJson(buyer, "setPurchaseOrderLineDueDate", { id, dueOn: day(9) });
    expect(moved).toMatchObject({
      dueOn: day(9),
      quantity: 10,
      price: 4,
      description: "ZZ tape 1",
      status: "open",
    });
    const after = await toolJson(buyer, "getPurchaseOrder", { poNo: po.poNo });
    expect(after.lines.map((l: { dueOn: string }) => l.dueOn)).toEqual([day(9), day(2)]);

    const forbidden = await callTool(as("sales"), "setPurchaseOrderLineDueDate", {
      id,
      dueOn: day(20),
    });
    expect(forbidden.isError).toBe(true);
    expect(forbidden.text).toContain('"purchasing.edit"');

    // The RPC takes a price and a quantity too; the tool doesn't, and says so.
    const price = await callTool(buyer, "setPurchaseOrderLineDueDate", {
      id,
      dueOn: day(10),
      price: 1,
    });
    expect(price.isError).toBe(true);
    expect(price.text).toContain("Invalid arguments for setPurchaseOrderLineDueDate");

    await callRpc(["admin"], "recordPurchaseOrderSent", { poNo: po.poNo, method: "email" });
    const locked = await callTool(buyer, "setPurchaseOrderLineDueDate", {
      id: po.lines[1].id,
      dueOn: day(20),
    });
    expect(locked.isError).toBe(true);
    expect(locked.text).toContain("unlock it before changing it");
    const still = await toolJson(buyer, "getPurchaseOrder", { poNo: po.poNo });
    expect(still.printedAt).not.toBeNull();
    expect(still.lines[1].dueOn).toBe(day(2));
  });

  it("record and clear a supplier's acknowledgement, on a locked order too", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(1), day(2)]);
    await callRpc(["admin"], "recordPurchaseOrderSent", { poNo: po.poNo, method: "email" });
    const [first, second] = po.lines;
    const waiting = async () =>
      (
        await toolJson(buyer, "pagePurchaseOrderLines", { supplierCode, unacknowledgedOnly: true })
      ).rows.map((l: { id: number }) => l.id);
    expect(await waiting()).toEqual([first.id, second.id]);

    const marked = await toolJson(buyer, "setPurchaseOrderLineAcknowledged", {
      id: first.id,
      acknowledged: true,
    });
    expect(marked).toMatchObject({ acknowledgedBy: "ZZ MCP", dueOn: day(1) });
    expect(await waiting()).toEqual([second.id]);

    const refused = await callTool(as("readonly"), "setPurchaseOrderLineAcknowledged", {
      id: first.id,
      acknowledged: false,
    });
    expect(refused.text).toContain('"purchasing.edit"');
    await toolJson(buyer, "setPurchaseOrderLineAcknowledged", {
      id: first.id,
      acknowledged: false,
    });
    expect(await waiting()).toEqual([first.id, second.id]);
  });
});

describe("the board and bought-in tools", () => {
  it("tell a job whose item has no board from one short of board", async () => {
    const board = await boardGrade();
    const named = await item({ supplierMaterialId: board.supplierMaterialId });
    const unnamed = await item();
    const short = await job(named.partId, day(3));
    const overdue = await job(named.partId, day(-3));
    const later = await job(named.partId, day(40));
    const noBoard = await job(unnamed.partId, day(3));
    const ours = [short, overdue, later, noBoard];
    const jobs = async (tool: string, args: object = {}) =>
      (await toolJson(buyer, tool, args))
        .map((j: { worksOrderNo: number }) => j.worksOrderNo)
        .filter((woNo: number) => ours.includes(woNo));

    expect(await jobs("listJobsWithoutBoard", { dueFrom: day(3), dueTo: day(3) })).toEqual([
      noBoard,
    ]);
    const range = { dueFrom: day(3), dueTo: day(3) };
    expect(await jobs("listJobBoardProposals", range)).toEqual([short]);
    expect(await jobs("listJobBoardProposals", { dueFrom: day(40), dueTo: day(40) })).toEqual([
      later,
    ]);
    const proposals = await toolJson(buyer, "listJobBoardProposals", range);
    expect(proposals.find((p: { worksOrderNo: number }) => p.worksOrderNo === short)).toMatchObject(
      { grade: board.grade, sheets: 700, supplierCode: board.supplierCode },
    );

    // Without dates: the next two weeks, overdue included. Other tests' jobs may make that too
    // long to return, which the tool then says.
    const usual = await callTool(buyer, "listJobBoardProposals", {});
    if (usual.isError) expect(usual.text).toContain("too large");
    else {
      const listed = JSON.parse(usual.text).map((p: { worksOrderNo: number }) => p.worksOrderNo);
      expect(listed).toEqual(expect.arrayContaining([short, overdue]));
      expect(listed).not.toContain(later);
    }
  });

  it("list a job's board decision, open ones unless asked for all", async () => {
    const board = await boardGrade();
    const { partId } = await item({ supplierMaterialId: board.supplierMaterialId });
    const waiting = await job(partId, day(3));
    const withdrawn = await job(partId, day(3));
    for (const woNo of [waiting, withdrawn]) {
      await callRpc(["admin"], "sendForBoardDecision", { woNo, note: "ZZ rush" });
    }
    const [sent] = await toolJson(buyer, "listBoardDecisions", { woNo: withdrawn });
    await callRpc(["admin"], "cancelBoardDecision", { id: sent.id });

    const open = (await toolJson(buyer, "listBoardDecisions")).map((d: { woNo: number }) => d.woNo);
    expect(open).toContain(waiting);
    expect(open).not.toContain(withdrawn);
    const [history] = await toolJson(buyer, "listBoardDecisions", { woNo: withdrawn });
    expect(history).toMatchObject({ status: "cancelled", sendNote: "ZZ rush" });
  });

  it("list bought-in order lines still to buy, not those already ordered", async () => {
    const { customerCode, partId } = await item({ boughtIn: true });
    const orderNo = await idOf(
      `INSERT INTO sales_orders (order_no, customer_code)
       VALUES (next_number('sales_order'), $1) RETURNING order_no AS id`,
      [customerCode],
    );
    const line = (lineNo: number) =>
      idOf(
        `INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
         VALUES ($1, $2, $3, 'bought_in', 500, 2, $4) RETURNING id`,
        [orderNo, lineNo, partId, day(7)],
      );
    const toBuy = await line(1);
    const bought = await line(2);
    const supplierCode = await newSupplier();
    await callRpc(["admin"], "raiseBoughtInPurchaseOrders", {
      lines: [{ salesOrderLineId: bought, supplierCode, quantity: 500, price: 1 }],
    });
    const listed = (await toolJson(buyer, "listBoughtInLinesToOrder")).filter(
      (l: { orderNo: number }) => l.orderNo === orderNo,
    );
    expect(listed).toEqual([
      expect.objectContaining({ salesOrderLineId: toBuy, toOrderQty: 500, orderedQty: 0 }),
    ]);
  });
});

describe("the goods-in and supplier invoice tools", () => {
  it("list a damaged delivery's follow-up and clear it for good", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(0)]);
    await callRpc(["admin"], "receiveGoods", {
      poNo: po.poNo,
      supplierAdviceNo: "ZZ-ADV",
      lines: [{ poLineId: po.lines[0].id, quantity: 10, damagedQty: 2, damageNote: "ZZ wet" }],
    });
    const receipts = await toolJson(buyer, "listGoodsReceipts", {
      supplierCode,
      receivedFrom: today,
    });
    expect(receipts).toEqual([
      expect.objectContaining({ poNo: po.poNo, supplierAdviceNo: "ZZ-ADV", totalQuantity: 10 }),
    ]);
    expect(
      await toolJson(buyer, "listGoodsReceipts", { supplierCode, receivedTo: day(-1) }),
    ).toEqual([]);

    const [followUp] = await toolJson(buyer, "listPurchaseFollowUps", { supplierCode });
    expect(followUp).toMatchObject({ reason: "damaged", action: "ask_for_credit", quantity: 2 });

    const clear = { id: followUp.id, note: "ZZ credit note in" };
    const refused = await callTool(as("sales"), "clearPurchaseFollowUp", clear);
    expect(refused.text).toContain('"purchasing.edit"');
    const cleared = await toolJson(buyer, "clearPurchaseFollowUp", clear);
    expect(cleared).toMatchObject({ clearedBy: "ZZ MCP", clearNote: "ZZ credit note in" });
    expect(await toolJson(buyer, "listPurchaseFollowUps", { supplierCode })).toEqual([]);
    expect(
      await toolJson(buyer, "listPurchaseFollowUps", { supplierCode, openOnly: false }),
    ).toEqual([expect.objectContaining({ id: followUp.id })]);
    const again = await callTool(buyer, "clearPurchaseFollowUp", clear);
    expect(again.isError).toBe(true);
    expect(again.text).toContain("already been cleared");
  });

  it("list what went back to a supplier, what they invoiced and what is still to bill", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(0), day(0)]);
    const receipt = await callRpc(["admin"], "receiveGoods", {
      poNo: po.poNo,
      lines: po.lines.map((l: { id: number }) => ({ poLineId: l.id, quantity: 10 })),
    });
    const [first, second] = receipt.lines;
    await callRpc(["admin"], "returnToSupplier", {
      grnLineId: first.id,
      quantity: 3,
      retainStock: true,
      reason: "ZZ wrong width",
    });
    const returns = await toolJson(buyer, "listSupplierReturns", { supplierCode });
    expect(returns).toEqual([
      expect.objectContaining({ quantity: 3, reason: "ZZ wrong width", value: 12 }),
    ]);

    await callRpc(["admin"], "allocatePurchaseInvoice", {
      supplierCode,
      invoiceNo: "ZZ-INV-1",
      invoiceDate: today,
      receipts: [{ grnLineId: second.id, value: 45 }],
      acceptVariance: true,
    });
    const invoices = await toolJson(buyer, "listPurchaseInvoices", { supplierCode });
    expect(invoices).toEqual([
      expect.objectContaining({ invoiceNo: "ZZ-INV-1", status: "entered", total: 45, variance: 5 }),
    ]);
    expect(
      await toolJson(buyer, "listPurchaseInvoices", { supplierCode, status: "posted" }),
    ).toEqual([]);
    const unbilled = await toolJson(buyer, "listUnallocatedReceipts", { supplierCode });
    expect(unbilled.map((r: { grnLineId: number }) => r.grnLineId)).toEqual([first.id]);

    // Every figure is a cost.
    const blind = await callTool(as("readonly"), "listUnallocatedReceipts", { supplierCode });
    expect(blind.isError).toBe(true);
    expect(blind.text).toContain('"costs.view"');
  });

  it("list open supplier quote requests, and cancelled ones when asked", async () => {
    const supplierCode = await newSupplier();
    const ask = (description: string) =>
      callRpc(["admin"], "createSupplierRequest", {
        supplierCode,
        description,
        breaks: [{ quantity: 1000 }],
      });
    const open = await ask("ZZ foam insert");
    const dropped = await ask("ZZ foam corner");
    await callRpc(["admin"], "cancelSupplierRequest", { requestNo: dropped.requestNo });
    const numbers = async (args: object) =>
      (await toolJson(buyer, "listSupplierRequests", { supplierCode, ...args })).map(
        (r: { requestNo: number }) => r.requestNo,
      );
    expect(await numbers({})).toEqual([open.requestNo]);
    expect(await numbers({ includeClosed: true })).toEqual([dropped.requestNo, open.requestNo]);
  });
});
