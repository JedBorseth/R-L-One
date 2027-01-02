import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { fixtures, layer, rpc, sql, testLayer } from "./support.ts";

const day = (s: string) => s as IsoDate;

/**
 * Due Friday 2040-03-09. With the default buffer of one working day the last step ends on
 * Thursday, and each earlier one on the working day before the next: Wednesday, Tuesday.
 * (The company's Monday is a catch-up day, never counted.)
 */
const DUE = day("2040-03-09");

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
    it("plans a step added to a planned job, not to a route being built", function* () {
      const { customerCode, specVersionId, machines } = yield* spec;
      const extra = yield* fixtures.machine();
      const partId = yield* fixtures.finishedPart(specVersionId, customerCode);

      // After the last step: the working day after it.
      const planned = yield* rpc.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: DUE,
      });
      const added = yield* rpc.addJobOperation({
        woNo: planned.woNo,
        seq: 50,
        machineCode: extra,
      });
      expect(added.plannedOn).toBe("2040-03-09");
      // A day given is kept.
      const given = yield* rpc.addJobOperation({
        woNo: planned.woNo,
        seq: 60,
        machineCode: extra,
        plannedOn: day("2040-03-14"),
      });
      expect(given.plannedOn).toBe("2040-03-14");

      // A job with nothing planned keeps the step for the planner to accept with the rest.
      const unplanned = yield* rpc.createStockWorksOrder({
        partId,
        quantity: 1000,
        dueOn: DUE,
      });
      yield* sql`UPDATE job_operations SET planned_on = NULL WHERE wo_no = ${unplanned.woNo}`;
      const waiting = yield* rpc.addJobOperation({
        woNo: unplanned.woNo,
        seq: 50,
        machineCode: extra,
      });
      expect(waiting.plannedOn).toBeNull();
      const suggested = yield* rpc.planSuggestions({ woNo: unplanned.woNo });
      expect(suggested.map((s) => s.machineCode)).toEqual([...machines, extra]);
    });
  },
);
