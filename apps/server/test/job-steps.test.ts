import { expect, layer } from "@effect/vitest";
import {
  businessDate,
  FloorRpcs,
  type IsoDate,
  type JobStep,
  OutworkRpcs,
  ProductionRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * Which step of a job is the current one and which wait (docs/departures.md, "Current
 * and later steps"): one rule, read by the job, the planning board, the machine's list of jobs
 * and the tablet.
 */

const today = businessDate();

type Piece = "outer" | "inner";

/** A stock job for 1000 over a machine per step, every step planned for today. */
const newJob = (pieces: ReadonlyArray<Piece>) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const production = yield* RpcTest.makeClient(ProductionRpcs);
    const floor = yield* RpcTest.makeClient(FloorRpcs);
    const outwork = yield* RpcTest.makeClient(OutworkRpcs);
    const customerCode = yield* fixtures.customer();
    const machines: Array<string> = [];
    for (const _ of pieces) machines.push(yield* fixtures.machine());
    const spec = yield* fixtures.spec(customerCode, { machines });
    for (const [i, piece] of pieces.entries()) {
      yield* sql`
        UPDATE spec_route_ops SET piece = ${piece}
        WHERE spec_version_id = ${spec.specVersionId} AND machine_code = ${machines[i]!}
      `;
    }
    const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
    const created = yield* production.createStockWorksOrder({
      partId,
      quantity: 1000,
      dueOn: "2033-03-03" as IsoDate,
    });
    const { woNo } = created;
    yield* production.markJobSheetPrinted({ woNo });
    yield* sql`UPDATE job_operations SET planned_on = ${today}::date WHERE wo_no = ${woNo}`;
    const operatorCode = yield* fixtures.referenceCode("operator", zz("OP"));
    const op = (no: number) => created.operations[no - 1]!.id;
    const book = (no: number, goodQty: number) =>
      production.bookProduction({ operationId: op(no), goodQty, operatorCode });
    /** Each step as the job has it: "1 current", "2 later after 1". */
    const steps = () =>
      production
        .getWorksOrder({ woNo })
        .pipe(Effect.map((job) => job.operations.map((o) => text(o.step))));
    return { sql, production, floor, outwork, woNo, machines, op, book, operatorCode, steps };
  }).pipe(Effect.orDie);

const text = (step: JobStep | undefined) =>
  step === undefined
    ? "none"
    : `${step.no} ${step.state}${step.waitsFor ? ` after ${step.waitsFor.no}` : ""}`;

layer(testLayer(Layer.mergeAll(FloorHandlers, OutworkHandlers, ProductionHandlers)))(
  "current and later steps",
  (it) => {
    it.effect("the first step not complete is current; completing and reopening moves it", () =>
      Effect.gen(function* () {
        const { production, op, steps, woNo, machines } = yield* newJob([
          "outer",
          "outer",
          "outer",
        ]);
        const job = yield* production.getWorksOrder({ woNo });
        expect(job.operations.map((o) => o.step)).toEqual([
          { no: 1, of: 3, state: "current", waitsFor: null },
          { no: 2, of: 3, state: "later", waitsFor: { no: 1, machineCode: machines[0] } },
          { no: 3, of: 3, state: "later", waitsFor: { no: 2, machineCode: machines[1] } },
        ]);

        yield* production.completeOperation({ operationId: op(1) });
        expect(yield* steps()).toEqual(["1 done", "2 current", "3 later after 2"]);
        yield* production.completeOperation({ operationId: op(1), complete: false });
        expect(yield* steps()).toEqual(["1 current", "2 later after 1", "3 later after 2"]);

        // A step ticked out of turn does not make the job skip the one before it.
        yield* production.completeOperation({ operationId: op(2) });
        expect(yield* steps()).toEqual(["1 current", "2 done", "3 later after 1"]);
        yield* production.completeOperation({ operationId: op(1) });
        expect(yield* steps()).toEqual(["1 done", "2 done", "3 current"]);

        // The last step completes the job; reopening the job brings its last step back.
        yield* production.completeOperation({ operationId: op(3) });
        expect(yield* steps()).toEqual(["1 done", "2 done", "3 done"]);
        yield* production.reopenWorksOrder({ woNo });
        expect(yield* steps()).toEqual(["1 done", "2 done", "3 current"]);
      }),
    );

    it.effect("the board, the drawer, the machine's jobs and the tablet say the same", () =>
      Effect.gen(function* () {
        const { production, floor, op, woNo, machines } = yield* newJob(["outer", "outer"]);
        const second = { machineCode: machines[1]! };
        const seen = Effect.gen(function* () {
          const mine = <A extends { woNo: number; step?: JobStep }>(rows: ReadonlyArray<A>) =>
            rows.filter((r) => r.woNo === woNo).map((r) => text(r.step));
          const schedule = yield* production.machineSchedule({ ...second, from: today, to: today });
          const whatIf = yield* production.planWhatIf({
            from: today,
            to: today,
            moves: [{ operationId: op(1), plannedOn: null }],
          });
          return [
            mine(schedule.operations),
            mine(yield* production.machineJobs({ ...second, through: today })),
            mine((yield* floor.floorMachine(second)).jobs),
            [text((yield* floor.floorJob({ ...second, woNo })).step)],
            // Moving the first step does not finish it.
            mine(whatIf.schedule.operations.filter((o) => o.machineCode === machines[1])),
          ];
        });
        expect(yield* seen).toEqual(Array(5).fill(["2 later after 1"]));
        yield* production.unplanOperation({ operationId: op(1) });
        const drawer = yield* production.unplannedOperations();
        expect(drawer.filter((o) => o.woNo === woNo).map((o) => text(o.step))).toEqual([
          "1 current",
        ]);

        yield* production.planOperation({ operationId: op(1), plannedOn: today, pushLater: false });
        yield* production.completeOperation({ operationId: op(1) });
        // The what-if cannot move a finished step, so it is left out here.
        const schedule = yield* production.machineSchedule({ ...second, from: today, to: today });
        expect(schedule.operations.map((o) => text(o.step))).toEqual(["2 current"]);
        expect((yield* floor.floorMachine(second)).jobs.map((j) => text(j.step))).toEqual([
          "2 current",
        ]);
      }),
    );

    it.effect("a step started before the one ahead of it is done is in progress, not waiting", () =>
      Effect.gen(function* () {
        const { floor, machines, op, book, operatorCode, steps, production } = yield* newJob([
          "outer",
          "outer",
          "outer",
        ]);
        yield* book(1, 400);
        // Started, and still the one to run.
        expect(yield* steps()).toEqual(["1 current", "2 later after 1", "3 later after 2"]);
        yield* book(2, 100);
        expect(yield* steps()).toEqual(["1 current", "2 started after 1", "3 later after 2"]);

        // A timer counts before anything is booked, running or stopped for now.
        const timer = yield* floor.startTimer({
          machineCode: machines[2]!,
          operationId: op(3),
          kind: "setup",
          operatorCode,
        });
        expect((yield* steps())[2]).toBe("3 started after 2");
        yield* floor.discardTimer({ timerId: timer.id });
        expect((yield* steps())[2]).toBe("3 later after 2");

        yield* production.completeOperation({ operationId: op(1) });
        expect(yield* steps()).toEqual(["1 done", "2 current", "3 later after 2"]);
      }),
    );

    it.effect("booking all of a step moves the job on, and a correction moves it back", () =>
      Effect.gen(function* () {
        const { production, book, steps, woNo, machines } = yield* newJob(["outer", "outer"]);
        const next = () =>
          production.getWorksOrder({ woNo }).pipe(Effect.map((j) => j.nextMachineCode));
        const booking = yield* book(1, 1000);
        // Not ticked complete, but there is nothing left to wait for.
        expect(yield* steps()).toEqual(["1 done", "2 current"]);
        expect(yield* next()).toBe(machines[1]);
        yield* production.correctBooking({ bookingId: booking.id, goodQty: -200 });
        expect(yield* steps()).toEqual(["1 current", "2 later after 1"]);
        expect(yield* next()).toBe(machines[0]);
      }),
    );

    it.effect("scrap counts towards all of a step, but a step of only scrap is not done", () =>
      Effect.gen(function* () {
        const { production, op, operatorCode, steps } = yield* newJob(["outer", "outer"]);
        const book = (goodQty: number, scrapQty: number) =>
          production.bookProduction({ operationId: op(1), goodQty, scrapQty, operatorCode });
        yield* book(0, 20);
        expect(yield* steps()).toEqual(["1 current", "2 later after 1"]);
        yield* book(980, 0);
        expect(yield* steps()).toEqual(["1 done", "2 current"]);
      }),
    );

    it.effect("a job of only scrap still waits", () =>
      Effect.gen(function* () {
        const { production, op, operatorCode, steps } = yield* newJob(["outer", "outer"]);
        yield* production.bookProduction({
          operationId: op(1),
          goodQty: 0,
          scrapQty: 1000,
          operatorCode,
        });
        expect(yield* steps()).toEqual(["1 current", "2 later after 1"]);
      }),
    );

    it.effect("a job of one step is current, and steps are counted again as they change", () =>
      Effect.gen(function* () {
        const { production, steps, woNo } = yield* newJob(["outer"]);
        const job = yield* production.getWorksOrder({ woNo });
        expect(job.operations[0]!.step).toEqual({
          no: 1,
          of: 1,
          state: "current",
          waitsFor: null,
        });
        // A step added in front of it, then taken out again.
        const extra = yield* production.addJobOperation({
          woNo,
          seq: 5,
          machineCode: yield* fixtures.machine(),
        });
        expect(yield* steps()).toEqual(["1 current", "2 later after 1"]);
        yield* production.deleteJobOperation({ operationId: extra.id });
        expect(yield* steps()).toEqual(["1 current"]);
      }),
    );

    it.effect("a step a supplier does is waited for like any other", () =>
      Effect.gen(function* () {
        const { production, op, woNo } = yield* newJob(["outer", "outer"]);
        yield* production.updateJobOperation({
          operationId: op(1),
          outsideProcessCode: yield* fixtures.referenceCode("outside_process", zz("XP")),
        });
        const job = yield* production.getWorksOrder({ woNo });
        expect(job.operations[1]!.step).toEqual({
          no: 2,
          of: 2,
          state: "later",
          waitsFor: { no: 1, machineCode: "outwork" },
        });
      }),
    );

    it.effect("a laminated box's sleeve and outer run side by side until they meet", () =>
      Effect.gen(function* () {
        // As a laminated quote routes it: the outer, the sleeve, then the laminator.
        const { production, op, steps } = yield* newJob([
          "outer",
          "outer",
          "inner",
          "inner",
          "outer",
        ]);
        expect(yield* steps()).toEqual([
          "1 current",
          "2 later after 1",
          "3 current",
          "4 later after 3",
          "5 later after 4",
        ]);
        yield* production.completeOperation({ operationId: op(3) });
        yield* production.completeOperation({ operationId: op(4) });
        // The sleeve is made; the laminator still waits for the outer.
        expect((yield* steps())[4]).toBe("5 later after 2");
        yield* production.completeOperation({ operationId: op(1) });
        yield* production.completeOperation({ operationId: op(2) });
        expect((yield* steps())[4]).toBe("5 current");
      }),
    );
  },
);
