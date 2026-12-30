import { expect, layer } from "@effect/vitest";
import {
  ChangeHistoryRpcs,
  ComplaintRpcs,
  CustomerReturnRpcs,
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ComplaintHandlers } from "../src/complaints/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { CustomerReturnHandlers } from "../src/despatch/returnHandlers.ts";
import { ChangeHistoryHandlers } from "../src/history/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** Complaints: one record of what a customer was unhappy with and what was done about it. */

const reason = Effect.suspend(() => fixtures.referenceCode("complaint_reason", zz("CR")));

/** An order of one line for `customerCode`. */
const order = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 100, 2, '2026-12-01') RETURNING id
    `;
    return { orderNo, lineId: line!.id, partId };
  }).pipe(Effect.orDie);

/** 100 boxes shipped and invoiced, and 10 of them sent back. */
const returned = Effect.gen(function* () {
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const { orderNo, lineId, partId } = yield* order(customerCode);
  yield* (yield* StockLedger).receive({
    type: "production_receipt",
    partId,
    quantity: 100,
    unitCost: 1,
    reference: "ZZ test stock",
  });
  const despatch = yield* (yield* RpcTest.makeClient(DespatchRpcs)).createDespatch({
    customerCode,
    lines: [{ salesOrderLineId: lineId, quantity: 100 }],
  });
  yield* (yield* RpcTest.makeClient(InvoiceRpcs)).issueInvoices({
    invoiceNos: [despatch.invoiceNo!],
  });
  const ret = yield* (yield* RpcTest.makeClient(CustomerReturnRpcs)).recordCustomerReturn({
    despatchNo: despatch.despatchNo,
    reason: "damaged",
    lines: [{ despatchLineId: despatch.lines[0]!.id, quantity: 10, disposition: "scrap" }],
  });
  return {
    customerCode,
    orderNo,
    despatchNo: despatch.despatchNo,
    invoiceNo: despatch.invoiceNo!,
    returnNo: ret.returnNo,
  };
}).pipe(Effect.orDie);

const TestLive = testLayer(
  Layer.mergeAll(
    ComplaintHandlers,
    DespatchHandlers,
    InvoiceHandlers,
    CustomerReturnHandlers,
    ChangeHistoryHandlers,
  ),
);

layer(TestLive)("complaints", (it) => {
  it.effect("keeps the return, the redo and the credit note on one record", () =>
    Effect.gen(function* () {
      const complaints = yield* RpcTest.makeClient(ComplaintRpcs);
      const returns = yield* RpcTest.makeClient(CustomerReturnRpcs);
      const reasonCode = yield* reason;
      const r = yield* returned;
      const redo = yield* order(r.customerCode);

      // Raised from the return: about its BOL, with the return linked.
      const { complaintNo, ...raised } = yield* complaints.createComplaint({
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

      yield* complaints.linkComplaint({ complaintNo, kind: "order", no: redo.orderNo });
      // The return's credit note shows without linking it, and says when it changes.
      const { creditNoteNo } = yield* returns.creditCustomerReturn({ returnNo: r.returnNo });
      const linked = yield* complaints.getComplaint({ complaintNo });
      expect(linked.links.map((l) => [l.kind, l.no, l.status, l.id === null])).toEqual([
        ["return", r.returnNo, "recorded", false],
        ["order", redo.orderNo, "open", false],
        ["creditNote", creditNoteNo, "pending", true],
      ]);
      // Linked by hand as well, it is still there once; linking it twice changes nothing.
      const credit = { complaintNo, kind: "creditNote", no: creditNoteNo! } as const;
      yield* complaints.linkComplaint(credit);
      expect((yield* complaints.linkComplaint(credit)).links).toHaveLength(3);

      // On the order that shipped it, on the redo, on the return, and on no other order.
      const other = yield* order(r.customerCode);
      const found = (filter: { orderNo?: number; returnNo?: number }) =>
        complaints
          .pageComplaints(filter)
          .pipe(Effect.map(({ rows }) => rows.map((c) => c.complaintNo)));
      expect(yield* found({ orderNo: r.orderNo })).toEqual([complaintNo]);
      expect(yield* found({ orderNo: redo.orderNo })).toEqual([complaintNo]);
      expect(yield* found({ returnNo: r.returnNo })).toEqual([complaintNo]);
      expect(yield* found({ orderNo: other.orderNo })).toEqual([]);

      const orderLink = linked.links.find((l) => l.kind === "order")!;
      const unlinked = yield* complaints.unlinkComplaint({ complaintNo, linkId: orderLink.id! });
      expect(unlinked.links.map((l) => l.kind)).toEqual(["return", "creditNote"]);
    }),
  );

  it.effect("closes with what was done, opens again, and keeps the history", () =>
    Effect.gen(function* () {
      const complaints = yield* RpcTest.makeClient(ComplaintRpcs);
      const history = yield* RpcTest.makeClient(ChangeHistoryRpcs);
      const customerCode = yield* fixtures.customer();
      const { complaintNo } = yield* complaints.createComplaint({
        customerCode,
        reasonCode: yield* reason,
        notes: "ZZ call 780-555-0100",
      });
      const closed = yield* complaints.updateComplaint({
        complaintNo,
        status: "closed",
        outcome: "ZZ remade",
      });
      expect(closed).toMatchObject({ outcome: "ZZ remade", closedByName: "ZZ Test" });
      const open = (status: "open" | "closed") =>
        complaints
          .pageComplaints({ customerCode, status })
          .pipe(Effect.map(({ rows }) => rows.length));
      expect([yield* open("open"), yield* open("closed")]).toEqual([0, 1]);
      const reopened = yield* complaints.updateComplaint({ complaintNo, status: "open" });
      expect(reopened).toMatchObject({ closedAt: null, closedByName: null, outcome: "ZZ remade" });

      const { entries } = yield* history.listRecordHistory({
        kind: "complaint",
        key: String(complaintNo),
      });
      expect(entries.map((e) => e.action)).toEqual(["update", "update", "insert"]);

      // The shop floor reads it without the customer's phone number, and changes nothing.
      const floor = asRoles(["shopfloor"]);
      const seen = yield* complaints.getComplaint({ complaintNo }).pipe(floor);
      expect(seen.notes).toBe("ZZ call [contact hidden]");
      const refused = yield* complaints
        .updateComplaint({ complaintNo, status: "closed" })
        .pipe(floor, Effect.flip);
      expect(refused._tag).toBe("Forbidden");
    }),
  );

  it.effect("refuses records that don't belong to it", () =>
    Effect.gen(function* () {
      const complaints = yield* RpcTest.makeClient(ComplaintRpcs);
      const returns = yield* RpcTest.makeClient(CustomerReturnRpcs);
      const reasonCode = yield* reason;
      const r = yield* returned;
      const stranger = yield* order(yield* fixtures.customer());
      const mine = yield* order(r.customerCode);
      const base = { customerCode: r.customerCode, reasonCode };

      const refusal = (input: Parameters<typeof complaints.createComplaint>[0]) =>
        complaints.createComplaint(input).pipe(
          Effect.flip,
          Effect.map((e) => e.message),
        );
      expect(yield* refusal({ ...base, orderNo: stranger.orderNo })).toContain("not");
      expect(
        yield* refusal({ ...base, orderNo: mine.orderNo, despatchNo: r.despatchNo }),
      ).toContain("did not ship");
      expect(yield* refusal({ ...base, raisedOn: "2999-01-01" as IsoDate })).toContain("future");
      const unknown = yield* complaints
        .createComplaint({ ...base, reasonCode: "ZZNOPE" })
        .pipe(Effect.flip);
      expect(unknown._tag).toBe("UnknownReference");

      const { complaintNo } = yield* complaints.createComplaint({ ...base, orderNo: r.orderNo });
      const linkRefusal = (kind: "return" | "order" | "creditNote", no: number) =>
        complaints.linkComplaint({ complaintNo, kind, no }).pipe(
          Effect.flip,
          Effect.map((e) => e.message),
        );
      expect(yield* linkRefusal("order", stranger.orderNo)).toContain("not");
      expect(yield* linkRefusal("order", r.orderNo)).toContain("the one complained about");
      expect(yield* linkRefusal("creditNote", r.invoiceNo)).toContain("not a credit note");
      yield* returns.cancelCustomerReturn({ returnNo: r.returnNo, reason: "ZZ" });
      expect(yield* linkRefusal("return", r.returnNo)).toContain("is cancelled");
    }),
  );
});
