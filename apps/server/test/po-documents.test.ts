import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { IMPORT_USER } from "../src/orderline-import/Run.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { SUNDRY_POS_NOT_SENT_WHERE } from "../src/purchasing/sendState.ts";
import { SupplierRequestHandlers } from "../src/purchasing/supplierRequestHandlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { ReferenceHandlers } from "../src/reference/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { asRoles, fixtures, layer, refusedAs, rpc, sql, testLayer, testUser } from "./support.ts";

/**
 * Purchase order documents and housekeeping: printing board orders in a batch or by
 * selection and the lock printing puts on a PO (PCKp005, PCKp045, PCKs016), deleting old
 * board orders in bulk (PCKs003), supplier quote requests (PCKp023), lead times (PCKs014) and
 * calling outwork off against a blanket PO (WIPm007).
 */

const TestLive = testLayer(
  Layer.mergeAll(
    PurchasingHandlers,
    OutworkHandlers,
    ReferenceHandlers,
    SupplierRequestHandlers,
    QueueHandlers,
  ),
);

const day = (s: string) => s as IsoDate;
const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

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

/** A board part the supplier sells, for board PO lines. */
const boardFor = (supplierCode: string) =>
  Effect.gen(function* () {
    const { partId, materialId } = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, materialId);
    return partId;
  });

layer(TestLive)("po documents", (it) => {
  it("prints board orders in a batch, locks them, and unlocks one to change it", function* () {
    const supplierCode = yield* fixtures.supplier();
    const board = yield* boardFor(supplierCode);
    const first = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: board, quantity: 100, price: 100 }],
    });
    const second = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: board, quantity: 50, price: 100 }],
    });
    const sundry = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ description: "ZZ tape", quantity: 2 }],
    });
    expect(first.printedAt).toBeNull();

    // The batch: this supplier's board orders not printed yet, lowest number first.
    const batch = yield* rpc.listPurchaseOrdersToPrint({
      type: "board",
      supplierCode,
      unprintedOnly: true,
    });
    expect(batch.map((po) => po.poNo)).toEqual([first.poNo, second.poNo]);
    // A selection prints just what was picked, whatever its type.
    const picked = yield* rpc.listPurchaseOrdersToPrint({ poNos: [sundry.poNo] });
    expect(picked.map((po) => po.poNo)).toEqual([sundry.poNo]);

    const { marked } = yield* rpc.markPurchaseOrdersPrinted({
      poNos: [first.poNo, second.poNo],
    });
    expect(marked).toBe(2);
    // Printing again keeps the first print.
    expect((yield* rpc.markPurchaseOrdersPrinted({ poNos: [first.poNo] })).marked).toBe(0);
    yield* rpc.markPurchaseOrdersPrinted({ poNos: [999_999_999] }).pipe(refusedAs("NotFound"));
    const printed = yield* rpc.getPurchaseOrder({ poNo: first.poNo });
    expect(printed.printedAt).not.toBeNull();
    expect(printed.printedByName).toBe(testUser.name);
    expect(
      yield* rpc.listPurchaseOrdersToPrint({
        type: "board",
        supplierCode,
        unprintedOnly: true,
      }),
    ).toEqual([]);

    // Locked: the header and lines cannot change, nor can lines be added.
    const lineId = printed.lines[0]!.id;
    const refusals = yield* Effect.all([
      rpc.updatePurchaseOrder({ poNo: first.poNo, notes: "ZZ late change" }).pipe(Effect.flip),
      rpc.updatePurchaseOrderLine({ id: lineId, quantity: 120 }).pipe(Effect.flip),
      // A board line prints its job's item code, so its job is on the supplier's copy.
      rpc.updatePurchaseOrderLine({ id: lineId, worksOrderNo: null }).pipe(Effect.flip),
      rpc
        .addPurchaseOrderLine({ poNo: first.poNo, line: { partId: board, quantity: 5 } })
        .pipe(Effect.flip),
    ]);
    for (const refused of refusals) {
      expect(refused._tag).toBe("InvalidState");
      expect(refused).toHaveProperty("message", expect.stringContaining("unlock it"));
    }

    // Unlock, change, and it is back in the batch to print again.
    const unlocked = yield* rpc.unlockPurchaseOrder({ poNo: first.poNo });
    expect(unlocked.printedAt).toBeNull();
    expect(unlocked.unlockedByName).toBe(testUser.name);
    const changed = yield* rpc.updatePurchaseOrderLine({ id: lineId, quantity: 120 });
    expect(changed.quantity).toBe(120);
    yield* rpc.unlockPurchaseOrder({ poNo: first.poNo }).pipe(refusedAs("InvalidState"));
    const reprint = yield* rpc.listPurchaseOrdersToPrint({
      type: "board",
      supplierCode,
      unprintedOnly: true,
    });
    expect(reprint.map((po) => po.poNo)).toEqual([first.poNo]);

    // Marking a PO sent locks it too; goods can still be received on a locked PO.
    yield* rpc.recordPurchaseOrderSent({ poNo: sundry.poNo, method: "email" });
    const sent = yield* rpc.getPurchaseOrder({ poNo: sundry.poNo });
    expect(sent.printedAt).not.toBeNull();
    const receipt = yield* rpc.receiveGoods({
      poNo: second.poNo,
      lines: [
        {
          poLineId: (yield* rpc.getPurchaseOrder({ poNo: second.poNo })).lines[0]!.id,
          quantity: 50,
        },
      ],
    });
    expect(receipt.lines).toHaveLength(1);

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

    const supplierCode = yield* fixtures.supplier();
    const board = yield* boardFor(supplierCode);
    const woNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (${woNo}, ${board}, 1000, current_date + 14)
      `;
    // 48" x 80" sheets: 300 of them are 8 MSF.
    const stock = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [
        { partId: board, quantity: 300, price: 100, dueOn: day("2027-01-20") },
        { partId: board, quantity: 150, price: 100, dueOn: day("2027-01-10") },
      ],
    });
    const job = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: board, quantity: 300, price: 100, worksOrderNo: woNo }],
    });
    // Not board: never on either tab.
    yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ description: "ZZ tape", quantity: 2 }],
    });
    const [stockCount, jobCount] = yield* counts;
    expect(stockCount).toBeGreaterThan(0);
    expect(jobCount).toBeGreaterThan(0);

    const mine = <R extends { readonly supplierCode: string }>(rows: ReadonlyArray<R>) =>
      rows.filter((r) => r.supplierCode === supplierCode);
    const stockTab = mine(yield* rpc.listBoardOrdersToPrint({ kind: "stock" }));
    expect(stockTab).toHaveLength(1);
    expect(stockTab[0]).toMatchObject({
      poNo: stock.poNo,
      kind: "stock",
      lineCount: 2,
      sheets: 450,
      msf: 12,
      dueOn: "2027-01-10",
      jobNos: [],
      printedAt: null,
      mine: true,
    });
    const jobTab = mine(yield* rpc.listBoardOrdersToPrint({ kind: "job" }));
    expect(jobTab.map((r) => [r.poNo, r.kind, r.msf, r.jobNos])).toEqual([
      [job.poNo, "job", 8, [woNo]],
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
    expect(mine(yield* rpc.listBoardOrdersToPrint({ kind: "stock" }))).toEqual([]);
    expect(mine(yield* rpc.listBoardOrdersToPrint({ kind: "job" }))).toEqual([]);
    const printed = mine(yield* rpc.listBoardOrdersToPrint({ kind: "stock", printed: true }));
    expect(printed.map((r) => r.poNo)).toEqual([stock.poNo]);
    expect(printed[0]!.printedByName).toBe(testUser.name);

    // Buyers see the counts; staff who cannot mark orders printed do not.
    const viewer = yield* rpc.workQueues({ asOf }).pipe(asRoles(["readonly"]));
    expect(viewer.stockBoardOrdersToPrint).toBeNull();
    const buyer = yield* rpc.workQueues({ asOf }).pipe(asRoles(["purchasing"]));
    expect(buyer.jobBoardOrdersToPrint).not.toBeNull();
  });

  it("counts sundry POs not sent and lists them, until each is marked sent", function* () {
    const supplierCode = yield* fixtures.supplier();
    const queued = queuedFor(supplierCode, SUNDRY_POS_NOT_SENT_WHERE);
    const sundry = (description: string) =>
      rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description, quantity: 2 }],
      });
    const first = yield* sundry("ZZ tape");
    const second = yield* sundry("ZZ stretch wrap");
    const imported = yield* sundry("ZZ strapping");
    // Brought over from the old system: sent from there, so never counted.
    yield* sql`
        INSERT INTO auth_user (id, name, email, email_verified)
        VALUES (${IMPORT_USER.id}, ${IMPORT_USER.name}, ${IMPORT_USER.email}, false)
        ON CONFLICT (id) DO NOTHING
      `;
    yield* sql`
        UPDATE purchase_orders SET created_by = ${IMPORT_USER.id} WHERE po_no = ${imported.poNo}
      `;
    // Not sundry: tooling has its own queue, board its own.
    yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: yield* boardFor(supplierCode), quantity: 10, price: 100 }],
    });
    expect(yield* queued).toBe(2);
    const counts = yield* rpc.workQueues({ asOf: day("2026-12-21") });
    expect(counts.sundryPosNotSent).toBeGreaterThanOrEqual(2);
    expect(
      yield* rpc.workQueues({ asOf: day("2026-12-21") }).pipe(asRoles(["sales"])),
    ).toMatchObject({ sundryPosNotSent: null });

    const notSent = () =>
      rpc
        .pagePurchaseOrders({ supplierCode, types: ["sundry"], sendStates: ["not_sent"] })
        .pipe(Effect.map((page) => page.rows.map((po) => [po.poNo, po.sendState])));
    expect(yield* notSent()).toEqual([
      [second.poNo, "not_sent"],
      [first.poNo, "not_sent"],
    ]);

    yield* rpc.recordPurchaseOrderSent({ poNo: first.poNo, method: "email" });
    expect(yield* queued).toBe(1);
    expect(yield* notSent()).toEqual([[second.poNo, "not_sent"]]);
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
    yield* rpc.receiveGoods({
      poNo: first.poNo,
      lines: [{ poLineId: line!.id, quantity: 1 }],
    });
    expect(yield* state).toBe("sent");
  });

  it("lists old board orders nothing needs and cancels them together", function* () {
    const supplierCode = yield* fixtures.supplier();
    const board = yield* boardFor(supplierCode);
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const job = (status: string) =>
      Effect.gen(function* () {
        const woNo = yield* (yield* Sequences).next("sales_order");
        yield* sql`
            INSERT INTO works_orders (wo_no, part_id, quantity, due_on, status)
            VALUES (${woNo}, ${partId}, 100, '2020-02-01', ${status})
          `;
        return woNo;
      });
    const doneJob = yield* job("complete");
    const liveJob = yield* job("open");
    const raise = (worksOrderNo?: number) =>
      rpc.createPurchaseOrder({
        type: "board",
        supplierCode,
        orderDate: day("2020-01-15"),
        lines: [
          {
            partId: board,
            quantity: 40,
            price: 100,
            ...(worksOrderNo === undefined ? {} : { worksOrderNo }),
          },
        ],
      });
    const forDoneJob = yield* raise(doneJob);
    const forLiveJob = yield* raise(liveJob);
    const forStock = yield* raise();
    const received = yield* raise();
    yield* rpc.receiveGoods({
      poNo: received.poNo,
      lines: [{ poLineId: received.lines[0]!.id, quantity: 10 }],
    });

    const stale = yield* rpc.listStaleBoardOrderLines({ orderedBefore: day("2020-02-01") });
    const mine = stale.filter((l) => l.supplierCode === supplierCode).map((l) => l.poNo);
    // Not the live job's board, nor a line with something received.
    expect(mine.sort()).toEqual([forDoneJob.poNo, forStock.poNo].sort());
    // A customer range narrows it to lines bought for those customers: the finished job's.
    const forCustomer = yield* rpc.listStaleBoardOrderLines({
      orderedBefore: day("2020-02-01"),
      customerFrom: customerCode,
      customerTo: customerCode,
    });
    expect(forCustomer.filter((l) => l.supplierCode === supplierCode).map((l) => l.poNo)).toEqual([
      forDoneJob.poNo,
    ]);
    // Ordered on or after the date: none.
    const newer = yield* rpc.listStaleBoardOrderLines({ orderedBefore: day("2020-01-15") });
    expect(newer.filter((l) => l.supplierCode === supplierCode)).toEqual([]);

    // One line with goods received refuses the lot, as cancelling it alone would.
    yield* rpc
      .cancelPurchaseOrderLines({
        ids: [forStock.lines[0]!.id, received.lines[0]!.id],
      })
      .pipe(refusedAs("InvalidState"));
    expect((yield* rpc.getPurchaseOrder({ poNo: forStock.poNo })).lines[0]!.status).toBe("open");

    const { cancelled } = yield* rpc.cancelPurchaseOrderLines({
      ids: [forDoneJob.lines[0]!.id, forStock.lines[0]!.id],
    });
    expect(cancelled).toBe(2);
    expect((yield* rpc.getPurchaseOrder({ poNo: forStock.poNo })).status).toBe("cancelled");
    // Already cancelled lines are left as they are.
    expect((yield* rpc.cancelPurchaseOrderLines({ ids: [forStock.lines[0]!.id] })).cancelled).toBe(
      0,
    );
    expect(
      (yield* rpc.listStaleBoardOrderLines({ orderedBefore: day("2020-02-01") })).filter(
        (l) => l.supplierCode === supplierCode,
      ),
    ).toEqual([]);
    void forLiveJob;
  });

  it("records a supplier quote request, how it was sent and the prices back", function* () {
    const supplierCode = yield* fixtures.supplier();
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode);

    yield* rpc
      .createSupplierRequest({ supplierCode, breaks: [{ quantity: 1000 }] })
      .pipe(refusedAs("ValidationFailed"));

    const request = yield* rpc.createSupplierRequest({
      supplierCode,
      specNo: spec.specNo,
      description: "ZZ printed tray",
      replyBy: day("2033-01-10"),
      breaks: [{ quantity: 1000 }, { quantity: 5000 }],
    });
    expect(request).toMatchObject({
      status: "draft",
      specNo: spec.specNo,
      customerCode,
      createdByName: testUser.name,
    });
    expect(request.breaks.map((b) => [b.seq, b.quantity, b.price])).toEqual([
      [1, 1000, null],
      [2, 5000, null],
    ]);
    // One item asked for reads as a one-item kit list.
    expect(request.items).toEqual([
      expect.objectContaining({ seq: 1, specNo: spec.specNo, description: "ZZ printed tray" }),
    ]);
    expect(request.breaks.map((b) => b.itemSeq)).toEqual([1, 1]);

    const edited = yield* rpc.updateSupplierRequest({
      requestNo: request.requestNo,
      notes: "ZZ kraft only",
      breaks: [{ quantity: 1000 }, { quantity: 5000 }, { quantity: 10000 }],
    });
    expect(edited.breaks).toHaveLength(3);

    const sent = yield* rpc.recordSupplierRequestSent({
      requestNo: request.requestNo,
      method: "email",
      sentTo: " quotes@zz.example ",
    });
    expect(sent).toMatchObject({
      status: "sent",
      sentMethod: "email",
      sentTo: "quotes@zz.example",
    });
    yield* rpc
      .updateSupplierRequest({ requestNo: request.requestNo, notes: "late" })
      .pipe(refusedAs("InvalidState"));

    const open = yield* rpc.listSupplierRequests({ supplierCode });
    expect(open.map((r) => r.requestNo)).toEqual([request.requestNo]);

    yield* rpc
      .recordSupplierRequestReply({
        requestNo: request.requestNo,
        prices: [{ seq: 9, price: 1 }],
      })
      .pipe(refusedAs("ValidationFailed"));
    const replied = yield* rpc.recordSupplierRequestReply({
      requestNo: request.requestNo,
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
    const hidden = yield* rpc
      .getSupplierRequest({ requestNo: request.requestNo })
      .pipe(asRoles(["readonly"]));
    expect(hidden.breaks.map((b) => b.price)).toEqual([null, null, null]);

    const cancelled = yield* rpc.cancelSupplierRequest({ requestNo: request.requestNo });
    expect(cancelled.status).toBe("cancelled");
    yield* rpc
      .cancelSupplierRequest({ requestNo: request.requestNo })
      .pipe(refusedAs("InvalidState"));
  });

  it("asks for a kit list of several items, each with its own quantities", function* () {
    const supplierCode = yield* fixtures.supplier();
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode);

    yield* rpc
      .createSupplierRequest({
        supplierCode,
        items: [
          { description: "ZZ divider", breaks: [{ quantity: 500 }] },
          { breaks: [{ quantity: 500 }] },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createSupplierRequest({
        supplierCode,
        breaks: [{ quantity: 1 }],
        items: [{ description: "ZZ divider", breaks: [{ quantity: 500 }] }],
      })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .createSupplierRequest({
        supplierCode,
        items: [{ specNo: "ZZQ99999999", breaks: [{ quantity: 500 }] }],
      })
      .pipe(refusedAs("NotFound"));

    const kit = yield* rpc.createSupplierRequest({
      supplierCode,
      items: [
        { specNo: spec.specNo, description: "ZZ shipper", breaks: [{ quantity: 1000 }] },
        {
          description: "ZZ foam insert",
          breaks: [{ quantity: 1000 }, { quantity: 2000 }],
        },
      ],
    });
    // The request reads as its first item; every item is listed.
    expect(kit).toMatchObject({ specNo: spec.specNo, description: "ZZ shipper" });
    expect(kit.items.map((i) => [i.seq, i.specNo, i.description])).toEqual([
      [1, spec.specNo, "ZZ shipper"],
      [2, null, "ZZ foam insert"],
    ]);
    expect(kit.breaks.map((b) => [b.seq, b.itemSeq, b.quantity])).toEqual([
      [1, 1, 1000],
      [2, 2, 1000],
      [3, 2, 2000],
    ]);
    // Found by any of its items' specs.
    expect(
      (yield* rpc.listSupplierRequests({ specNo: spec.specNo })).map((r) => r.requestNo),
    ).toContain(kit.requestNo);

    // One item's changes are refused on a longer list; the list is replaced whole.
    yield* rpc
      .updateSupplierRequest({ requestNo: kit.requestNo, breaks: [{ quantity: 5 }] })
      .pipe(refusedAs("ValidationFailed"));
    const edited = yield* rpc.updateSupplierRequest({
      requestNo: kit.requestNo,
      items: [
        { description: "ZZ foam insert", breaks: [{ quantity: 3000 }] },
        { description: "ZZ tape", breaks: [{ quantity: 10 }] },
        { specNo: spec.specNo, breaks: [{ quantity: 750 }] },
      ],
    });
    expect(edited.items.map((i) => i.description)).toEqual([
      "ZZ foam insert",
      "ZZ tape",
      "Test RSC",
    ]);
    expect(edited).toMatchObject({ specNo: null, description: "ZZ foam insert" });
    expect(edited.breaks.map((b) => [b.seq, b.itemSeq, b.quantity])).toEqual([
      [1, 1, 3000],
      [2, 2, 10],
      [3, 3, 750],
    ]);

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
      const before = yield* rpc.getLeadTimes();
      expect(before).toMatchObject({ salesDays: 0, purchaseDays: 0 });
      const none = yield* rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ string", quantity: 1 }],
      });
      expect(none.lines[0]!.dueOn).toBeNull();

      const set = yield* rpc.setLeadTimes({ salesDays: 3, purchaseDays: 10 });
      expect(set).toMatchObject({ salesDays: 3, purchaseDays: 10 });
      const [today] = yield* sql`SELECT plant_open_day(current_date + 10)::text AS id`.pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.String }))),
        ),
      );
      const proposed = yield* rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [
          { description: "ZZ string", quantity: 1 },
          { description: "ZZ glue", quantity: 1, dueOn: day("2033-05-01") },
        ],
      });
      expect(proposed.lines.map((l) => l.dueOn)).toEqual([today!.id, "2033-05-01"]);

      yield* rpc
        .setLeadTimes({ salesDays: 1, purchaseDays: 1 })
        .pipe(asRoles(["purchasing"]), refusedAs("Forbidden", { permission: "setup.edit" }));
    },
  );

  it("calls a job step off against the supplier's blanket outwork PO", function* () {
    const customerCode = yield* fixtures.customer();
    const supplierCode = yield* fixtures.supplier();
    const otherSupplier = yield* fixtures.supplier();
    const m1 = yield* fixtures.machine();
    const spec = yield* fixtures.spec(customerCode, { machines: [m1] });
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const jobStep = Effect.gen(function* () {
      const woNo = yield* (yield* Sequences).next("sales_order");
      yield* sql`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
          VALUES (${woNo}, ${partId}, 1000, '2033-03-31')
        `;
      const [op] = yield* sql`
          INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, setup_minutes,
                                      run_speed, operators)
          VALUES (${woNo}, 20, ${m1}, 1000, 30, 1000, 2) RETURNING id
        `.pipe(Effect.flatMap(decodeIds));
      return op!.id;
    });

    // The blanket: an outwork PO raised for the first step, printed and sent.
    const blanket = yield* rpc.raiseOutworkOrder({
      operationId: yield* jobStep,
      outsideProcessCode: "PRINT",
      supplierCode,
      quantity: 1000,
      price: 0.2,
      dueOn: day("2033-03-10"),
    });
    yield* rpc.recordPurchaseOrderSent({ poNo: blanket.poNo, method: "email" });

    // The next job's step is called off against it: a second line, though it is printed.
    const step = yield* jobStep;
    const calledOff = yield* rpc.raiseOutworkOrder({
      operationId: step,
      outsideProcessCode: "PRINT",
      supplierCode,
      quantity: 1000,
      price: 0.2,
      dueOn: day("2033-03-20"),
      blanketPoNo: blanket.poNo,
    });
    expect(calledOff.poNo).toBe(blanket.poNo);
    expect(calledOff.lines).toHaveLength(2);
    expect(calledOff.lines[1]).toMatchObject({ jobOperationId: step, dueOn: "2033-03-20" });
    const items = yield* rpc.listOutwork({ openOnly: true });
    expect(items.find((i) => i.operationId === step)).toMatchObject({
      poNo: blanket.poNo,
      status: "ordered",
    });

    // Not another supplier's PO, and not a PO that is not for outwork.
    const otherStep = yield* jobStep;
    yield* rpc
      .raiseOutworkOrder({
        operationId: otherStep,
        outsideProcessCode: "PRINT",
        supplierCode: otherSupplier,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-20"),
        blanketPoNo: blanket.poNo,
      })
      .pipe(refusedAs("InvalidState"));
    const sundry = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ description: "ZZ tape", quantity: 1 }],
    });
    yield* rpc
      .raiseOutworkOrder({
        operationId: otherStep,
        outsideProcessCode: "PRINT",
        supplierCode,
        quantity: 1000,
        price: 0.2,
        dueOn: day("2033-03-20"),
        blanketPoNo: sundry.poNo,
      })
      .pipe(refusedAs("InvalidState", "not an outwork order"));
  });
});
