import { expect } from "@effect/vitest";
import { businessDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { addDays } from "../src/production/Calendar.ts";
import { boardIntoStock, boardPallet, jobWithoutSteps, newItem, salesOrder } from "./records.ts";
import { asRoles, type Columns, fixtures, refusedAs, rpc, sql, suite, update } from "./support.ts";

const today = businessDate();
const dueTo = addDays(today, 30);

/**
 * An open job for 1000, due in two weeks on an order line with a PO, for a spec 2 up with the
 * customer's reference ZZ-REF-1, cut from a stock sheet or on mill board from a supplier, with
 * one operation on each of `machines`, the first planned today. `spec` sets anything else on
 * the item.
 */
const boardJob = (options: {
  readonly stockSheet: boolean;
  readonly machines: number;
  readonly spec?: Columns;
}) =>
  Effect.gen(function* () {
    const board = yield* fixtures.boardPart();
    const supplierCode = yield* fixtures.supplier();
    const { partId, customerCode } = yield* newItem({
      version: {
        customerRef: "ZZ-REF-1",
        numberOutDeckle: 2,
        palletQty: 400,
        printed: true,
        closure: "glue",
        ...(options.stockSheet
          ? { stockBoardPartId: board.partId }
          : { supplierMaterialId: yield* fixtures.supplies(supplierCode, board.materialId) }),
        ...options.spec,
      },
    });
    const machines = yield* Effect.replicateEffect(fixtures.machine(), options.machines);
    const line = { partId, quantity: 1000, dueOn: addDays(today, 14), job: machines };
    const { orderNo, woNo } = yield* salesOrder(customerCode, [line], { customerPo: "ZZ-PO-7" });
    const first = { woNo, machineCode: machines[0] };
    yield* update("job_operations", first, { plannedOn: today });
    return {
      woNo,
      orderNo,
      partId,
      customerCode,
      supplierCode,
      machines,
      boardPartId: board.partId,
    };
  });

type Plan = Partial<Parameters<typeof rpc.productionPlan>[0]>;

/** The one job of this customer on the plan for the next 30 days. */
const planOf = (job: { readonly customerCode: string }, more: Plan = {}) =>
  Effect.map(
    rpc.productionPlan({ dueTo, customerCode: job.customerCode, ...more }),
    ([row]) => row!,
  );

suite("production plan", (it) => {
  it("narrows the plan to one customer or one sales order", function* () {
    const a = yield* boardJob({ stockSheet: true, machines: 1 });
    const b = yield* boardJob({ stockSheet: true, machines: 1 });
    const jobs = (filters: Plan) =>
      Effect.map(rpc.productionPlan({ dueTo, ...filters }), (rows) => rows.map((r) => r.woNo));

    expect(yield* jobs({ customerCode: a.customerCode })).toEqual([a.woNo]);
    expect(yield* jobs({ orderNo: a.orderNo })).toEqual([a.woNo]);
    expect(yield* jobs({ orderNo: b.orderNo })).toEqual([b.woNo]);
    // The filters narrow each other and the due dates.
    expect(yield* jobs({ orderNo: a.orderNo, customerCode: b.customerCode })).toEqual([]);
    expect(yield* jobs({ orderNo: a.orderNo, dueTo: today })).toEqual([]);

    // A kit's component job has no order line of its own: it is found under the kit's order.
    const componentWoNo = yield* jobWithoutSteps(a.partId, {
      dueOn: addDays(today, 14),
      kitWoNo: a.woNo,
    });
    expect(yield* jobs({ orderNo: a.orderNo })).toEqual(
      [a.woNo, componentWoNo].sort((x, y) => x - y),
    );
  });

  it("shows each job's board, route, order line and the board in stock", function* () {
    const stockJob = yield* boardJob({ stockSheet: true, machines: 2 });
    const millJob = yield* boardJob({ stockSheet: false, machines: 1 });
    const { customerCode, boardPartId } = stockJob;
    const rowsWith = (board: "in_stock" | "short") =>
      rpc.productionPlan({ dueTo, customerCode, board });

    const row = yield* planOf(stockJob, { dueFrom: today });
    expect(row).toMatchObject({
      woNo: stockJob.woNo,
      customerPo: "ZZ-PO-7",
      customerRef: "ZZ-REF-1",
      route: stockJob.machines.join(" "),
      nextMachineCode: stockJob.machines[0],
      plannedOn: today,
      printed: true,
      closure: "glue",
      pallets: 3,
      jobSheetPrinted: false,
      // 1000 at 2 up: 500 sheets, none in stock yet.
      board: {
        state: "from_stock",
        source: "stock",
        sheetsRequired: 500,
        stockQty: 0,
        locations: [],
        inStock: false,
        partNo: expect.stringMatching(/^ZZ/),
      },
    });
    expect(yield* rowsWith("short")).toMatchObject([{ woNo: stockJob.woNo }]);
    expect(yield* rowsWith("in_stock")).toEqual([]);

    // Free stock of the sheet, enough for the job: in stock, and where it is.
    yield* boardIntoStock(boardPartId, 300);
    yield* boardIntoStock(boardPartId, 250);
    expect((yield* rowsWith("in_stock"))[0]).toMatchObject({
      woNo: stockJob.woNo,
      board: { stockQty: 550, locations: ["WHSE"], inStock: true },
    });

    // Mill board on order: the PO, its supplier and when it is due; short until it is in.
    const dueOn = addDays(today, 5);
    const po = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode: millJob.supplierCode,
      lines: [
        {
          partId: millJob.boardPartId,
          quantity: 500,
          price: 100,
          priceBasis: "per_msf",
          worksOrderNo: millJob.woNo,
          dueOn,
        },
      ],
    });
    const mill = yield* planOf(millJob);
    expect(mill.board).toMatchObject({
      state: "ordered",
      source: "mill",
      poNo: po.poNo,
      supplierCode: millJob.supplierCode,
      dueOn,
      onOrderQty: 500,
      inStock: false,
    });

    // A step with no run speed is planned at no run hours: the plan names its machine.
    expect(mill.noSpeedMachines).toEqual([mill.route]);
    yield* update("job_operations", { woNo: millJob.woNo }, { runSpeed: 1000 });
    expect((yield* planOf(millJob)).noSpeedMachines).toEqual([]);

    // Shop floor staff read it too; a range the wrong way round is refused.
    const floor = yield* rpc
      .productionPlan({ dueTo, customerCode: millJob.customerCode })
      .pipe(asRoles(["shopfloor"]));
    expect(floor).toHaveLength(1);
    yield* rpc
      .productionPlan({ dueFrom: addDays(today, 2), dueTo: today })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("puts the board on the machine schedule, the tablet and the job list", function* () {
    const job = yield* boardJob({ stockSheet: true, machines: 2 });
    yield* boardIntoStock(job.boardPartId, 800);
    const machineCode = job.machines[0]!;

    const schedule = yield* rpc.machineSchedule({ machineCode, from: today, to: today });
    expect(schedule.operations[0]).toMatchObject({
      woNo: job.woNo,
      customerPo: "ZZ-PO-7",
      customerRef: "ZZ-REF-1",
      route: job.machines.join(" "),
      board: { source: "stock", stockQty: 800, locations: ["WHSE"], inStock: true },
    });

    const tablet = yield* rpc.floorMachine({ machineCode });
    const listed = tablet.jobs.find((j) => j.woNo === job.woNo);
    expect(listed?.board).toMatchObject({ stockQty: 800, locations: ["WHSE"], inStock: true });

    const [summary] = yield* rpc.listWorksOrders({ customerCode: job.customerCode });
    expect(summary).toMatchObject({ customerPo: "ZZ-PO-7", customerRef: "ZZ-REF-1" });
  });

  it("counts order sheets, each of several press sheets", function* () {
    // 1,000 at 2 up on 500 press sheets, 2 to an order sheet: 250 sheets twice as wide.
    const job = yield* boardJob({
      stockSheet: false,
      machines: 1,
      spec: { orderAcross: 2, sheetDeckle16ths: 320, sheetChop16ths: 640 },
    });
    const held = { worksOrderNo: job.woNo };
    yield* boardIntoStock(job.boardPartId, 249, held);
    expect((yield* planOf(job)).board?.inStock).toBe(false);
    yield* boardIntoStock(job.boardPartId, 1, held);
    expect((yield* planOf(job)).board).toMatchObject({
      sheetsRequired: 250,
      sheetWidth16ths: 640,
      sheetLength16ths: 640,
      heldQty: 250,
      inStock: true,
    });
  });

  it("still needs the lid's board when stock sheets are chosen for the tray", function* () {
    const job = yield* boardJob({
      stockSheet: false,
      machines: 1,
      spec: { blank2Width16ths: 200, blank2Length16ths: 300 },
    });
    const chosen = yield* boardPallet(500);
    yield* rpc.useStockBoardForJob({ woNo: job.woNo, stockPartId: chosen.partId, sheets: 500 });
    // 500 for the trays and 1,000 for the lids, of which none has come.
    expect((yield* planOf(job)).board).toMatchObject({ sheetsRequired: 1500, inStock: false });
  });

  it("does not take a laminated job's inner sleeves for its board", function* () {
    const inner = yield* fixtures.boardPart();
    const job = yield* boardJob({
      stockSheet: false,
      machines: 1,
      spec: {
        innerSleeve: true,
        innerSupplierMaterialId: yield* fixtures.supplies(
          yield* fixtures.supplier(),
          inner.materialId,
        ),
      },
    });
    const states = Effect.gen(function* () {
      const [status] = yield* rpc.jobBoardStatus({ asOf: today, woNo: job.woNo });
      const { board } = yield* planOf(job);
      return [status?.state, board?.state, board?.inStock];
    });
    const held = { worksOrderNo: job.woNo };
    yield* boardIntoStock(inner.partId, 1000, held);
    expect(yield* states).toEqual(["to_order", "to_order", false]);
    yield* sql`
      INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
      SELECT works_order_no, id, part_id, quantity FROM pallets WHERE part_id = ${inner.partId}
    `;
    expect(yield* states).toEqual(["to_order", "to_order", false]);
    yield* boardIntoStock(job.boardPartId, 500, held);
    expect(yield* states).toEqual(["received", "received", true]);
  });

  it("filters the plan and the job list on each job's current machine", function* () {
    const job = yield* boardJob({ stockSheet: true, machines: 2 });
    const [first, second] = job.machines as [string, string];
    const planned = (currentMachineCode: string) =>
      rpc
        .productionPlan({ dueTo, currentMachineCode })
        .pipe(Effect.map((rows) => rows.map((r) => [r.woNo, r.nextMachineCode])));
    const listed = (currentMachineCode: string) =>
      rpc
        .listWorksOrders({ currentMachineCode })
        .pipe(Effect.map((rows) => rows.map((r) => [r.woNo, r.nextMachineCode])));

    // Not started: the first step's machine is its current one.
    expect(yield* planned(first)).toEqual([[job.woNo, first]]);
    expect(yield* listed(first)).toEqual([[job.woNo, first]]);
    expect(yield* planned(second)).toEqual([]);
    expect(yield* listed(second)).toEqual([]);

    // The first step done: the job moves on to the second machine.
    const completed = { completedAt: new Date() };
    const firstStep = { woNo: job.woNo, machineCode: first };
    yield* update("job_operations", firstStep, completed);
    expect(yield* planned(second)).toEqual([[job.woNo, second]]);
    expect(yield* listed(second)).toEqual([[job.woNo, second]]);
    expect(yield* listed(first)).toEqual([]);

    // Every step done: no current machine.
    yield* update("job_operations", { woNo: job.woNo }, completed);
    const [done] = yield* rpc.listWorksOrders({ customerCode: job.customerCode });
    expect(done?.nextMachineCode).toBeNull();
    expect(yield* listed(second)).toEqual([]);
  });
});
