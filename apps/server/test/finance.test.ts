import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  DespatchRpcs,
  FinanceRpcs,
  InvoiceRpcs,
  type IsoDate,
  type IssuedInvoiceLineChange,
  OrderEntryRpcs,
  planPeriods,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { FinanceHandlers } from "../src/finance/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { OrderEntryHandlers } from "../src/sales/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, rolledBack, testLayer, withoutCalendar, zz } from "./support.ts";

/**
 * Finance routines: the accounting calendar and period end (UTLm009, UTLm009a, SOPs010),
 * periods on invoices and posting (PCKe013), the export file (PCKs013), amending issued
 * invoices (PCKs025) and credit-check overrides (PCKs017). The calendar is company-wide, so
 * every test that makes one runs rolled back.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const day = (s: string) => s as IsoDate;

const plusDays = (iso: string, days: number) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** 4-4-5 four times: 52 weeks. */
const FOUR_FOUR_FIVE = [4, 4, 5, 4, 4, 5, 4, 4, 5, 4, 4, 5];

/** A weeks year 2627 that began 20 days ago, so today is in its first period (28 days). */
const thisYear = () => {
  const beginsOn = day(plusDays(businessDate(), -20));
  return { yearNo: 2627, structure: "weeks" as const, beginsOn, periodWeeks: FOUR_FOUR_FIVE };
};

const customer = () =>
  Effect.gen(function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    return yield* fixtures.customer(zz("C"), { taxCode });
  });

/** An issued manual invoice: 100 at 2.00 (goods 200) and a 50.00 charge line. */
const issuedInvoice = (customerCode: string) =>
  Effect.gen(function* () {
    const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
    const created = yield* invoices.createManualInvoice({
      customerCode,
      customerPo: "ZZ-PO-1",
      lines: [
        { description: "ZZ boxes", quantity: 100, price: 2, costPrice: 1 },
        { description: "ZZ plates", quantity: 1, price: 50 },
      ],
    });
    yield* invoices.issueInvoices({ invoiceNos: [created.invoiceNo] });
    return yield* invoices.getInvoice({ invoiceNo: created.invoiceNo });
  });

/** An order line ready to ship: 100 boxes in stock. */
const readyLine = (customerCode: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 100, 2, '2026-12-01')
      RETURNING id
    `.pipe(Effect.flatMap(decodeIds));
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 100,
      unitCost: 1,
      reference: "test stock",
    });
    return line!.id;
  }).pipe(Effect.orDie);

layer(
  testLayer(Layer.mergeAll(FinanceHandlers, InvoiceHandlers, DespatchHandlers, OrderEntryHandlers)),
)("finance", (it) => {
  it("plans weeks and calendar months", () => {
    const weeks = planPeriods("weeks", "2026-04-06", [4, 4, 5]);
    expect(weeks).toEqual([
      { periodNo: 1, startsOn: "2026-04-06", endsOn: "2026-05-03", weeks: 4 },
      { periodNo: 2, startsOn: "2026-05-04", endsOn: "2026-05-31", weeks: 4 },
      { periodNo: 3, startsOn: "2026-06-01", endsOn: "2026-07-05", weeks: 5 },
    ]);
    const months = planPeriods("months", "2026-04-01", undefined);
    expect(Array.isArray(months) && months.length).toBe(12);
    expect(Array.isArray(months) && months[10]).toMatchObject({
      startsOn: "2027-02-01",
      endsOn: "2027-02-28",
    });
    expect(planPeriods("weeks", "2026-04-06", [27, 27])).toBeTypeOf("string");
  });

  it.effect("creates a year, the next one, and closes periods in order", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const year = thisYear();
        const created = yield* finance.createAccountingYear(year);
        expect(created.years).toHaveLength(1);
        expect(created.years[0]!.periods).toHaveLength(12);
        expect(created.years[0]!.endsOn).toBe(plusDays(year.beginsOn, 52 * 7 - 1));
        // The first year makes the period today falls in the current one.
        expect(created.current).toMatchObject({ yearNo: 2627, periodNo: 1, status: "current" });
        expect(created.next).toMatchObject({ yearNo: 2627, periodNo: 2 });
        expect(created.nextYearNo).toBe(2728);

        // A second year overlapping it, or numbered out of date order, is refused.
        const overlap = yield* finance
          .createAccountingYear({
            ...year,
            yearNo: 2728,
            beginsOn: day(plusDays(year.beginsOn, 7)),
          })
          .pipe(Effect.flip);
        expect(overlap._tag).toBe("ValidationFailed");

        // Update Accounting Calendar: the next year starts the day after, shaped the same.
        const both = yield* finance.createNextAccountingYear({});
        const next = both.years[1]!;
        expect(next).toMatchObject({ yearNo: 2728, structure: "weeks" });
        expect(next.beginsOn).toBe(plusDays(created.years[0]!.endsOn, 1));
        expect(next.periods.map((p) => p.weeks)).toEqual(FOUR_FOUR_FIVE);

        // Period end: only the current period, named, closes; the record says who.
        const wrong = yield* finance
          .closeAccountingPeriod({ yearNo: 2627, periodNo: 2 })
          .pipe(Effect.flip);
        expect(wrong._tag).toBe("InvalidState");
        const closed = yield* finance.closeAccountingPeriod({ yearNo: 2627, periodNo: 1 });
        expect(closed.current).toMatchObject({ yearNo: 2627, periodNo: 2 });
        const first = closed.years[0]!.periods[0]!;
        expect(first).toMatchObject({ status: "closed", closedBy: "ZZ Test" });
        // A year with a closed period can no longer change; the next one still can.
        expect(closed.years[0]!.editable).toBe(false);
        const locked = yield* finance.updateAccountingYear(year).pipe(Effect.flip);
        expect(locked._tag).toBe("InvalidState");
        const reshaped = yield* finance.updateAccountingYear({
          yearNo: 2728,
          structure: "weeks",
          beginsOn: next.beginsOn,
          periodWeeks: Array.from({ length: 13 }, () => 4),
        });
        expect(reshaped.years[1]!.periods).toHaveLength(13);

        // Months start on the 1st.
        const months = yield* finance
          .createAccountingYear({ yearNo: 3031, structure: "months", beginsOn: day("2030-04-02") })
          .pipe(Effect.flip);
        expect(months._tag).toBe("ValidationFailed");
      }),
    ),
  );

  it.effect("names the next year's first and last day before it is made", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        expect((yield* finance.getAccountingCalendar()).nextYear).toBeNull();
        const weeks = yield* finance.createAccountingYear(thisYear());
        const named = weeks.nextYear!;
        expect(named).toEqual({
          yearNo: 2728,
          beginsOn: plusDays(weeks.years[0]!.endsOn, 1),
          endsOn: plusDays(weeks.years[0]!.endsOn, 52 * 7),
        });
        // What is made is what was named.
        const made = yield* finance.createNextAccountingYear({ yearNo: named.yearNo });
        expect(made.years[1]).toMatchObject(named);
      }),
    ),
  );

  it.effect("names a next year of calendar months over a leap day", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const months = yield* finance.createAccountingYear({
          yearNo: 2223,
          structure: "months",
          beginsOn: day("2022-03-01"),
        });
        expect(months.nextYear).toEqual({
          yearNo: 2324,
          beginsOn: "2023-03-01",
          endsOn: "2024-02-29",
        });
      }),
    ),
  );

  it.effect("keeps a document dated after the last year out of the current period", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* customer();
        // One year of two four-week periods; today is in the first.
        const { years } = yield* finance.createAccountingYear({
          ...thisYear(),
          periodWeeks: [4, 4],
        });
        const after = day(plusDays(years[0]!.endsOn, 1));
        const noPeriod = { periodYearNo: null, periodNo: null };
        const find = (invoiceNo: number) => invoices.getInvoice({ invoiceNo });

        // An invoice dated by hand, a credit note, and one whose date is corrected later.
        const dated = yield* invoices.createManualInvoice({
          customerCode,
          invoiceDate: after,
          lines: [{ description: "ZZ boxes", quantity: 100, price: 2 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [dated.invoiceNo] });
        expect(yield* find(dated.invoiceNo)).toMatchObject(noPeriod);

        const credit = yield* invoices.createCreditOnAccount({
          customerCode,
          creditDate: after,
          narrative: "ZZ credit",
          lines: [{ description: "ZZ credit", quantity: 1, price: 10 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
        expect(yield* find(credit.invoiceNo)).toMatchObject(noPeriod);

        const moved = yield* issuedInvoice(customerCode);
        expect(moved).toMatchObject({ periodYearNo: 2627, periodNo: 1 });
        yield* finance.amendIssuedInvoice({
          invoiceNo: moved.invoiceNo,
          reason: "ZZ wrong date",
          invoiceDate: after,
        });
        expect(yield* find(moved.invoiceNo)).toMatchObject(noPeriod);

        // One put in the current period for want of a year, as they used to be.
        const misfiled = yield* issuedInvoice(customerCode);
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE invoices SET invoice_date = ${after}::date
                   WHERE invoice_no = ${misfiled.invoiceNo}`;
        const stays = yield* issuedInvoice(customerCode);

        // The next year, once made, takes them all.
        yield* finance.createNextAccountingYear({});
        for (const { invoiceNo } of [dated, credit, moved, misfiled]) {
          expect(yield* find(invoiceNo)).toMatchObject({ periodYearNo: 2728, periodNo: 1 });
        }
        expect(yield* find(stays.invoiceNo)).toMatchObject({ periodYearNo: 2627, periodNo: 1 });
      }),
    ),
  );

  it.effect("closing the last period needs next year's calendar", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        // Two periods of four weeks; today is in the first.
        yield* finance.createAccountingYear({ ...thisYear(), periodWeeks: [4, 4] });
        yield* finance.closeAccountingPeriod({ yearNo: 2627, periodNo: 1 });
        const last = yield* finance
          .closeAccountingPeriod({ yearNo: 2627, periodNo: 2 })
          .pipe(Effect.flip);
        expect(last).toMatchObject({ _tag: "InvalidState" });
        expect(last.message).toContain("next year");
      }),
    ),
  );

  it.effect("issues invoices into the current period and posts only those that match", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* customer();

        // Before any calendar, an invoice has no period and can't be matched.
        const early = yield* issuedInvoice(customerCode);
        expect(early).toMatchObject({ periodYearNo: null, periodNo: null });
        const noCalendar = yield* invoices
          .markInvoicesPosted({
            invoiceNos: [early.invoiceNo],
            postingRef: "ZZ",
            currentPeriodOnly: true,
          })
          .pipe(Effect.flip);
        expect(noCalendar._tag).toBe("InvalidState");

        yield* finance.createAccountingYear(thisYear());
        const inFirst = yield* issuedInvoice(customerCode);
        expect(inFirst).toMatchObject({ periodYearNo: 2627, periodNo: 1 });
        const calendar = yield* finance.getAccountingCalendar();
        // Both of these, at least: other tests' invoices are dated in it as well.
        expect(calendar.unpostedInCurrent).toBeGreaterThanOrEqual(2);

        // After period end, an invoice dated today is in the closed period 1, so it goes into
        // the current period 2.
        yield* finance.closeAccountingPeriod({ yearNo: 2627, periodNo: 1 });
        const inSecond = yield* issuedInvoice(customerCode);
        expect(inSecond).toMatchObject({ periodYearNo: 2627, periodNo: 2 });
        const closes = yield* (yield* SqlClient.SqlClient)<{ unposted: number }>`
          SELECT unposted_count AS unposted FROM accounting_period_closes
          WHERE year_no = 2627 AND period_no = 1
        `;
        expect(closes[0]?.unposted).toBeGreaterThanOrEqual(2);

        // 'Only update where period matches' refuses period 1's invoice in period 2.
        const mismatch = yield* invoices
          .markInvoicesPosted({
            invoiceNos: [inFirst.invoiceNo, inSecond.invoiceNo],
            postingRef: "ZZ-B1",
            currentPeriodOnly: true,
          })
          .pipe(Effect.flip);
        expect(mismatch).toMatchObject({ _tag: "InvalidState", key: String(inFirst.invoiceNo) });
        expect(mismatch.message).toContain("01/2627");
        const posted = yield* invoices.markInvoicesPosted({
          invoiceNos: [inSecond.invoiceNo],
          postingRef: "ZZ-B1",
          currentPeriodOnly: true,
        });
        expect(posted[0]!.status).toBe("posted");
        // Without matching, any issued invoice posts.
        yield* invoices.markInvoicesPosted({ invoiceNos: [inFirst.invoiceNo], postingRef: "ZZ" });
      }),
    ),
  );

  it.effect("counts what a period has left to do, supplier invoices too, and keeps it", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        // Long ago, so no invoice another test raises meanwhile is dated before its end.
        const customerCode = yield* customer();
        // Issued before there was a calendar, so in no period: it is waiting to be posted all the same.
        const early = yield* invoices.createManualInvoice({
          customerCode,
          invoiceDate: day("1811-04-20"),
          lines: [{ description: "ZZ early", quantity: 1, price: 5 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [early.invoiceNo] });
        yield* finance.createAccountingYear({
          yearNo: 1112,
          structure: "weeks",
          beginsOn: day("1811-04-01"),
          periodWeeks: [4],
        });
        const { current } = yield* finance.createNextAccountingYear({});
        expect(current).toMatchObject({ yearNo: 1112, periodNo: 1, endsOn: "1811-04-28" });

        const supplierCode = yield* fixtures.supplier();
        for (const on of ["1811-04-28", "1811-04-29"]) {
          yield* invoices.createManualInvoice({
            customerCode,
            invoiceDate: day(on),
            lines: [{ description: "ZZ late", quantity: 1, price: 5 }],
          });
          yield* sql`
            INSERT INTO purchase_invoices (supplier_code, invoice_no, invoice_date, currency_code)
            VALUES (${supplierCode}, ${zz("SI")}, ${on}::date, 'CAD')
          `;
        }
        const calendar = yield* finance.getAccountingCalendar();
        expect(calendar).toMatchObject({
          pendingInCurrent: 1,
          unpostedInCurrent: 1,
          supplierUnpostedInCurrent: 1,
          current: { supplierUnposted: 1 },
          next: { supplierUnposted: 1 },
        });

        yield* finance.closeAccountingPeriod({ yearNo: 1112, periodNo: 1 });
        const closes = yield* sql`
          SELECT unposted_count AS unposted, pending_count AS pending,
                 supplier_unposted_count AS "supplierUnposted"
          FROM accounting_period_closes
        `;
        expect(closes).toEqual([{ unposted: 1, pending: 1, supplierUnposted: 1 }]);
      }),
    ),
  );

  it.effect("adds up GST and PST for a filing period, each invoice once", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        // A month no other test's invoices are in.
        const period = { from: day("2019-03-01"), to: day("2019-03-31") };
        const both = yield* fixtures.referenceCode("tax_code", zz("GP"), {
          ratePct: 12,
          components: [
            { name: "GST", ratePct: 5 },
            { name: "PST", ratePct: 7 },
          ],
        });
        const gst = yield* fixtures.referenceCode("tax_code", zz("G"), {
          ratePct: 5,
          components: [{ name: "GST", ratePct: 5 }],
        });
        const code = yield* fixtures.customer(zz("C"), { taxCode: both });
        const raise = (lines: ReadonlyArray<{ price: number; taxCode?: string }>, on: string) =>
          Effect.gen(function* () {
            const made = yield* invoices.createManualInvoice({
              customerCode: code,
              invoiceDate: day(on),
              lines: lines.map((l) => ({ description: "ZZ", quantity: 1, ...l })),
            });
            yield* invoices.issueInvoices({ invoiceNos: [made.invoiceNo] });
            return made;
          });

        // Three lines, two codes: GST 5 + 2.50 + 10, PST 7 + 3.50.
        const first = yield* raise(
          [{ price: 100 }, { price: 50 }, { price: 200, taxCode: gst }],
          "2019-03-01",
        );
        // Less 50 credited: GST 2.50, PST 3.50.
        const credit = yield* invoices.createCreditNote({
          invoiceNo: first.invoiceNo,
          narrative: "ZZ short",
          lines: [{ invoiceLineId: first.lines[1]!.id, quantity: 1 }],
        });
        yield* invoices.issueInvoices({
          invoiceNos: [credit.invoiceNo],
          invoiceDate: day("2019-03-31"),
        });
        // US$100 at 1.30: GST 6.50, PST 9.10. And one with no rate, named instead of counted.
        const usd = yield* raise([{ price: 100 }], "2019-03-15");
        yield* sql`
          UPDATE invoices SET currency_code = 'USD', exchange_rate = 1.3
          WHERE invoice_no = ${usd.invoiceNo}
        `;
        const noRate = yield* raise([{ price: 100 }], "2019-03-15");
        yield* sql`
          UPDATE invoices SET currency_code = 'USD', exchange_rate = NULL
          WHERE invoice_no = ${noRate.invoiceNo}
        `;
        // Outside the period, and still pending: neither counts.
        yield* raise([{ price: 1000 }], "2019-04-01");
        yield* invoices.createManualInvoice({
          customerCode: code,
          invoiceDate: day("2019-03-20"),
          lines: [{ description: "ZZ", quantity: 1, price: 1000 }],
        });

        const summary = yield* finance.getSalesTaxSummary(period);
        expect(summary.taxes).toEqual([
          { name: "GST", taxable: 430, tax: 21.5 },
          { name: "PST", taxable: 230, tax: 16.1 },
        ]);
        expect(summary).toMatchObject({
          sales: 430,
          invoiceCount: 2,
          creditNoteCount: 1,
          pendingCount: 1,
          withoutRate: [noRate.invoiceNo],
        });
        expect(summary.lines.find((l) => l.name === "PST")).toMatchObject({
          taxCode: both,
          ratePct: 7,
          invoicedGoods: 280,
          creditedGoods: 50,
          goods: 230,
          invoicedTax: 19.6,
          creditedTax: 3.5,
          tax: 16.1,
        });

        const backwards = yield* finance
          .getSalesTaxSummary({ from: period.to, to: period.from })
          .pipe(Effect.flip);
        expect(backwards._tag).toBe("ValidationFailed");
        const blind = yield* finance
          .getSalesTaxSummary(period)
          .pipe(asRoles(["readonly"]), Effect.flip);
        expect(blind._tag).toBe("Forbidden");
      }),
    ),
  );

  it.effect("exports issued invoice lines with credit notes negative", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const customerCode = yield* customer();
      const invoice = yield* issuedInvoice(customerCode);
      const credit = yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ damaged",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 10 }],
      });
      // A pending credit note is not in the file until it is issued.
      const before = yield* finance.exportInvoiceLines({
        invoiceNos: [invoice.invoiceNo, credit.invoiceNo],
      });
      expect(before.map((r) => r.invoiceNo)).toEqual([invoice.invoiceNo, invoice.invoiceNo]);
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });

      const rows = yield* finance.exportInvoiceLines({
        invoiceNos: [invoice.invoiceNo, credit.invoiceNo],
      });
      expect(rows).toHaveLength(3);
      expect(rows[0]).toMatchObject({
        invoiceNo: invoice.invoiceNo,
        type: "manual_invoice",
        customerCode,
        customerPo: "ZZ-PO-1",
        lineNo: 1,
        quantity: 100,
        price: 2,
        goodsValue: 200,
        taxValue: 10,
        costPrice: 1,
        invoiceGoods: 250,
        invoiceTotal: 262.5,
      });
      expect(rows[2]).toMatchObject({
        invoiceNo: credit.invoiceNo,
        type: "credit_note",
        creditedInvoiceNo: invoice.invoiceNo,
        quantity: -10,
        goodsValue: -20,
        taxValue: -1,
      });

      // By date: the invoice date by default; the posting date only finds posted ones.
      const today = businessDate();
      const byDate = yield* finance.exportInvoiceLines({ from: today, to: today });
      expect(byDate.some((r) => r.invoiceNo === invoice.invoiceNo)).toBe(true);
      const byPosting = yield* finance.exportInvoiceLines({
        from: today,
        to: today,
        dateUsed: "posting",
      });
      expect(byPosting.some((r) => r.invoiceNo === invoice.invoiceNo)).toBe(false);
      expect((yield* finance.exportInvoiceLines({}).pipe(Effect.flip))._tag).toBe(
        "ValidationFailed",
      );

      // Staff without prices see quantities but no money.
      const blind = yield* finance
        .exportInvoiceLines({ invoiceNos: [invoice.invoiceNo] })
        .pipe(asRoles(["readonly"]));
      expect(blind[0]).toMatchObject({
        quantity: 100,
        price: null,
        goodsValue: null,
        costPrice: null,
      });
    }),
  );

  it.effect("keeps an issued invoice's address, terms and due date when the account changes", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const customerCode = yield* customer();
      const account = (street: string, terms: string, taxNumber: string) => sql`
        UPDATE customers SET address_lines = ${[street]}, city = 'Testville', region = 'BC',
                             payment_terms = ${terms}, tax_number = ${taxNumber}
        WHERE code = ${customerCode}
      `;
      yield* account("1 ZZ Street", "Prepaid", "ZZ-1");
      const [site] = yield* sql`
        INSERT INTO delivery_addresses (customer_code, number, name, address_lines, city)
        VALUES (${customerCode}, 1, 'ZZ Yard', ${["9 ZZ Yard"]}, 'Othertown')
        RETURNING id
      `.pipe(Effect.flatMap(decodeIds));
      const raise = invoices.createManualInvoice({
        customerCode,
        deliveryAddressId: site!.id,
        invoiceDate: day("2026-11-10"),
        lines: [{ description: "ZZ boxes", quantity: 10, price: 2 }],
      });
      const issued = (yield* raise).invoiceNo;
      const pending = (yield* raise).invoiceNo;
      yield* invoices.issueInvoices({ invoiceNos: [issued] });

      yield* account("2 ZZ Avenue", "Net 30", "ZZ-2");
      yield* sql`UPDATE delivery_addresses SET city = 'Elsewhere' WHERE id = ${site!.id}`;
      const kept = {
        invoiceAddress: { lines: ["1 ZZ Street"] },
        deliveryAddress: { name: "ZZ Yard", city: "Othertown" },
        paymentTerms: "Prepaid",
        dueOn: "2026-11-10",
        customerTaxNumber: "ZZ-1",
      };
      expect(yield* invoices.getInvoice({ invoiceNo: issued })).toMatchObject(kept);
      const [row] = yield* finance.exportInvoiceLines({ invoiceNos: [issued] });
      expect(row).toMatchObject({ paymentTerms: "Prepaid", dueOn: "2026-11-10" });
      // One not issued yet follows the account.
      expect(yield* invoices.getInvoice({ invoiceNo: pending })).toMatchObject({
        invoiceAddress: { lines: ["2 ZZ Avenue"] },
        deliveryAddress: { city: "Elsewhere" },
        paymentTerms: "Net 30",
        dueOn: "2026-12-10",
      });
      yield* invoices.markInvoicesPosted({ invoiceNos: [issued], postingRef: "" });
      expect(yield* invoices.getInvoice({ invoiceNo: issued })).toMatchObject(kept);

      // Issued on the wrong details, it takes the account's again, with a reason.
      yield* invoices.issueInvoices({ invoiceNos: [pending] });
      yield* account("3 ZZ Road", "Net 30", "ZZ-2");
      const amended = yield* finance.amendIssuedInvoice({
        invoiceNo: pending,
        reason: "ZZ moved",
        accountDetails: true,
      });
      expect(amended.invoiceAddress.lines).toEqual(["3 ZZ Road"]);
      expect(amended.amendedOn).not.toBeNull();
      const history = yield* finance.listInvoiceAmendments({ invoiceNo: pending });
      expect(history.map((a) => a.field)).toEqual(["billTo"]);
      expect(history[0]!.oldValue).toContain("2 ZZ Avenue, Testville, BC");
      expect(history[0]!.newValue).toContain("3 ZZ Road, Testville, BC");
      const again = yield* finance
        .amendIssuedInvoice({ invoiceNo: pending, reason: "ZZ again", accountDetails: true })
        .pipe(Effect.flip);
      expect(again).toMatchObject({ _tag: "ValidationFailed", message: "Nothing was changed" });
    }),
  );

  it.effect("keeps the rep an invoice was issued under, on its credit note too", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const customerCode = yield* customer();
      const first = yield* fixtures.referenceCode("rep", zz("R1"), {});
      const second = yield* fixtures.referenceCode("rep", zz("R2"), {});
      const moveTo = (rep: string) =>
        sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${customerCode}`;
      const repOf = (invoiceNo: number) =>
        sql<{ rep: string | null }>`
          SELECT rep_code AS rep FROM invoices WHERE invoice_no = ${invoiceNo}
        `.pipe(Effect.map((rows) => rows[0]!.rep));
      const raise = invoices.createManualInvoice({
        customerCode,
        lines: [{ description: "ZZ boxes", quantity: 10, price: 2 }],
      });
      yield* moveTo(first);
      const invoice = yield* raise;
      expect(yield* repOf(invoice.invoiceNo)).toBeNull();
      yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });

      yield* moveTo(second);
      yield* sql`UPDATE customers SET payment_terms = 'Net 45' WHERE code = ${customerCode}`;
      yield* finance.amendIssuedInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "ZZ new terms",
        accountDetails: true,
      });
      expect(yield* repOf(invoice.invoiceNo)).toBe(first);
      const credit = yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ damaged",
        lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 1 }],
      });
      const next = yield* raise;
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo, next.invoiceNo] });
      expect(yield* repOf(credit.invoiceNo)).toBe(first);
      expect(yield* repOf(next.invoiceNo)).toBe(second);
    }),
  );

  it.effect(
    "posts an invoice from before the first accounting year, and issues no more there",
    () =>
      withoutCalendar(
        Effect.gen(function* () {
          const finance = yield* RpcTest.makeClient(FinanceRpcs);
          const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
          const customerCode = yield* customer();
          const raise = invoices.createManualInvoice({
            customerCode,
            lines: [{ description: "ZZ boxes", quantity: 1, price: 2 }],
          });
          const early = yield* raise;
          const invoiceDate = day("2020-03-02");
          yield* invoices.issueInvoices({ invoiceNos: [early.invoiceNo], invoiceDate });
          yield* finance.createAccountingYear(thisYear());
          const [posted] = yield* invoices.markInvoicesPosted({
            invoiceNos: [early.invoiceNo],
            postingRef: "ZZ",
          });
          expect(posted).toMatchObject({ status: "posted", invoiceDate });
          const late = yield* raise;
          const refused = yield* invoices
            .issueInvoices({ invoiceNos: [late.invoiceNo], invoiceDate })
            .pipe(Effect.flip);
          expect(refused).toMatchObject({ _tag: "InvalidState" });
        }),
      ),
  );

  // The words left out are company-wide, so this runs rolled back.
  it.effect(
    "adds up each rep's sales, leaving tooling and freight out of the commission base",
    () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const finance = yield* RpcTest.makeClient(FinanceRpcs);
          const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
          const customerCode = yield* customer();
          const paid = yield* fixtures.referenceCode("rep", zz("R1"), { commissionPct: 5 });
          const unpaid = yield* fixtures.referenceCode("rep", zz("R2"), {});
          const moveTo = (rep: string) =>
            sql`UPDATE customers SET rep_code = ${rep} WHERE code = ${customerCode}`;
          const range = { from: day("2026-11-01"), to: day("2026-11-30") };
          const raise = (
            lines: ReadonlyArray<{ description: string; quantity: number; price: number }>,
            invoiceDate = day("2026-11-10"),
          ) => invoices.createManualInvoice({ customerCode, invoiceDate, lines });
          const report = Effect.gen(function* () {
            const all = yield* finance.salesByRep(range);
            return {
              paid: all.reps.find((r) => r.repCode === paid),
              unpaid: all.reps.find((r) => r.repCode === unpaid),
              invoices: all.invoices.filter((i) => i.customerCode === customerCode),
            };
          });

          yield* moveTo(paid);
          const sold = yield* raise([
            { description: "ZZ boxes", quantity: 100, price: 2 },
            { description: "ZZ cutting dies", quantity: 1, price: 50 },
            { description: "ZZ rush charge", quantity: 1, price: 30 },
            { description: "ZZ soldiers' boxes", quantity: 1, price: 20 },
            { description: "ZZ truck", quantity: 1, price: 40 },
          ]);
          // A BOL's freight line is left out whatever it says.
          yield* sql`
          UPDATE invoice_lines SET charge_for = 'freight' WHERE id = ${sold.lines[4]!.id}
        `;
          // An item is never left out, even one called a pallet.
          const pallet = yield* raise([{ description: "ZZ pallet boxes", quantity: 10, price: 1 }]);
          yield* sql`
          UPDATE invoice_lines SET part_id = (SELECT id FROM parts LIMIT 1)
          WHERE id = ${pallet.lines[0]!.id}
        `;
          const later = yield* raise(
            [{ description: "ZZ boxes", quantity: 1, price: 9 }],
            day("2026-12-01"),
          );
          yield* raise([{ description: "ZZ not issued", quantity: 1, price: 7 }]);
          yield* invoices.issueInvoices({
            invoiceNos: [sold.invoiceNo, pallet.invoiceNo, later.invoiceNo],
          });

          // The account moves; what the first rep sold, and its credit, stay theirs.
          yield* moveTo(unpaid);
          const credit = yield* invoices.createCreditNote({
            invoiceNo: sold.invoiceNo,
            creditDate: day("2026-11-20"),
            narrative: "ZZ short",
            lines: [
              { invoiceLineId: sold.lines[0]!.id, quantity: 10 },
              { invoiceLineId: sold.lines[1]!.id, quantity: 1 },
            ],
          });
          const next = yield* raise([{ description: "ZZ boxes", quantity: 1, price: 60 }]);
          yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo, next.invoiceNo] });

          const found = yield* report;
          // Sold 340 + 10, credited 70. Left out: the die 50 less its credit, and freight 40.
          expect(found.paid).toMatchObject({
            invoices: 2,
            creditNotes: 1,
            goods: 280,
            leftOut: 40,
            base: 240,
            commissionPct: 5,
            commission: 12,
          });
          expect(found.unpaid).toMatchObject({ goods: 60, base: 60, commission: null });
          expect(
            found.invoices.map((i) => [i.invoiceNo, i.goods, i.leftOut, i.leftOutLines]),
          ).toEqual([
            [sold.invoiceNo, 340, 90, 'ZZ cutting dies (word "die"), ZZ truck (BOL freight)'],
            [pallet.invoiceNo, 10, 0, ""],
            [credit.invoiceNo, -70, -50, 'ZZ cutting dies (word "die")'],
            [next.invoiceNo, 60, 0, ""],
          ]);

          yield* finance.setCommissionSettings({ excludedWords: ["Rush"] });
          expect((yield* finance.getCommissionSettings()).excludedWords).toEqual(["rush"]);
          expect((yield* report).paid).toMatchObject({ leftOut: 70, base: 210 });
          yield* finance.setCommissionSettings({ excludedWords: [] });
          expect((yield* report).paid).toMatchObject({ leftOut: 40, base: 240 });
        }),
      ),
  );

  it.effect("goes by the charge item, not its words, for a line that has one", () =>
    rolledBack(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
        const customerCode = yield* customer();
        const left = yield* fixtures.referenceCode("charge_type", zz("CA"), { noCommission: true });
        const paid = yield* fixtures.referenceCode("charge_type", zz("CB"), {});
        const sold = yield* invoices.createManualInvoice({
          customerCode,
          invoiceDate: day("2026-10-10"),
          lines: [
            { chargeType: left, description: "ZZ artwork", quantity: 1, price: 40 },
            { chargeType: paid, description: "ZZ die storage", quantity: 1, price: 25 },
            { description: "ZZ print plates", quantity: 1, price: 10 },
          ],
        });
        yield* invoices.issueInvoices({ invoiceNos: [sold.invoiceNo] });
        const credit = yield* invoices.createCreditNote({
          invoiceNo: sold.invoiceNo,
          creditDate: day("2026-10-11"),
          narrative: "ZZ",
          lines: [{ invoiceLineId: sold.lines[0]!.id, quantity: 1 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
        const report = yield* finance.salesByRep({
          from: day("2026-10-10"),
          to: day("2026-10-11"),
        });
        expect(report.excludedItems).toContain(left);
        expect(report.excludedItems).not.toContain(paid);
        expect(
          report.invoices
            .filter((i) => i.customerCode === customerCode)
            .map((i) => [i.goods, i.leftOut, i.leftOutLines]),
        ).toEqual([
          [75, 50, `ZZ artwork (charge item ${left}), ZZ print plates (word "plate")`],
          [-40, -40, `ZZ artwork (charge item ${left})`],
        ]);
      }),
    ),
  );

  it.effect("exports each invoice's tax split into GST and PST", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const taxCode = yield* fixtures.referenceCode("tax_code", zz("GP"), {
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "PST", ratePct: 7 },
        ],
      });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
      const invoice = yield* issuedInvoice(customerCode);
      const credit = yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ damaged",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 10 }],
      });
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });

      const rows = yield* finance.exportInvoiceLines({
        invoiceNos: [invoice.invoiceNo, credit.invoiceNo],
      });
      expect(rows[0]).toMatchObject({
        invoiceTax: 30,
        invoiceTaxes: [
          { name: "GST", taxValue: 12.5 },
          { name: "PST", taxValue: 17.5 },
        ],
      });
      expect(rows[1]!.invoiceTaxes).toEqual(rows[0]!.invoiceTaxes);
      // 20.00 credited: 1.00 GST and 1.40 PST, negative as the rest of a credit note is.
      expect(rows[2]).toMatchObject({
        invoiceTax: -2.4,
        invoiceTaxes: [
          { name: "GST", taxValue: -1 },
          { name: "PST", taxValue: -1.4 },
        ],
      });

      const blind = yield* finance
        .exportInvoiceLines({ invoiceNos: [invoice.invoiceNo] })
        .pipe(asRoles(["readonly"]));
      expect(blind[0]!.invoiceTaxes).toEqual([
        { name: "GST", taxValue: null },
        { name: "PST", taxValue: null },
      ]);
    }),
  );

  it.effect("amends an issued invoice with a reason and keeps the history", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const customerCode = yield* customer();
      const invoice = yield* issuedInvoice(customerCode);
      const [boxes, plates] = invoice.lines;

      const amended = yield* finance.amendIssuedInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "Customer's PO was mistyped; agreed price 2.10",
        customerPo: "ZZ-PO-2",
        lines: [
          { invoiceLineId: boxes!.id, price: 2.1, costPrice: 1.2 },
          { invoiceLineId: plates!.id, customerPo: "ZZ-PO-2" },
        ],
      });
      expect(amended).toMatchObject({ status: "issued", customerPo: "ZZ-PO-2" });
      // Its reprint says it was amended (and an invoice nobody amended does not).
      expect(invoice.amendedOn).toBeNull();
      expect(amended.amendedOn).not.toBeNull();
      expect(amended.lines[0]).toMatchObject({ price: 2.1, goodsValue: 210, taxValue: 10.5 });
      expect(amended.lines[1]).toMatchObject({ customerPo: "ZZ-PO-2" });
      expect(amended).toMatchObject({ goodsTotal: 260, taxTotal: 13, total: 273 });

      const history = yield* finance.listInvoiceAmendments({ invoiceNo: invoice.invoiceNo });
      expect(history.map((h) => [h.field, h.lineNo, h.oldValue, h.newValue]).sort()).toEqual(
        [
          ["costPrice", 1, "1", "1.2"],
          ["customerPo", 2, "", "ZZ-PO-2"],
          ["customerPo", null, "ZZ-PO-1", "ZZ-PO-2"],
          ["price", 1, "2", "2.1"],
        ].sort(),
      );
      expect(history[0]).toMatchObject({
        reason: "Customer's PO was mistyped; agreed price 2.10",
        amendedBy: "ZZ Test",
      });
      // Read-only staff see the history without the money.
      const blind = yield* finance
        .listInvoiceAmendments({ invoiceNo: invoice.invoiceNo })
        .pipe(asRoles(["readonly"]));
      expect(blind.find((h) => h.field === "price")).toMatchObject({ oldValue: "", newValue: "" });

      // Nothing changed, a credited line's price, a sales user, or a posted invoice: refused.
      const same = yield* finance
        .amendIssuedInvoice({ invoiceNo: invoice.invoiceNo, reason: "ZZ", customerPo: "ZZ-PO-2" })
        .pipe(Effect.flip);
      expect(same._tag).toBe("ValidationFailed");
      const forbidden = yield* finance
        .amendIssuedInvoice({ invoiceNo: invoice.invoiceNo, reason: "ZZ", narrative: "x" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "invoices.amend" });
      yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: boxes!.id, quantity: 1 }],
      });
      const credited = yield* finance
        .amendIssuedInvoice({
          invoiceNo: invoice.invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: boxes!.id, price: 3 }],
        })
        .pipe(Effect.flip);
      expect(credited._tag).toBe("InvalidState");
      const creditedQuantity = yield* finance
        .amendIssuedInvoice({
          invoiceNo: invoice.invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: boxes!.id, quantity: 90 }],
        })
        .pipe(Effect.flip);
      expect(creditedQuantity._tag).toBe("InvalidState");
      yield* invoices.markInvoicesPosted({ invoiceNos: [invoice.invoiceNo], postingRef: "ZZ" });
      const posted = yield* finance
        .amendIssuedInvoice({ invoiceNo: invoice.invoiceNo, reason: "ZZ", narrative: "late" })
        .pipe(Effect.flip);
      expect(posted).toMatchObject({ _tag: "InvalidState" });
      expect(posted.message).toContain("credit note");

      // A pending invoice is edited, not amended.
      const pending = yield* invoices.createManualInvoice({
        customerCode,
        lines: [{ description: "ZZ", quantity: 1, price: 1 }],
      });
      const notIssued = yield* finance
        .amendIssuedInvoice({ invoiceNo: pending.invoiceNo, reason: "ZZ", narrative: "x" })
        .pipe(Effect.flip);
      expect(notIssued._tag).toBe("InvalidState");
    }),
  );

  it.effect("amends the quantity billed and works goods, tax and totals out again", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const invoice = yield* issuedInvoice(yield* customer());
      const [boxes, plates] = invoice.lines;
      const amended = yield* finance.amendIssuedInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "ZZ short count",
        lines: [
          { invoiceLineId: boxes!.id, quantity: 80 },
          { invoiceLineId: plates!.id, quantity: 0 },
        ],
      });
      expect(amended.lines[0]).toMatchObject({
        quantity: 80,
        price: 2,
        goodsValue: 160,
        taxValue: 8,
      });
      expect(amended.lines[1]).toMatchObject({ quantity: 0, goodsValue: 0, taxValue: 0 });
      expect(amended).toMatchObject({ goodsTotal: 160, taxTotal: 8, total: 168 });
      const history = yield* finance.listInvoiceAmendments({ invoiceNo: invoice.invoiceNo });
      expect(history.map((h) => [h.field, h.lineNo, h.oldValue, h.newValue]).sort()).toEqual([
        ["quantity", 1, "100", "80"],
        ["quantity", 2, "1", "0"],
      ]);

      // What is left to credit follows the amended quantity.
      const over = yield* invoices
        .createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: boxes!.id, quantity: 81 }],
        })
        .pipe(Effect.flip);
      expect(over._tag).toBe("ValidationFailed");
      const credit = yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: boxes!.id, quantity: 80 }],
      });
      expect(credit).toMatchObject({ goodsTotal: 160, taxTotal: 8 });
    }),
  );

  it.effect("amends an issued credit note within what its invoice line has left", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const invoice = yield* issuedInvoice(yield* customer());
      const [boxes, plates] = invoice.lines;
      const credit = yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ damaged",
        goodsBack: "not_returned",
        lines: [
          { invoiceLineId: boxes!.id, quantity: 50 },
          { invoiceLineId: plates!.id, quantity: 1, price: 30 },
        ],
      });
      const [quantityLine, priceLine] = credit.lines;
      const amend = (lines: ReadonlyArray<IssuedInvoiceLineChange>) =>
        finance.amendIssuedInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ miscounted", lines });

      // Pending: raised again instead.
      const pending = yield* amend([{ invoiceLineId: quantityLine!.id, quantity: 5 }]).pipe(
        Effect.flip,
      );
      expect(pending.message).toContain("void it and raise another");
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });

      // 20 of 100 at 2.00 and a price credit of 10.00, with 5% tax on both.
      const amended = yield* amend([
        { invoiceLineId: quantityLine!.id, quantity: 20 },
        { invoiceLineId: priceLine!.id, price: 10 },
      ]);
      expect(amended).toMatchObject({
        status: "issued",
        goodsTotal: 50,
        taxTotal: 2.5,
        total: 52.5,
      });
      const history = yield* finance.listInvoiceAmendments({ invoiceNo: credit.invoiceNo });
      expect(history.map((h) => [h.field, h.lineNo, h.oldValue, h.newValue]).sort()).toEqual([
        ["price", 2, "30", "10"],
        ["quantity", 1, "50", "20"],
      ]);

      // What it gave back is there for another credit, and no more than that.
      yield* invoices.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ the rest",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: boxes!.id, quantity: 70 }],
      });
      for (const [lines, message] of [
        [[{ invoiceLineId: quantityLine!.id, quantity: 31 }], "more than the 30 left to credit"],
        [[{ invoiceLineId: priceLine!.id, price: 50.01 }], "more than the 50 left to credit"],
        [[{ invoiceLineId: quantityLine!.id, price: 1 }], "at the invoiced price"],
        [[{ invoiceLineId: priceLine!.id, priceUnitCode: "THO" }], "it was invoiced in"],
        [
          [
            { invoiceLineId: quantityLine!.id, quantity: 0 },
            { invoiceLineId: priceLine!.id, quantity: 0 },
          ],
          "void the credit note instead",
        ],
      ] as const) {
        const refused = yield* amend(lines).pipe(Effect.flip);
        expect(refused.message).toContain(message);
      }

      yield* invoices.markInvoicesPosted({ invoiceNos: [credit.invoiceNo], postingRef: "ZZ" });
      const posted = yield* amend([{ invoiceLineId: quantityLine!.id, quantity: 10 }]).pipe(
        Effect.flip,
      );
      expect(posted.message).toContain("posted to accounting");
    }),
  );

  it.effect("voids an issued credit note, keeping who and why, until it is posted", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const invoice = yield* issuedInvoice(yield* customer());
      const creditAll = Effect.gen(function* () {
        const credit = yield* invoices.createCreditNote({
          invoiceNo: invoice.invoiceNo,
          narrative: "ZZ all back",
          goodsBack: "not_returned",
          lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 100 }],
        });
        yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
        return credit.invoiceNo;
      });
      const wrong = yield* creditAll;
      const voided = yield* invoices.voidInvoice({ invoiceNo: wrong, reason: "ZZ wrong invoice" });
      expect(voided.status).toBe("void");
      // Voided is not amended: its copy says void.
      expect(voided.amendedOn).toBeNull();
      expect(yield* finance.listInvoiceAmendments({ invoiceNo: wrong })).toMatchObject([
        {
          field: "status",
          oldValue: "issued",
          newValue: "void",
          reason: "ZZ wrong invoice",
          amendedBy: "ZZ Test",
        },
      ]);
      // Accounting never sees it, and the invoice can be credited in full again.
      expect(yield* finance.exportInvoiceLines({ invoiceNos: [wrong] })).toEqual([]);
      const right = yield* creditAll;
      yield* invoices.markInvoicesPosted({ invoiceNos: [right], postingRef: "ZZ" });
      const posted = yield* invoices
        .voidInvoice({ invoiceNo: right, reason: "ZZ" })
        .pipe(Effect.flip);
      expect(posted.message).toContain("posted to accounting");
    }),
  );

  it.effect("amends a lot to nothing, and leaves a charge's unit alone", () =>
    Effect.gen(function* () {
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const sql = yield* SqlClient.SqlClient;
      const invoice = yield* invoices.createManualInvoice({
        customerCode: yield* customer(),
        lines: [
          { description: "ZZ lot", quantity: 40, price: 300, priceUnitCode: "LOT" },
          { description: "ZZ pallets", quantity: 2, price: 25 },
        ],
      });
      expect(invoice.goodsTotal).toBe(350);
      // As an order's charge is billed when it ships.
      yield* sql`UPDATE invoice_lines SET is_charge = true WHERE id = ${invoice.lines[1]!.id}`;
      yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
      const amend = (line: number, change: { quantity: number } | { priceUnitCode: string }) =>
        finance.amendIssuedInvoice({
          invoiceNo: invoice.invoiceNo,
          reason: "ZZ never shipped",
          lines: [{ invoiceLineId: invoice.lines[line]!.id, ...change }],
        });
      const unit = yield* amend(1, { priceUnitCode: "THO" }).pipe(Effect.flip);
      expect(unit).toMatchObject({ _tag: "ValidationFailed" });
      const amended = yield* amend(0, { quantity: 0 });
      expect(amended.lines[0]).toMatchObject({ quantity: 0, goodsValue: 0, taxValue: 0 });
      expect(amended.goodsTotal).toBe(50);
    }),
  );

  it.effect("amending only a line's PO or cost keeps its goods and tax as billed", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const invoice = yield* issuedInvoice(yield* customer());
      const boxes = invoice.lines[0]!;
      // Goods that don't come from price x unit, as an imported line's can be.
      yield* sql`UPDATE invoice_lines SET goods_value = 120, tax_value = 6 WHERE id = ${boxes.id}`;
      const amended = yield* finance.amendIssuedInvoice({
        invoiceNo: invoice.invoiceNo,
        reason: "ZZ PO and cost only",
        lines: [{ invoiceLineId: boxes.id, customerPo: "ZZ-PO-9", costPrice: 1.5, price: 2 }],
      });
      expect(amended.lines[0]).toMatchObject({
        customerPo: "ZZ-PO-9",
        goodsValue: 120,
        taxValue: 6,
      });
      expect(amended).toMatchObject({ goodsTotal: 170, taxTotal: 8.5 });
      // A tax code with no rate is refused rather than charged at 0%.
      const unrated = yield* fixtures.referenceCode("tax_code", zz("TX"), {});
      const refused = yield* finance
        .amendIssuedInvoice({
          invoiceNo: invoice.invoiceNo,
          reason: "ZZ",
          lines: [{ invoiceLineId: boxes.id, taxCode: unrated }],
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState", key: unrated });
    }),
  );

  it.effect("an amended date moves the invoice into the period it now falls in", () =>
    withoutCalendar(
      Effect.gen(function* () {
        const finance = yield* RpcTest.makeClient(FinanceRpcs);
        const year = thisYear();
        yield* finance.createAccountingYear(year);
        const invoice = yield* issuedInvoice(yield* customer());
        expect(invoice.periodNo).toBe(1);
        const amended = yield* finance.amendIssuedInvoice({
          invoiceNo: invoice.invoiceNo,
          reason: "Dated for the next period, as agreed",
          invoiceDate: day(plusDays(year.beginsOn, 30)),
        });
        expect(amended).toMatchObject({ periodYearNo: 2627, periodNo: 2 });
      }),
    ),
  );

  it.effect("a credit override lets one despatch through for an account on stop", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const despatch = yield* RpcTest.makeClient(DespatchRpcs);
      const customerCode = yield* customer();
      const first = yield* readyLine(customerCode);
      const second = yield* readyLine(customerCode);
      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
      const ship = (salesOrderLineId: number) =>
        despatch.createDespatch({ customerCode, lines: [{ salesOrderLineId, quantity: 100 }] });

      expect((yield* ship(first).pipe(Effect.flip))._tag).toBe("InvalidState");
      // Only staff with the permission can add one.
      const forbidden = yield* finance
        .createCreditOverride({ customerCode, kind: "despatch", reason: "ZZ" })
        .pipe(asRoles(["sales"]), Effect.flip);
      expect(forbidden).toMatchObject({ _tag: "Forbidden", permission: "credit.override" });
      const override = yield* finance.createCreditOverride({
        customerCode,
        kind: "despatch",
        reason: "Cheque received, clearing Monday",
      });
      expect(override).toMatchObject({ status: "open", createdBy: "ZZ Test" });
      const again = yield* finance
        .createCreditOverride({ customerCode, kind: "despatch", reason: "ZZ" })
        .pipe(Effect.flip);
      expect(again._tag).toBe("InvalidState");

      const shipped = yield* ship(first);
      const [used] = yield* finance.listCreditOverrides({ customerCode });
      expect(used).toMatchObject({
        id: override.id,
        status: "used",
        usedRef: shipped.despatchNo,
        reason: "Cheque received, clearing Monday",
      });
      // Used once: the next despatch is refused again, and a used override stays on record.
      expect((yield* ship(second).pipe(Effect.flip))._tag).toBe("InvalidState");
      const cancelUsed = yield* finance.cancelCreditOverride({ id: override.id }).pipe(Effect.flip);
      expect(cancelUsed._tag).toBe("InvalidState");

      // An open one can be cancelled, and then lets nothing through.
      const spare = yield* finance.createCreditOverride({
        customerCode,
        kind: "despatch",
        reason: "ZZ",
      });
      const cancelled = yield* finance.cancelCreditOverride({ id: spare.id });
      expect(cancelled).toMatchObject({ status: "cancelled", cancelledBy: "ZZ Test" });
      expect((yield* ship(second).pipe(Effect.flip))._tag).toBe("InvalidState");
    }),
  );

  it.effect("a credit override lets one order, and the lines added to it, through", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const finance = yield* RpcTest.makeClient(FinanceRpcs);
      const entry = yield* RpcTest.makeClient(OrderEntryRpcs);
      const customerCode = yield* customer();
      const machine = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
      yield* sql`UPDATE customers SET credit_status = 'on_stop' WHERE code = ${customerCode}`;
      const enter = entry.enterSalesOrder({
        customerCode,
        lines: [
          { specNo: spec.specNo, quantity: 500, dueOn: day("2034-07-15") },
          { specNo: spec.specNo, quantity: 600, dueOn: day("2034-08-15") },
        ],
      });
      expect((yield* enter.pipe(Effect.flip))._tag).toBe("InvalidState");
      yield* finance.createCreditOverride({ customerCode, kind: "order", reason: "ZZ approved" });
      const order = yield* enter;
      expect(order.lines).toHaveLength(2);
      const [used] = yield* finance.listCreditOverrides({ customerCode, status: "used" });
      expect(used).toMatchObject({ kind: "order", usedRef: order.orderNo });
      expect((yield* enter.pipe(Effect.flip))._tag).toBe("InvalidState");
    }),
  );
});
