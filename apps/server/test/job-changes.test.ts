import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs, type Role, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { as, fixtures, testLayer, zz } from "./support.ts";

/**
 * What the office changes on an order reaching the floor (docs/notifications.md, "Jobs the
 * office changes"): printed job sheets void, Production told, jobs closed and jobs raised.
 */

const day = (s: string) => s as IsoDate;

/** Made-up staff who can be told things. */
const staff = (role: Role) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const id = `zz-${zz("U").toLowerCase()}`;
    const user = { id, email: `${id}@rlpackaging.ca`, name: "ZZ Planner" };
    yield* sql`
      INSERT INTO auth_user (id, name, email, email_verified)
      VALUES (${id}, ${user.name}, ${user.email}, true)
    `;
    yield* sql`INSERT INTO staff_roles (user_id, role) VALUES (${id}, ${role})`;
    return staffUserWithRoles(user, [role]);
  }).pipe(Effect.orDie);

/** An order for 1,000 (2.00 from 500, 1.50 from 1,000) with a job whose sheet is printed. */
const printed = Effect.gen(function* () {
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const planner = yield* staff("production");
  const customerCode = yield* fixtures.customer();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [yield* fixtures.machine()] });
  const { line, order } = yield* client.createOrderFromSpec({
    specNo,
    quantity: 1000,
    dueOn: day("2033-05-02"),
  });
  const woNo = line.worksOrderNo!;
  yield* client.markJobSheetPrinted({ woNo });
  const job = client.getWorksOrder({ woNo });
  /** What the planner has been told of the job, newest first. */
  const told = client.listNotifications({}).pipe(
    as(planner),
    Effect.map((page) =>
      page.notifications
        .filter((n) => n.kind === "change" && n.recordKey === String(woNo))
        .map((n) => n.excerpt),
    ),
  );
  const ship = (quantity: number) =>
    Effect.gen(function* () {
      yield* client.bookToStock({ woNo, quantity });
      return yield* client.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: line.id, quantity }],
      });
    });
  return { client, planner, customerCode, line, order, woNo, job, told, ship };
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("jobs the office changes", (it) => {
  it.effect("voids the printed sheet when a line's quantity or date moves its job", () =>
    Effect.gen(function* () {
      const { client, line, woNo, job, told } = yield* printed;
      const preview = yield* client.previewOrderLineAmendment({ lineId: line.id, quantity: 700 });
      expect(preview.jobNotes).toContainEqual(expect.stringContaining("reprint it"));

      yield* client.amendOrderLine({ lineId: line.id, quantity: 700 });
      const cut = yield* job;
      expect(cut).toMatchObject({ quantity: 700, jobSheetPrintedAt: null });
      expect(cut.jobSheetVoidNote).toContain("is void: quantity changed from 1,000");
      expect((yield* told)[0]).toBe(
        "Quantity 1,000 → 700. Reprint its job sheet: the printed copy is out of date.",
      );

      // With no copy out there, nothing is void, and the old note still names the copy that was.
      yield* client.amendOrderLine({ lineId: line.id, dueOn: day("2033-05-09") });
      expect((yield* job).jobSheetVoidNote).toBe(cut.jobSheetVoidNote);
      expect((yield* told)[0]).toMatch(/^Due .* → .*\.$/);

      yield* client.markJobSheetPrinted({ woNo });
      yield* client.amendOrderLine({ lineId: line.id, dueOn: day("2033-05-16") });
      expect((yield* job).jobSheetVoidNote).toContain("due date changed from");

      // The order moved and the job was left: its sheet is right, and Production hears why.
      yield* client.markJobSheetPrinted({ woNo });
      yield* client.amendOrderLine({ lineId: line.id, quantity: 800, adjustJobQuantity: false });
      expect((yield* job).jobSheetPrintedAt).not.toBeNull();
      expect((yield* told)[0]).toBe("The order is now for 800, was 700; the job still makes 700.");
    }),
  );

  it.effect("warns of steps planned after a date brought forward, and tells Production", () =>
    Effect.gen(function* () {
      const { client, line, woNo, told } = yield* printed;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE job_operations SET planned_on = '2033-04-28' WHERE wo_no = ${woNo}`;
      const sooner = (dueOn: string) => ({ lineId: line.id, dueOn: day(dueOn) });

      const fits = yield* client.previewOrderLineAmendment(sooner("2033-04-28"));
      expect(fits.jobPlannedLate).toBeNull();
      const late = yield* client.previewOrderLineAmendment(sooner("2033-04-20"));
      expect(late.jobPlannedLate).toMatch(
        /^A step is planned after 04\/20\/33: .* on 04\/28\/33\./,
      );

      yield* client.amendOrderLine(sooner("2033-04-20"));
      expect((yield* told)[0]).toContain("A step is planned after 04/20/33");
    }),
  );

  it.effect("voids it when an instruction printed on it changes, and only then", () =>
    Effect.gen(function* () {
      const { client, line, woNo, job, told } = yield* printed;
      yield* client.updateOrderLine({ lineId: line.id, exactQty: false, deliveryRef: "ZZ-1" });
      expect((yield* job).jobSheetPrintedAt).not.toBeNull();
      expect(yield* told).toEqual([]);

      yield* client.updateOrderLine({ lineId: line.id, exactQty: true, vOnFlats: true });
      expect((yield* job).jobSheetVoidNote).toContain("Exact quantity added, V on flats added");
      expect(yield* told).toHaveLength(1);
      expect(yield* client.getJobSheet({ woNo })).toMatchObject({
        exactQty: true,
        disposablePallets: false,
        vOnFlats: true,
      });
    }),
  );

  it.effect("closes the job of a line cut to what has shipped, only when asked", () =>
    Effect.gen(function* () {
      const left = yield* printed;
      yield* left.ship(400);
      yield* left.client.amendOrderLine({
        lineId: left.line.id,
        quantity: 400,
        adjustJobQuantity: false,
      });
      expect((yield* left.job).status).toBe("in_progress");

      const { client, line, job, told, ship } = yield* printed;
      yield* ship(400);
      yield* client.bookToStock({ woNo: line.worksOrderNo!, quantity: 50 });
      // Fifty it made did not ship: somebody says where they go.
      const cut = { lineId: line.id, quantity: 400, closeJob: true };
      expect((yield* Effect.flip(client.amendOrderLine(cut)))._tag).toBe("ValidationFailed");
      expect((yield* job).status).toBe("in_progress");
      const closed = yield* client.amendOrderLine({ ...cut, madeStock: "stock" });
      expect(closed.status).toBe("complete");
      expect(yield* job).toMatchObject({ status: "complete", quantity: 1000 });
      expect((yield* told)[0]).toContain("Take its job sheet off the floor.");
    }),
  );

  it.effect("cancels that job when nothing was done on it", () =>
    Effect.gen(function* () {
      const { client, line, job } = yield* printed;
      const sql = yield* SqlClient.SqlClient;
      // Shipped from stock, the job untouched.
      yield* sql`UPDATE sales_order_lines SET despatched_qty = 600 WHERE id = ${line.id}`;
      // More than shipped leaves the line, and so its job, open.
      yield* client.amendOrderLine({ lineId: line.id, quantity: 700, closeJob: true });
      expect((yield* job).status).toBe("open");
      yield* client.amendOrderLine({ lineId: line.id, quantity: 600, closeJob: true });
      expect((yield* job).status).toBe("cancelled");
    }),
  );

  it.effect("raises a job to make scrapped goods again, once, and tells Production", () =>
    Effect.gen(function* () {
      const { client, planner, line, order, woNo, ship } = yield* printed;
      const bol = yield* ship(1000);
      const back = {
        despatchNo: bol.despatchNo,
        reason: "quality",
        reopenLines: true,
        lines: [{ despatchLineId: bol.lines[0]!.id, quantity: 150, disposition: "scrap" }],
      } as const;
      const ret = yield* client.recordCustomerReturn(back);
      expect(ret.lines[0]).toMatchObject({ toReplace: 150, replacementWoNo: null });

      const dueOn = day("2033-06-01");
      const made = yield* client.makeReturnReplacements({ returnNo: ret.returnNo, dueOn });
      const remake = made.lines[0]!.replacementWoNo!;
      expect(made.lines[0]!.toReplace).toBe(0);
      const job = yield* client.getWorksOrder({ woNo: remake });
      expect(job).toMatchObject({ quantity: 150, dueOn, splitFrom: woNo, orderNo: order.orderNo });
      expect(job.jobNotes).toContain(`return ${ret.returnNo}`);
      const { notifications } = yield* client.listNotifications({}).pipe(as(planner));
      expect(notifications.find((n) => n.recordKey === String(remake))).toMatchObject({
        kind: "newJob",
        excerpt: expect.stringContaining("Replacing returned goods: 150 of"),
      });

      const twice = yield* client
        .makeReturnReplacements({ returnNo: ret.returnNo, dueOn })
        .pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");
      // The return stands while a job makes its goods, and the job's cancelling offers it again.
      const cancel = client.cancelCustomerReturn({ returnNo: ret.returnNo, reason: "ZZ wrong" });
      expect(yield* Effect.flip(cancel)).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining(`Job ${remake}`),
      });
      yield* client.cancelWorksOrder({ woNo: remake });
      expect(
        (yield* client.getCustomerReturn({ returnNo: ret.returnNo })).lines[0]!.toReplace,
      ).toBe(150);
      // Cut the line and there is nothing left to make.
      yield* client.amendOrderLine({ lineId: line.id, quantity: 850, adjustJobQuantity: false });
      expect(
        (yield* client.getCustomerReturn({ returnNo: ret.returnNo })).lines[0]!.toReplace,
      ).toBe(0);
    }),
  );

  it.effect("ships what the new job makes on the order line it came back from", () =>
    Effect.gen(function* () {
      const { client, customerCode, line, order, ship } = yield* printed;
      const bol = yield* ship(1000);
      const ret = yield* client.recordCustomerReturn({
        despatchNo: bol.despatchNo,
        reason: "damaged",
        reopenLines: true,
        lines: [{ despatchLineId: bol.lines[0]!.id, quantity: 200, disposition: "scrap" }],
      });
      const made = yield* client.makeReturnReplacements({
        returnNo: ret.returnNo,
        dueOn: day("2033-06-01"),
      });
      yield* client.bookToStock({ woNo: made.lines[0]!.replacementWoNo!, quantity: 200 });
      yield* client.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: line.id, quantity: 200 }],
      });
      expect((yield* client.getSalesOrder({ orderNo: order.orderNo })).status).toBe("complete");
    }),
  );
});

layer(testLayer(RpcHandlers), { timeout: 30_000 })("an order's date and acknowledgement", (it) => {
  it.effect("corrects the date until goods ship, re-pricing only when asked", () =>
    Effect.gen(function* () {
      const { client, customerCode, line, order, ship } = yield* printed;
      const { orderNo } = order;
      const draft = yield* client.savePriceIncrease({
        kind: "customer",
        name: "ZZ increase 10%",
        effectiveDate: day("2033-01-01"),
        defaultPct: 10,
        customers: [{ customerCode, pct: 10, reason: "" }],
      });
      yield* client.applyPriceIncrease({ id: draft.id });
      yield* client.markOrderAcknowledgementSent({ orderNo });

      const later = yield* client.updateSalesOrder({ orderNo, orderDate: day("2033-01-10") });
      expect(later.orderDate).toBe("2033-01-10");
      expect(later.ackChangedSinceSent).toBe(true);
      expect(later.lines[0]!.price).toBe(1.5);

      const repriced = yield* client.updateSalesOrder({
        orderNo,
        orderDate: day("2033-01-11"),
        repriceLines: true,
      });
      expect(repriced.lines[0]!.price).toBe(1.65);
      expect(repriced.amendments[0]).toMatchObject({
        oldPrice: 1.5,
        newPrice: 1.65,
        note: expect.stringContaining("Order date changed from"),
      });

      // A price agreed for the order stays.
      yield* client.amendOrderLine({
        lineId: line.id,
        priceOption: "set",
        price: 1.42,
        note: "ZZ agreed",
      });
      const agreed = yield* client.updateSalesOrder({
        orderNo,
        orderDate: day("2032-12-20"),
        repriceLines: true,
      });
      expect(agreed.lines[0]!.price).toBe(1.42);

      yield* ship(100);
      const late = client.updateSalesOrder({ orderNo, orderDate: day("2032-12-21") });
      expect((yield* Effect.flip(late))._tag).toBe("InvalidState");
      // The rest of the order can still change, the same date sent with it.
      yield* client.updateSalesOrder({
        orderNo,
        orderDate: day("2032-12-20"),
        specialInstructions: "ZZ dock 3",
      });
    }),
  );

  it.effect("lists a cancelled order's lines, owing nothing, and only live lines before that", () =>
    Effect.gen(function* () {
      const { client, order, line } = yield* printed;
      const { orderNo } = order;
      yield* client.addOrderLine({
        orderNo,
        partId: line.partId,
        quantity: 500,
        dueOn: day("2033-05-03"),
      });
      yield* client.updateOrderLine({ lineId: line.id, exactQty: true });
      const lineNos = client
        .getOrderAcknowledgement({ orderNo })
        .pipe(Effect.map((ack) => ack.lines.map((l) => [l.lineNo, l.exactQty])));
      expect(yield* lineNos).toEqual([
        [1, true],
        [2, false],
      ]);
      yield* client.cancelOrderLine({ lineId: line.id });
      expect(yield* lineNos).toEqual([[2, false]]);
      yield* client.cancelSalesOrder({ orderNo });
      expect(yield* lineNos).toEqual([
        [1, true],
        [2, false],
      ]);
      expect(yield* client.getOrderAcknowledgement({ orderNo })).toMatchObject({
        status: "cancelled",
        total: 0,
        shipBy: null,
      });
    }),
  );
});
