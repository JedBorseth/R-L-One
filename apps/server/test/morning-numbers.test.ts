import { describe, expect } from "@effect/vitest";
import {
  businessDate,
  type CustomerCode,
  carriedOver,
  type DowntimeLine,
  efficiencyOf,
  type IsoDate,
  notOnTimeText,
  onTimeRate,
  onTimeStarted,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { it as plain } from "vitest";
import { addDays } from "../src/production/Calendar.ts";
import { Sequences } from "../src/shared/index.ts";
import { weekDowntime } from "../src/summaries/MorningNumbersRepo.ts";
import { draftInvoice } from "./office-records.ts";
import {
  callOff,
  creditLines,
  issuedInvoice,
  jobToBook,
  marchOf,
  newItem,
  salesOrder,
} from "./records.ts";
import {
  asRoles,
  type Columns,
  day,
  deliveredAsShipped,
  fixtures,
  inSnapshot,
  insert,
  rpc,
  sql,
  suite,
  update,
} from "./support.ts";

let year = 1970;
/**
 * The reports cover every booking, so each test books in a year no other test does; a past one,
 * as a booking can't be dated in the future.
 */
const freshYear = () => year++;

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

/** Somebody's boxes: order lines for them, and BOLs that ship them on days of the test's choosing. */
const boxes = (taxPct?: number) =>
  Effect.gen(function* () {
    const item = yield* newItem({ machines: 2, taxPct: taxPct ?? 0 });
    const { customerCode, partId } = item;
    /** An order line due on `dueOn`; returns its id. */
    const due = (dueOn: string) =>
      salesOrder(customerCode, [{ partId, orderType: "sales_only", dueOn }], {
        orderDate: addDays(dueOn, -30),
      }).pipe(Effect.map(({ lineId }) => lineId));
    /** A BOL on `date` shipping 10 of each line (or instalment) given. */
    const ship = (
      despatchDate: string,
      lines: ReadonlyArray<readonly [lineId: number, callOffId?: number]>,
      columns: Columns = {},
    ) =>
      Effect.gen(function* () {
        const despatchNo = yield* (yield* Sequences).next("bol");
        yield* insert("despatch_notes", { despatchNo, customerCode, despatchDate, ...columns });
        for (const [salesOrderLineId, callOffId = null] of lines) {
          const line = { despatchNo, salesOrderLineId, callOffId, partId, quantity: 10 };
          yield* insert("despatch_lines", line);
        }
        return despatchNo;
      });
    /** A line of its own, shipped in full on a day. */
    const shipped = (
      deliveryMethod: "own_truck" | "pickup" | "carrier",
      shipsOn: string,
      dueOn: string,
    ) =>
      Effect.gen(function* () {
        const lineId = yield* due(dueOn);
        const despatchNo = yield* ship(shipsOn, [[lineId]], { deliveryMethod });
        yield* update("sales_order_lines", { id: lineId }, { despatchedQty: 100 });
        return { lineId, despatchNo };
      });
    return { ...item, due, ship, shipped };
  });

/** A quote with break totals, decided (won or lost) on `decidedOn`. */
const quote = (
  customerCode: string,
  status: "won" | "lost" | "sent",
  decidedOn: string,
  totals: ReadonlyArray<number>,
) =>
  Effect.gen(function* () {
    const decidedAt = status === "sent" ? null : new Date(`${decidedOn}T10:00:00-08:00`);
    const quoteNo = yield* (yield* Sequences).next("quote");
    const row = { quoteNo, quoteType: "custom", customerCode, status, decidedAt };
    const quoteId = yield* insert("quotes", row);
    for (const [i, total] of totals.entries()) {
      yield* insert("quote_breaks", { quoteId, seq: i + 1, quantity: (i + 1) * 1000, total });
    }
  });

/** So many days from today. */
const fromToday = (days: number) => day(addDays(businessDate(), days));

suite("morning numbers RPC", (it) => {
  it("works out on-time shipping, downtime, quotes won, efficiency and revenue", function* () {
    const y = freshYear();
    const { mon, at } = marchOf(y);
    const [tue, wed, thu, fri] = [1, 2, 3, 4].map((n) => addDays(mon, n)) as [
      IsoDate,
      IsoDate,
      IsoDate,
      IsoDate,
    ];
    const asOf = thu;
    const first = day(`${y}-03-01`);
    const { customerCode, partId, machines, due, ship } = yield* boxes(10);
    const [m1, m2] = machines as [string, string];
    // The quote list cannot read a quote without its inputs: leave none behind.
    yield* Effect.addFinalizer(() => sql`DELETE FROM quotes WHERE customer_code = ${customerCode}`);

    // Deliveries: this week, on time (L1, both instalments of L6) and late (L2; L4 at its
    // latest despatch); earlier this month, on time (L3). L5's only despatch was cancelled,
    // and L7 ships after asOf.
    const l1 = yield* due(tue);
    const l2 = yield* due(mon);
    const l3 = yield* due(addDays(first, 2));
    const l4 = yield* due(mon);
    const l5 = yield* due(mon);
    const l6 = yield* due(addDays(mon, 20));
    const l7 = yield* due(fri);
    yield* ship(addDays(first, 1), [[l3], [l4]]);
    yield* ship(tue, [[l1], [l6, yield* callOff(l6, 1, tue, 50)]]);
    yield* ship(wed, [[l2]]);
    yield* ship(wed, [[l5]], { status: "cancelled" });
    yield* ship(thu, [[l4], [l6, yield* callOff(l6, 2, addDays(mon, 10), 50)]]);
    yield* ship(fri, [[l7]]);
    // Shipped before the month: L8 not at all since, so it is not counted; L9 again on
    // Wednesday, so it counts once, late; of L10's instalments only the one shipped this
    // week counts, on time.
    const l8 = yield* due(`${y}-02-20`);
    const l9 = yield* due(mon);
    const l10 = yield* due(fri);
    yield* ship(`${y}-02-25`, [[l8], [l9], [l10, yield* callOff(l10, 1, `${y}-02-20`, 50)]]);
    yield* ship(wed, [[l9], [l10, yield* callOff(l10, 2, fri, 50)]]);
    // All of them went in full but L5, which is late with nothing shipped, and L11, late with
    // the rest of it still here: each counts as late once, whatever it shipped this week.
    const l11 = yield* due(tue);
    yield* ship(mon, [[l11]]);
    yield* deliveredAsShipped(customerCode);
    yield* update("sales_order_lines", { partId }, { despatchedQty: 100 });
    yield* update("sales_order_lines", { id: l5 }, { despatchedQty: 0 });
    yield* update("sales_order_lines", { id: l11 }, { despatchedQty: 10 });

    // Quotes won this week (largest break 1200) and earlier this month (300); one lost.
    yield* quote(customerCode, "won", wed, [500, 1200]);
    yield* quote(customerCode, "won", addDays(first, 1), [300]);
    yield* quote(customerCode, "lost", wed, [900]);
    yield* quote(customerCode, "sent", wed, [700]);

    // Revenue this month: 1000 issued, less a 200 credit issued; 500 still pending.
    const ofBoxes = (quantity: number) => [{ description: "ZZ boxes", quantity, price: 100 }];
    const invoiceDate = day(addDays(first, 1));
    const issued = yield* issuedInvoice(customerCode, ofBoxes(10), { invoiceDate });
    yield* draftInvoice(customerCode, ofBoxes(5), { invoiceDate: day(addDays(first, 2)) });
    const { invoiceNo } = yield* creditLines(issued.invoiceNo, [[issued.lines[0]!.id, 2]]);
    yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
    yield* update("invoices", { invoiceNo }, { invoiceDate: addDays(first, 3) });

    // Bookings: the first step finished on Tuesday (standard 0.5 h setup + 1000 at 1000 an
    // hour against 2 h booked), the second still running (0.5 h + 400 made, against 0.5 h);
    // 1.5 h down in all.
    const { woNo } = yield* rpc.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: day(addDays(mon, 20)),
    });
    const { op, operatorCode } = yield* jobToBook(woNo);
    yield* rpc.bookProduction({
      operationId: op(m1),
      operatorCode,
      goodQty: 1000,
      setupHours: 0.5,
      runHours: 1.5,
      downHours: 1,
      downtimeReasonCode: "MACHINE",
      completeOperation: true,
      bookedAt: at(tue),
    });
    yield* rpc.bookProduction({
      operationId: op(m2),
      operatorCode,
      goodQty: 400,
      runHours: 0.5,
      downHours: 0.5,
      downtimeReasonCode: "FORKLIFT",
      bookedAt: at(wed),
    });

    const numbers = yield* rpc.morningNumbers({ asOf });
    expect(numbers.onTime).toEqual({
      week: { from: mon, delivered: 7, onTime: 4, overdue: 2, carriedOver: 0, rate: 0.4444 },
      month: { from: first, delivered: 8, onTime: 5, overdue: 2, carriedOver: 0, rate: 0.5 },
    });
    // The report the tile opens lists the same deliveries, each once, the late lines with some
    // still to ship among them.
    for (const figure of [numbers.onTime!.week, numbers.onTime!.month]) {
      const listed = yield* rpc.onTimeDeliveries({ from: figure.from, to: asOf });
      const counted = (result: string) => listed.filter((l) => l.result === result).length;
      expect(listed.length).toBe(figure.delivered + figure.overdue);
      expect(new Set(listed.map((l) => `${l.salesOrderLineId}/${l.callOffId}`)).size).toBe(
        listed.length,
      );
      expect([counted("on_time"), counted("not_shipped")]).toEqual([figure.onTime, figure.overdue]);
    }
    const week = yield* rpc.onTimeDeliveries({ from: mon, to: asOf });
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
    const nobodys = { from: mon, to: asOf, customerCode: yield* fixtures.customer() };
    expect(yield* rpc.onTimeDeliveries(nobodys)).toEqual([]);
    expect(numbers.downtime).toEqual({
      from: mon,
      hours: 1.5,
      stops: 2,
      topReason: { code: "MACHINE", description: "Machine issues", hours: 1 },
      worstMachine: { code: m1, description: "Test machine", hours: 1 },
    });
    expect(numbers.quotesWon).toEqual({
      week: { from: mon, count: 1, value: 1200 },
      month: { from: first, count: 2, value: 1500 },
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
    const report = yield* rpc.productionEfficiency({
      from: numbers.efficiency.from,
      to: numbers.efficiency.to,
    });
    expect(efficiencyOf(report.lines).rate).toBe(numbers.efficiency.rate);
    expect(numbers.revenuePerLabourHour).toMatchObject({
      from: first,
      revenue: 800,
      labourHours: 4,
      value: 200,
    });

    // A planner sees hours but no sales figures; a reader with no despatch view no on-time.
    const planner = yield* rpc.morningNumbers({ asOf }).pipe(asRoles(["production"]));
    expect(planner).toMatchObject({ quotesWon: null, revenuePerLabourHour: null });
    expect(planner.onTime).not.toBeNull();
    expect(planner.efficiency).toEqual(numbers.efficiency);
    const floor = yield* rpc.morningNumbers({ asOf }).pipe(asRoles(["shopfloor"]));
    expect(floor.revenuePerLabourHour).toBeNull();
    expect(floor.downtime).toEqual(numbers.downtime);

    // A late line counts as late until it ships, however far off the week.
    const nextYear = rpc.morningNumbers({ asOf: day(`${y + 1}-03-12`) });
    const late = yield* nextYear;
    expect(late.onTime?.week).toMatchObject({
      delivered: 0,
      overdue: 2,
      carriedOver: 2,
      rate: null,
    });
    yield* update("sales_order_lines", { partId }, { status: "complete" });
    // Nothing at all in another far-off week: no rates, no shares.
    const empty = yield* nextYear;
    expect(empty.onTime?.week).toMatchObject({ delivered: 0, rate: null });
    expect(empty.downtime).toMatchObject({ hours: 0, topReason: null, worstMachine: null });
    expect(empty.efficiency).toMatchObject({ operations: 0, actualHours: 0, rate: null });
    expect(empty.quotesWon?.week).toMatchObject({ count: 0, value: 0 });
    expect(empty.revenuePerLabourHour).toMatchObject({ revenue: 0, labourHours: 0, value: null });
  });

  // In a snapshot: the tile and the report read every customer's, and other files ship meanwhile.
  it.within(inSnapshot)(
    "counts the same loads in the tile, the report and over the shipped lines",
    function* () {
      const { mon } = marchOf(freshYear());
      const asOf = day(addDays(mon, 3));
      const { customerCode, due, shipped } = yield* boxes();
      /**
       * The rows the report lists of these lines, once it and the share over the shipped lines
       * agree with the tile's two figures.
       */
      const listed = Effect.gen(function* () {
        const { onTime } = yield* rpc.morningNumbers({ asOf });
        for (const figure of [onTime!.week, onTime!.month]) {
          const rows = yield* rpc.onTimeDeliveries({ from: figure.from, to: asOf });
          expect([
            rows.length,
            rows.filter((r) => r.result === "on_time").length,
            rows.filter((r) => r.result === "not_shipped").length,
          ]).toEqual([figure.delivered + figure.overdue, figure.onTime, figure.overdue]);
          const { share } = yield* rpc.despatchTimingCounts({ from: figure.from, to: asOf });
          expect(share).toMatchObject({
            onTime: figure.onTime,
            counted: figure.delivered + figure.overdue,
          });
        }
        const { from } = onTime!.week;
        const rows = yield* rpc.onTimeDeliveries({ from, to: asOf, customerCode });
        return {
          delivered: onTime!.week.delivered,
          onTime: onTime!.week.onTime,
          rows: new Map(rows.map((r) => [r.salesOrderLineId, [r.result, r.deliveredOn]])),
          whys: rows.flatMap((r) => (r.why ? [notOnTimeText(r.why)] : [])),
        };
      });

      // Nobody else ships in this year. Ours, not due yet, and nobody has said they arrived.
      const far = "2300-03-01";
      const driven = yield* shipped("own_truck", mon, far);
      yield* shipped("pickup", mon, far);
      expect(yield* listed).toEqual({ delivered: 0, onTime: 0, rows: new Map(), whys: [] });

      // Once due, such a load is late in both; a carrier's counts by its ship date.
      const overdue = yield* shipped("own_truck", mon, mon);
      const carried = yield* shipped("carrier", mon, mon);
      expect(yield* listed).toEqual({
        delivered: 2,
        onTime: 1,
        rows: new Map([
          [overdue.lineId, ["late", null]],
          [carried.lineId, ["on_time", mon]],
        ]),
        whys: ["On no trip yet"],
      });

      // One due and never shipped counts against all three, on no BOL.
      const waiting = yield* due(mon);
      const short = yield* listed;
      expect(short).toMatchObject({ delivered: 2, onTime: 1 });
      expect(short.rows.get(waiting)).toEqual(["not_shipped", null]);
      // Of one order the share is that order's; of one BOL, or the late ones alone, there is none.
      const shareOf = (input: { lateOnly?: true; despatchNo?: number }) =>
        rpc
          .despatchTimingCounts({
            customerCode: customerCode as CustomerCode,
            from: mon,
            to: asOf,
            ...input,
          })
          .pipe(Effect.map((counts) => counts.share));
      expect(yield* shareOf({})).toMatchObject({ onTime: 1, counted: 3 });
      expect(yield* shareOf({ lateOnly: true })).toBeNull();
      expect(yield* shareOf({ despatchNo: carried.despatchNo })).toBeNull();

      // Signed for, the first is on time in both.
      const { despatchNo } = driven;
      yield* update("despatch_notes", { despatchNo }, { proofOnFileAt: new Date() });
      const signed = yield* listed;
      expect(signed).toMatchObject({ delivered: 3, onTime: 2 });
      expect(signed.rows.get(driven.lineId)).toEqual(["on_time", mon]);
    },
  );

  it.within(inSnapshot)("counts up to today when asked for days still to come", function* () {
    const on = fromToday;
    const { due, shipped, ...item } = yield* boxes();
    const customerCode = item.customerCode as CustomerCode;
    // Settled by today: one on time, and one due yesterday with nothing shipped.
    const { lineId: arrived } = yield* shipped("carrier", on(-1), on(-1));
    const short = yield* due(on(-1));
    // Due within the days asked for, but not by today: on our truck, not shipped, dated ahead.
    yield* shipped("own_truck", on(0), on(3));
    yield* due(on(3));
    yield* shipped("carrier", on(5), on(3));

    for (const to of [on(0), on(9)]) {
      const rows = yield* rpc.onTimeDeliveries({ from: on(-1), to, customerCode });
      expect(rows.map((r) => [r.salesOrderLineId, r.result, r.daysLate])).toEqual([
        [arrived, "on_time", 0],
        [short, "not_shipped", 1],
      ]);
      const { share } = yield* rpc.despatchTimingCounts({ customerCode, from: on(-1), to });
      expect(share).toEqual({ onTime: 1, counted: 2, carriedOver: 0, started: true });
    }

    // So does the tile: asked ahead, no more is late than today, and the report agrees.
    const now = (yield* rpc.morningNumbers({ asOf: on(0) })).onTime!;
    const ahead = (yield* rpc.morningNumbers({ asOf: on(40) })).onTime!;
    expect(ahead.month).toMatchObject({ delivered: 0, overdue: now.month.overdue });
    const report = yield* rpc.onTimeDeliveries({ from: ahead.month.from, to: on(40) });
    expect(report.length).toBe(ahead.month.overdue);
  });

  it.within(inSnapshot)(
    "gives no share for days that haven't started, and still lists what is late",
    function* () {
      const on = fromToday;
      const { due, ...item } = yield* boxes();
      const customerCode = item.customerCode as CustomerCode;
      const short = yield* due(on(-1));

      // From today on there is a share, with one late and none on time; from tomorrow there is none.
      for (const [from, started] of [
        [on(0), true],
        [on(1), false],
      ] as const) {
        const input = { customerCode, from, to: on(9) };
        const { share } = yield* rpc.despatchTimingCounts(input);
        expect(share).toEqual({ onTime: 0, counted: 1, carriedOver: 1, started });
        expect(onTimeStarted(from)).toBe(started);
        const rows = yield* rpc.onTimeDeliveries(input);
        expect(rows.map((r) => [r.salesOrderLineId, r.result])).toEqual([[short, "not_shipped"]]);
      }

      // Asked for a day whose week and month are both ahead, the tile has neither share.
      const { week, month } = (yield* rpc.morningNumbers({ asOf: on(40) })).onTime!;
      expect([week.overdue > 0, week.rate, month.rate]).toEqual([true, null, null]);
    },
  );

  it.within(inSnapshot)("doesn't open a new month at 0% for what was late before it", function* () {
    const y = freshYear();
    const [first, second] = [day(`${y}-01-01`), day(`${y}-01-02`)];
    const { due, shipped } = yield* boxes();
    yield* due(addDays(first, -2));

    /** The month's rate on the 2nd, once the tile, the report and the shipped lines agree on it. */
    const january = Effect.gen(function* () {
      const { month } = (yield* rpc.morningNumbers({ asOf: second })).onTime!;
      const rows = yield* rpc.onTimeDeliveries({ from: first, to: second });
      const { share } = yield* rpc.despatchTimingCounts({ from: first, to: second });
      const figure = {
        onTime: rows.filter((r) => r.result === "on_time").length,
        counted: rows.length,
        carriedOver: rows.filter((r) => carriedOver(r, first)).length,
      };
      expect(share).toEqual({ ...figure, started: true });
      expect({
        onTime: month.onTime,
        counted: month.delivered + month.overdue,
        carriedOver: month.carriedOver,
      }).toEqual(figure);
      const rate = onTimeRate(first, figure);
      expect(month.rate).toBe(rate === null ? null : Math.round(rate * 10_000) / 10_000);
      return { ...figure, rate };
    });

    // Nobody else ships in this year: all there is was due in December.
    const empty = yield* january;
    expect(empty.carriedOver).toBeGreaterThanOrEqual(1);
    expect(empty).toMatchObject({ onTime: 0, counted: empty.carriedOver, rate: null });

    // Once January has a delivery of its own there is a figure, and they count against it.
    yield* shipped("carrier", first, first);
    expect(yield* january).toEqual({
      onTime: 1,
      counted: empty.carriedOver + 1,
      carriedOver: empty.carriedOver,
      rate: 1 / (empty.carriedOver + 1),
    });

    // One due in January and not shipped is January's own.
    yield* due(first);
    expect(yield* january).toMatchObject({
      counted: empty.carriedOver + 2,
      carriedOver: empty.carriedOver,
    });
  });

  it.rolledBack(
    "keeps the revenue target in the company settings, for those who see prices",
    function* () {
      const settings = yield* rpc.getCompanySettings();
      const { updatedAt: _u, revenuePerLabourHourTarget: _t, ...fields } = settings;
      const saved = yield* rpc.updateCompanySettings({
        ...fields,
        revenuePerLabourHourTarget: 175,
      });
      expect(saved.revenuePerLabourHourTarget).toBe(175);
      // Saving without the field keeps it.
      expect((yield* rpc.updateCompanySettings(fields)).revenuePerLabourHourTarget).toBe(175);
      const numbers = yield* rpc.morningNumbers({ asOf: day("2399-03-12") });
      expect(numbers.revenuePerLabourHour?.target).toBe(175);
      const hidden = yield* rpc.getCompanySettings().pipe(asRoles(["production"]));
      expect(hidden.revenuePerLabourHourTarget).toBeNull();
      const cleared = yield* rpc.updateCompanySettings({
        ...fields,
        revenuePerLabourHourTarget: null,
      });
      expect(cleared.revenuePerLabourHourTarget).toBeNull();
      // The stock board overage is kept the same way.
      const { stockBoardOveragePct: _o, ...rest } = fields;
      expect(
        (yield* rpc.updateCompanySettings({ ...rest, stockBoardOveragePct: 7.5 }))
          .stockBoardOveragePct,
      ).toBe(7.5);
      expect((yield* rpc.updateCompanySettings(rest)).stockBoardOveragePct).toBe(7.5);
    },
  );
});
