import { describe, expect, it } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays, type CalendarView, isoWeekday } from "../src/production/Calendar.ts";
import { describeLine, type LineFacts, plannedReadyOn } from "../src/status-links/progress.ts";
import { hashToken } from "../src/status-links/token.ts";
import { intoStock, newOrder, salesOrder } from "./records.ts";
import { day, fixtures, insert, refusedAs, rpc, sql, suite, testUser, update } from "./support.ts";

const orderFor = (customer: { customerCode?: string } = {}) =>
  newOrder({ customerPo: "PO-ZZ-STATUS" }, customer);

/** An order, a link to it, and how the customer sees its line there. */
const linkedOrder = Effect.gen(function* () {
  const made = yield* orderFor();
  const { token } = yield* rpc.createStatusLink({ orderNo: made.orderNo });
  const shown = Effect.map(rpc.getOrderStatus({ token }), (view) => view.orders[0]!.lines[0]!);
  return { ...made, token, shown };
});

/** A BOL of 20 February 2033 with 400 of the order's line on it. */
const shipped = ({ customerCode, lineId, partId }: Effect.Success<typeof linkedOrder>) =>
  Effect.gen(function* () {
    const [note] = yield* sql<{ despatchNo: number }>`
INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date)
VALUES (next_number('bol'), ${customerCode}, '2033-02-20')
RETURNING despatch_no AS "despatchNo"
`;
    const { despatchNo } = note!;
    const line = { salesOrderLineId: lineId, partId, quantity: 400 };
    yield* insert("despatch_lines", { despatchNo, ...line });
    return despatchNo;
  });

suite("order-status links", (it) => {
  it("creates a link whose token is stored only as a hash", function* () {
    const { orderNo, customerCode } = yield* orderFor();

    const { link, token } = yield* rpc.createStatusLink({ orderNo });
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(link).toMatchObject({
      orderNo,
      customerCode,
      state: "active",
      createdBy: testUser.name,
      expiresOn: null,
      tokenHint: token.slice(0, 6),
    });

    const [stored] = yield* sql<{ tokenHash: string }>`
SELECT token_hash AS "tokenHash" FROM status_links WHERE id = ${link.id}
`;
    expect(stored!.tokenHash).toBe(yield* hashToken(token));
    expect(stored!.tokenHash).not.toContain(token);

    // Two links never share a token.
    const second = yield* rpc.createStatusLink({ orderNo });
    expect(second.token).not.toBe(token);
    expect(yield* rpc.listStatusLinks({ orderNo })).toMatchObject([
      { id: second.link.id },
      { id: link.id },
    ]);
  });

  it("shows the order without prices, costs, notes or names", function* () {
    const { orderNo, token } = yield* linkedOrder;

    const view = yield* rpc.getOrderStatus({ token });
    const line = {
      description: "Test RSC",
      quantity: 1000,
      despatchedQty: 0,
      // Its job is planned as it is made, and nobody has started it.
      progress: "scheduled",
      // Planned in good time: the line's due date.
      eta: "2033-03-04",
      shipments: [],
    };
    expect(view).toMatchObject({
      scope: "order",
      asOf: businessDate(),
      orders: [{ orderNo, customerPo: "PO-ZZ-STATUS", lines: [line] }],
    });

    const keys = JSON.stringify(view);
    for (const word of ["price", "cost", "value", "note", "instruction", "createdBy", "name"]) {
      expect(keys.toLowerCase()).not.toContain(word.toLowerCase());
    }
  });

  it("a link for one order can't read another order", function* () {
    const a = yield* orderFor();
    yield* orderFor({ customerCode: a.customerCode });
    const b = yield* orderFor();

    const forA = yield* rpc.createStatusLink({ orderNo: a.orderNo });
    const forB = yield* rpc.createStatusLink({ orderNo: b.orderNo });

    expect(yield* rpc.getOrderStatus({ token: forA.token })).toMatchObject({
      orders: [{ orderNo: a.orderNo }],
    });
    expect(yield* rpc.getOrderStatus({ token: forB.token })).toMatchObject({
      orders: [{ orderNo: b.orderNo }],
    });

    // A token one character off, a short one, and the hint alone open nothing.
    const flipped = `${forA.token.slice(0, -1)}${forA.token.endsWith("A") ? "B" : "A"}`;
    for (const token of [flipped, forA.token.slice(0, 20), forA.link.tokenHint, "", "../1"]) {
      yield* rpc.getOrderStatus({ token }).pipe(refusedAs("StatusLinkInvalid"));
    }
  });

  it("a customer link lists only that customer's open orders", function* () {
    const { customerCode, orderNo } = yield* orderFor();
    const a2 = yield* orderFor({ customerCode });
    const closed = yield* orderFor({ customerCode });
    yield* orderFor();
    yield* update("sales_orders", { orderNo: closed.orderNo }, { status: "complete" });

    const { link, token } = yield* rpc.createStatusLink({ customerCode });
    expect(link.orderNo).toBeNull();
    expect(yield* rpc.getOrderStatus({ token })).toMatchObject({
      scope: "customer",
      orders: [{ orderNo: a2.orderNo }, { orderNo }],
    });

    // Customer links are listed by customer, order links by order.
    expect(yield* rpc.listStatusLinks({ customerCode })).toMatchObject([{ id: link.id }]);
    expect(yield* rpc.listStatusLinks({ orderNo })).toEqual([]);
  });

  it("a revoked link stops working and says who revoked it", function* () {
    const { orderNo } = yield* orderFor();
    const { link, token } = yield* rpc.createStatusLink({ orderNo });
    yield* rpc.countOrderStatusView({ token });

    const revoked = yield* rpc.revokeStatusLink({ id: link.id });
    expect(revoked).toMatchObject({ state: "revoked", revokedBy: testUser.name, viewCount: 1 });
    expect(revoked.revokedAt).not.toBeNull();
    expect(revoked.lastViewedAt).not.toBeNull();

    yield* rpc.getOrderStatus({ token }).pipe(refusedAs("StatusLinkInvalid"));
    yield* rpc.countOrderStatusView({ token });
    // Revoking again changes nothing; the refused view is not counted.
    const again = yield* rpc.revokeStatusLink({ id: link.id });
    expect(again).toMatchObject({ revokedAt: revoked.revokedAt, viewCount: 1 });

    yield* rpc.revokeStatusLink({ id: 2_000_000_000 }).pipe(refusedAs("NotFound"));
  });

  it("counts a view only when the browser says it shows the page", function* () {
    const { orderNo } = yield* orderFor();
    const { link, token } = yield* rpc.createStatusLink({ orderNo });
    const other = yield* rpc.createStatusLink({ orderNo });
    const seen = Effect.map(rpc.listStatusLinks({ orderNo }), (all) => {
      const found = all.find((l) => l.id === link.id)!;
      return [found.viewCount, found.lastViewedAt !== null];
    });

    // Reading it for the page's HTML is not a view: email scanners fetch that too.
    yield* rpc.getOrderStatus({ token });
    expect(yield* seen).toEqual([0, false]);
    yield* rpc.countOrderStatusView({ token });
    yield* rpc.countOrderStatusView({ token });
    expect(yield* seen).toEqual([2, true]);

    // A token that opens nothing answers the same and counts nothing.
    for (const wrong of ["", "../1", "x".repeat(43)]) {
      yield* rpc.countOrderStatusView({ token: wrong });
    }
    yield* update("status_links", { id: link.id }, { expiresOn: addDays(businessDate(), -1) });
    yield* rpc.countOrderStatusView({ token });
    expect(yield* seen).toEqual([2, true]);
    const all = yield* rpc.listStatusLinks({ orderNo });
    expect(all.find((l) => l.id === other.link.id)!.viewCount).toBe(0);
  });

  it("replacing a link revokes it and makes a new one in one step", function* () {
    const customerCode = yield* fixtures.customer();
    const terms = { customerCode, expiresOn: addDays(businessDate(), 30), allowRequests: true };
    const { link, token } = yield* rpc.createStatusLink(terms);

    const replaced = yield* rpc.replaceStatusLink({ id: link.id });
    expect(replaced.token).not.toBe(token);
    expect(replaced.link.id).not.toBe(link.id);
    expect(replaced.link).toMatchObject({
      ...terms,
      state: "active",
      orderNo: null,
      createdBy: testUser.name,
    });

    // The old link no longer opens the page; the new one does.
    yield* rpc.getOrderStatus({ token }).pipe(refusedAs("StatusLinkInvalid"));
    expect((yield* rpc.getOrderStatus({ token: replaced.token })).scope).toBe("customer");
    expect(yield* rpc.listStatusLinks({ customerCode })).toMatchObject([
      { id: replaced.link.id, state: "active" },
      { id: link.id, state: "revoked", revokedBy: testUser.name },
    ]);

    // A link that is no longer active can't be replaced, and nothing new is made.
    yield* rpc.replaceStatusLink({ id: link.id }).pipe(refusedAs("InvalidState"));
    expect(yield* rpc.listStatusLinks({ customerCode })).toHaveLength(2);
    yield* rpc.replaceStatusLink({ id: 2_000_000_000 }).pipe(refusedAs("NotFound"));

    // An order's link is not replaced once the order is cancelled; the old one stays.
    const { orderNo } = yield* orderFor({ customerCode });
    const orderLink = yield* rpc.createStatusLink({ orderNo });
    yield* update("sales_orders", { orderNo }, { status: "cancelled" });
    yield* rpc.replaceStatusLink({ id: orderLink.link.id }).pipe(refusedAs("InvalidState"));
    expect(yield* rpc.listStatusLinks({ orderNo })).toMatchObject([{ state: "active" }]);
  });

  it("an expired link stops working after its last day", function* () {
    const { orderNo } = yield* orderFor();
    const today = businessDate();

    const { link, token } = yield* rpc.createStatusLink({ orderNo, expiresOn: today });
    expect(link.expiresOn).toBe(today);
    yield* rpc.getOrderStatus({ token });

    yield* update("status_links", { id: link.id }, { expiresOn: addDays(today, -1) });
    yield* rpc.getOrderStatus({ token }).pipe(refusedAs("StatusLinkInvalid"));
    expect(yield* rpc.listStatusLinks({ orderNo })).toMatchObject([{ state: "expired" }]);

    yield* rpc
      .createStatusLink({ orderNo, expiresOn: addDays(today, -1) })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("refuses a cancelled order, an unknown order or customer, and a vague scope", function* () {
    const { orderNo, customerCode } = yield* orderFor();

    yield* rpc.createStatusLink({ orderNo: 1_999_999_999 }).pipe(refusedAs("NotFound"));
    yield* rpc.createStatusLink({ customerCode: "ZZNOSUCH" }).pipe(refusedAs("NotFound"));
    yield* rpc.createStatusLink({ orderNo, customerCode }).pipe(refusedAs("ValidationFailed"));
    yield* rpc.listStatusLinks({}).pipe(refusedAs("ValidationFailed"));

    yield* update("sales_orders", { orderNo }, { status: "cancelled" });
    yield* rpc.createStatusLink({ orderNo }).pipe(refusedAs("InvalidState"));
  });

  it("reports planned ETAs, finished stock and shipments", function* () {
    const order = yield* linkedOrder;
    const { lineId, woNo, shown } = order;

    // Plan the job's last operation on Friday 2033-03-04: ready after the planning buffer's
    // working day, which is neither the weekend nor the catch-up Monday.
    yield* update("job_operations", { woNo, machineCode: order.m2 }, { plannedOn: "2033-03-04" });
    expect((yield* shown).eta).toBe("2033-03-08");

    // Ship 400 of 1000.
    const despatchNo = yield* shipped(order);
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 400 });
    const part = yield* shown;
    expect(part).toMatchObject({ progress: "part_shipped", despatchedQty: 400, eta: "2033-03-08" });
    expect(part.shipments.map((s) => ({ ...s }))).toEqual([
      {
        despatchNo,
        date: "2033-02-20",
        quantity: 400,
        deliveredOn: null,
        receivedBy: null,
        hasProof: false,
        carrier: "",
        proNumber: "",
      },
    ]);

    // The rest ships: no ETA any more.
    yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 1000, status: "complete" });
    expect(yield* shown).toMatchObject({ progress: "shipped", eta: null });
  });

  it("shows who signed for a BOL and opens the proof, on that order's link only", function* () {
    const order = yield* linkedOrder;
    const { token, customerCode } = order;
    const despatchNo = yield* shipped(order);
    yield* insert("stop_deliveries", {
      despatchNo,
      outcome: "short",
      receiverName: "ZZ Receiver",
      note: "ZZ private remark",
      capturedAt: "2033-02-21T18:00:00Z",
      idempotencyKey: `zz-proof-${despatchNo}`,
    });
    const shipment = Effect.map(order.shown, (line) => line.shipments[0]!);
    expect(yield* shipment).toMatchObject({
      deliveredOn: "2033-02-21",
      receivedBy: "ZZ Receiver",
      hasProof: false,
    });
    expect(JSON.stringify(yield* rpc.getOrderStatus({ token }))).not.toContain("remark");
    // No customer's copy: nothing to open.
    yield* rpc.getOrderStatusProof({ token, despatchNo }).pipe(refusedAs("StatusLinkInvalid"));

    const picture = new Uint8Array([0xff, 0xd8, 0xff, 0x01]);
    yield* insert("delivery_customer_copies", { despatchNo, sizeBytes: 4, content: picture });
    expect((yield* shipment).hasProof).toBe(true);
    const proof = yield* rpc.getOrderStatusProof({ token, despatchNo });
    expect([...proof.data]).toEqual([...picture]);

    // Another order's link, of the same customer, doesn't open it; nor does a refused delivery.
    const other = yield* orderFor({ customerCode });
    const forOther = yield* rpc.createStatusLink({ orderNo: other.orderNo });
    yield* rpc
      .getOrderStatusProof({ token: forOther.token, despatchNo })
      .pipe(refusedAs("StatusLinkInvalid"));
    yield* update("stop_deliveries", { despatchNo }, { outcome: "refused" });
    expect(yield* shipment).toMatchObject({ deliveredOn: null, receivedBy: null });
    yield* rpc.getOrderStatusProof({ token, despatchNo }).pipe(refusedAs("StatusLinkInvalid"));
  });

  it("says goods we buy in are on order, with the customer's part number", function* () {
    const { specVersionId, shown } = yield* linkedOrder;
    const bought = { boughtIn: true, customerRef: "ZZ-PART-9" };
    yield* update("spec_versions", { id: specVersionId }, bought);
    expect(yield* shown).toMatchObject({
      progress: "on_order",
      customerPartNo: "ZZ-PART-9",
    });
  });

  it("waits for a supplier's work that is due back after the due date", function* () {
    const supplierCode = yield* fixtures.supplier();
    // The job's last step goes out and is due back after the order's 2033-03-04.
    const step = yield* linkedOrder;
    const { operations } = yield* rpc.getWorksOrder({ woNo: step.woNo });
    yield* rpc.raiseOutworkOrder({
      operationId: operations[1]!.id,
      outsideProcessCode: "PRINT",
      supplierCode,
      quantity: 1000,
      price: 0.2,
      dueOn: day("2033-03-17"),
    });
    expect((yield* step.shown).eta).toBe("2033-03-17");

    // The whole item is bought; due back early, it still ships on the due date.
    const bought = yield* linkedOrder;
    const { poNo } = yield* rpc.raiseLineOrder({
      salesOrderLineId: bought.lineId,
      supplierCode,
      quantity: 1000,
      price: 1,
      dueOn: day("2033-02-10"),
    });
    expect((yield* bought.shown).eta).toBe("2033-03-04");
    yield* update("purchase_order_lines", { poNo }, { dueOn: "2033-03-22" });
    expect((yield* bought.shown).eta).toBe("2033-03-22");
  });

  it("a finished job waiting to ship keeps its due date", function* () {
    const { woNo, shown } = yield* linkedOrder;
    yield* update("job_operations", { woNo }, { plannedOn: addDays(businessDate(), -20) });
    yield* update("works_orders", { woNo }, { status: "complete" });
    expect(yield* shown).toMatchObject({ progress: "ready", eta: "2033-03-04" });
  });

  it("says in production only once work has started", function* () {
    const { specVersionId, woNo, shown } = yield* linkedOrder;
    // Its item is cut from a stock sheet there are none of.
    const board = yield* fixtures.boardPart();
    yield* update("spec_versions", { id: specVersionId }, { stockBoardPartId: board.partId });
    expect((yield* shown).progress).toBe("waiting_materials");
    yield* intoStock(board.partId, 5000);
    expect((yield* shown).progress).toBe("scheduled");
    yield* update("works_orders", { woNo }, { status: "in_progress" });
    expect((yield* shown).progress).toBe("in_production");
  });

  it("says what is sold from stock is ready once its share of the stock is there", function* () {
    const { customerCode, lineId, partId, woNo, shown } = yield* linkedOrder;
    yield* update("job_operations", { woNo }, { plannedOn: null });
    yield* update("sales_order_lines", { id: lineId }, { quantity: 100 });

    // Its job was cancelled to ship it from stock, or it never had one: the same line.
    yield* update("works_orders", { woNo }, { status: "cancelled" });
    expect((yield* shown).progress).toBe("received");
    yield* intoStock(partId, 50);
    expect((yield* shown).progress).toBe("received");

    // Two instalments of 50, with another customer order's 50 due between them. The 50 in
    // stock go to the first: it is ready, and neither the second nor the line is.
    const callOff = { salesOrderLineId: lineId, quantity: 50 };
    yield* insert("sales_order_call_offs", { ...callOff, seq: 1, dueOn: "2033-02-01" });
    yield* insert("sales_order_call_offs", { ...callOff, seq: 2, dueOn: "2033-05-03" });
    yield* salesOrder(customerCode, [{ partId, quantity: 50, dueOn: "2033-03-01" }]);
    expect(yield* shown).toMatchObject({
      progress: "received",
      eta: "2033-02-01",
      callOffs: [{ progress: "ready" }, { progress: "received" }],
    });

    // Enough for all three.
    yield* intoStock(partId, 100);
    expect(yield* shown).toMatchObject({
      progress: "ready",
      callOffs: [{ progress: "ready" }, { progress: "ready" }],
    });
  });

  it("shows each call-off with its own progress and date", function* () {
    const { lineId, woNo, shown } = yield* linkedOrder;
    // Not planned yet: no plan holds the goods back past a call-off's date.
    yield* update("job_operations", { woNo }, { plannedOn: null });
    const first = { dueOn: day("2033-02-01"), quantity: 400, reference: "ZZREL-1" };
    const second = { dueOn: day("2033-05-03"), quantity: 400, reference: "ZZREL-2" };
    yield* rpc.setCallOffs({ lineId, callOffs: [first, second] });
    const line = yield* shown;
    // The next call-off's date, not the line's 2033-03-04.
    expect(line.eta).toBe("2033-02-01");
    const waiting = { despatchedQty: 0, progress: "received" };
    expect(line.callOffs.map((c) => ({ ...c }))).toEqual([
      { seq: 1, ...first, ...waiting, eta: "2033-02-01" },
      { seq: 2, ...second, ...waiting, eta: "2033-05-03" },
    ]);
  });
});

describe("order-status progress and ETA", () => {
  const facts = (overrides: Partial<LineFacts> = {}): LineFacts => ({
    quantity: 1000,
    despatchedQty: 0,
    status: "open",
    dueOn: day("2033-03-04"),
    jobStatus: "in_progress",
    started: true,
    waitingForMaterials: false,
    planned: true,
    moreComing: true,
    boughtIn: false,
    readyOn: null,
    stockOnHand: 0,
    callOffs: [],
    ...overrides,
  });
  const today = day("2033-03-01");
  const progress = (overrides: Partial<LineFacts> = {}) =>
    describeLine(facts(overrides), today).progress;
  const eta = (overrides: Partial<LineFacts> = {}) => describeLine(facts(overrides), today).eta;

  // The plant's week: Tuesday to Friday 9.5 h, Monday an 8 h catch-up day, weekends closed;
  // and Wednesday 2033-03-09 closed.
  const view: CalendarView = {
    day: (_machine, iso) => {
      const weekday = isoWeekday(iso);
      if (weekday > 5 || iso === "2033-03-09") return { hours: 0, catchUp: false };
      return weekday === 1 ? { hours: 8, catchUp: true } : { hours: 9.5, catchUp: false };
    },
  };
  const readyOn = (plannedOn: string, machineHours: number, buffer: number) =>
    plannedReadyOn(view, { machineCode: "ZZ", plannedOn: day(plannedOn), machineHours }, buffer);

  it("counts the plan's run and the buffer in the plant's normal working days", () => {
    expect(readyOn("2033-03-03", 5, 1)).toBe("2033-03-04"); // Thu -> Fri
    expect(readyOn("2033-03-04", 5, 1)).toBe("2033-03-08"); // Fri -> Tue, not the catch-up Monday
    expect(readyOn("2033-03-08", 5, 1)).toBe("2033-03-10"); // Tue -> Thu, over a closed day
    expect(readyOn("2033-03-03", 25, 0)).toBe("2033-03-08"); // three days' work: Thu, Fri, Tue
    expect(readyOn("2033-03-07", 5, 0)).toBe("2033-03-07"); // planned on a Monday by hand
  });

  it("names the progress", () => {
    expect(progress()).toBe("in_production");
    expect(progress({ jobStatus: "complete" })).toBe("ready");
    expect(progress({ jobStatus: null, stockOnHand: 1000 })).toBe("ready");
    expect(progress({ stockOnHand: 999 })).toBe("in_production");
    // Nothing made yet: said as it is, never "in production".
    const waiting = { jobStatus: "open", started: false };
    expect(progress({ ...waiting, waitingForMaterials: true })).toBe("waiting_materials");
    expect(progress(waiting)).toBe("scheduled");
    expect(progress({ ...waiting, planned: false })).toBe("received");
    expect(progress({ ...waiting, stockOnHand: 1000 })).toBe("ready");
    // Goods we buy in are never "in production": on order until enough of them are here.
    expect(progress({ boughtIn: true, jobStatus: null, stockOnHand: 999 })).toBe("on_order");
    expect(progress({ boughtIn: true, jobStatus: null, stockOnHand: 1000 })).toBe("ready");
    expect(progress({ despatchedQty: 1 })).toBe("part_shipped");
    expect(progress({ despatchedQty: 1000 })).toBe("shipped");
    // Closed short: shipped.
    expect(progress({ despatchedQty: 900, status: "complete" })).toBe("shipped");
  });

  it("dates the ETA on the due date, or later when the plan is, never in the past", () => {
    expect(eta()).toBe("2033-03-04");
    expect(eta({ readyOn: day("2033-03-02") })).toBe("2033-03-04");
    expect(eta({ readyOn: day("2033-03-08") })).toBe("2033-03-08");
    expect(eta({ dueOn: day("2033-02-20") })).toBeNull();
    expect(eta({ dueOn: day("2033-02-20"), readyOn: day("2033-02-22") })).toBeNull();
    expect(eta({ despatchedQty: 1000 })).toBeNull();
    // Finished early but planned late: the plan no longer matters.
    expect(eta({ readyOn: day("2033-03-20"), stockOnHand: 1000 })).toBe("2033-03-04");
  });

  it("promises no day for a rest that nothing is behind", () => {
    const short = { despatchedQty: 980, jobStatus: "complete", moreComing: false };
    expect([progress(short), eta(short)]).toEqual(["part_shipped", null]);
    // In stock, or another job or PO still to bring it: the day stands.
    expect(eta({ ...short, stockOnHand: 20 })).toBe("2033-03-04");
    expect(eta({ ...short, moreComing: true })).toBe("2033-03-04");
  });

  it("takes a line with call-offs by its next unshipped one", () => {
    const callOff = (seq: number, dueOn: string, despatchedQty = 0) => ({
      seq,
      dueOn: day(dueOn),
      quantity: 1000,
      reference: `ZZREL-${seq}`,
      despatchedQty,
    });
    const line = facts({
      quantity: 4000,
      despatchedQty: 1000,
      dueOn: day("2033-01-10"),
      readyOn: day("2033-04-12"),
      stockOnHand: 1000,
      callOffs: [
        callOff(1, "2033-02-01", 1000),
        callOff(2, "2033-03-10"),
        callOff(3, "2033-04-10"),
      ],
    });
    const described = describeLine(line, today);
    expect([described.progress, described.eta]).toEqual(["part_shipped", "2033-03-10"]);
    expect(described.callOffs.map((c) => [c.seq, c.progress, c.eta])).toEqual([
      [1, "shipped", null],
      [2, "ready", "2033-03-10"],
      // The 1,000 in stock go to the one before: this one waits for the plan.
      [3, "in_production", "2033-04-12"],
    ]);
    // Every call-off shipped: the rest follows the last one's date, not the line's.
    const rest = describeLine(
      {
        ...line,
        despatchedQty: 3000,
        jobStatus: "complete",
        callOffs: [1, 2, 3].map((n) => callOff(n, `2033-0${n + 1}-10`, 1000)),
      },
      today,
    );
    expect(rest.eta).toBe("2033-04-10");
    // Closed early: the call-offs that will never ship are not shown.
    const closed = describeLine({ ...line, status: "complete" }, today);
    expect([closed.progress, closed.eta, closed.callOffs.length]).toEqual(["shipped", null, 1]);
  });
});
