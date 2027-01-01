import { expect, layer } from "@effect/vitest";
import {
  type CallOff,
  CallOffRpcs,
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  SalesOrderRpcs,
  SummaryRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { CallOffHandlers } from "../src/sales/call-off-handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { deliveredAsShipped, fixtures, rolledBack, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

/** A blanket order line of 3000 from an approved spec, with its works order. */
const blanketLine = Effect.gen(function* () {
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
  const { order, line } = yield* orders.createOrderFromSpec({
    specNo,
    quantity: 3000,
    price: 1.25,
    priceReason: "ZZ agreed",
    dueOn: day("2033-04-01"),
  });
  return { customerCode, order, line };
});

/** Finished stock on the line's job pallets. */
const jobStock = (partId: number, quantity: number, worksOrderNo: number | null) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.5,
      reference: "test stock",
      worksOrderNo,
    });
  });

layer(
  testLayer(
    Layer.mergeAll(
      SalesOrderHandlers,
      CallOffHandlers,
      DespatchHandlers,
      InvoiceHandlers,
      SummaryHandlers,
    ),
  ),
)("call-off schedules", (it) => {
  it.effect("refuses a schedule made from one that has changed since", () =>
    Effect.gen(function* () {
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const { order, line } = yield* blanketLine;
      // Two people open the empty schedule; the first saves.
      yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [{ dueOn: day("2033-04-01"), quantity: 600, reference: "REL-ZZ1" }],
        seen: [],
      });
      const second = yield* callOffs
        .setCallOffs({
          lineId: line.id,
          callOffs: [{ dueOn: day("2033-05-01"), quantity: 300 }],
          seen: [],
        })
        .pipe(Effect.flip);
      expect(second).toMatchObject({ _tag: "InvalidState" });
      expect(second).toHaveProperty("message", expect.stringContaining("changed since"));
      const [schedule] = yield* callOffs.listCallOffs({ orderNo: order.orderNo });
      expect(schedule?.callOffs).toHaveLength(1);
      const [kept] = schedule!.callOffs;
      expect(kept).toMatchObject({ quantity: 600, reference: "REL-ZZ1" });

      // Made from the schedule as it is, the change is saved.
      const { id, dueOn, quantity, reference } = kept!;
      const changed = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [{ id, dueOn, quantity: 700, reference }],
        seen: [{ id, dueOn, quantity, reference }],
      });
      expect(changed.scheduledQty).toBe(700);
    }),
  );

  it.effect("schedules instalments, lists each on its date and delivers each on its own", () =>
    Effect.gen(function* () {
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const invoicing = yield* RpcTest.makeClient(InvoiceRpcs);
      const { customerCode, order, line } = yield* blanketLine;

      expect(yield* callOffs.listCallOffs({ orderNo: order.orderNo })).toEqual([]);

      // Entered out of date order: numbered by date.
      const schedule = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-05-01"), quantity: 1000, reference: "REL-ZZ2" },
          { dueOn: day("2033-04-01"), quantity: 1000, reference: "REL-ZZ1" },
        ],
      });
      expect(schedule).toMatchObject({
        salesOrderLineId: line.id,
        quantity: 3000,
        scheduledQty: 2000,
        unscheduledQty: 1000,
        despatchedQty: 0,
        remainingQty: 3000,
      });
      expect(schedule.callOffs.map((c) => [c.seq, c.dueOn, c.reference, c.status])).toEqual([
        [1, "2033-04-01", "REL-ZZ1", "open"],
        [2, "2033-05-01", "REL-ZZ2", "open"],
      ]);
      const [first, second] = schedule.callOffs;

      // The whole quantity is made up front: the works order is still for 3000.
      expect(line.worksOrderNo).not.toBeNull();
      yield* jobStock(line.partId, 3000, line.worksOrderNo);

      // The due list shows one row per instalment, on its date, then the unscheduled 1000.
      const due = yield* despatch.listDespatchableLines({ customerCode });
      expect(
        due.map((d) => [d.callOffSeq, d.dueOn, d.outstanding, d.callOffReference, d.unscheduled]),
      ).toEqual([
        [1, "2033-04-01", 1000, "REL-ZZ1", false],
        [2, "2033-05-01", 1000, "REL-ZZ2", false],
        [null, "2033-05-01", 1000, null, true],
      ]);
      const dueApril = yield* despatch.listDespatchableLines({
        customerCode,
        dueTo: day("2033-04-15"),
      });
      expect(dueApril.map((d) => d.callOffId)).toEqual([first!.id]);

      // The customer calls off the May instalment first.
      const may = yield* despatch.createDespatch({
        customerCode,
        despatchDate: day("2033-04-20"),
        lines: [{ salesOrderLineId: line.id, quantity: 1000, callOffId: second!.id }],
      });
      expect(may.lines[0]!.callOff).toEqual({
        id: second!.id,
        seq: 2,
        dueOn: "2033-05-01",
        reference: "REL-ZZ2",
      });
      expect(may.lines[0]!.completeLine).toBe(false);
      const mayInvoice = yield* invoicing.getInvoice({ invoiceNo: may.invoiceNo! });
      expect(mayInvoice.lines[0]!.description).toContain("(call-off REL-ZZ2)");
      expect(mayInvoice.lines[0]!.quantity).toBe(1000);

      // With no instalment named, a despatch delivers the earliest one still outstanding.
      const april = yield* despatch.createDespatch({
        customerCode,
        despatchDate: day("2033-04-21"),
        lines: [{ salesOrderLineId: line.id, quantity: 400 }],
      });
      expect(april.lines[0]!.callOff?.id).toBe(first!.id);

      const after = (yield* callOffs.listCallOffs({ orderNo: order.orderNo }))[0]!;
      expect(after).toMatchObject({ despatchedQty: 1400, remainingQty: 1600 });
      expect(after.callOffs.map((c) => [c.status, c.despatchedQty, c.outstandingQty])).toEqual([
        ["part_despatched", 400, 600],
        ["despatched", 1000, 0],
      ]);
      const stillDue = yield* despatch.listDespatchableLines({ customerCode });
      expect(stillDue.map((d) => [d.callOffSeq, d.outstanding])).toEqual([
        [1, 600],
        [null, 1000],
      ]);

      // Cancelling a despatch gives its quantity back to the instalment.
      yield* despatch.cancelDespatch({ despatchNo: may.despatchNo, reason: "ZZ test" });
      const restored = (yield* callOffs.listCallOffs({ orderNo: order.orderNo }))[0]!;
      expect(restored.callOffs[1]).toMatchObject({ status: "open", despatchedQty: 0 });
    }),
  );

  it.effect("delivers the quantity no instalment calls off and closes the line", () =>
    Effect.gen(function* () {
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, order, line } = yield* blanketLine;
      yield* jobStock(line.partId, 3000, line.worksOrderNo);
      yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-02-01"), quantity: 1000 },
          { dueOn: day("2033-03-01"), quantity: 1000 },
        ],
      });
      const nextDue = orders
        .getSalesOrder({ orderNo: order.orderNo })
        .pipe(Effect.map((o) => [o.lines[0]!.status, o.lines[0]!.nextDueOn]));
      expect(yield* nextDue).toEqual(["open", "2033-02-01"]);

      const ship = (callOffId?: number | null) =>
        despatch.createDespatch({
          customerCode,
          lines: [
            {
              salesOrderLineId: line.id,
              quantity: 1000,
              ...(callOffId === undefined ? {} : { callOffId }),
            },
          ],
        });
      // Closing the line short would drop the instalments still to deliver.
      const early = yield* despatch
        .createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.id, quantity: 500, completeLine: true }],
        })
        .pipe(Effect.flip);
      expect(String(early)).toContain("has call-offs still to deliver");
      // The unscheduled quantity can go first, and leaves the instalments as they are.
      const rest = yield* ship(null);
      expect(rest.lines[0]).toMatchObject({ callOff: null, completeLine: false });
      const listed = yield* despatch.listDespatchableLines({ customerCode });
      expect(listed.map((d) => [d.callOffSeq, d.outstanding])).toEqual([
        [1, 1000],
        [2, 1000],
      ]);
      // Then the instalments cover all that is left, so a despatch delivers one of them.
      const none = yield* ship(null).pipe(Effect.flip);
      expect(none._tag).toBe("ValidationFailed");
      yield* despatch.cancelDespatch({ despatchNo: rest.despatchNo, reason: "ZZ test" });

      yield* ship();
      expect(yield* nextDue).toEqual(["open", "2033-03-01"]);
      yield* ship();
      // Both instalments shipped: the last 1000 is still listed, on the line's date.
      const last = yield* despatch.listDespatchableLines({ customerCode });
      expect(last.map((d) => [d.callOffId, d.unscheduled, d.dueOn, d.outstanding])).toEqual([
        [null, true, "2033-04-01", 1000],
      ]);
      expect(yield* nextDue).toEqual(["open", "2033-04-01"]);
      const closing = yield* ship(null);
      expect(closing.lines[0]!.completeLine).toBe(true);
      expect((yield* nextDue)[0]).toBe("complete");
    }),
  );

  it.effect("counts the quantity no instalment calls off as due with the last instalment", () =>
    rolledBack(
      Effect.gen(function* () {
        const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
        const despatch = yield* RpcTest.makeClient(DespatchRpcs);
        const summaries = yield* RpcTest.makeClient(SummaryRpcs);
        // The line's own due date is 2033-04-01.
        const { customerCode, line } = yield* blanketLine;
        yield* jobStock(line.partId, 1000, line.worksOrderNo);
        yield* callOffs.setCallOffs({
          lineId: line.id,
          callOffs: [
            { dueOn: day("2034-08-23"), quantity: 1000 },
            { dueOn: day("2034-09-19"), quantity: 1000 },
          ],
        });
        const balance = { salesOrderLineId: line.id, callOffId: null, quantity: 1000 };
        const draft = yield* despatch.createDraftDespatch({ customerCode, lines: [balance] });
        expect(draft.lines[0]!.dueOn).toBe("2034-09-19");
        yield* despatch.cancelDraftDespatch({ draftNo: draft.draftNo, reason: "ZZ test" });
        // Naming no instalment ships the earliest.
        const next = yield* despatch.createDraftDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.id, quantity: 1000 }],
        });
        expect(next.lines[0]!.dueOn).toBe("2034-08-23");
        yield* despatch.cancelDraftDespatch({ draftNo: next.draftNo, reason: "ZZ test" });

        // Long past: on-time shipping counts nothing after today.
        const shippedOn = day("2004-08-15");
        const monthBefore = (yield* summaries.morningNumbers({ asOf: shippedOn })).onTime!.month;
        const made = yield* despatch.createDespatch({
          customerCode,
          despatchDate: shippedOn,
          lines: [balance],
        });
        expect(made.lines[0]!.dueOn).toBe("2034-09-19");
        yield* deliveredAsShipped(customerCode);
        const [history] = yield* despatch.listDespatchHistory({ customerCode });
        expect(history).toMatchObject({ dueOn: "2034-09-19", timing: "early", daysLate: -10992 });
        // The month's figures are the whole company's: this delivery adds one, on time. No
        // other test may ship in this month, as they run at the same time.
        const { onTime } = yield* summaries.morningNumbers({ asOf: shippedOn });
        expect(onTime!.month).toMatchObject({
          delivered: monthBefore.delivered + 1,
          onTime: monthBefore.onTime + 1,
        });
      }),
    ),
  );

  it.effect("changes a schedule after a release shipped slightly over", () =>
    Effect.gen(function* () {
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const { customerCode, order, line } = yield* blanketLine;
      const schedule = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-04-01"), quantity: 1000 },
          { dueOn: day("2033-05-01"), quantity: 1000 },
        ],
      });
      const [first, second] = schedule.callOffs;
      yield* jobStock(line.partId, 1050, line.worksOrderNo);
      yield* despatch.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: line.id, quantity: 1050, callOffId: first!.id }],
      });
      // 1,950 are left: 1,000 on the second release and 950 to call off, not the 1,000 there were.
      expect((yield* callOffs.listCallOffs({ orderNo: order.orderNo }))[0]).toMatchObject({
        remainingQty: 1950,
        unscheduledQty: 950,
      });

      const release = ({ id, dueOn, quantity }: typeof CallOff.Type) => ({ id, dueOn, quantity });
      const moved = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          release(first!),
          { ...release(second!), dueOn: day("2033-06-01"), quantity: 1200 },
          { dueOn: day("2033-07-01"), quantity: 750 },
        ],
      });
      expect(moved.callOffs.map((c) => [c.dueOn, c.quantity, c.despatchedQty])).toEqual([
        ["2033-04-01", 1000, 1050],
        ["2033-06-01", 1200, 0],
        ["2033-07-01", 750, 0],
      ]);
      expect(moved.unscheduledQty).toBe(0);
      // What shipped is fixed: the release can't be made smaller still.
      const lowered = yield* callOffs
        .setCallOffs({
          lineId: line.id,
          callOffs: [{ ...release(first!), quantity: 900 }, release(moved.callOffs[1]!)],
        })
        .pipe(Effect.flip);
      expect(lowered._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("amends a schedule within the line and keeps what was despatched", () =>
    Effect.gen(function* () {
      const callOffs = yield* RpcTest.makeClient(CallOffRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const { customerCode, line } = yield* blanketLine;

      const tooMuch = yield* callOffs
        .setCallOffs({
          lineId: line.id,
          callOffs: [
            { dueOn: day("2033-04-01"), quantity: 2000 },
            { dueOn: day("2033-05-01"), quantity: 1500 },
          ],
        })
        .pipe(Effect.flip);
      expect(tooMuch._tag).toBe("ValidationFailed");

      const schedule = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { dueOn: day("2033-04-01"), quantity: 1500 },
          { dueOn: day("2033-05-01"), quantity: 1500 },
        ],
      });
      const [first, second] = schedule.callOffs;
      yield* jobStock(line.partId, 1000, line.worksOrderNo);
      yield* despatch.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: line.id, quantity: 1000, callOffId: first!.id }],
      });

      // Below what was despatched against it, or removing it, is refused.
      const below = yield* callOffs
        .setCallOffs({
          lineId: line.id,
          callOffs: [
            { id: first!.id, dueOn: day("2033-04-01"), quantity: 900 },
            { id: second!.id, dueOn: day("2033-05-01"), quantity: 1500 },
          ],
        })
        .pipe(Effect.flip);
      expect(below._tag).toBe("ValidationFailed");
      const removed = yield* callOffs
        .setCallOffs({
          lineId: line.id,
          callOffs: [{ id: second!.id, dueOn: day("2033-05-01"), quantity: 1500 }],
        })
        .pipe(Effect.flip);
      expect(removed._tag).toBe("InvalidState");

      // Shorten the first to what went, move the second, add a third.
      const amended = yield* callOffs.setCallOffs({
        lineId: line.id,
        callOffs: [
          { id: first!.id, dueOn: day("2033-04-01"), quantity: 1000 },
          { id: second!.id, dueOn: day("2033-06-01"), quantity: 1000, reference: "ZZ-B" },
          { dueOn: day("2033-05-15"), quantity: 1000, reference: "ZZ-C" },
        ],
      });
      expect(amended.callOffs.map((c) => [c.id === first!.id, c.seq, c.dueOn, c.status])).toEqual([
        [true, 1, "2033-04-01", "despatched"],
        [false, 2, "2033-05-15", "open"],
        [false, 3, "2033-06-01", "open"],
      ]);
      expect(amended).toMatchObject({ scheduledQty: 3000, unscheduledQty: 0, remainingQty: 2000 });

      // The line's quantity cannot drop below its schedule.
      const shrink = yield* orders
        .updateOrderLine({ lineId: line.id, quantity: 2500 })
        .pipe(Effect.flip);
      expect(shrink._tag).toBe("ValidationFailed");

      // A call-off of another line is refused at despatch.
      const other = yield* blanketLine;
      const foreign = yield* despatch
        .createDespatch({
          customerCode,
          lines: [{ salesOrderLineId: line.id, quantity: 10, callOffId: other.line.id + 1e6 }],
        })
        .pipe(Effect.flip);
      expect(foreign._tag).toBe("ValidationFailed");

      // An empty schedule is refused once instalments carry despatches.
      const clear = yield* callOffs
        .setCallOffs({ lineId: line.id, callOffs: [] })
        .pipe(Effect.flip);
      expect(clear._tag).toBe("InvalidState");

      const missing = yield* callOffs
        .setCallOffs({ lineId: 2_000_000_000, callOffs: [] })
        .pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );
});
