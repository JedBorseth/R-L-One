import { expect, layer } from "@effect/vitest";
import {
  FloorRpcs,
  type IsoDate,
  ProductionPlanRpcs,
  ProductionRpcs,
  SalesOrderRpcs,
  SearchRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionPlanHandlers } from "../src/production/ProductionPlanRepo.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { SearchHandlers } from "../src/search/handlers.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    SpecHandlers,
    ProductionHandlers,
    ProductionPlanHandlers,
    SalesOrderHandlers,
    FloorHandlers,
    QueueHandlers,
    SearchHandlers,
  ),
);

const day = (s: string) => s as IsoDate;

/**
 * A request for 5 samples of a fresh item still in design, whose one step runs on `machine`
 * from a stock sheet with 100 on hand.
 */
const sampleRequest = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const specs = yield* RpcTest.makeClient(SpecRpcs);
  const production = yield* RpcTest.makeClient(ProductionRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine], status: "pending" });
  const board = yield* fixtures.boardPart();
  yield* sql`UPDATE spec_versions SET stock_board_part_id = ${board.partId}
             WHERE id = ${spec.specVersionId}`.pipe(Effect.orDie);
  const [pallet] = yield* sql<{ id: number }>`
    INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${board.partId}, 100, 3.22)
    RETURNING id`.pipe(Effect.orDie);
  const sample = yield* specs.createSpecSample({
    specNo: spec.specNo,
    requestedBy: "ZZ Rep",
    dueOn: day("2090-01-16"),
    quantity: 5,
    notes: "ZZ two plain, three printed",
  });
  const operatorCode = yield* fixtures.referenceCode("operator", "ZZOP1");
  /** Issues the board, then books 5 good off the last step, which completes the job. */
  const run = (woNo: number) =>
    Effect.gen(function* () {
      yield* production.issueMaterial({
        woNo,
        palletId: pallet!.id,
        quantity: 5,
      });
      const job = yield* production.getWorksOrder({ woNo });
      yield* production.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 5,
        runHours: 0.5,
        operatorCode,
        completeOperation: true,
      });
    });
  return { sql, specs, production, customerCode, machine, spec, board, sample, run };
});

layer(TestLive)("making samples", (it) => {
  it.effect("raises one job for an unapproved item, however often it is pressed", () =>
    Effect.gen(function* () {
      const { specs, production, spec, sample, customerCode } = yield* sampleRequest;
      expect(sample).toMatchObject({ making: "to_make", job: null });

      const pressed = yield* Effect.all(
        [1, 2, 3].map(() => specs.makeSpecSample({ id: sample.id })),
        { concurrency: "unbounded" },
      );
      expect(new Set(pressed.map((s) => s.job?.woNo)).size).toBe(1);
      const again = yield* specs.makeSpecSample({ id: sample.id });
      const woNo = again.job!.woNo;
      expect(again).toMatchObject({
        making: "being_made",
        status: "pending",
        job: { woNo: pressed[0]!.job!.woNo, status: "open", quantity: 5, dueOn: "2090-01-16" },
      });
      const jobs = yield* production.listWorksOrders({ search: customerCode });
      expect(jobs.map((j) => j.woNo)).toEqual([woNo]);

      const job = yield* production.getWorksOrder({ woNo });
      expect(job).toMatchObject({
        sample: { id: sample.id, sampleNo: 1 },
        sampleNotes: "ZZ two plain, three printed",
        salesOrderLineId: null,
        customerCode,
      });
      expect(job.operations).toHaveLength(1);
      // The item is as unapproved as it was, and still free to change.
      expect((yield* specs.getSpec({ specNo: spec.specNo })).status).toBe("pending");
    }),
  );

  it.effect("marks the job as a sample's wherever production sees it", () =>
    Effect.gen(function* () {
      const { specs, production, machine, sample } = yield* sampleRequest;
      const { job } = yield* specs.makeSpecSample({ id: sample.id });
      const woNo = job!.woNo;
      const mark = { id: sample.id, sampleNo: 1 };

      expect((yield* production.getJobSheet({ woNo })).sample).toEqual(mark);
      expect((yield* production.getJobSheet({ woNo })).sampleNotes).toContain("three printed");
      const operation = (yield* production.getWorksOrder({ woNo })).operations[0]!;
      yield* production.unplanOperation({ operationId: operation.id });
      const unplanned = yield* production.unplannedOperations();
      expect(unplanned.find((o) => o.woNo === woNo)?.sample).toEqual(mark);
      yield* production.planOperation({ operationId: operation.id, plannedOn: day("2090-01-12") });
      const schedule = yield* production.machineSchedule({
        from: day("2090-01-09"),
        to: day("2090-01-13"),
        machineCode: machine,
      });
      const planned = JSON.stringify(schedule);
      expect(planned).toContain(`"sampleNo":1`);
      const list = yield* production.machineJobs({
        machineCode: machine,
        through: day("2090-01-31"),
      });
      expect(list.map((j) => j.sample)).toEqual([mark]);

      const floor = yield* RpcTest.makeClient(FloorRpcs);
      expect((yield* floor.floorJob({ machineCode: machine, woNo })).sample).toEqual(mark);
      const plan = yield* RpcTest.makeClient(ProductionPlanRpcs);
      const rows = yield* plan.productionPlan({
        dueFrom: day("2090-01-16"),
        dueTo: day("2090-01-16"),
      });
      expect(rows.find((r) => r.woNo === woNo)?.sample).toEqual(mark);
      const search = yield* RpcTest.makeClient(SearchRpcs);
      const { hits } = yield* search.globalSearch({ query: String(woNo) });
      expect(hits.find((h) => h.key === String(woNo))?.subtitle).toContain("Sample 1");
    }),
  );

  it.effect("keeps what it makes out of stock, with its costs on the job", () =>
    Effect.gen(function* () {
      const { sql, specs, production, customerCode, sample, run } = yield* sampleRequest;
      const { job } = yield* specs.makeSpecSample({ id: sample.id });
      const woNo = job!.woNo;
      yield* run(woNo);

      const made = yield* production.getWorksOrder({ woNo });
      expect(made).toMatchObject({ status: "complete", madeQty: 5, bookedToStockQty: 0 });
      expect(made.costs!.material).toBeCloseTo(5 * 3.22, 2);
      expect(made.bookings).toHaveLength(1);

      const refused = yield* production.bookToStock({ woNo, quantity: 5 }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "InvalidState" });
      expect(JSON.stringify(refused)).toContain("never goes into stock");
      const [held] = yield* sql<{ pallets: number; receipts: number }>`
        SELECT (SELECT count(*)::int FROM pallets WHERE part_id = ${made.partId}) AS pallets,
               (SELECT count(*)::int FROM job_receipts WHERE wo_no = ${woNo}) AS receipts`;
      expect(held).toEqual({ pallets: 0, receipts: 0 });
      // Nor is anyone asked to book it in.
      expect(
        yield* production.listWorksOrders({ search: customerCode, toBookToStock: true }),
      ).toEqual([]);

      const [listed] = yield* specs.listSpecSamples({ customerCode, making: "made" });
      expect(listed).toMatchObject({
        id: sample.id,
        status: "pending",
        making: "made",
        job: { woNo, madeQty: 5, nextMachineCode: null },
      });
    }),
  );

  it.effect("leaves orders and stock jobs waiting for approval, and the design open", () =>
    Effect.gen(function* () {
      const { specs, production, spec, sample, run } = yield* sampleRequest;
      const { job } = yield* specs.makeSpecSample({ id: sample.id });
      const { partId } = yield* production.getWorksOrder({ woNo: job!.woNo });
      const stock = { partId, quantity: 100, dueOn: day("2090-02-01") };

      const stockJob = yield* production.createStockWorksOrder(stock).pipe(Effect.flip);
      expect(stockJob).toMatchObject({ _tag: "ValidationFailed" });
      const orders = yield* RpcTest.makeClient(SalesOrderRpcs);
      const order = yield* orders
        .createOrderFromSpec({ specNo: spec.specNo, quantity: 100, dueOn: day("2090-02-01") })
        .pipe(Effect.flip);
      expect(JSON.stringify(order)).toContain("only an approved or live item can be ordered");

      // Its design holds while the sample is being made to it, then opens again.
      const patch = { specNo: spec.specNo, length16ths: 200 };
      const packing = yield* specs.updateSpecVersion({ specNo: spec.specNo, straps: 2 });
      expect(packing.straps).toBe(2);
      const during = yield* specs.updateSpecVersion(patch).pipe(Effect.flip);
      expect(JSON.stringify(during)).toContain(`job ${job!.woNo}`);
      yield* run(job!.woNo);
      expect((yield* specs.updateSpecVersion(patch)).length16ths).toBe(200);
      // The sample's own job stays as it was made.
      expect((yield* production.getJobSheet({ woNo: job!.woNo })).length16ths).toBe(192);
    }),
  );

  it.effect("makes the sample again once its job is cancelled", () =>
    Effect.gen(function* () {
      const { specs, production, customerCode, sample } = yield* sampleRequest;
      const first = yield* specs.makeSpecSample({ id: sample.id });
      yield* production.cancelWorksOrder({ woNo: first.job!.woNo });
      const [waiting] = yield* specs.listSpecSamples({ customerCode, making: "to_make" });
      expect(waiting).toMatchObject({ id: sample.id, job: null });

      const second = yield* specs.makeSpecSample({ id: sample.id });
      expect(second.job!.woNo).not.toBe(first.job!.woNo);
      expect(second.making).toBe("being_made");
      const cancelled = yield* production.getWorksOrder({ woNo: first.job!.woNo });
      expect(cancelled).toMatchObject({ status: "cancelled", sample: { id: sample.id } });
    }),
  );

  it.effect("moves the job with the request until it has started, then only its due date", () =>
    Effect.gen(function* () {
      const { specs, production, board, sql, sample, run } = yield* sampleRequest;
      const { job } = yield* specs.makeSpecSample({ id: sample.id });
      const woNo = job!.woNo;
      const id = sample.id;
      const moved = yield* specs.updateSpecSample({ id, quantity: 8, dueOn: day("2090-01-18") });
      expect(moved.job).toMatchObject({ quantity: 8, dueOn: "2090-01-18" });
      for (const change of [{ quantity: 0 }, { dueOn: null }]) {
        const refused = yield* specs.updateSpecSample({ id, ...change }).pipe(Effect.flip);
        expect(refused._tag).toBe("InvalidState");
      }
      // Notes are the request's own, and show on the job as they are now.
      yield* specs.updateSpecSample({ id, notes: "ZZ all plain" });
      expect((yield* production.getWorksOrder({ woNo })).sampleNotes).toBe("ZZ all plain");

      const [pallet] = yield* sql<{ id: number }>`
        SELECT id FROM pallets WHERE part_id = ${board.partId}`;
      yield* production.issueMaterial({
        woNo,
        palletId: pallet!.id,
        quantity: 1,
      });
      // Board issued: the job has started, so only the date still moves.
      const started = yield* specs.updateSpecSample({ id, quantity: 9 }).pipe(Effect.flip);
      expect(JSON.stringify(started)).toContain(`job ${woNo} has started`);
      const later = yield* specs.updateSpecSample({ id, dueOn: day("2090-01-19") });
      expect(later.job).toMatchObject({ quantity: 8, dueOn: "2090-01-19" });

      yield* run(woNo);
      const quantity = yield* specs.updateSpecSample({ id, quantity: 9 }).pipe(Effect.flip);
      const due = yield* specs.updateSpecSample({ id, dueOn: day("2090-01-20") }).pipe(Effect.flip);
      expect([quantity._tag, due._tag]).toEqual(["InvalidState", "InvalidState"]);
      // Nothing of a refused change is kept.
      const [kept] = yield* specs.listSpecSamples({ specNo: sample.specNo! });
      expect(kept).toMatchObject({ quantity: 8, dueOn: "2090-01-19" });
    }),
  );

  it.effect("says everything the sample still lacks", () =>
    Effect.gen(function* () {
      const specs = yield* RpcTest.makeClient(SpecRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode, { status: "pending" });
      const bare = yield* specs.createSpecSample({ specNo: spec.specNo });
      const refused = yield* specs.makeSpecSample({ id: bare.id }).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
      expect(JSON.stringify(refused)).toContain(
        "It still needs a quantity, a due date, a route and a board",
      );
      const bought = yield* fixtures.spec(customerCode, { status: "pending", boughtIn: true });
      const request = yield* specs.createSpecSample({
        specNo: bought.specNo,
        quantity: 1,
        dueOn: day("2090-01-16"),
      });
      const elsewhere = yield* specs.makeSpecSample({ id: request.id }).pipe(Effect.flip);
      expect(JSON.stringify(elsewhere)).toContain("bought in");
    }),
  );

  it.effect("records the reply without touching the job, and makes nothing after it", () =>
    Effect.gen(function* () {
      const { specs, production, sample } = yield* sampleRequest;
      const { job } = yield* specs.makeSpecSample({ id: sample.id });
      const replied = yield* specs.replySpecSample({ id: sample.id, status: "rejected" });
      expect(replied).toMatchObject({ status: "rejected", job: { woNo: job!.woNo } });
      expect((yield* production.getWorksOrder({ woNo: job!.woNo })).status).toBe("open");

      yield* production.cancelWorksOrder({ woNo: job!.woNo });
      const refused = yield* specs.makeSpecSample({ id: sample.id }).pipe(Effect.flip);
      expect(refused._tag).toBe("InvalidState");
      const [answered] = yield* specs.listSpecSamples({ specNo: sample.specNo! });
      expect(answered).toMatchObject({ job: null, making: null });
    }),
  );

  it.effect("records a made sample as sent, with its packing slip", () =>
    Effect.gen(function* () {
      const { specs, customerCode, sample, run } = yield* sampleRequest;
      const { id } = sample;
      const sent = {
        id,
        sentOn: day("2090-01-15"),
        sentVia: "ZZ Courier",
        sentReference: "ZZ-TRACK-1",
        sentTo: "ZZ Buyer\n1 ZZ Road",
      };
      const unsent = yield* specs.getSamplePackingSlip({ id }).pipe(Effect.flip);
      expect(unsent._tag).toBe("InvalidState");

      const { job } = yield* specs.makeSpecSample({ id });
      const early = yield* specs.sendSpecSample(sent).pipe(Effect.flip);
      expect(JSON.stringify(early)).toContain(`Job ${job!.woNo} is still making`);
      yield* run(job!.woNo);

      expect(yield* specs.sendSpecSample(sent)).toMatchObject({ making: "sent", ...sent });
      expect((yield* specs.listSpecSamples({ customerCode, making: "sent" })).length).toBe(1);
      expect(yield* specs.listSpecSamples({ customerCode, making: "made" })).toEqual([]);
      const slip = yield* specs.getSamplePackingSlip({ id });
      expect(slip.sample.sentTo).toBe(sent.sentTo);
      expect(slip.customerName).not.toBe("");
      // Where it went is the customer's address: only for staff who see contacts.
      const blanked = yield* specs.getSamplePackingSlip({ id }).pipe(asRoles(["shopfloor"]));
      expect(blanked.sample.sentTo).toBe("");

      // Correcting one thing keeps the rest; taking it back makes it a made sample again.
      const corrected = yield* specs.sendSpecSample({
        id,
        sentOn: sent.sentOn,
        sentReference: "ZZ-TRACK-2",
      });
      expect(corrected).toMatchObject({ ...sent, sentReference: "ZZ-TRACK-2" });
      expect(yield* specs.sendSpecSample({ id, sentOn: null })).toMatchObject({
        making: "made",
        sentOn: null,
      });
    }),
  );

  it.effect("sends a sample made elsewhere, and makes no job for it after", () =>
    Effect.gen(function* () {
      const { specs, sample } = yield* sampleRequest;
      const { id } = sample;
      const before = yield* specs
        .sendSpecSample({ id, sentOn: day("2000-01-01") })
        .pipe(Effect.flip);
      expect(JSON.stringify(before)).toContain("before the sample was asked for");
      const sent = yield* specs.sendSpecSample({ id, sentOn: day("2090-01-15") });
      expect(sent).toMatchObject({ making: "sent", job: null });
      const refused = yield* specs.makeSpecSample({ id }).pipe(Effect.flip);
      expect(JSON.stringify(refused)).toContain("already sent");
    }),
  );

  it.effect("lets only those who change sample requests raise the job", () =>
    Effect.gen(function* () {
      const { specs, sample } = yield* sampleRequest;
      const refused = yield* specs
        .makeSpecSample({ id: sample.id })
        .pipe(asRoles(["shopfloor"]), Effect.flip);
      expect(refused).toMatchObject({ _tag: "Forbidden" });
      const made = yield* specs.makeSpecSample({ id: sample.id }).pipe(asRoles(["estimating"]));
      expect(made.job).not.toBeNull();
    }),
  );
});
