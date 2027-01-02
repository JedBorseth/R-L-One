import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { SUNDRY_POS_NOT_SENT_WHERE } from "../src/purchasing/sendState.ts";
import { receive, sundryPo } from "./office-records.ts";
import { jobWithoutSteps, newItem, newSpec } from "./records.ts";
import {
  asRoles,
  day,
  fixtures,
  insert,
  refusedAs,
  rpc,
  sql,
  suite,
  testUser,
  update,
} from "./support.ts";

/**
 * Purchase order documents and housekeeping: printing board orders in a batch or by
 * selection and the lock printing puts on a PO (PCKp005, PCKp045, PCKs016), deleting old
 * board orders in bulk (PCKs003), supplier quote requests (PCKp023), lead times (PCKs014) and
 * calling outwork off against a blanket PO (WIPm007).
 */

/**
 * How many of the supplier's POs a queue's rule (`where`, on `po`) picks. The dashboard's
 * counts span every PO, which other test files add and print while this one runs, so a test
 * checks the rule exactly on its own supplier and only that the count includes its POs.
 */
const queuedFor = (supplierCode: string, where: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ readonly n: number }>`
      SELECT count(*)::int AS n FROM purchase_orders po
      WHERE po.supplier_code = ${supplierCode} AND ${sql.literal(where)}
    `;
    return row!.n;
  });

/** A supplier, and a way to order sheets of a board they sell, at 100 a thousand square feet. */
const boardSupplier = Effect.gen(function* () {
  const supplierCode = yield* fixtures.supplier();
  const { partId, materialId } = yield* fixtures.boardPart();
  yield* fixtures.supplies(supplierCode, materialId);
  type Order = Parameters<typeof rpc.createPurchaseOrder>[0];
  const order = (
    lines: ReadonlyArray<Partial<NonNullable<Order["lines"]>[number]> & { quantity: number }>,
    more: Partial<Order> = {},
  ) =>
    rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: lines.map((line) => ({ partId, price: 100, ...line })),
      ...more,
    });
  return { supplierCode, board: partId, order };
});

suite("po documents", (it) => {
  it("prints board orders in a batch, locks them, and unlocks one to change it", function* () {
    const { supplierCode, board, order } = yield* boardSupplier;
    const first = yield* order([{ quantity: 100 }]);
    const second = yield* order([{ quantity: 50 }]);
    const sundry = yield* sundryPo(supplierCode);
    expect(first.printedAt).toBeNull();

    // The batch: this supplier's board orders not printed yet, lowest number first.
    const unprinted = rpc
      .listPurchaseOrdersToPrint({ type: "board", supplierCode, unprintedOnly: true })
      .pipe(Effect.map((batch) => batch.map((po) => po.poNo)));
    expect(yield* unprinted).toEqual([first.poNo, second.poNo]);
    // A selection prints just what was picked, whatever its type.
    const picked = yield* rpc.listPurchaseOrdersToPrint({ poNos: [sundry.poNo] });
    expect(picked.map((po) => po.poNo)).toEqual([sundry.poNo]);

    const { marked } = yield* rpc.markPurchaseOrdersPrinted({ poNos: [first.poNo, second.poNo] });
    expect(marked).toBe(2);
    // Printing again keeps the first print.
    expect((yield* rpc.markPurchaseOrdersPrinted({ poNos: [first.poNo] })).marked).toBe(0);
    yield* rpc.markPurchaseOrdersPrinted({ poNos: [999_999_999] }).pipe(refusedAs("NotFound"));
    const printed = yield* rpc.getPurchaseOrder({ poNo: first.poNo });
    expect(printed.printedAt).not.toBeNull();
    expect(printed.printedByName).toBe(testUser.name);
    expect(yield* unprinted).toEqual([]);

    // Locked: the header and lines cannot change, nor can lines be added.
    const { poNo } = first;
    const { id } = printed.lines[0]!;
    const locked = refusedAs("InvalidState", "unlock it");
    yield* rpc.updatePurchaseOrder({ poNo, notes: "ZZ late change" }).pipe(locked);
    yield* rpc.updatePurchaseOrderLine({ id, quantity: 120 }).pipe(locked);
    // A board line prints its job's item code, so its job is on the supplier's copy.
    yield* rpc.updatePurchaseOrderLine({ id, worksOrderNo: null }).pipe(locked);
    yield* rpc.addPurchaseOrderLine({ poNo, line: { partId: board, quantity: 5 } }).pipe(locked);

    // Unlock, change, and it is back in the batch to print again.
    const unlocked = yield* rpc.unlockPurchaseOrder({ poNo });
    expect(unlocked).toMatchObject({ printedAt: null, unlockedByName: testUser.name });
    expect((yield* rpc.updatePurchaseOrderLine({ id, quantity: 120 })).quantity).toBe(120);
    yield* rpc.unlockPurchaseOrder({ poNo }).pipe(refusedAs("InvalidState"));
    expect(yield* unprinted).toEqual([poNo]);

    // Marking a PO sent locks it too; goods can still be received on a locked PO.
    yield* rpc.recordPurchaseOrderSent({ poNo: sundry.poNo, method: "email" });
    expect((yield* rpc.getPurchaseOrder({ poNo: sundry.poNo })).printedAt).not.toBeNull();
    expect((yield* receive(second, 50)).lines).toHaveLength(1);

    // Viewers can print but not mark printed or unlock.
    yield* rpc
      .unlockPurchaseOrder({ poNo: sundry.poNo })
      .pipe(asRoles(["readonly"]), refusedAs("Forbidden", { permission: "purchasing.edit" }));
  });

  it("sorts board orders to print onto stock board and job orders, and counts them", function* () {
    const asOf = day("2026-12-21");
    const counts = rpc
      .workQueues({ asOf })
      .pipe(Effect.map((q) => [q.stockBoardOrdersToPrint ?? -1, q.jobBoardOrdersToPrint ?? -1]));

    const { supplierCode, board, order } = yield* boardSupplier;
    const woNo = yield* jobWithoutSteps(board);
    // 48" x 80" sheets: 300 of them are 8 MSF.
    const stock = yield* order([
      { quantity: 300, dueOn: day("2027-01-20") },
      { quantity: 150, dueOn: day("2027-01-10") },
    ]);
    const job = yield* order([{ quantity: 300, worksOrderNo: woNo }]);
    // Not board: never on either tab.
    yield* sundryPo(supplierCode);
    const [stockCount, jobCount] = yield* counts;
    expect(stockCount).toBeGreaterThan(0);
    expect(jobCount).toBeGreaterThan(0);

    const tab = (kind: "stock" | "job", printed = false) =>
      rpc
        .listBoardOrdersToPrint({ kind, printed })
        .pipe(Effect.map((rows) => rows.filter((r) => r.supplierCode === supplierCode)));
    expect(yield* tab("stock")).toMatchObject([
      {
        poNo: stock.poNo,
        kind: "stock",
        lineCount: 2,
        sheets: 450,
        msf: 12,
        dueOn: "2027-01-10",
        jobNos: [],
        printedAt: null,
        mine: true,
      },
    ]);
    expect(yield* tab("job")).toMatchObject([
      { poNo: job.poNo, kind: "job", msf: 8, jobNos: [woNo] },
    ]);

    // "Print all" on a tab prints just that tab's orders.
    const run = yield* rpc.listPurchaseOrdersToPrint({
      supplierCode,
      boardKind: "job",
      unprintedOnly: true,
    });
    expect(run.map((po) => po.poNo)).toEqual([job.poNo]);

    // Printed (or sent), an order drops off its tab onto the recently printed list.
    yield* rpc.markPurchaseOrdersPrinted({ poNos: [stock.poNo] });
    yield* rpc.recordPurchaseOrderSent({ poNo: job.poNo, method: "email" });
    expect(yield* tab("stock")).toEqual([]);
    expect(yield* tab("job")).toEqual([]);
    expect(yield* tab("stock", true)).toMatchObject([
      { poNo: stock.poNo, printedByName: testUser.name },
    ]);

    // Buyers see the counts; staff who cannot mark orders printed do not.
    const viewer = yield* rpc.workQueues({ asOf }).pipe(asRoles(["readonly"]));
    expect(viewer.stockBoardOrdersToPrint).toBeNull();
    const buyer = yield* rpc.workQueues({ asOf }).pipe(asRoles(["purchasing"]));
    expect(buyer.jobBoardOrdersToPrint).not.toBeNull();
  });

  it("counts sundry POs not sent and lists them, until each is marked sent", function* () {
    const { supplierCode, order } = yield* boardSupplier;
    const queued = queuedFor(supplierCode, SUNDRY_POS_NOT_SENT_WHERE);
    const first = yield* sundryPo(supplierCode);
    const second = yield* sundryPo(supplierCode);
    const imported = yield* sundryPo(supplierCode);
    // Brought over from the old system: sent from there, so never counted.
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
      ON CONFLICT (id) DO NOTHING
    `;
    yield* update("purchase_orders", { poNo: imported.poNo }, { createdBy: IMPORT_USER.id });
    // Not sundry: tooling has its own queue, board its own.
    yield* order([{ quantity: 10 }]);
    expect(yield* queued).toBe(2);
    const queues = rpc.workQueues({ asOf: day("2026-12-21") });
    expect((yield* queues).sundryPosNotSent).toBeGreaterThanOrEqual(2);
    expect((yield* queues.pipe(asRoles(["sales"]))).sundryPosNotSent).toBeNull();

    const notSent = rpc
      .pagePurchaseOrders({ supplierCode, types: ["sundry"], sendStates: ["not_sent"] })
      .pipe(Effect.map((page) => page.rows.map((po) => [po.poNo, po.sendState])));
    expect(yield* notSent).toEqual([
      [second.poNo, "not_sent"],
      [first.poNo, "not_sent"],
    ]);

    yield* rpc.recordPurchaseOrderSent({ poNo: first.poNo, method: "email" });
    expect(yield* queued).toBe(1);
    expect(yield* notSent).toEqual([[second.poNo, "not_sent"]]);
    const sent = yield* rpc.pagePurchaseOrders({ supplierCode, sendStates: ["sent"] });
    expect(sent.rows.map((po) => po.poNo)).toEqual([first.poNo]);
    expect(sent.rows[0]!.lastSentAt).not.toBeNull();
    const all = yield* rpc.pagePurchaseOrders({ supplierCode, types: ["sundry"] });
    expect(all.rows.find((po) => po.poNo === imported.poNo)?.sendState).toBeNull();

    // Unlocked after sending, it still went to the supplier.
    yield* rpc.unlockPurchaseOrder({ poNo: first.poNo });
    expect(yield* queued).toBe(1);
    const state = Effect.gen(function* () {
      const order = yield* rpc.getPurchaseOrder({ poNo: first.poNo });
      const { rows } = yield* rpc.pagePurchaseOrders({ supplierCode, types: ["sundry"] });
      // The page and the list agree.
      expect(rows.find((po) => po.poNo === first.poNo)?.sendState).toBe(order.sendState);
      return order.sendState;
    });
    expect(yield* state).toBe("sent");

    // Changed since, the supplier has the old one: said until it is sent again.
    const [line] = (yield* rpc.getPurchaseOrder({ poNo: first.poNo })).lines;
    yield* rpc.updatePurchaseOrderLine({ id: line!.id, quantity: line!.quantity + 5 });
    expect(yield* state).toBe("changed");
    // Put back as it was, it is what the supplier has.
    yield* rpc.updatePurchaseOrderLine({ id: line!.id, quantity: line!.quantity });
    expect(yield* state).toBe("sent");
    yield* rpc.updatePurchaseOrder({ poNo: first.poNo, notes: "ZZ call before delivery" });
    expect(yield* state).toBe("changed");
    expect(yield* queued).toBe(1);
    yield* rpc.recordPurchaseOrderSent({ poNo: first.poNo, method: "email" });
    expect(yield* state).toBe("sent");
    // Receiving it is not a change to the order.
    yield* receive(first, 1);
    expect(yield* state).toBe("sent");
  });

  it("lists old board orders nothing needs and cancels them together", function* () {
    const { supplierCode, order } = yield* boardSupplier;
    const { customerCode, partId } = yield* newItem();
    const raise = (line: { readonly worksOrderNo?: number } = {}) =>
      order([{ quantity: 40, ...line }], { orderDate: day("2020-01-15") });
    const forDoneJob = yield* raise({
      worksOrderNo: yield* jobWithoutSteps(partId, { status: "complete" }),
    });
    // For a job still to do.
    yield* raise({ worksOrderNo: yield* jobWithoutSteps(partId) });
    const forStock = yield* raise();
    const received = yield* raise();
    yield* receive(received, 10);

    const stale = (
      orderedBefore: string,
      customers: { readonly customerFrom?: string; readonly customerTo?: string } = {},
    ) =>
      rpc
        .listStaleBoardOrderLines({ orderedBefore: day(orderedBefore), ...customers })
        .pipe(
          Effect.map((lines) =>
            lines.filter((l) => l.supplierCode === supplierCode).map((l) => l.poNo),
          ),
        );
    // Not the live job's board, nor a line with something received.
    expect((yield* stale("2020-02-01")).sort()).toEqual([forDoneJob.poNo, forStock.poNo].sort());
    // A customer range narrows it to lines bought for those customers: the finished job's.
    expect(
      yield* stale("2020-02-01", { customerFrom: customerCode, customerTo: customerCode }),
    ).toEqual([forDoneJob.poNo]);
    // Ordered on or after the date: none.
    expect(yield* stale("2020-01-15")).toEqual([]);

    // One line with goods received refuses the lot, as cancelling it alone would.
    const doneJobLine = forDoneJob.lines[0]!.id;
    const stockLine = forStock.lines[0]!.id;
    yield* rpc
      .cancelPurchaseOrderLines({ ids: [stockLine, received.lines[0]!.id] })
      .pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getPurchaseOrder({ poNo: forStock.poNo })).lines[0]!.status).toBe("open");

    const both = yield* rpc.cancelPurchaseOrderLines({ ids: [doneJobLine, stockLine] });
    expect(both.cancelled).toBe(2);
    expect((yield* rpc.getPurchaseOrder({ poNo: forStock.poNo })).status).toBe("cancelled");
    // Already cancelled lines are left as they are.
    expect((yield* rpc.cancelPurchaseOrderLines({ ids: [stockLine] })).cancelled).toBe(0);
    expect(yield* stale("2020-02-01")).toEqual([]);
  });

  it("records a supplier quote request, how it was sent and the prices back", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { customerCode, specNo } = yield* newSpec();

    yield* rpc
      .createSupplierRequest({ supplierCode, breaks: [{ quantity: 1000 }] })
      .pipe(refusedAs("ValidationFailed"));

    const request = yield* rpc.createSupplierRequest({
      supplierCode,
      specNo,
      description: "ZZ printed tray",
      replyBy: day("2033-01-10"),
      breaks: [{ quantity: 1000 }, { quantity: 5000 }],
    });
    expect(request).toMatchObject({
      status: "draft",
      specNo,
      customerCode,
      createdByName: testUser.name,
      // One item asked for reads as a one-item kit list.
      items: [{ seq: 1, specNo, description: "ZZ printed tray" }],
      breaks: [
        { seq: 1, itemSeq: 1, quantity: 1000, price: null },
        { seq: 2, itemSeq: 1, quantity: 5000, price: null },
      ],
    });

    const { requestNo } = request;
    const edited = yield* rpc.updateSupplierRequest({
      requestNo,
      notes: "ZZ kraft only",
      breaks: [{ quantity: 1000 }, { quantity: 5000 }, { quantity: 10000 }],
    });
    expect(edited.breaks).toHaveLength(3);

    const sent = yield* rpc.recordSupplierRequestSent({
      requestNo,
      method: "email",
      sentTo: " quotes@zz.example ",
    });
    expect(sent).toMatchObject({
      status: "sent",
      sentMethod: "email",
      sentTo: "quotes@zz.example",
    });
    yield* rpc.updateSupplierRequest({ requestNo, notes: "late" }).pipe(refusedAs("InvalidState"));

    const open = yield* rpc.listSupplierRequests({ supplierCode });
    expect(open.map((r) => r.requestNo)).toEqual([requestNo]);

    yield* rpc
      .recordSupplierRequestReply({ requestNo, prices: [{ seq: 9, price: 1 }] })
      .pipe(refusedAs("ValidationFailed"));
    const replied = yield* rpc.recordSupplierRequestReply({
      requestNo,
      repliedOn: day("2033-01-05"),
      prices: [
        { seq: 1, price: 0.5 },
        { seq: 2, price: 0.4 },
      ],
      note: "ZZ no price at 10000",
    });
    expect(replied.status).toBe("replied");
    expect(replied.breaks.map((b) => b.price)).toEqual([0.5, 0.4, null]);
    expect(yield* rpc.listSupplierRequests({ supplierCode })).toEqual([]);
    expect((yield* rpc.listSupplierRequests({ supplierCode, includeClosed: true })).length).toBe(1);

    // Prices are costs: hidden from staff who cannot see costs, and they cannot enter them.
    const hidden = yield* rpc.getSupplierRequest({ requestNo }).pipe(asRoles(["readonly"]));
    expect(hidden.breaks.map((b) => b.price)).toEqual([null, null, null]);

    const cancelled = yield* rpc.cancelSupplierRequest({ requestNo });
    expect(cancelled.status).toBe("cancelled");
    yield* rpc.cancelSupplierRequest({ requestNo }).pipe(refusedAs("InvalidState"));
  });

  it("asks for a kit list of several items, each with its own quantities", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { specNo } = yield* newSpec();
    type Request = Omit<Parameters<typeof rpc.createSupplierRequest>[0], "supplierCode">;
    const ask = (request: Request) => rpc.createSupplierRequest({ supplierCode, ...request });
    const divider = { description: "ZZ divider", breaks: [{ quantity: 500 }] };

    yield* ask({ items: [divider, { breaks: [{ quantity: 500 }] }] }).pipe(
      refusedAs("ValidationFailed"),
    );
    yield* ask({ breaks: [{ quantity: 1 }], items: [divider] }).pipe(refusedAs("ValidationFailed"));
    yield* ask({ items: [{ specNo: "ZZQ99999999", breaks: [{ quantity: 500 }] }] }).pipe(
      refusedAs("NotFound"),
    );

    const kit = yield* ask({
      items: [
        { specNo, description: "ZZ shipper", breaks: [{ quantity: 1000 }] },
        { description: "ZZ foam insert", breaks: [{ quantity: 1000 }, { quantity: 2000 }] },
      ],
    });
    // The request reads as its first item; every item is listed.
    expect(kit).toMatchObject({
      specNo,
      description: "ZZ shipper",
      items: [
        { seq: 1, specNo, description: "ZZ shipper" },
        { seq: 2, specNo: null, description: "ZZ foam insert" },
      ],
      breaks: [
        { seq: 1, itemSeq: 1, quantity: 1000 },
        { seq: 2, itemSeq: 2, quantity: 1000 },
        { seq: 3, itemSeq: 2, quantity: 2000 },
      ],
    });
    // Found by any of its items' specs.
    const found = yield* rpc.listSupplierRequests({ specNo });
    expect(found.map((r) => r.requestNo)).toContain(kit.requestNo);

    // One item's changes are refused on a longer list; the list is replaced whole.
    yield* rpc
      .updateSupplierRequest({ requestNo: kit.requestNo, breaks: [{ quantity: 5 }] })
      .pipe(refusedAs("ValidationFailed"));
    const edited = yield* rpc.updateSupplierRequest({
      requestNo: kit.requestNo,
      items: [
        { description: "ZZ foam insert", breaks: [{ quantity: 3000 }] },
        { description: "ZZ tape", breaks: [{ quantity: 10 }] },
        { specNo, breaks: [{ quantity: 750 }] },
      ],
    });
    expect(edited).toMatchObject({
      specNo: null,
      description: "ZZ foam insert",
      items: [
        { description: "ZZ foam insert" },
        { description: "ZZ tape" },
        { description: "Test RSC" },
      ],
      breaks: [
        { seq: 1, itemSeq: 1, quantity: 3000 },
        { seq: 2, itemSeq: 2, quantity: 10 },
        { seq: 3, itemSeq: 3, quantity: 750 },
      ],
    });

    // The supplier prices each item; a price is entered by its quantity's seq.
    const replied = yield* rpc.recordSupplierRequestReply({
      requestNo: kit.requestNo,
      prices: [
        { seq: 1, price: 0.2 },
        { seq: 3, price: 1.1 },
      ],
    });
    expect(replied.breaks.map((b) => [b.itemSeq, b.price])).toEqual([
      [1, 0.2],
      [2, null],
      [3, 1.1],
    ]);
  });

  it.rolledBack(
    "keeps whether new jobs go to Board decisions; only setup.edit changes it",
    function* () {
      yield* sql`UPDATE system_parameters SET send_for_board_decision = false`;
      yield* rpc
        .setOrderEntrySettings({ sendForBoardDecision: true })
        .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "setup.edit" }));
      yield* rpc.setOrderEntrySettings({ sendForBoardDecision: true });
      expect(yield* rpc.getOrderEntrySettings()).toEqual({ sendForBoardDecision: true });
    },
  );

  it.rolledBack(
    "proposes a PO line's due date from the purchase lead time; 0 proposes none",
    function* () {
      const supplierCode = yield* fixtures.supplier();
      expect(yield* rpc.getLeadTimes()).toMatchObject({ salesDays: 0, purchaseDays: 0 });
      const string = { description: "ZZ string", quantity: 1 };
      const none = yield* sundryPo(supplierCode, [string]);
      expect(none.lines[0]!.dueOn).toBeNull();

      const set = yield* rpc.setLeadTimes({ salesDays: 3, purchaseDays: 10 });
      expect(set).toMatchObject({ salesDays: 3, purchaseDays: 10 });
      const [today] = yield* sql<{ id: string }>`
        SELECT plant_open_day(current_date + 10)::text AS id
      `;
      const proposed = yield* sundryPo(supplierCode, [
        string,
        { description: "ZZ glue", quantity: 1, dueOn: day("2033-05-01") },
      ]);
      expect(proposed.lines.map((l) => l.dueOn)).toEqual([today!.id, "2033-05-01"]);

      yield* rpc
        .setLeadTimes({ salesDays: 1, purchaseDays: 1 })
        .pipe(asRoles(["purchasing"]), refusedAs("Forbidden", { permission: "setup.edit" }));
    },
  );

  it("calls a job step off against the supplier's blanket outwork PO", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { partId, machines } = yield* newItem({ machines: 1 });
    const jobStep = Effect.gen(function* () {
      const woNo = yield* jobWithoutSteps(partId, { quantity: 1000, dueOn: "2033-03-31" });
      const step = { woNo, seq: 20, machineCode: machines[0], plannedQty: 1000 };
      return yield* insert("job_operations", step);
    });
    const raise = (
      operationId: number,
      more: Partial<Parameters<typeof rpc.raiseOutworkOrder>[0]> = {},
    ) =>
      rpc.raiseOutworkOrder({
        operationId,
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-20"),
        ...more,
      });

    // The blanket: an outwork PO raised for the first step, printed and sent.
    const { poNo } = yield* raise(yield* jobStep, { dueOn: day("2033-03-10") });
    yield* rpc.recordPurchaseOrderSent({ poNo, method: "email" });

    // The next job's step is called off against it: a second line, though it is printed.
    const step = yield* jobStep;
    const calledOff = yield* raise(step, { blanketPoNo: poNo });
    expect(calledOff.poNo).toBe(poNo);
    expect(calledOff.lines).toHaveLength(2);
    expect(calledOff.lines[1]).toMatchObject({ jobOperationId: step, dueOn: "2033-03-20" });
    const items = yield* rpc.listOutwork({ openOnly: true });
    expect(items.find((i) => i.operationId === step)).toMatchObject({ poNo, status: "ordered" });

    // Not another supplier's PO, and not a PO that is not for outwork.
    const otherStep = yield* jobStep;
    const other = { supplierCode: yield* fixtures.supplier(), blanketPoNo: poNo };
    yield* raise(otherStep, other).pipe(refusedAs("InvalidState"));
    const sundry = yield* sundryPo(supplierCode);
    yield* raise(otherStep, { blanketPoNo: sundry.poNo }).pipe(
      refusedAs("InvalidState", "not an outwork order"),
    );
  });
});
