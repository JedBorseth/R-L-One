import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { newItem, readyToShip, salesOrder, shipLines } from "./records.ts";
import { asRoles, day, fixtures, refusedAs, rpc, suite, zz } from "./support.ts";

/** Complaints: one record of what a customer was unhappy with and what was done about it. */

const reason = Effect.suspend(() => fixtures.referenceCode("complaint_reason", zz("CR")));

/** An order of one line, for `customerCode` or a customer of its own. */
const order = (customerCode?: string) =>
  Effect.gen(function* () {
    const item = yield* newItem({
      taxPct: 5,
      ...(customerCode === undefined ? {} : { customerCode }),
    });
    return yield* salesOrder(item.customerCode, [{ partId: item.partId }]);
  });

/** 100 boxes shipped and invoiced, and 10 of them sent back. */
const returned = Effect.gen(function* () {
  const { customerCode, orderNo, lineId } = yield* readyToShip([{ quantity: 100 }]);
  const despatch = yield* shipLines(customerCode, [[lineId, 100]]);
  const invoiceNo = despatch.invoiceNo!;
  yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
  const { despatchNo } = despatch;
  const { returnNo } = yield* rpc.recordCustomerReturn({
    despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId: despatch.lines[0]!.id, quantity: 10, disposition: "scrap" }],
  });
  return { customerCode, orderNo, despatchNo, invoiceNo, returnNo };
});

suite("complaints", (it) => {
  it("keeps the return, the redo and the credit note on one record", function* () {
    const reasonCode = yield* reason;
    const r = yield* returned;
    const redo = yield* order(r.customerCode);

    // Raised from the return: about its BOL, with the return linked.
    const { complaintNo, ...raised } = yield* rpc.createComplaint({
      customerCode: r.customerCode,
      reasonCode,
      notes: "ZZ crushed corners",
      returnNo: r.returnNo,
    });
    expect(raised).toMatchObject({
      despatchNo: r.despatchNo,
      orderNo: null,
      status: "open",
      createdByName: "ZZ Test",
      links: [{ kind: "return", no: r.returnNo, status: "recorded" }],
    });

    yield* rpc.linkComplaint({ complaintNo, kind: "order", no: redo.orderNo });
    // The return's credit note shows without linking it, and says when it changes.
    const { creditNoteNo } = yield* rpc.creditCustomerReturn({ returnNo: r.returnNo });
    const linked = yield* rpc.getComplaint({ complaintNo });
    expect(linked.links.map((l) => [l.kind, l.no, l.status, l.id === null])).toEqual([
      ["return", r.returnNo, "recorded", false],
      ["order", redo.orderNo, "open", false],
      ["creditNote", creditNoteNo, "pending", true],
    ]);
    // Linked by hand as well, it is still there once; linking it twice changes nothing.
    const credit = { complaintNo, kind: "creditNote", no: creditNoteNo! } as const;
    yield* rpc.linkComplaint(credit);
    expect((yield* rpc.linkComplaint(credit)).links).toHaveLength(3);

    // On the order that shipped it, on the redo, on the return, and on no other order.
    const other = yield* order(r.customerCode);
    const found = (filter: { orderNo?: number; returnNo?: number }) =>
      rpc.pageComplaints(filter).pipe(Effect.map(({ rows }) => rows.map((c) => c.complaintNo)));
    expect(yield* found({ orderNo: r.orderNo })).toEqual([complaintNo]);
    expect(yield* found({ orderNo: redo.orderNo })).toEqual([complaintNo]);
    expect(yield* found({ returnNo: r.returnNo })).toEqual([complaintNo]);
    expect(yield* found({ orderNo: other.orderNo })).toEqual([]);

    const orderLink = linked.links.find((l) => l.kind === "order")!;
    const unlinked = yield* rpc.unlinkComplaint({ complaintNo, linkId: orderLink.id! });
    expect(unlinked.links.map((l) => l.kind)).toEqual(["return", "creditNote"]);
  });

  it("closes with what was done, opens again, and keeps the history", function* () {
    const customerCode = yield* fixtures.customer();
    const { complaintNo } = yield* rpc.createComplaint({
      customerCode,
      reasonCode: yield* reason,
      notes: "ZZ call 780-555-0100",
    });
    const remade = { status: "closed", outcome: "ZZ remade" } as const;
    const closed = yield* rpc.updateComplaint({ complaintNo, ...remade });
    expect(closed).toMatchObject({ outcome: "ZZ remade", closedByName: "ZZ Test" });
    const open = (status: "open" | "closed") =>
      rpc.pageComplaints({ customerCode, status }).pipe(Effect.map(({ rows }) => rows.length));
    expect([yield* open("open"), yield* open("closed")]).toEqual([0, 1]);
    const reopened = yield* rpc.updateComplaint({ complaintNo, status: "open" });
    expect(reopened).toMatchObject({ closedAt: null, closedByName: null, outcome: "ZZ remade" });

    const { entries } = yield* rpc.listRecordHistory({
      kind: "complaint",
      key: String(complaintNo),
    });
    expect(entries.map((e) => e.action)).toEqual(["update", "update", "insert"]);

    // The shop floor reads it without the customer's phone number, and changes nothing.
    const floor = asRoles(["shopfloor"]);
    const seen = yield* rpc.getComplaint({ complaintNo }).pipe(floor);
    expect(seen.notes).toBe("ZZ call [contact hidden]");
    yield* rpc
      .updateComplaint({ complaintNo, status: "closed" })
      .pipe(floor, refusedAs("Forbidden"));
  });

  it("refuses records that don't belong to it", function* () {
    const reasonCode = yield* reason;
    const r = yield* returned;
    const stranger = yield* order();
    const mine = yield* order(r.customerCode);
    const base = { customerCode: r.customerCode, reasonCode };

    const create = (more: Partial<Parameters<typeof rpc.createComplaint>[0]>) =>
      rpc.createComplaint({ ...base, ...more });
    yield* create({ orderNo: stranger.orderNo }).pipe(refusedAs("ValidationFailed", "not"));
    yield* create({ orderNo: mine.orderNo, despatchNo: r.despatchNo }).pipe(
      refusedAs("ValidationFailed", "did not ship"),
    );
    yield* create({ raisedOn: day("2999-01-01") }).pipe(refusedAs("ValidationFailed", "future"));
    yield* create({ reasonCode: "ZZNOPE" }).pipe(refusedAs("UnknownReference"));

    const { complaintNo } = yield* create({ orderNo: r.orderNo });
    const link = (kind: "return" | "order" | "creditNote", no: number) =>
      rpc.linkComplaint({ complaintNo, kind, no });
    yield* link("order", stranger.orderNo).pipe(refusedAs("ValidationFailed", "not"));
    yield* link("order", r.orderNo).pipe(refusedAs("ValidationFailed", "the one complained about"));
    yield* link("creditNote", r.invoiceNo).pipe(refusedAs("ValidationFailed", "not a credit note"));
    yield* rpc.cancelCustomerReturn({ returnNo: r.returnNo, reason: "ZZ" });
    yield* link("return", r.returnNo).pipe(refusedAs("InvalidState", "is cancelled"));
  });
});
