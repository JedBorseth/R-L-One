import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { InvoiceRpcs, SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { Sequences } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { monthOf, weekStart } from "../src/summaries/SummaryRepo.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * The summaries cover the whole database, and other tests, earlier runs (tests never clean
 * up) and the seed add to it. Each test dates its records in a random year far ahead, so
 * the months it asks about hold only its records; figures that are not bounded by date
 * are checked as "at least".
 */
const day = (value: string) => value as IsoDate;
const usedYears = new Set<number>();
/** A random year no other test in this file has: two that drew the same one saw each other's orders. */
const randomYear = (): string => {
  const year = 2100 + Math.floor(Math.random() * 7800);
  if (usedYears.has(year)) return randomYear();
  usedYears.add(year);
  return String(year);
};

const order = (
  customerCode: string,
  partId: number,
  orderDate: string,
  status: "open" | "complete" | "cancelled",
  lines: ReadonlyArray<{
    readonly quantity: number;
    readonly price: number;
    readonly dueOn: string;
    readonly despatched?: number;
    readonly status?: "open" | "complete" | "cancelled";
  }>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, order_date, status)
      VALUES (${orderNo}, ${customerCode}, ${orderDate}::date, ${status})
    `;
    for (const [i, line] of lines.entries()) {
      yield* sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on, despatched_qty, status)
        VALUES (${orderNo}, ${i + 1}, ${partId}, 'sales_only', ${line.quantity}, ${line.price},
                ${line.dueOn}::date, ${line.despatched ?? 0}, ${line.status ?? "open"})
      `;
    }
    return orderNo;
  }).pipe(Effect.orDie);

layer(testLayer(Layer.mergeAll(InvoiceHandlers, SummaryHandlers)))("summary RPCs", (it) => {
  it("counts months across year ends", () => {
    expect(monthOf("2041-01-31", -1)).toBe("2040-12");
    expect(monthOf("2041-01-31", -13)).toBe("2039-12");
    expect(monthOf("2041-12-01", 1)).toBe("2042-01");
    expect(monthOf("2041-06-15")).toBe("2041-06");
  });

  it.effect("sums order intake by month and the open book's late and due orders", () =>
    Effect.gen(function* () {
      const y = randomYear();
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);

      // January: one open order worth 200, 40 of 100 shipped, due before "today".
      const late = yield* order(customerCode, partId, `${y}-01-15`, "open", [
        { quantity: 100, price: 2, dueOn: `${y}-03-01`, despatched: 40 },
        { quantity: 10, price: 5, dueOn: `${y}-03-02`, status: "cancelled" },
      ]);
      // March: a cancelled order (left out) and an open one due this week.
      yield* order(customerCode, partId, `${y}-03-05`, "cancelled", [
        { quantity: 10, price: 3, dueOn: `${y}-03-20`, status: "cancelled" },
      ]);
      yield* order(customerCode, partId, `${y}-03-08`, "open", [
        { quantity: 50, price: 1.5, dueOn: `${y}-03-12` },
      ]);
      // February up to the 10th is what March is compared with: not the 11th, nor a cancelled one.
      const february = [
        ["01", "open"],
        ["10", "open"],
        ["11", "open"],
        ["09", "cancelled"],
      ] as const;
      for (const [on, status] of february) {
        yield* order(customerCode, partId, `${y}-02-${on}`, status, []);
      }
      // After "today": not in March's figures.
      yield* order(customerCode, partId, `${y}-03-20`, "open", [
        { quantity: 1, price: 1, dueOn: `${y}-04-01` },
      ]);

      const summary = yield* client.orderBookSummary({ asOf: day(`${y}-03-10`), months: 3 });
      expect(summary.months).toEqual([
        { month: `${y}-01`, orders: 1, intakeValue: 200 },
        { month: `${y}-02`, orders: 3, intakeValue: 0 },
        { month: `${y}-03`, orders: 1, intakeValue: 75 },
      ]);
      expect(summary.lastMonthToDate).toBe(2);
      expect(summary.open.count).toBeGreaterThanOrEqual(3);
      expect(summary.open.outstandingValue).toBeGreaterThanOrEqual(120 + 75 + 1);
      expect(summary.open.customers).toBeGreaterThanOrEqual(1);

      // Without prices.view the counts stay and every value is zero.
      const blind = yield* client
        .orderBookSummary({ asOf: day(`${y}-03-10`), months: 3 })
        .pipe(asRoles(["readonly"]));
      expect(blind.months.map((m) => [m.orders, m.intakeValue])).toEqual([
        [1, 0],
        [3, 0],
        [1, 0],
      ]);
      // Other tests open and close orders meanwhile, so only this test's own count.
      expect(blind.open.count).toBeGreaterThanOrEqual(3);
      expect(blind.open.outstandingValue).toBe(0);
      expect(blind.overdueLines.value).toBe(0);
      expect(blind.late.oldest.every((o) => o.outstandingValue === 0)).toBe(true);
      expect(summary.late.count).toBeGreaterThanOrEqual(1);
      expect(summary.late.oldest.length).toBeLessThanOrEqual(5);
      expect(summary.dueThisWeek).toBeGreaterThanOrEqual(1);
      expect(summary.overdueLines.count).toBeGreaterThanOrEqual(1);
      expect(summary.overdueLines.value).toBeGreaterThanOrEqual(120);

      // The late order is listed when nothing else open is due earlier.
      const sql = yield* SqlClient.SqlClient;
      const [earlier] = yield* sql<{ n: number }>`
        SELECT count(*)::int AS n FROM sales_order_lines
        WHERE status = 'open' AND due_on < ${`${y}-03-01`}::date
      `;
      if (earlier!.n === 0) {
        expect(summary.late.oldest[0]).toEqual({
          orderNo: late,
          customerCode,
          customerPo: "",
          customerName: expect.any(String),
          nextDueOn: `${y}-03-01`,
          outstandingValue: 120,
        });
      }
    }),
  );

  it("starts weeks on Monday", () => {
    expect(weekStart(day("2026-12-14"))).toBe("2026-12-14"); // a Monday
    expect(weekStart(day("2026-12-20"))).toBe("2026-12-14"); // Sunday
    expect(weekStart(day("2027-01-01"))).toBe("2026-12-28"); // Friday, across the year end
  });

  it.effect("counts the dashboard's late work and the orders taken by period", () =>
    Effect.gen(function* () {
      const y = randomYear();
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      // "Today" is the 18th of March, or the 19th when the 18th is a Monday, so the week
      // starts after the 2nd and before today.
      const asOf =
        weekStart(day(`${y}-03-18`)) === `${y}-03-18` ? day(`${y}-03-19`) : day(`${y}-03-18`);
      const monday = weekStart(asOf);

      // Today: 20, one line late. Cancelled orders never count.
      const today = yield* order(customerCode, partId, asOf, "open", [
        { quantity: 10, price: 2, dueOn: `${y}-03-10` },
      ]);
      yield* order(customerCode, partId, asOf, "cancelled", [
        { quantity: 10, price: 9, dueOn: `${y}-04-10`, status: "cancelled" },
      ]);
      yield* order(customerCode, partId, monday, "complete", [
        { quantity: 5, price: 4, dueOn: `${y}-03-30`, despatched: 5, status: "complete" },
      ]);
      yield* order(customerCode, partId, `${y}-03-02`, "open", [
        { quantity: 1, price: 50, dueOn: `${y}-04-30` },
      ]);
      // Outside this month, and after today.
      yield* order(customerCode, partId, `${y}-02-27`, "open", [
        { quantity: 1, price: 7, dueOn: `${y}-04-30` },
      ]);
      yield* order(customerCode, partId, `${y}-03-28`, "open", [
        { quantity: 1, price: 7, dueOn: `${y}-04-30` },
      ]);

      // A job past its due date and one due the day after tomorrow, neither planned.
      const sequences = yield* Sequences;
      for (const dueOn of [`${y}-03-01`, String(addDays(asOf, 2))]) {
        const woNo = yield* sequences.next("job");
        yield* sql`
          INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
          VALUES (${woNo}, ${partId}, 100, ${dueOn}::date)
        `;
      }

      const summary = yield* client.dashboardSummary({ asOf });
      expect(summary.ordersTaken).toEqual({
        today: { from: asOf, count: 1, value: 20 },
        week: { from: monday, count: 2, value: 40 },
        month: { from: `${y}-03-01`, count: 3, value: 90 },
      });
      // Everything open in the database due before a far-off "today" is late.
      expect(summary.lateLines.count).toBeGreaterThanOrEqual(1);
      expect(summary.lateLines.value).toBeGreaterThanOrEqual(20);
      expect(summary.lateLines.oldest.length).toBeLessThanOrEqual(5);
      expect(summary.lateJobs.count).toBeGreaterThanOrEqual(1);
      expect(summary.lateJobs.oldest.length).toBeLessThanOrEqual(5);
      expect(summary.openBook.orders).toBeGreaterThanOrEqual(4);
      expect(summary.openBook.value).toBeGreaterThanOrEqual(20 + 50 + 7 + 7);
      expect(summary.jobs.open).toBeGreaterThanOrEqual(2);
      expect(summary.jobs.load.map((d) => d.day)).toEqual(
        Array.from({ length: 14 }, (_, i) => addDays(asOf, i)),
      );
      expect(summary.jobs.load[2]!.jobs).toBeGreaterThanOrEqual(1);

      // Without prices.view the counts stay and every value is zero.
      const blind = yield* client.dashboardSummary({ asOf }).pipe(asRoles(["readonly"]));
      expect(blind.ordersTaken.month).toEqual({ from: `${y}-03-01`, count: 3, value: 0 });
      expect(blind.lateLines.value).toBe(0);
      expect(blind.lateLines.oldest.every((l) => l.outstandingValue === 0)).toBe(true);
      expect(blind.openBook.value).toBe(0);
      expect(blind.lateJobs.count).toBeGreaterThanOrEqual(1);

      // With nothing else open and late in the database, our line is the oldest.
      const [earlier] = yield* sql<{ n: number }>`
        SELECT count(*)::int AS n FROM sales_order_lines
        WHERE status = 'open' AND due_on < ${`${y}-03-10`}::date AND quantity > despatched_qty
      `;
      if (earlier!.n === 0) {
        expect(summary.lateLines.oldest[0]).toMatchObject({
          orderNo: today,
          lineNo: 1,
          dueOn: `${y}-03-10`,
          outstandingQty: 10,
          outstandingValue: 20,
        });
      }
    }).pipe(Effect.orDie),
  );

  it.effect("judges a line with call-offs late by its next unshipped one", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const customerCode = yield* fixtures.customer(zz("C"));
      const { specVersionId } = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
      // Dates before any other open line's, so the late ones come first in the lists.
      const asOf = day(`1${String(Math.floor(Math.random() * 800) + 100)}-06-15`);
      const at = (offset: number) => String(addDays(asOf, offset));
      const blanket = (dueOn: string, despatched: number, callOffs: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const orderNo = yield* order(customerCode, partId, at(-60), "open", [
            { quantity: 3000, price: 2, dueOn, despatched },
          ]);
          const [line] = yield* sql<{ id: number }>`
            SELECT id FROM sales_order_lines WHERE order_no = ${orderNo}
          `;
          for (const [i, due] of callOffs.entries()) {
            yield* sql`
              INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
              VALUES (${line!.id}, ${i + 1}, ${due}::date, 1000)
            `;
          }
          return { orderNo, lineId: line!.id };
        });
      const before = yield* client.dashboardSummary({ asOf });
      const bookBefore = yield* client.orderBookSummary({ asOf, months: 1 });

      // Its own due date has passed, but every call-off is still to come: not late.
      const onTime = yield* blanket(at(-30), 0, [at(10), at(40), at(70)]);
      // Its own due date is far off, but the first call-off is missed: 1,000 of it is late.
      const missed = yield* blanket(at(300), 0, [at(-5), at(40), at(70)]);
      const woNo = yield* (yield* Sequences).next("job");
      yield* sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on, sales_order_line_id)
        VALUES (${woNo}, ${partId}, 3000, ${at(300)}::date, ${missed.lineId})
      `;

      const after = yield* client.dashboardSummary({ asOf });
      expect(after.lateLines.count - before.lateLines.count).toBe(1);
      expect(after.lateLines.value - before.lateLines.value).toBe(2000);
      expect(after.lateLines.oldest.filter((l) => l.customerCode === customerCode)).toMatchObject([
        { orderNo: missed.orderNo, dueOn: at(-5), outstandingQty: 1000, outstandingValue: 2000 },
      ]);
      // Its job makes the lot up front, so it is needed by that call-off too.
      expect(after.lateJobs.oldest.filter((j) => j.woNo === woNo)).toMatchObject([
        { dueOn: at(-5) },
      ]);

      const book = yield* client.orderBookSummary({ asOf, months: 1 });
      expect(book.late.count - bookBefore.late.count).toBe(1);
      expect(
        book.late.oldest
          .filter((o) => o.customerCode === customerCode)
          .map((o) => [o.orderNo, o.nextDueOn]),
      ).toEqual([[missed.orderNo, at(-5)]]);
      expect(book.overdueLines.count - bookBefore.overdueLines.count).toBe(1);
      expect(book.overdueLines.value - bookBefore.overdueLines.value).toBe(2000);

      // Closed, so later runs don't find them late.
      for (const { orderNo } of [onTime, missed]) {
        yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE order_no = ${orderNo}`;
        yield* sql`UPDATE sales_orders SET status = 'complete' WHERE order_no = ${orderNo}`;
      }
      yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${woNo}`;
    }).pipe(Effect.orDie),
  );

  it.effect("sums invoiced and credited goods by month, the queues and the top customers", () =>
    Effect.gen(function* () {
      const y = randomYear();
      const sql = yield* SqlClient.SqlClient;
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 10 });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
      const manual = (invoiceDate: string, quantity: number, price: number) =>
        invoices.createManualInvoice({
          customerCode,
          invoiceDate: day(invoiceDate),
          lines: [{ description: "ZZ boxes", quantity, price }],
        });

      const early = yield* manual(`${y}-02-03`, 10, 100); // 1000, within last month to date
      yield* manual(`${y}-02-20`, 5, 100); // 500, never issued: only in the queue
      const later = yield* manual(`${y}-02-25`, 4, 100); // 400, after the same day last month
      const march = yield* manual(`${y}-03-02`, 3, 100); // 300
      const voided = yield* manual(`${y}-03-03`, 1, 999);
      yield* invoices.voidInvoice({ invoiceNo: voided.invoiceNo, reason: "ZZ test" });
      // Older and posted: outside the register.
      const old = yield* manual(`${Number(y) - 1}-06-01`, 1, 50);
      yield* invoices.issueInvoices({
        invoiceNos: [early.invoiceNo, later.invoiceNo, march.invoiceNo, old.invoiceNo],
      });
      yield* invoices.markInvoicesPosted({ invoiceNos: [old.invoiceNo], postingRef: "ZZ" });
      const credit = yield* invoices.createCreditNote({
        invoiceNo: early.invoiceNo,
        narrative: "ZZ damaged",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: early.lines[0]!.id, quantity: 2 }],
      });
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
      yield* sql`UPDATE invoices SET invoice_date = ${`${y}-03-04`}::date WHERE invoice_no = ${credit.invoiceNo}`;

      const summary = yield* client.invoiceSummary({
        asOf: day(`${y}-03-10`),
        months: 3,
        topCustomers: 5,
      });
      expect(summary.months).toEqual([
        { month: `${y}-01`, invoiced: 0, credited: 0 },
        { month: `${y}-02`, invoiced: 1400, credited: 0 },
        { month: `${y}-03`, invoiced: 300, credited: 200 },
      ]);
      expect(summary.lastMonthToDate).toBe(1000);
      expect(summary.thisMonthByType).toEqual([
        { type: "credit_note", count: 1, goods: 200, tax: 20 },
        { type: "manual_invoice", count: 1, goods: 300, tax: 30 },
      ]);
      expect(summary.topCustomers).toEqual([
        { customerCode, customerName: expect.any(String), netGoods: 1500 },
      ]);
      // The 500 invoice is pending; the other three and the credit note are issued.
      expect(summary.toIssue.count).toBeGreaterThanOrEqual(1);
      expect(summary.awaitingPosting.count).toBeGreaterThanOrEqual(4);

      const register = yield* client.invoiceRegister({ from: day(`${y}-01-01`) });
      const mine = register.filter((r) => r.customerCode === customerCode);
      expect(mine.map((r) => [r.invoiceDate, r.status])).toEqual([
        [`${y}-03-04`, "issued"],
        [`${y}-03-03`, "void"],
        [`${y}-03-02`, "issued"],
        [`${y}-02-25`, "issued"],
        [`${y}-02-20`, "pending"],
        [`${y}-02-03`, "issued"],
      ]);

      // Without prices.view the counts stay; money is zero or blank, top customers empty.
      const blind = yield* client
        .invoiceSummary({ asOf: day(`${y}-03-10`), months: 3, topCustomers: 5 })
        .pipe(asRoles(["readonly"]));
      expect(blind.months.every((m) => m.invoiced === 0 && m.credited === 0)).toBe(true);
      expect(blind.thisMonthByType.map((t) => [t.count, t.goods, t.tax])).toEqual([
        [1, 0, 0],
        [1, 0, 0],
      ]);
      expect(blind.topCustomers).toEqual([]);
      // Other tests issue and add documents meanwhile, so only this test's own count.
      expect(blind.toIssue.count).toBeGreaterThanOrEqual(1);
      expect(blind.toIssue.total).toBe(0);
      const blindRegister = yield* client
        .invoiceRegister({ from: day(`${y}-01-01`) })
        .pipe(asRoles(["readonly"]));
      expect(
        blindRegister
          .filter((r) => r.customerCode === customerCode)
          .every((r) => r.goodsTotal === null && r.total === null),
      ).toBe(true);
    }),
  );
});
