import { expect, layer } from "@effect/vitest";
import { type IsoDate, itemNumber, ProductionRpcs, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

const day = (s: string) => s as IsoDate;

const rows = <A extends object>(query: Effect.Effect<ReadonlyArray<A>, unknown, unknown>) =>
  query as Effect.Effect<ReadonlyArray<A>>;

/**
 * A customer's approved item routed over two machines, ordered with a job, as staff found it:
 * the item was drawn wrong and the job sheet printed.
 */
const ordered = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const customerCode = yield* fixtures.customer();
  const m1 = yield* fixtures.machine();
  const m2 = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [m1, m2] });
  const { order, line } = yield* orders.createOrderFromSpec({
    specNo: spec.specNo,
    quantity: 1000,
    dueOn: day("2033-03-04"),
  });
  const woNo = line.worksOrderNo!;
  yield* sql`UPDATE works_orders SET job_sheet_printed_at = now() WHERE wo_no = ${woNo}`;
  return { sql, orders, production, customerCode, m1, m2, spec, order, line, woNo };
}).pipe(Effect.orDie);

/**
 * The corrected design as the item's next version (an ordered version is frozen): 1/16" more
 * of length, the same breaks, and the given route (the same machines by default).
 */
const correctedVersion = (
  specId: number,
  options: { status?: string; machines?: ReadonlyArray<string> } = {},
) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [version] = yield* rows(sql<{ id: number }>`
      INSERT INTO spec_versions (spec_id, version_no, status, description, length_16ths,
                                 width_16ths, depth_16ths, blank_width_16ths, blank_length_16ths)
      VALUES (${specId}, 2, ${options.status ?? "approved"}, 'Test RSC corrected', 200, 160,
              128, 293, 752)
      RETURNING id
    `);
    yield* sql`UPDATE specs SET latest_version = 2 WHERE id = ${specId}`;
    yield* sql`
      INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000,
                                   markup_pct, price_each)
      VALUES (${version!.id}, 1, 500, 1400, 50, 2.10), (${version!.id}, 2, 1000, 1100, 45, 1.60)
    `;
    if (options.machines === undefined) {
      yield* sql`
        INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes, run_speed,
                                    operators)
        SELECT ${version!.id}, r.seq, r.machine_code, r.setup_minutes, r.run_speed, r.operators
        FROM spec_route_ops r JOIN spec_versions v ON v.id = r.spec_version_id
        WHERE v.spec_id = ${specId} AND v.version_no = 1
      `;
    } else {
      let seq = 20;
      for (const machine of options.machines) {
        yield* sql`
          INSERT INTO spec_route_ops (spec_version_id, seq, machine_code, setup_minutes,
                                      run_speed, operators)
          VALUES (${version!.id}, ${seq}, ${machine}, 30, 1000, 2)
        `;
        seq += 10;
      }
    }
    return version!.id;
  }).pipe(Effect.orDie);

type Step = { seq: number; machineCode: string; plannedOn: string | null };
const stepsOf = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* rows(sql<Step>`
      SELECT seq, machine_code AS "machineCode", planned_on::text AS "plannedOn"
      FROM job_operations WHERE wo_no = ${woNo} ORDER BY seq
    `);
  });

const jobRow = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [job] = yield* rows(sql<{
      status: string;
      partId: number;
      printed: boolean;
      reason: string;
    }>`
      SELECT status, part_id AS "partId", job_sheet_printed_at IS NOT NULL AS printed,
             completion_reason AS reason
      FROM works_orders WHERE wo_no = ${woNo}
    `);
    return job!;
  });

/** The job made `quantity` and booked them to stock on a pallet of its own. */
const madeToStock = (woNo: number, partId: number, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [receipt] = yield* rows(sql<{ id: number }>`
      INSERT INTO job_receipts (wo_no, quantity) VALUES (${woNo}, ${quantity}) RETURNING id
    `);
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 1.2,
      reference: `WO ${woNo}`,
      worksOrderNo: woNo,
      sourceJobReceiptId: receipt!.id,
    });
  }).pipe(Effect.orDie);

const booked = (woNo: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const operator = yield* fixtures.referenceCode("operator", zz("O"));
    yield* sql`
      INSERT INTO production_bookings (job_operation_id, good_qty, operator_code)
      SELECT id, 10, ${operator} FROM job_operations WHERE wo_no = ${woNo} ORDER BY seq LIMIT 1
    `;
  }).pipe(Effect.orDie);

const TestLive = testLayer(Layer.mergeAll(SalesOrderHandlers, ProductionHandlers));

layer(TestLive)("changing an order line's item", (it) => {
  it.effect("moves the line and its unstarted job to the corrected version", () =>
    Effect.gen(function* () {
      const { sql, orders, production, spec, line, woNo } = yield* ordered;
      const before = yield* stepsOf(woNo);
      const versionId = yield* correctedVersion(spec.specId);
      yield* production.setJobCadReady({ woNo, ready: true });

      const changed = yield* orders.changeOrderLineItem({ lineId: line.id, specNo: spec.specNo });
      const to = itemNumber(spec.specNo, 2);
      expect(changed.line.partNo).toBe(to);
      expect(changed.line.versionNo).toBe(2);
      expect(changed.line.description).toBe("Test RSC corrected");
      // The price is what the customer agreed; the cost follows the item.
      expect(changed.line.price).toBe(line.price);
      expect(changed.line.costPrice).toBe(1.1);
      expect(changed.jobFollowed).toBe(true);
      expect(changed.price).toBe("kept");
      expect(changed.notes).toHaveLength(1);
      expect(changed.notes[0]).toContain(`Job ${woNo} is now for ${to}: reprint its job sheet.`);
      expect(changed.notes[0]).toContain(`shows ${spec.specNo} and is void`);

      // The job sheet prints the new design and is waiting to be printed again.
      const job = yield* jobRow(woNo);
      expect(job.partId).toBe(changed.line.partId);
      expect(job.printed).toBe(false);
      const sheet = yield* production.getJobSheet({ woNo });
      expect(sheet.length16ths).toBe(200);
      expect(sheet.versionNo).toBe(2);
      // The CAD marked ready was the old design's.
      expect((yield* production.getWorksOrder({ woNo })).cadReady).toBeNull();
      // The same route: the steps stay as planned.
      expect(yield* stepsOf(woNo)).toEqual(before);

      const [status] = yield* rows(sql<{ status: string }>`
        SELECT status FROM spec_versions WHERE id = ${versionId}
      `);
      expect(status!.status).toBe("live");
    }),
  );

  it.effect("replaces the job's steps when the corrected item has another route", () =>
    Effect.gen(function* () {
      const { orders, spec, line, woNo } = yield* ordered;
      const m3 = yield* fixtures.machine();
      yield* correctedVersion(spec.specId, { machines: [m3] });
      const changed = yield* orders.changeOrderLineItem({
        lineId: line.id,
        specNo: spec.specNo,
        versionNo: 2,
      });
      expect(changed.notes[1]).toContain("steps were replaced");
      const steps = yield* stepsOf(woNo);
      expect(steps.map((s) => s.machineCode)).toEqual([m3]);
      expect(steps[0]!.plannedOn).not.toBeNull();
    }),
  );

  it.effect("says why an item can't be swapped and leaves the line as it was", () =>
    Effect.gen(function* () {
      const { orders, customerCode, spec, line, woNo } = yield* ordered;
      const same = yield* orders
        .changeOrderLineItem({ lineId: line.id, specNo: spec.specNo })
        .pipe(Effect.flip);
      expect(same).toMatchObject({ _tag: "ValidationFailed" });

      yield* correctedVersion(spec.specId, { status: "pending" });
      const pending = yield* orders
        .changeOrderLineItem({ lineId: line.id, specNo: spec.specNo })
        .pipe(Effect.flip);
      expect(pending).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("only an approved or live item can be ordered"),
      });

      const otherCustomer = yield* fixtures.customer();
      const theirs = yield* fixtures.spec(otherCustomer);
      const foreign = yield* orders
        .changeOrderLineItem({ lineId: line.id, specNo: theirs.specNo })
        .pipe(Effect.flip);
      expect(foreign).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining(`not of the order's customer ${customerCode}`),
      });

      // Once production has booked on the job, the job stays on what it was making.
      const fixed = yield* fixtures.spec(customerCode);
      yield* booked(woNo);
      const started = yield* orders
        .changeOrderLineItem({ lineId: line.id, specNo: fixed.specNo })
        .pipe(Effect.flip);
      expect(started).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining(`job ${woNo} has started`),
      });
      const job = yield* jobRow(woNo);
      expect(job.partId).toBe(line.partId);
      const fetched = yield* orders.getSalesOrder({ orderNo: line.orderNo });
      expect(fetched.lines[0]!.partNo).toBe(spec.specNo);
    }),
  );
});

layer(TestLive)("cancelling a line whose job has started", (it) => {
  it.effect("completes the job and writes off what it made", () =>
    Effect.gen(function* () {
      const { sql, orders, line, woNo } = yield* ordered;
      yield* booked(woNo);
      const pallet = yield* madeToStock(woNo, line.partId, 300);

      const preview = yield* orders.previewOrderLineAmendment({ lineId: line.id });
      expect(preview.jobStarted).toBe(true);
      expect(preview.jobMadeQty).toBe(300);

      const unasked = yield* orders.cancelOrderLine({ lineId: line.id }).pipe(Effect.flip);
      expect(unasked).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining(`job ${woNo} has made 300`),
      });

      const cancelled = yield* orders.cancelOrderLine({ lineId: line.id, madeStock: "waste" });
      expect(cancelled.status).toBe("cancelled");
      const job = yield* jobRow(woNo);
      expect(job.status).toBe("complete");
      expect(job.reason).toBe("Order line cancelled");
      const [left] = yield* rows(sql<{ quantity: number; leftover: string }>`
        SELECT pl.quantity::float8 AS quantity,
               (SELECT disposition FROM job_leftovers WHERE pallet_id = pl.id) AS leftover
        FROM pallets pl WHERE pl.id = ${pallet}
      `);
      expect(left).toEqual({ quantity: 0, leftover: "waste" });
    }),
  );

  it.effect("keeps what the job made as free stock when asked", () =>
    Effect.gen(function* () {
      const { sql, orders, line, woNo } = yield* ordered;
      const pallet = yield* madeToStock(woNo, line.partId, 120);
      yield* orders.cancelOrderLine({ lineId: line.id, madeStock: "stock" });
      expect((yield* jobRow(woNo)).status).toBe("complete");
      const [left] = yield* rows(sql<{ quantity: number; woNo: number | null }>`
        SELECT quantity::float8 AS quantity, works_order_no AS "woNo" FROM pallets
        WHERE id = ${pallet}
      `);
      expect(left).toEqual({ quantity: 120, woNo: null });
    }),
  );

  it.effect("still cancels an unstarted job outright", () =>
    Effect.gen(function* () {
      const { orders, line, woNo } = yield* ordered;
      const preview = yield* orders.previewOrderLineAmendment({ lineId: line.id });
      expect(preview.jobStarted).toBe(false);
      expect(preview.jobMadeQty).toBe(0);
      yield* orders.cancelOrderLine({ lineId: line.id });
      expect((yield* jobRow(woNo)).status).toBe("cancelled");
    }),
  );
});
