import { describe, expect, layer } from "@effect/vitest";
import {
  CompanyRpcs,
  type DowntimeLine,
  efficiencyOf,
  InvoiceRpcs,
  type IsoDate,
  ProductionReportRpcs,
  ProductionRpcs,
  SummaryRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { it as plain } from "vitest";
import { CompanyHandlers } from "../src/company/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionReportHandlers } from "../src/production/reportHandlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { weekDowntime } from "../src/summaries/MorningNumbersRepo.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

const day = (value: string) => value as IsoDate;

let year = 1970;
/**
 * The reports cover every booking, so each test books in a year no other test does; a past one,
 * as a booking can't be dated in the future.
 */
const freshYear = () => String(year++);

/** 10:00 on a business day (Vancouver, PST in March). */
const at = (date: string, hour = 10) =>
  new Date(`${date}T${String(hour).padStart(2, "0")}:00:00-08:00`);

const downLine = (patch: Partial<DowntimeLine>): DowntimeLine => ({
  day: day("2300-03-07"),
  machineCode: "ZZA",
  machineDescription: "ZZ press",
  reasonCode: null,
  reasonDescription: null,
  operatorCode: null,
  operatorName: null,
  woNo: 1,
  seq: 10,
  operationCode: null,
  customerPo: "",
  partNo: "ZZP",
  downHours: 0,
  stops: 1,
  downCost: null,
  noLabourRate: false,
  ...patch,
});

describe("weekDowntime", () => {
  plain("totals the week and names the top reason and the worst machine", () => {
    const week = weekDowntime(day("2300-03-06"), [
      downLine({ machineCode: "ZZA", reasonCode: "JAM", reasonDescription: "Jam", downHours: 1 }),
      downLine({ machineCode: "ZZB", machineDescription: "ZZ cutter", downHours: 0.75 }),
      downLine({ machineCode: "ZZB", machineDescription: "ZZ cutter", downHours: 0.75 }),
      downLine({
        machineCode: "ZZA",
        reasonCode: "JAM",
        reasonDescription: "Jam",
        downHours: 0.25,
      }),
    ]);
    expect(week).toEqual({
      from: "2300-03-06",
      hours: 2.75,
      stops: 4,
      // Down hours with no reason are their own share: 1.5 h beats Jam's 1.25 h.
      topReason: { code: null, description: "No reason given", hours: 1.5 },
      worstMachine: { code: "ZZB", description: "ZZ cutter", hours: 1.5 },
    });
  });
});

/** An order line for `partId` due on `dueOn`; returns its id. */
const orderLine = (customerCode: string, partId: number, dueOn: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, order_date, status)
      VALUES (${orderNo}, ${customerCode}, ${dueOn}::date - 30, 'open')
    `;
    const rows = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                     due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', 100, 1, ${dueOn}::date)
      RETURNING id
    `;
    return rows[0]!.id;
  }).pipe(Effect.orDie);

/** A despatch note on `date` shipping 10 of each line (or instalment) given. */
const despatch = (
  customerCode: string,
  partId: number,
  date: string,
  lines: ReadonlyArray<{ readonly lineId: number; readonly callOffId?: number }>,
  status: "confirmed" | "cancelled" = "confirmed",
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [note] = yield* sql<{ despatchNo: number }>`
      INSERT INTO despatch_notes (despatch_no, customer_code, despatch_date, status)
      VALUES (next_number('bol'), ${customerCode}, ${date}::date, ${status})
      RETURNING despatch_no AS "despatchNo"
    `;
    for (const line of lines) {
      yield* sql`
        INSERT INTO despatch_lines (despatch_no, sales_order_line_id, part_id, quantity,
                                    call_off_id)
        VALUES (${note!.despatchNo}, ${line.lineId}, ${partId}, 10, ${line.callOffId ?? null})
      `;
    }
  }).pipe(Effect.orDie);

/** A quote with break totals, decided (won or lost) at 10:00 on `decidedOn`. */
const quote = (
  customerCode: string,
  status: "won" | "lost" | "sent",
  decidedOn: string,
  totals: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO quotes (quote_no, quote_type, customer_code, status, decided_at)
      VALUES (next_number('quote'), 'custom', ${customerCode}, ${status},
              ${status === "sent" ? null : at(decidedOn)})
      RETURNING id
    `;
    for (const [i, total] of totals.entries()) {
      yield* sql`
        INSERT INTO quote_breaks (quote_id, seq, quantity, total)
        VALUES (${row!.id}, ${i + 1}, ${(i + 1) * 1000}, ${total})
      `;
    }
  }).pipe(Effect.orDie);

layer(
  testLayer(
    Layer.mergeAll(
      SummaryHandlers,
      ProductionHandlers,
      ProductionReportHandlers,
      InvoiceHandlers,
      CompanyHandlers,
    ),
  ),
)("morning numbers RPC", (it) => {
  it.effect("works out on-time shipping, downtime, quotes won, efficiency and revenue", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const summaries = yield* RpcTest.makeClient(SummaryRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
      const y = freshYear();
      let m = 8;
      while (new Date(Date.UTC(Number(y), 2, m)).getUTCDay() !== 1) m++;
      const mon = `${y}-03-${String(m).padStart(2, "0")}`;
      const [tue, wed, thu, fri] = [1, 2, 3, 4].map((d) => addDays(mon, d));
      const asOf = thu!;
      const march = (d: number) => `${y}-03-${String(d).padStart(2, "0")}`;

      const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 10 });
      const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
      const m1 = yield* fixtures.machine();
      const m2 = yield* fixtures.machine();
      const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      // The quote list cannot read a quote without its inputs: leave none behind.
      yield* Effect.addFinalizer(() =>
        sql`DELETE FROM quotes WHERE customer_code = ${customerCode}`.pipe(Effect.orDie),
      );

      // Deliveries: this week, on time (L1, both instalments of L6) and late (L2; L4 at its
      // latest despatch); earlier this month, on time (L3). L5's only despatch was cancelled,
      // and L7 ships after asOf.
      const l1 = yield* orderLine(customerCode, partId, tue!);
      const l2 = yield* orderLine(customerCode, partId, mon);
      const l3 = yield* orderLine(customerCode, partId, march(3));
      const l4 = yield* orderLine(customerCode, partId, mon);
      const l5 = yield* orderLine(customerCode, partId, mon);
      const l6 = yield* orderLine(customerCode, partId, addDays(mon, 20));
      const l7 = yield* orderLine(customerCode, partId, fri!);
      const callOffs = yield* sql<{ id: number }>`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
        VALUES (${l6}, 1, ${tue!}::date, 50), (${l6}, 2, ${addDays(mon, 10)}::date, 50)
        RETURNING id
      `.pipe(Effect.orDie);
      yield* despatch(customerCode, partId, march(2), [{ lineId: l3 }, { lineId: l4 }]);
      yield* despatch(customerCode, partId, tue!, [
        { lineId: l1 },
        { lineId: l6, callOffId: callOffs[0]!.id },
      ]);
      yield* despatch(customerCode, partId, wed!, [{ lineId: l2 }]);
      yield* despatch(customerCode, partId, wed!, [{ lineId: l5 }], "cancelled");
      yield* despatch(customerCode, partId, thu!, [
        { lineId: l4 },
        { lineId: l6, callOffId: callOffs[1]!.id },
      ]);
      yield* despatch(customerCode, partId, fri!, [{ lineId: l7 }]);
      // Shipped before the month: L8 not at all since, so it is not counted; L9 again on
      // Wednesday, so it counts once, late; of L10's instalments only the one shipped this
      // week counts, on time.
      const february = `${y}-02-25`;
      const l8 = yield* orderLine(customerCode, partId, `${y}-02-20`);
      const l9 = yield* orderLine(customerCode, partId, mon);
      const l10 = yield* orderLine(customerCode, partId, fri!);
      const l10CallOffs = yield* sql<{ id: number }>`
        INSERT INTO sales_order_call_offs (sales_order_line_id, seq, due_on, quantity)
        VALUES (${l10}, 1, ${`${y}-02-20`}::date, 50), (${l10}, 2, ${fri!}::date, 50)
        RETURNING id
      `.pipe(Effect.orDie);
      yield* despatch(customerCode, partId, february, [
        { lineId: l8 },
        { lineId: l9 },
        { lineId: l10, callOffId: l10CallOffs[0]!.id },
      ]);
      yield* despatch(customerCode, partId, wed!, [
        { lineId: l9 },
        { lineId: l10, callOffId: l10CallOffs[1]!.id },
      ]);
      // All of them went in full but L5, which is late with nothing shipped, and L11, late with
      // the rest of it still here: each counts as late once, whatever it shipped this week.
      const l11 = yield* orderLine(customerCode, partId, tue!);
      yield* despatch(customerCode, partId, mon, [{ lineId: l11 }]);
      yield* sql`
        UPDATE sales_order_lines SET despatched_qty = CASE WHEN id = ${l11} THEN 10 ELSE quantity END
        WHERE part_id = ${partId} AND id <> ${l5}
      `.pipe(Effect.orDie);

      // Quotes won this week (largest break 1200) and earlier this month (300); one lost.
      yield* quote(customerCode, "won", wed!, [500, 1200]);
      yield* quote(customerCode, "won", march(2), [300]);
      yield* quote(customerCode, "lost", wed!, [900]);
      yield* quote(customerCode, "sent", wed!, [700]);

      // Revenue this month: 1000 issued, less a 200 credit issued; 500 still pending.
      const manual = (invoiceDate: string, quantity: number) =>
        invoices.createManualInvoice({
          customerCode,
          invoiceDate: day(invoiceDate),
          lines: [{ description: "ZZ boxes", quantity, price: 100 }],
        });
      const issued = yield* manual(march(2), 10);
      yield* manual(march(3), 5);
      yield* invoices.issueInvoices({ invoiceNos: [issued.invoiceNo] });
      const credit = yield* invoices.createCreditNote({
        invoiceNo: issued.invoiceNo,
        narrative: "ZZ damaged",
        goodsBack: "not_returned",
        lines: [{ invoiceLineId: issued.lines[0]!.id, quantity: 2 }],
      });
      yield* invoices.issueInvoices({ invoiceNos: [credit.invoiceNo] });
      yield* sql`
        UPDATE invoices SET invoice_date = ${march(4)}::date WHERE invoice_no = ${credit.invoiceNo}
      `.pipe(Effect.orDie);

      // Bookings: the first step finished on Tuesday (standard 0.5 h setup + 1000 at 1000 an
      // hour against 2 h booked), the second still running (0.5 h + 400 made, against 0.5 h);
      // 1.5 h down in all.
      const job = yield* production.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: day(addDays(mon, 20)),
      });
      const op1 = job.operations.find((o) => o.machineCode === m1)!.id;
      const op2 = job.operations.find((o) => o.machineCode === m2)!.id;
      const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
      yield* production.bookProduction({
        operationId: op1,
        operatorCode,
        goodQty: 1000,
        setupHours: 0.5,
        runHours: 1.5,
        downHours: 1,
        downtimeReasonCode: "MACHINE",
        completeOperation: true,
        bookedAt: at(tue!),
      });
      yield* production.bookProduction({
        operationId: op2,
        operatorCode,
        goodQty: 400,
        runHours: 0.5,
        downHours: 0.5,
        downtimeReasonCode: "FORKLIFT",
        bookedAt: at(wed!),
      });

      const numbers = yield* summaries.morningNumbers({ asOf: day(asOf) });
      expect(numbers.onTime).toEqual({
        week: { from: mon, delivered: 7, onTime: 4, overdue: 2, rate: 0.4444 },
        month: { from: march(1), delivered: 8, onTime: 5, overdue: 2, rate: 0.5 },
      });
      // The report the tile opens lists the same deliveries, each once, the late lines with some
      // still to ship among them.
      for (const figure of [numbers.onTime!.week, numbers.onTime!.month]) {
        const listed = yield* summaries.onTimeDeliveries({ from: figure.from, to: day(asOf) });
        const counted = (result: string) => listed.filter((l) => l.result === result).length;
        expect(listed.length).toBe(figure.delivered + figure.overdue);
        expect(new Set(listed.map((l) => `${l.salesOrderLineId}/${l.callOffId}`)).size).toBe(
          listed.length,
        );
        expect([counted("on_time"), counted("not_shipped")]).toEqual([
          figure.onTime,
          figure.overdue,
        ]);
      }
      const week = yield* summaries.onTimeDeliveries({ from: day(mon), to: day(asOf) });
      const of = (lineId: number) =>
        week
          .filter((l) => l.salesOrderLineId === lineId)
          .map((l) => [l.result, l.shippedOn, l.toShip, l.daysLate]);
      expect(of(l1)).toEqual([["on_time", tue, 0, 0]]);
      expect(of(l4)).toEqual([["late", thu, 0, 3]]);
      expect(of(l5)).toEqual([["not_shipped", null, 100, 3]]);
      expect(of(l11)).toEqual([["not_shipped", null, 90, 2]]);
      expect(of(l6).length).toBe(2);
      expect(of(l8)).toEqual([]);
      const nobody = yield* fixtures.customer();
      expect(
        yield* summaries.onTimeDeliveries({
          from: day(mon),
          to: day(asOf),
          customerCode: nobody,
        }),
      ).toEqual([]);
      expect(numbers.downtime).toEqual({
        from: mon,
        hours: 1.5,
        stops: 2,
        topReason: { code: "MACHINE", description: "Machine issues", hours: 1 },
        worstMachine: { code: m1, description: "Test machine", hours: 1 },
      });
      expect(numbers.quotesWon).toEqual({
        week: { from: mon, count: 1, value: 1200 },
        month: { from: march(1), count: 2, value: 1500 },
      });
      expect(numbers.efficiency).toEqual({
        from: addDays(asOf, -6),
        to: asOf,
        operations: 2,
        standardHours: 2.4,
        actualHours: 2.5,
        rate: 0.96,
      });
      // The report the tile opens, for the same days, comes to the same.
      const reports = yield* RpcTest.makeClient(ProductionReportRpcs);
      const report = yield* reports.productionEfficiency({
        from: numbers.efficiency.from,
        to: numbers.efficiency.to,
      });
      expect(efficiencyOf(report.lines).rate).toBe(numbers.efficiency.rate);
      expect(numbers.revenuePerLabourHour).toMatchObject({
        from: march(1),
        revenue: 800,
        labourHours: 4,
        value: 200,
      });

      // A planner sees hours but no sales figures; a reader with no despatch view no on-time.
      const planner = yield* summaries
        .morningNumbers({ asOf: day(asOf) })
        .pipe(asRoles(["production"]));
      expect(planner.quotesWon).toBeNull();
      expect(planner.revenuePerLabourHour).toBeNull();
      expect(planner.onTime).not.toBeNull();
      expect(planner.efficiency).toEqual(numbers.efficiency);
      const floor = yield* summaries
        .morningNumbers({ asOf: day(asOf) })
        .pipe(asRoles(["shopfloor"]));
      expect(floor.revenuePerLabourHour).toBeNull();
      expect(floor.downtime).toEqual(numbers.downtime);

      // A late line counts as late until it ships, however far off the week.
      const late = yield* summaries.morningNumbers({ asOf: day(`${Number(y) + 1}-03-12`) });
      expect(late.onTime?.week).toMatchObject({ delivered: 0, overdue: 2, rate: 0 });
      yield* sql`UPDATE sales_order_lines SET status = 'complete' WHERE part_id = ${partId}`.pipe(
        Effect.orDie,
      );
      // Nothing at all in another far-off week: no rates, no shares.
      const empty = yield* summaries.morningNumbers({ asOf: day(`${Number(y) + 1}-03-12`) });
      expect(empty.onTime?.week).toMatchObject({ delivered: 0, rate: null });
      expect(empty.downtime).toMatchObject({ hours: 0, topReason: null, worstMachine: null });
      expect(empty.efficiency).toMatchObject({ operations: 0, actualHours: 0, rate: null });
      expect(empty.quotesWon?.week).toMatchObject({ count: 0, value: 0 });
      expect(empty.revenuePerLabourHour).toMatchObject({ revenue: 0, labourHours: 0, value: null });
    }),
  );

  it.effect("keeps the revenue target in the company settings, for those who see prices", () =>
    rolledBack(
      Effect.gen(function* () {
        const company = yield* RpcTest.makeClient(CompanyRpcs);
        const summaries = yield* RpcTest.makeClient(SummaryRpcs);
        const settings = yield* company.getCompanySettings();
        const { updatedAt: _u, revenuePerLabourHourTarget: _t, ...fields } = settings;
        const saved = yield* company.updateCompanySettings({
          ...fields,
          revenuePerLabourHourTarget: 175,
        });
        expect(saved.revenuePerLabourHourTarget).toBe(175);
        // Saving without the field keeps it.
        const kept = yield* company.updateCompanySettings(fields);
        expect(kept.revenuePerLabourHourTarget).toBe(175);
        const numbers = yield* summaries.morningNumbers({ asOf: day("2399-03-12") });
        expect(numbers.revenuePerLabourHour?.target).toBe(175);
        const hidden = yield* company.getCompanySettings().pipe(asRoles(["production"]));
        expect(hidden.revenuePerLabourHourTarget).toBeNull();
        const cleared = yield* company.updateCompanySettings({
          ...fields,
          revenuePerLabourHourTarget: null,
        });
        expect(cleared.revenuePerLabourHourTarget).toBeNull();
        // The stock board overage is kept the same way.
        const { stockBoardOveragePct: _o, ...rest } = fields;
        expect(
          (yield* company.updateCompanySettings({ ...rest, stockBoardOveragePct: 7.5 }))
            .stockBoardOveragePct,
        ).toBe(7.5);
        expect((yield* company.updateCompanySettings(rest)).stockBoardOveragePct).toBe(7.5);
      }),
    ),
  );
});
