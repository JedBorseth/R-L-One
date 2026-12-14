import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { InvoiceRpcs, SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { monthOf } from "../src/summaries/SummaryRepo.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * The summaries cover the whole database, and other tests, earlier runs (tests never clean
 * up) and the seed add to it. Each test dates its records in a random year far ahead, so
 * the months it asks about hold only its records; figures that are not bounded by date
 * are checked as "at least".
 */
const day = (value: string) => value as IsoDate;
const randomYear = () => String(2100 + Math.floor(Math.random() * 7800));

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
      // March: a cancelled order (counted, worth nothing) and an open one due this week.
      yield* order(customerCode, partId, `${y}-03-05`, "cancelled", [
        { quantity: 10, price: 3, dueOn: `${y}-03-20`, status: "cancelled" },
      ]);
      yield* order(customerCode, partId, `${y}-03-08`, "open", [
        { quantity: 50, price: 1.5, dueOn: `${y}-03-12` },
      ]);
      // After "today": not in March's figures.
      yield* order(customerCode, partId, `${y}-03-20`, "open", [
        { quantity: 1, price: 1, dueOn: `${y}-04-01` },
      ]);

      const summary = yield* client.orderBookSummary({ asOf: day(`${y}-03-10`), months: 3 });
      expect(summary.months).toEqual([
        { month: `${y}-01`, orders: 1, intakeValue: 200 },
        { month: `${y}-02`, orders: 0, intakeValue: 0 },
        { month: `${y}-03`, orders: 2, intakeValue: 75 },
      ]);
      expect(summary.open.count).toBeGreaterThanOrEqual(3);
      expect(summary.open.outstandingValue).toBeGreaterThanOrEqual(120 + 75 + 1);
      expect(summary.open.customers).toBeGreaterThanOrEqual(1);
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
          customerName: expect.any(String),
          nextDueOn: `${y}-03-01`,
          outstandingValue: 120,
        });
      }
    }),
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
      yield* manual(`${y}-02-20`, 5, 100); // 500, after the same day last month
      const march = yield* manual(`${y}-03-02`, 3, 100); // 300
      const voided = yield* manual(`${y}-03-03`, 1, 999);
      yield* invoices.voidInvoice({ invoiceNo: voided.invoiceNo, reason: "ZZ test" });
      // Older and posted: outside the register.
      const old = yield* manual(`${Number(y) - 1}-06-01`, 1, 50);
      yield* invoices.issueInvoices({ invoiceNos: [early.invoiceNo, old.invoiceNo] });
      yield* invoices.markInvoicesPosted({ invoiceNos: [old.invoiceNo], postingRef: "ZZ" });
      const credit = yield* invoices.createCreditNote({
        invoiceNo: early.invoiceNo,
        narrative: "ZZ damaged",
        lines: [{ invoiceLineId: early.lines[0]!.id, quantity: 2 }],
      });
      yield* sql`UPDATE invoices SET invoice_date = ${`${y}-03-04`}::date WHERE invoice_no = ${credit.invoiceNo}`;

      const summary = yield* client.invoiceSummary({
        asOf: day(`${y}-03-10`),
        months: 3,
        topCustomers: 5,
      });
      expect(summary.months).toEqual([
        { month: `${y}-01`, invoiced: 0, credited: 0 },
        { month: `${y}-02`, invoiced: 1500, credited: 0 },
        { month: `${y}-03`, invoiced: 300, credited: 200 },
      ]);
      expect(summary.lastMonthToDate).toBe(1000);
      expect(summary.thisMonthByType).toEqual([
        { type: "credit_note", count: 1, goods: 200, tax: 20 },
        { type: "manual_invoice", count: 1, goods: 300, tax: 30 },
      ]);
      expect(summary.topCustomers).toEqual([
        { customerCode, customerName: expect.any(String), netGoods: 1600 },
      ]);
      // The 500 and 300 invoices are pending, the 1000 one issued and credited (pending).
      expect(summary.toIssue.count).toBeGreaterThanOrEqual(3);
      expect(summary.awaitingPosting.count).toBeGreaterThanOrEqual(1);

      const register = yield* client.invoiceRegister({ from: day(`${y}-01-01`) });
      const mine = register.filter((r) => r.customerCode === customerCode);
      expect(mine.map((r) => [r.invoiceDate, r.status])).toEqual([
        [`${y}-03-04`, "pending"],
        [`${y}-03-03`, "void"],
        [`${y}-03-02`, "pending"],
        [`${y}-02-20`, "pending"],
        [`${y}-02-03`, "issued"],
      ]);
      expect(mine.some((r) => r.invoiceNo === march.invoiceNo)).toBe(true);
    }),
  );
});
