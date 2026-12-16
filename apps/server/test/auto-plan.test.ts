import { expect, layer } from "@effect/vitest";
import { businessDate, type IsoDate, ProductionRpcs, SalesOrderRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * Due Friday 2040-03-09. With the default buffer of one working day the last step ends on
 * Thursday, and each earlier one on the working day before the next: Wednesday, Tuesday.
 * (The company's Monday is a catch-up day, never counted.)
 */
const DUE = day("2040-03-09");
const PLANNED = ["2040-03-06", "2040-03-07", "2040-03-08"];

/** An approved spec routed over three fresh machines, with its customer. */
const spec = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const machines = [
    yield* fixtures.machine(),
    yield* fixtures.machine(),
    yield* fixtures.machine(),
  ];
  const made = yield* fixtures.spec(customerCode, { machines });
  return { customerCode, machines, ...made };
});

layer(testLayer(Layer.merge(SalesOrderHandlers, ProductionHandlers)))(
  "new jobs are planned on their suggested days",
  (it) => {
    it.effect("plans a sales order's job back from its due date as it is made", () =>
      Effect.gen(function* () {
        const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        expect((yield* production.planningSettings()).bufferDays).toBe(1);
        const { specNo, machines } = yield* spec;
        const { line } = yield* orders.createOrderFromSpec({ specNo, quantity: 1000, dueOn: DUE });
        const job = yield* production.getWorksOrder({ woNo: line.worksOrderNo! });
        expect(job.operations.map((o) => [o.machineCode, o.plannedOn])).toEqual(
          machines.map((m, i) => [m, PLANNED[i]]),
        );
        // Nothing waits in the drawer or is left to suggest.
        const drawer = yield* production.unplannedOperations();
        expect(drawer.some((o) => o.woNo === job.woNo)).toBe(false);
        expect(yield* production.planSuggestions({ woNo: job.woNo })).toEqual([]);
      }),
    );

    it.effect("plans a stock job the same way", () =>
      Effect.gen(function* () {
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const { customerCode, specVersionId } = yield* spec;
        const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
        const job = yield* production.createStockWorksOrder({ partId, quantity: 1000, dueOn: DUE });
        expect(job.operations.map((o) => o.plannedOn)).toEqual(PLANNED);
      }),
    );

    it.effect("plans a job made behind from today, each step after the one before", () =>
      Effect.gen(function* () {
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const { customerCode, specVersionId } = yield* spec;
        const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
        const job = yield* production.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: day("2020-01-07"),
        });
        const today = businessDate();
        const days = job.operations.map((o) => o.plannedOn!);
        expect(days[0]! >= today && days[0]! <= addDays(today, 7)).toBe(true);
        expect(days[0]! < days[1]! && days[1]! < days[2]!).toBe(true);
      }),
    );

    it.effect("plans a step added to a planned job, not to a route being built", () =>
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        const production = yield* RpcTest.makeClient(ProductionRpcs);
        const { customerCode, specVersionId, machines } = yield* spec;
        const extra = yield* fixtures.machine();
        const partId = yield* fixtures.finishedPart(specVersionId, customerCode);

        // After the last step: the working day after it.
        const planned = yield* production.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: DUE,
        });
        const added = yield* production.addJobOperation({
          woNo: planned.woNo,
          seq: 50,
          machineCode: extra,
        });
        expect(added.plannedOn).toBe("2040-03-09");
        // A day given is kept.
        const given = yield* production.addJobOperation({
          woNo: planned.woNo,
          seq: 60,
          machineCode: extra,
          plannedOn: day("2040-03-14"),
        });
        expect(given.plannedOn).toBe("2040-03-14");

        // A job with nothing planned keeps the step for the planner to accept with the rest.
        const unplanned = yield* production.createStockWorksOrder({
          partId,
          quantity: 1000,
          dueOn: DUE,
        });
        yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${unplanned.woNo}`;
        const waiting = yield* production.addJobOperation({
          woNo: unplanned.woNo,
          seq: 50,
          machineCode: extra,
        });
        expect(waiting.plannedOn).toBeNull();
        const suggested = yield* production.planSuggestions({ woNo: unplanned.woNo });
        expect(suggested.map((s) => s.machineCode)).toEqual([...machines, extra]);
      }),
    );
  },
);
