import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { asRoles, day, fixtures, refusedAs, rpc, sql, suite } from "./support.ts";

/**
 * A request for 5 samples of a fresh item still in design, whose one step runs on `machine`
 * from a stock sheet with 100 on hand.
 */
const sampleRequest = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine], status: "pending" });
  const board = yield* fixtures.boardPart();
  yield* sql`UPDATE spec_versions SET stock_board_part_id = ${board.partId}
             WHERE id = ${spec.specVersionId}`;
  const [pallet] = yield* sql<{ id: number }>`
    INSERT INTO pallets (part_id, quantity, unit_cost) VALUES (${board.partId}, 100, 3.22)
    RETURNING id`;
  const sample = yield* rpc.createSpecSample({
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
      yield* rpc.issueMaterial({
        woNo,
        palletId: pallet!.id,
        quantity: 5,
      });
      const job = yield* rpc.getWorksOrder({ woNo });
      yield* rpc.bookProduction({
        operationId: job.operations[0]!.id,
        goodQty: 5,
        runHours: 0.5,
        operatorCode,
        completeOperation: true,
      });
    });
  return { customerCode, machine, spec, board, sample, run };
});

suite("making samples", (it) => {
  it("raises one job for an unapproved item, however often it is pressed", function* () {
    const { spec, sample, customerCode } = yield* sampleRequest;
    expect(sample).toMatchObject({ making: "to_make", job: null });

    const pressed = yield* Effect.all(
      [1, 2, 3].map(() => rpc.makeSpecSample({ id: sample.id })),
      { concurrency: "unbounded" },
    );
    expect(new Set(pressed.map((s) => s.job?.woNo)).size).toBe(1);
    const again = yield* rpc.makeSpecSample({ id: sample.id });
    const woNo = again.job!.woNo;
    expect(again).toMatchObject({
      making: "being_made",
      status: "pending",
      job: { woNo: pressed[0]!.job!.woNo, status: "open", quantity: 5, dueOn: "2090-01-16" },
    });
    const jobs = yield* rpc.listWorksOrders({ search: customerCode });
    expect(jobs.map((j) => j.woNo)).toEqual([woNo]);

    const job = yield* rpc.getWorksOrder({ woNo });
    expect(job).toMatchObject({
      sample: { id: sample.id, sampleNo: 1 },
      sampleNotes: "ZZ two plain, three printed",
      salesOrderLineId: null,
      customerCode,
    });
    expect(job.operations).toHaveLength(1);
    // The item is as unapproved as it was, and still free to change.
    expect((yield* rpc.getSpec({ specNo: spec.specNo })).status).toBe("pending");
  });

  it("marks the job as a sample's wherever production sees it", function* () {
    const { machine, sample } = yield* sampleRequest;
    const { job } = yield* rpc.makeSpecSample({ id: sample.id });
    const woNo = job!.woNo;
    const mark = { id: sample.id, sampleNo: 1 };

    expect((yield* rpc.getJobSheet({ woNo })).sample).toEqual(mark);
    expect((yield* rpc.getJobSheet({ woNo })).sampleNotes).toContain("three printed");
    const operation = (yield* rpc.getWorksOrder({ woNo })).operations[0]!;
    yield* rpc.unplanOperation({ operationId: operation.id });
    const unplanned = yield* rpc.unplannedOperations();
    expect(unplanned.find((o) => o.woNo === woNo)?.sample).toEqual(mark);
    yield* rpc.planOperation({ operationId: operation.id, plannedOn: day("2090-01-12") });
    const schedule = yield* rpc.machineSchedule({
      from: day("2090-01-09"),
      to: day("2090-01-13"),
      machineCode: machine,
    });
    const planned = JSON.stringify(schedule);
    expect(planned).toContain(`"sampleNo":1`);
    const list = yield* rpc.machineJobs({ machineCode: machine, through: day("2090-01-31") });
    expect(list.map((j) => j.sample)).toEqual([mark]);

    expect((yield* rpc.floorJob({ machineCode: machine, woNo })).sample).toEqual(mark);
    const rows = yield* rpc.productionPlan({
      dueFrom: day("2090-01-16"),
      dueTo: day("2090-01-16"),
    });
    expect(rows.find((r) => r.woNo === woNo)?.sample).toEqual(mark);
    const { hits } = yield* rpc.globalSearch({ query: String(woNo) });
    expect(hits.find((h) => h.key === String(woNo))?.subtitle).toContain("Sample 1");
  });

  it("keeps what it makes out of stock, with its costs on the job", function* () {
    const { customerCode, sample, run } = yield* sampleRequest;
    const { job } = yield* rpc.makeSpecSample({ id: sample.id });
    const woNo = job!.woNo;
    yield* run(woNo);

    const made = yield* rpc.getWorksOrder({ woNo });
    expect(made).toMatchObject({ status: "complete", madeQty: 5, bookedToStockQty: 0 });
    expect(made.costs!.material).toBeCloseTo(5 * 3.22, 2);
    expect(made.bookings).toHaveLength(1);

    const refused = yield* rpc.bookToStock({ woNo, quantity: 5 }).pipe(refusedAs("InvalidState"));
    expect(JSON.stringify(refused)).toContain("never goes into stock");
    const [held] = yield* sql<{ pallets: number; receipts: number }>`
        SELECT (SELECT count(*)::int FROM pallets WHERE part_id = ${made.partId}) AS pallets,
               (SELECT count(*)::int FROM job_receipts WHERE wo_no = ${woNo}) AS receipts`;
    expect(held).toEqual({ pallets: 0, receipts: 0 });
    // Nor is anyone asked to book it in.
    expect(yield* rpc.listWorksOrders({ search: customerCode, toBookToStock: true })).toEqual([]);

    const [listed] = yield* rpc.listSpecSamples({ customerCode, making: "made" });
    expect(listed).toMatchObject({
      id: sample.id,
      status: "pending",
      making: "made",
      job: { woNo, madeQty: 5, nextMachineCode: null },
    });
  });

  it("leaves orders and stock jobs waiting for approval, and the design open", function* () {
    const { spec, sample, run } = yield* sampleRequest;
    const { job } = yield* rpc.makeSpecSample({ id: sample.id });
    const { partId } = yield* rpc.getWorksOrder({ woNo: job!.woNo });
    const stock = { partId, quantity: 100, dueOn: day("2090-02-01") };

    yield* rpc.createStockWorksOrder(stock).pipe(refusedAs("ValidationFailed"));
    const order = yield* rpc
      .createOrderFromSpec({ specNo: spec.specNo, quantity: 100, dueOn: day("2090-02-01") })
      .pipe(Effect.flip);
    expect(JSON.stringify(order)).toContain("only an approved or live item can be ordered");

    // Its design holds while the sample is being made to it, then opens again.
    const patch = { specNo: spec.specNo, length16ths: 200 };
    const packing = yield* rpc.updateSpecVersion({ specNo: spec.specNo, straps: 2 });
    expect(packing.straps).toBe(2);
    const during = yield* rpc.updateSpecVersion(patch).pipe(Effect.flip);
    expect(JSON.stringify(during)).toContain(`job ${job!.woNo}`);
    yield* run(job!.woNo);
    expect((yield* rpc.updateSpecVersion(patch)).length16ths).toBe(200);
    // The sample's own job stays as it was made.
    expect((yield* rpc.getJobSheet({ woNo: job!.woNo })).length16ths).toBe(192);
  });

  it("makes the sample again once its job is cancelled", function* () {
    const { customerCode, sample } = yield* sampleRequest;
    const first = yield* rpc.makeSpecSample({ id: sample.id });
    yield* rpc.cancelWorksOrder({ woNo: first.job!.woNo });
    const [waiting] = yield* rpc.listSpecSamples({ customerCode, making: "to_make" });
    expect(waiting).toMatchObject({ id: sample.id, job: null });

    const second = yield* rpc.makeSpecSample({ id: sample.id });
    expect(second.job!.woNo).not.toBe(first.job!.woNo);
    expect(second.making).toBe("being_made");
    const cancelled = yield* rpc.getWorksOrder({ woNo: first.job!.woNo });
    expect(cancelled).toMatchObject({ status: "cancelled", sample: { id: sample.id } });
  });

  it("moves the job with the request until it has started, then only its due date", function* () {
    const { board, sample, run } = yield* sampleRequest;
    const { job } = yield* rpc.makeSpecSample({ id: sample.id });
    const woNo = job!.woNo;
    const id = sample.id;
    const moved = yield* rpc.updateSpecSample({ id, quantity: 8, dueOn: day("2090-01-18") });
    expect(moved.job).toMatchObject({ quantity: 8, dueOn: "2090-01-18" });
    for (const change of [{ quantity: 0 }, { dueOn: null }]) {
      yield* rpc.updateSpecSample({ id, ...change }).pipe(refusedAs("InvalidState"));
    }
    // Notes are the request's own, and show on the job as they are now.
    yield* rpc.updateSpecSample({ id, notes: "ZZ all plain" });
    expect((yield* rpc.getWorksOrder({ woNo })).sampleNotes).toBe("ZZ all plain");

    const [pallet] = yield* sql<{ id: number }>`
        SELECT id FROM pallets WHERE part_id = ${board.partId}`;
    yield* rpc.issueMaterial({
      woNo,
      palletId: pallet!.id,
      quantity: 1,
    });
    // Board issued: the job has started, so only the date still moves.
    const started = yield* rpc.updateSpecSample({ id, quantity: 9 }).pipe(Effect.flip);
    expect(JSON.stringify(started)).toContain(`job ${woNo} has started`);
    const later = yield* rpc.updateSpecSample({ id, dueOn: day("2090-01-19") });
    expect(later.job).toMatchObject({ quantity: 8, dueOn: "2090-01-19" });

    yield* run(woNo);
    const quantity = yield* rpc.updateSpecSample({ id, quantity: 9 }).pipe(Effect.flip);
    const due = yield* rpc.updateSpecSample({ id, dueOn: day("2090-01-20") }).pipe(Effect.flip);
    expect([quantity._tag, due._tag]).toEqual(["InvalidState", "InvalidState"]);
    // Nothing of a refused change is kept.
    const [kept] = yield* rpc.listSpecSamples({ specNo: sample.specNo! });
    expect(kept).toMatchObject({ quantity: 8, dueOn: "2090-01-19" });
  });

  it("says everything the sample still lacks", function* () {
    const customerCode = yield* fixtures.customer();
    const spec = yield* fixtures.spec(customerCode, { status: "pending" });
    const bare = yield* rpc.createSpecSample({ specNo: spec.specNo });
    const refused = yield* rpc.makeSpecSample({ id: bare.id }).pipe(refusedAs("ValidationFailed"));
    expect(JSON.stringify(refused)).toContain(
      "It still needs a quantity, a due date, a route and a board",
    );
    const bought = yield* fixtures.spec(customerCode, { status: "pending", boughtIn: true });
    const request = yield* rpc.createSpecSample({
      specNo: bought.specNo,
      quantity: 1,
      dueOn: day("2090-01-16"),
    });
    const elsewhere = yield* rpc.makeSpecSample({ id: request.id }).pipe(Effect.flip);
    expect(JSON.stringify(elsewhere)).toContain("bought in");
  });

  it("records the reply without touching the job, and makes nothing after it", function* () {
    const { sample } = yield* sampleRequest;
    const { job } = yield* rpc.makeSpecSample({ id: sample.id });
    const replied = yield* rpc.replySpecSample({ id: sample.id, status: "rejected" });
    expect(replied).toMatchObject({ status: "rejected", job: { woNo: job!.woNo } });
    expect((yield* rpc.getWorksOrder({ woNo: job!.woNo })).status).toBe("open");

    yield* rpc.cancelWorksOrder({ woNo: job!.woNo });
    yield* rpc.makeSpecSample({ id: sample.id }).pipe(refusedAs("InvalidState"));
    const [answered] = yield* rpc.listSpecSamples({ specNo: sample.specNo! });
    expect(answered).toMatchObject({ job: null, making: null });
  });

  it("records a made sample as sent, with its packing slip", function* () {
    const { customerCode, sample, run } = yield* sampleRequest;
    const { id } = sample;
    const sent = {
      id,
      sentOn: day("2090-01-15"),
      sentVia: "ZZ Courier",
      sentReference: "ZZ-TRACK-1",
      sentTo: "ZZ Buyer\n1 ZZ Road",
    };
    yield* rpc.getSamplePackingSlip({ id }).pipe(refusedAs("InvalidState"));

    const { job } = yield* rpc.makeSpecSample({ id });
    const early = yield* rpc.sendSpecSample(sent).pipe(Effect.flip);
    expect(JSON.stringify(early)).toContain(`Job ${job!.woNo} is still making`);
    yield* run(job!.woNo);

    expect(yield* rpc.sendSpecSample(sent)).toMatchObject({ making: "sent", ...sent });
    expect((yield* rpc.listSpecSamples({ customerCode, making: "sent" })).length).toBe(1);
    expect(yield* rpc.listSpecSamples({ customerCode, making: "made" })).toEqual([]);
    const slip = yield* rpc.getSamplePackingSlip({ id });
    expect(slip.sample.sentTo).toBe(sent.sentTo);
    expect(slip.customerName).not.toBe("");
    // Where it went is the customer's address: only for staff who see contacts.
    const blanked = yield* rpc.getSamplePackingSlip({ id }).pipe(asRoles(["shopfloor"]));
    expect(blanked.sample.sentTo).toBe("");

    // Correcting one thing keeps the rest; taking it back makes it a made sample again.
    const corrected = yield* rpc.sendSpecSample({
      id,
      sentOn: sent.sentOn,
      sentReference: "ZZ-TRACK-2",
    });
    expect(corrected).toMatchObject({ ...sent, sentReference: "ZZ-TRACK-2" });
    expect(yield* rpc.sendSpecSample({ id, sentOn: null })).toMatchObject({
      making: "made",
      sentOn: null,
    });
  });

  it("sends a sample made elsewhere, and makes no job for it after", function* () {
    const { sample } = yield* sampleRequest;
    const { id } = sample;
    const before = yield* rpc.sendSpecSample({ id, sentOn: day("2000-01-01") }).pipe(Effect.flip);
    expect(JSON.stringify(before)).toContain("before the sample was asked for");
    const sent = yield* rpc.sendSpecSample({ id, sentOn: day("2090-01-15") });
    expect(sent).toMatchObject({ making: "sent", job: null });
    const refused = yield* rpc.makeSpecSample({ id }).pipe(Effect.flip);
    expect(JSON.stringify(refused)).toContain("already sent");
  });

  it("lets only those who change sample requests raise the job", function* () {
    const { sample } = yield* sampleRequest;
    yield* rpc
      .makeSpecSample({ id: sample.id })
      .pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    const made = yield* rpc.makeSpecSample({ id: sample.id }).pipe(asRoles(["estimating"]));
    expect(made.job).not.toBeNull();
  });
});
