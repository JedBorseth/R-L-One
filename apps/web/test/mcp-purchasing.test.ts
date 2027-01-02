import { describe, expect, it } from "vitest";
import {
  as,
  callRpc,
  callTool,
  day,
  insert,
  listed,
  newCustomer,
  newGrade,
  newItem,
  newSupplier,
  nextNo,
  refused,
  today,
  toolJson,
  zz,
} from "./support/mcp.ts";

// Purchasing's tools over the real handlers. Every list is narrowed to this run's own ZZ
// records, or searched for them, since other tests share the database.

const buyer = as("purchasing");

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

const job = async (partId: number, dueOn: string) =>
  insert(
    "works_orders",
    { wo_no: await nextNo("job"), part_id: partId, quantity: 700, due_on: dueOn },
    "wo_no",
  );

/** An item made from a board a new supplier sells at $100 per MSF. */
const boardItem = async () => {
  const { materialId } = await newGrade();
  const supplied = await callRpc(["admin"], "upsertSupplierMaterial", {
    materialId,
    supplierCode: await newSupplier(),
    bands: [{ fromFt2: 0, toFt2: 99999, pricePerMsf: 100 }],
  });
  return newItem(await newCustomer(), { supplier_material_id: supplied.id });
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
    const list = (args: object) =>
      listed(buyer, "pagePurchaseOrderLines", { supplierCode, ...args });

    expect(await list({ outstandingOnly: true, dueTo: day(-1) })).toEqual([late.id]);
    expect(await list({ outstandingOnly: true })).toEqual([late.id, later.id, undated.id]);
    expect(await list({})).toEqual([late.id, received.id, later.id, undated.id]);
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
    const name = `ZZ Mill ${zz()}`;
    const supplierCode = await newSupplier({ name });
    const open = await sundryOrder(supplierCode, [day(5)]);
    const cancelled = await sundryOrder(supplierCode, [day(5)]);
    await callRpc(["admin"], "cancelPurchaseOrder", { poNo: cancelled.poNo });

    const find = (args: object) => listed(buyer, "pagePurchaseOrders", args, "poNo");
    expect(await find({ search: name })).toEqual([cancelled.poNo, open.poNo]);
    expect(await find({ search: name, statuses: ["open", "part_received"] })).toEqual([open.poNo]);
    expect(await find({ search: name, outstandingOnly: true })).toEqual([open.poNo]);

    const order = await toolJson(buyer, "getPurchaseOrder", { poNo: open.poNo });
    expect(order).toMatchObject({ supplierCode, totalValue: 40, printedAt: null });
    expect(order.lines[0]).toMatchObject({ dueOn: day(5), outstandingQty: 10 });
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

    const move = (args: object, why: string, handler = buyer) =>
      refused(handler, "setPurchaseOrderLineDueDate", { id, dueOn: day(20), ...args }, why);
    await move({}, '"purchasing.edit"', as("sales"));

    // The RPC takes a price and a quantity too; the tool doesn't, and says so.
    await move({ price: 1 }, "Invalid arguments for setPurchaseOrderLineDueDate");

    await callRpc(["admin"], "recordPurchaseOrderSent", { poNo: po.poNo, method: "email" });
    await move({ id: po.lines[1].id }, "unlock it before changing it");
    const still = await toolJson(buyer, "getPurchaseOrder", { poNo: po.poNo });
    expect(still.printedAt).not.toBeNull();
    expect(still.lines[1].dueOn).toBe(day(2));
  });

  it("record and clear a supplier's acknowledgement, on a locked order too", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(1), day(2)]);
    await callRpc(["admin"], "recordPurchaseOrderSent", { poNo: po.poNo, method: "email" });
    const [first, second] = po.lines;
    const unmarked = { supplierCode, unacknowledgedOnly: true };
    const waiting = () => listed(buyer, "pagePurchaseOrderLines", unmarked);
    const mark = (acknowledged: boolean) =>
      toolJson(buyer, "setPurchaseOrderLineAcknowledged", { id: first.id, acknowledged });
    expect(await waiting()).toEqual([first.id, second.id]);

    expect(await mark(true)).toMatchObject({ acknowledgedBy: "ZZ MCP", dueOn: day(1) });
    expect(await waiting()).toEqual([second.id]);

    await mark(false);
    expect(await waiting()).toEqual([first.id, second.id]);
  });
});

describe("the board tools", () => {
  it("list jobs short of board by default, but not later ones", async () => {
    const { partId } = await boardItem();
    const short = await job(partId, day(3));
    const overdue = await job(partId, day(-3));
    const later = await job(partId, day(40));
    // Without dates: the next two weeks, overdue included. Other tests' jobs may make that too
    // long to return, which the tool then says.
    const usual = await callTool(buyer, "listJobBoardProposals", {});
    if (usual.isError) expect(usual.text).toContain("too large");
    else {
      const jobs = JSON.parse(usual.text).map((p: { worksOrderNo: number }) => p.worksOrderNo);
      expect(jobs).toEqual(expect.arrayContaining([short, overdue]));
      expect(jobs).not.toContain(later);
    }
  });

  it("list a job's board decision, open ones unless asked for all", async () => {
    const { partId } = await boardItem();
    const waiting = await job(partId, day(3));
    const withdrawn = await job(partId, day(3));
    for (const woNo of [waiting, withdrawn]) {
      await callRpc(["admin"], "sendForBoardDecision", { woNo, note: "ZZ rush" });
    }
    const [sent] = await toolJson(buyer, "listBoardDecisions", { woNo: withdrawn });
    await callRpc(["admin"], "cancelBoardDecision", { id: sent.id });

    const open = await listed(buyer, "listBoardDecisions", {}, "woNo");
    expect(open).toContain(waiting);
    expect(open).not.toContain(withdrawn);
    const [history] = await toolJson(buyer, "listBoardDecisions", { woNo: withdrawn });
    expect(history).toMatchObject({ status: "cancelled", sendNote: "ZZ rush" });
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
    const receipts = (dates: object) =>
      toolJson(buyer, "listGoodsReceipts", { supplierCode, ...dates });
    expect(await receipts({ receivedFrom: today })).toEqual([
      expect.objectContaining({ poNo: po.poNo, supplierAdviceNo: "ZZ-ADV", totalQuantity: 10 }),
    ]);
    expect(await receipts({ receivedTo: day(-1) })).toEqual([]);

    const [followUp] = await toolJson(buyer, "listPurchaseFollowUps", { supplierCode });
    expect(followUp).toMatchObject({ reason: "damaged", action: "ask_for_credit", quantity: 2 });

    const clear = { id: followUp.id, note: "ZZ credit note in" };
    await refused(as("sales"), "clearPurchaseFollowUp", clear, '"purchasing.edit"');
    const cleared = await toolJson(buyer, "clearPurchaseFollowUp", clear);
    expect(cleared).toMatchObject({ clearedBy: "ZZ MCP", clearNote: "ZZ credit note in" });
    expect(await toolJson(buyer, "listPurchaseFollowUps", { supplierCode })).toEqual([]);
    expect(await listed(buyer, "listPurchaseFollowUps", { supplierCode, openOnly: false })).toEqual(
      [followUp.id],
    );
    await refused(buyer, "clearPurchaseFollowUp", clear, "already been cleared");
  });

  it("list what a supplier invoiced", async () => {
    const supplierCode = await newSupplier();
    const po = await sundryOrder(supplierCode, [day(0), day(0)]);
    const receipt = await callRpc(["admin"], "receiveGoods", {
      poNo: po.poNo,
      lines: po.lines.map((l: { id: number }) => ({ poLineId: l.id, quantity: 10 })),
    });
    const [, second] = receipt.lines;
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

    // Every figure is a cost.
    await refused(as("readonly"), "listUnallocatedReceipts", { supplierCode }, '"costs.view"');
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
    const numbers = (args: object) =>
      listed(buyer, "listSupplierRequests", { supplierCode, ...args }, "requestNo");
    expect(await numbers({})).toEqual([open.requestNo]);
    expect(await numbers({ includeClosed: true })).toEqual([dropped.requestNo, open.requestNo]);
  });
});
