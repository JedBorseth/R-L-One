import { expect, layer } from "@effect/vitest";
import { type IsoDate, RlOneRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { RpcHandlers } from "../src/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/** What making goods again costs, and what order entry says about it the next time. */

const day = (s: string) => s as IsoDate;
const DUE = day("2033-06-01");

/** A Wednesday, a year of its own per run: the morning numbers cover the whole database. */
const wednesday = Effect.sync(() => {
  const year = 2200 + Math.floor(Math.random() * 7000);
  let d = 12;
  while (new Date(Date.UTC(year, 4, d)).getUTCDay() !== 3) d++;
  return { monday: day(`${year}-05-${d - 2}`), date: day(`${year}-05-${d}`), year };
});

/** An order of 1,000 shipped in full, 150 of them scrapped on a return and a job to remake them. */
const remade = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const client = yield* RpcTest.makeClient(RlOneRpcs);
  const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
  const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
  const machine = yield* fixtures.machine();
  const { specNo } = yield* fixtures.spec(customerCode, { machines: [machine] });
  const { line, order } = yield* client.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });
  const woNo = line.worksOrderNo!;
  yield* client.bookToStock({ woNo, quantity: 1000 });
  const bol = yield* client.createDespatch({
    customerCode,
    lines: [{ salesOrderLineId: line.id, quantity: 1000 }],
  });
  const { returnNo } = yield* client.recordCustomerReturn({
    despatchNo: bol.despatchNo,
    reason: "quality",
    reopenLines: true,
    lines: [{ despatchLineId: bol.lines[0]!.id, quantity: 150, disposition: "scrap" }],
  });
  const made = yield* client.makeReturnReplacements({ returnNo, dueOn: DUE });
  const redo = made.lines[0]!.replacementWoNo!;

  /** Board issued to a job, at 2.00 a sheet, on `on`. */
  const issue = (job: number, sheets: number, on: string) =>
    Effect.gen(function* () {
      const { partId } = yield* fixtures.boardPart();
      const palletId = yield* (yield* StockLedger).receive({
        type: "adjustment",
        partId,
        quantity: sheets,
        unitCost: 2,
        reference: "ZZ test",
      });
      yield* client.issueMaterial({ woNo: job, palletId, quantity: sheets });
      yield* sql`UPDATE material_issues SET issued_at = ${on}::date + time '10:00' WHERE wo_no = ${job}
                 AND pallet_id = ${palletId}`;
    });
  return { client, sql, customerCode, specNo, order, woNo, returnNo, redo, bol, issue };
}).pipe(Effect.orDie);

layer(testLayer(RpcHandlers), { timeout: 60_000 })("redo cost", (it) => {
  it.effect("costs a return's remake, and the job split off it, in the week board was issued", () =>
    Effect.gen(function* () {
      const { client, customerCode, order, woNo, returnNo, redo, issue } = yield* remade;
      const { monday, date, year } = yield* wednesday;
      // A split of the remake makes the same goods again.
      const split = yield* client.splitWorksOrder({ woNo: redo, quantity: 50 });
      yield* issue(redo, 30, date);
      yield* issue(split.woNo, 10, date);
      // The job says what it makes again, and so does its split; the first run is no redo.
      const redoOf = { source: "return", sourceNo: returnNo, reason: "quality" };
      for (const job of [redo, split.woNo]) {
        expect((yield* client.getWorksOrder({ woNo: job })).redoFor).toMatchObject({
          ...redoOf,
          originalWoNo: woNo,
        });
      }
      expect((yield* client.getWorksOrder({ woNo })).redoFor).toBeNull();
      // The first run's own board is no redo cost.
      const range = { from: monday, to: day(`${year}-05-31`), customerCode };
      const lines = yield* client.redoCosts(range);
      expect(lines.map((l) => [l.weekOf, l.woNo, l.material])).toEqual([
        [monday, redo, 60],
        [monday, split.woNo, 20],
      ]);
      expect(lines[0]).toMatchObject({
        source: "return",
        sourceNo: returnNo,
        reason: "Quality fault",
        customerCode,
        originalOrderNo: order.orderNo,
        originalWoNo: woNo,
        quantity: 100,
      });

      // The same money on the dashboard, for those who see costs.
      const numbers = yield* client.morningNumbers({ asOf: date });
      expect(numbers.redos).toEqual({
        week: { from: monday, jobs: 2, material: 80 },
        month: { from: `${year}-05-01`, jobs: 2, material: 80 },
      });
      const planner = yield* client.morningNumbers({ asOf: date }).pipe(asRoles(["production"]));
      expect(planner.redos).toBeNull();
      expect((yield* Effect.flip(client.redoCosts(range).pipe(asRoles(["production"]))))._tag).toBe(
        "Forbidden",
      );
    }),
  );

  it.effect("costs a redo order a complaint links, on the complaint and in the report", () =>
    Effect.gen(function* () {
      const { client, customerCode, specNo, order, returnNo, redo, issue } = yield* remade;
      const { monday, date } = yield* wednesday;
      const again = yield* client.createOrderFromSpec({ specNo, quantity: 200, dueOn: DUE });
      const reasonCode = yield* fixtures.referenceCode("complaint_reason", zz("CR"));
      const { complaintNo } = yield* client.createComplaint({
        customerCode,
        reasonCode,
        orderNo: order.orderNo,
      });
      yield* client.linkComplaint({ complaintNo, kind: "order", no: again.order.orderNo });
      yield* client.linkComplaint({ complaintNo, kind: "return", no: returnNo });
      yield* issue(again.line.worksOrderNo!, 25, date);
      // The planning board marks both: one from the return, one its complaint's order.
      const range = { from: day("2033-03-15"), to: DUE };
      const steps = [
        ...(yield* client.machineSchedule(range)).operations,
        ...(yield* client.unplannedOperations()),
      ];
      const marked = (job: number) => steps.find((o) => o.woNo === job)?.redo;
      expect([marked(redo), marked(again.line.worksOrderNo!)]).toEqual([true, true]);
      yield* issue(redo, 5, date);

      const lines = yield* client.redoCosts({ from: monday, to: date, customerCode });
      // The remake is in the return the complaint links too, and counts once.
      expect(lines.map((l) => [l.woNo, l.source, l.sourceNo, l.material])).toEqual(
        [
          [redo, "return", returnNo, 10],
          [again.line.worksOrderNo!, "complaint", complaintNo, 50],
        ].sort((a, b) => Number(a[0]) - Number(b[0])),
      );
      const materials = (c: { links: ReadonlyArray<{ kind: string; material: number | null }> }) =>
        c.links.map((l) => [l.kind, l.material]);
      expect(materials(yield* client.getComplaint({ complaintNo }))).toEqual([
        ["return", 10],
        ["order", 50],
      ]);
      expect(
        materials(yield* client.getComplaint({ complaintNo }).pipe(asRoles(["production"]))),
      ).toEqual([
        ["return", null],
        ["order", null],
      ]);
    }),
  );

  it.effect(
    "lists a redo with nothing issued in the week it was raised, until it is cancelled",
    () =>
      Effect.gen(function* () {
        const { client, customerCode, redo } = yield* remade;
        const { raisedOn } = yield* client.getWorksOrder({ woNo: redo }).pipe(
          Effect.map((job) => ({
            raisedOn: day(
              new Intl.DateTimeFormat("en-CA", { timeZone: "America/Vancouver" }).format(
                job.createdAt,
              ),
            ),
          })),
        );
        const listed = client.redoCosts({ from: raisedOn, to: raisedOn, customerCode });
        expect((yield* listed).map((l) => [l.woNo, l.material])).toEqual([[redo, 0]]);
        yield* client.cancelWorksOrder({ woNo: redo });
        expect(yield* listed).toEqual([]);
      }),
  );
});

layer(testLayer(RpcHandlers), { timeout: 60_000 })("an item's past problems", (it) => {
  it.effect("tells order entry of its returns, redos, complaints and last job's notes", () =>
    Effect.gen(function* () {
      const { client, sql, customerCode, specNo, order, returnNo, redo } = yield* remade;
      const preview = client
        .previewOrderLine({ specNo, versionNo: 1, customerCode, quantity: 500 })
        .pipe(Effect.map((p) => p.itemHistory));
      const before = yield* preview;
      expect(before.problemCount).toBe(2);
      expect(before.problems.map((p) => [p.kind, p.no, p.reason]).sort()).toEqual([
        ["redo", redo, "Quality fault"],
        ["return", returnNo, "Quality fault"],
      ]);
      expect(before.lastJobNote).toBeNull();

      // The complaint that links the return tells it, so it is not told twice.
      const { complaintNo } = yield* client.createComplaint({
        customerCode,
        reasonCode: yield* fixtures.referenceCode("complaint_reason", zz("CR")),
        returnNo,
      });
      yield* sql`UPDATE works_orders SET job_notes = 'ZZ watch the crease, call 604-555-0142'
                 WHERE sales_order_line_id = ${order.lines[0]!.id}`;
      const after = yield* preview;
      expect(after.problems.map((p) => [p.kind, p.no]).sort()).toEqual([
        ["complaint", complaintNo],
        ["redo", redo],
      ]);
      expect(after.lastJobNote?.note).toBe("ZZ watch the crease, call 604-555-0142");

      // Another item of the customer has no such history.
      const { specNo: other } = yield* fixtures.spec(customerCode);
      expect(
        (yield* client.previewOrderLine({
          specNo: other,
          versionNo: 1,
          customerCode,
          quantity: 500,
        })).itemHistory,
      ).toEqual({ problemCount: 0, problems: [], lastJobNote: null });
    }),
  );
});
