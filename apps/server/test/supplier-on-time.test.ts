import { expect, layer } from "@effect/vitest";
import { type IsoDate, SummaryRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { SummaryHandlers } from "../src/summaries/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * Supplier on-time. Each test asks about suppliers of its own, as at 15 March of a year far
 * ahead, so February is last month and receipts elsewhere in the database stay out of it.
 */
const randomYear = () => String(2100 + Math.floor(Math.random() * 7800));

interface Line {
  readonly dueOn: string | null;
  readonly orderedOn?: string;
  readonly status: "open" | "part_received" | "complete" | "cancelled";
  /** Receipts of 10 each: a day, or a cancelled one. */
  readonly receipts?: ReadonlyArray<string | { readonly cancelled: string }>;
  readonly category?: "raw_material" | "out_work";
}

/** A purchase order of one line, 1 January unless `orderedOn`, with its goods receipts. */
const purchase = (supplierCode: string, year: string, line: Line) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const poStatus = line.status === "part_received" ? "open" : line.status;
    const [po] = yield* sql<{ poNo: number }>`
      INSERT INTO purchase_orders (po_no, type, category, supplier_code, order_date, status)
      VALUES (next_number('purchase'), 'sundry', ${line.category ?? "raw_material"},
              ${supplierCode}, ${`${year}-${line.orderedOn ?? "01-01"}`}::date, ${poStatus})
      RETURNING po_no AS "poNo"
    `;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO purchase_order_lines (po_no, line_no, description, quantity, due_on, status)
      VALUES (${po!.poNo}, 1, 'ZZ goods', 100,
              ${line.dueOn === null ? null : `${year}-${line.dueOn}`}::date, ${line.status})
      RETURNING id
    `;
    for (const receipt of line.receipts ?? []) {
      const cancelled = typeof receipt !== "string";
      const on = `${year}-${cancelled ? receipt.cancelled : receipt}`;
      const [grn] = yield* sql<{ grnNo: number }>`
        INSERT INTO goods_receipts (grn_no, po_no, received_on, cancelled_at)
        VALUES (next_number('grn'), ${po!.poNo}, ${on}::date, ${cancelled ? new Date() : null})
        RETURNING grn_no AS "grnNo"
      `;
      yield* sql`
        INSERT INTO goods_receipt_lines (grn_no, po_line_id, quantity)
        VALUES (${grn!.grnNo}, ${row!.id}, 10)
      `;
    }
  }).pipe(Effect.orDie);

layer(testLayer(SummaryHandlers))("supplier on-time", (it) => {
  it.effect(
    "counts lines on time, late, part delivered, overdue and with no due date",
    () =>
      Effect.gen(function* () {
        const y = randomYear();
        const asOf = `${y}-03-15` as IsoDate;
        const client = yield* RpcTest.makeClient(SummaryRpcs);
        const code = yield* fixtures.supplier();
        const add = (line: Line) => purchase(code, y, line);

        // This month: on its due date (9 days after ordering), and 4 days late.
        yield* add({ dueOn: "03-10", orderedOn: "03-01", status: "complete", receipts: ["03-10"] });
        yield* add({ dueOn: "03-08", orderedOn: "03-02", status: "complete", receipts: ["03-12"] });
        // Two part deliveries: counts once, on the second, which was late by 2.
        yield* add({
          dueOn: "03-03",
          orderedOn: "03-01",
          status: "complete",
          receipts: ["03-02", "03-05"],
        });
        // Part delivered before its due date, the rest still to come: late, 5 days so far.
        yield* add({ dueOn: "03-10", status: "part_received", receipts: ["03-04"] });
        // Nothing yet, and overdue since January.
        yield* add({ dueOn: "01-15", status: "open" });
        // No due date: only its 4 days from ordering to receipt count.
        yield* add({ dueOn: null, orderedOn: "03-03", status: "complete", receipts: ["03-07"] });

        // Last month: early, on an order written up after the goods came.
        yield* add({ dueOn: "02-20", orderedOn: "02-12", status: "complete", receipts: ["02-10"] });

        // None of these count: due today or later, no due date and not in, cancelled, closed
        // with nothing received, its only receipt cancelled, received before last month.
        yield* add({ dueOn: "03-15", status: "open" });
        yield* add({ dueOn: "03-20", status: "part_received", receipts: ["03-04"] });
        yield* add({ dueOn: null, status: "open" });
        yield* add({ dueOn: "03-01", status: "cancelled" });
        yield* add({ dueOn: "03-01", status: "complete" });
        yield* add({ dueOn: "03-01", status: "complete", receipts: [{ cancelled: "03-01" }] });
        yield* add({ dueOn: "01-20", status: "complete", receipts: ["01-25"] });

        const figures = yield* client.supplierOnTime({ asOf, supplierCode: code });
        expect(figures.from).toBe(`${y}-02-01`);
        expect(figures.thisMonth).toEqual({
          received: 4,
          judged: 5,
          onTime: 1,
          overdue: 2,
          rate: 0.2,
          // 4, 2, 5 and 59 or 60 (a leap year) days.
          avgDaysLate: expect.closeTo(17.5, 0),
          // 9, 10, 4 and 4 days.
          avgDaysToDeliver: 6.8,
        });
        expect(figures.lastMonth).toEqual({
          received: 1,
          judged: 1,
          onTime: 1,
          overdue: 0,
          rate: 1,
          avgDaysLate: null,
          avgDaysToDeliver: 0,
        });
        // The supplier's row is both months.
        expect(figures.suppliers).toEqual([
          {
            supplierCode: code,
            supplierName: "Test Supplier",
            isOutworker: false,
            received: 5,
            judged: 6,
            onTime: 2,
            overdue: 2,
            rate: 0.3333,
            avgDaysLate: figures.thisMonth.avgDaysLate,
            avgDaysToDeliver: 5.4,
          },
        ]);
      }),
    30_000,
  );

  it.effect("ranks suppliers worst first, outwork included, those with nothing to judge last", () =>
    Effect.gen(function* () {
      const y = randomYear();
      const asOf = `${y}-03-15` as IsoDate;
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const good = yield* fixtures.supplier(zz("G"));
      const half = yield* fixtures.supplier(zz("H"));
      const worst = yield* fixtures.supplier(zz("W"));
      const undated = yield* fixtures.supplier(zz("U"));
      const onTime: Line = { dueOn: "03-10", status: "complete", receipts: ["03-09"] };
      const late: Line = { dueOn: "03-10", status: "complete", receipts: ["03-11"] };
      yield* purchase(undated, y, { dueOn: null, status: "complete", receipts: ["03-09"] });
      yield* purchase(good, y, onTime);
      yield* purchase(half, y, onTime);
      yield* purchase(half, y, late);
      // Outwork back late counts like goods.
      yield* purchase(worst, y, { ...late, category: "out_work" });

      const all = yield* client.supplierOnTime({ asOf });
      const mine = all.suppliers.filter((s) =>
        [good, half, worst, undated].includes(s.supplierCode),
      );
      expect(mine.map((s) => [s.supplierCode, s.rate])).toEqual([
        [worst, 0],
        [half, 0.5],
        [good, 1],
        [undated, null],
      ]);
      // The suppliers add up to the two months.
      for (const key of ["received", "judged", "onTime", "overdue"] as const) {
        expect(all.suppliers.reduce((n, s) => n + s[key], 0)).toBe(
          all.thisMonth[key] + all.lastMonth[key],
        );
      }

      const none = yield* client.supplierOnTime({ asOf, supplierCode: yield* fixtures.supplier() });
      expect(none.suppliers).toEqual([]);
      expect(none.thisMonth).toEqual({
        received: 0,
        judged: 0,
        onTime: 0,
        overdue: 0,
        rate: null,
        avgDaysLate: null,
        avgDaysToDeliver: null,
      });
    }),
  );

  it.effect("needs the right to see purchasing", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(SummaryRpcs);
      const asOf = "2100-03-15" as IsoDate;
      const refused = yield* client
        .supplierOnTime({ asOf })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden", permission: "purchasing.view" });
      yield* client.supplierOnTime({ asOf }).pipe(asRoles(["readonly"]));
    }),
  );
});
