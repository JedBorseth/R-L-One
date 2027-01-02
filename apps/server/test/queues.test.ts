import { expect } from "@effect/vitest";
import { boardLateForRun, type IsoDate, staffUserWithRoles } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { addDays } from "../src/production/Calendar.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { SalesOrderHandlers } from "../src/sales/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import {
  as,
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rolledBack,
  rpc,
  sql,
  testLayer,
  zz,
} from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(QueueHandlers, SalesOrderHandlers, PurchasingHandlers, StockHandlers),
);

const today = new Date().toISOString().slice(0, 10) as IsoDate;

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * An open job for a spec on mill board from `supplierCode` (or cut from a stock sheet, or
 * bought in), with no operations unless `machine` is given. Returns the job and its board part.
 */
const boardJob = (
  options: {
    readonly supplierCode?: string;
    readonly stockSheet?: boolean;
    readonly boughtIn?: boolean;
    readonly machine?: string;
  } = {},
) =>
  Effect.gen(function* () {
    const customerCode = yield* fixtures.customer();
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode, {
      boughtIn: options.boughtIn ?? false,
    });
    const board = yield* fixtures.boardPart();
    if (options.stockSheet) {
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId} WHERE id = ${specVersionId}
      `;
    } else if (!options.boughtIn) {
      const supplierCode = options.supplierCode ?? (yield* fixtures.supplier());
      const supplierMaterialId = yield* firstId(sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${board.materialId}, ${supplierCode}) RETURNING id
      `);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${specVersionId}
      `;
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS id
    `);
    if (options.machine) {
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
        VALUES (${woNo}, 10, ${options.machine}, 1000)
      `;
    }
    return { woNo, specNo, customerCode, boardPartId: board.partId };
  });

/** An open order dated today for `partId` with one line of `orderType`. */
const order = (
  customerCode: string,
  partId: number,
  orderType: "sales_only" | "bought_in" = "sales_only",
) =>
  Effect.gen(function* () {
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (${orderNo}, ${customerCode}, 'ZZ-PO-1')
    `;
    const lineId = yield* firstId(sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, ${orderType}, 500, 2, current_date + 10)
      RETURNING id
    `);
    return { orderNo, lineId };
  });

layer(TestLive)("queues", (it) => {
  it("follows a job's board from to order to issued", function* () {
    const supplierCode = yield* fixtures.supplier();
    const job = yield* boardJob({ supplierCode });
    const stateOf = (asOf: IsoDate = today) =>
      rpc.jobBoardStatus({ asOf, woNo: job.woNo }).pipe(Effect.map((rows) => rows[0]!));

    expect((yield* stateOf()).state).toBe("to_order");
    const all = yield* rpc.jobBoardStatus({ asOf: today });
    expect(all.find((s) => s.woNo === job.woNo)?.state).toBe("to_order");

    // On a board PO due in a week: ordered; a week later it is late.
    const dueOn = addDays(today, 7) as IsoDate;
    const { poNo } = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode: supplierCode as never,
      lines: [
        {
          partId: job.boardPartId,
          quantity: 600,
          price: 100,
          priceBasis: "per_msf",
          worksOrderNo: job.woNo,
          dueOn,
        },
      ],
    });
    expect(yield* stateOf()).toMatchObject({ state: "ordered", dueOn, onOrderQty: 600 });
    expect((yield* stateOf(addDays(today, 8) as IsoDate)).state).toBe("late");

    // Planned to run before its board is due in: late for its run, though not late yet.
    const machine = yield* fixtures.machine();
    const plannedFor = (day: string) =>
      sql`
          UPDATE job_operations SET planned_on = ${day}::date WHERE wo_no = ${job.woNo}
        `.pipe(Effect.orDie, Effect.andThen(stateOf()));
    yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty)
        VALUES (${job.woNo}, 10, ${machine}, 1000)
      `;
    expect(boardLateForRun(yield* stateOf())).toBe(false);
    const early = yield* plannedFor(addDays(today, 6));
    expect(early).toMatchObject({ lastDueOn: dueOn, runsOn: addDays(today, 6) });
    expect(boardLateForRun(early)).toBe(true);
    expect(boardLateForRun(yield* plannedFor(dueOn))).toBe(false);
    // With all its sheets here, more on order is nothing to wait for.
    expect(boardLateForRun({ ...early, neededQty: 600, heldQty: 600 })).toBe(false);
    // Its PO and Board to order say the same day, to warn whoever buys the board.
    yield* plannedFor(addDays(today, 6));
    const poLine = rpc.getPurchaseOrder({ poNo }).pipe(Effect.map((po) => po.lines[0]!));
    expect(yield* poLine).toMatchObject({ expectedOn: dueOn, runsOn: addDays(today, 6) });
    const unordered = yield* boardJob({ supplierCode, machine });
    const proposalOf = rpc
      .listJobBoardProposals({})
      .pipe(Effect.map((all) => all.find((p) => p.worksOrderNo === unordered.woNo)));
    expect((yield* proposalOf)?.runsOn).toBe(null);
    yield* sql`
        UPDATE job_operations SET planned_on = ${dueOn}::date WHERE wo_no = ${unordered.woNo}
      `;
    expect(yield* proposalOf).toMatchObject({ runsOn: dueOn, requiredBy: dueOn });

    // Board in and held for the job: received; once some is issued: issued.
    const palletId = yield* firstId(sql`
        INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${job.boardPartId}, 600, ${job.woNo})
        RETURNING id
      `);
    expect(yield* stateOf()).toMatchObject({ state: "received", heldQty: 600 });
    const toIssue = yield* rpc.listPallets({ boardToIssue: true, worksOrderNo: job.woNo });
    expect(toIssue.map((p) => p.id)).toEqual([palletId]);

    yield* sql`
        INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
        VALUES (${job.woNo}, ${palletId}, ${job.boardPartId}, 600)
      `;
    yield* sql`UPDATE pallets SET quantity = 0 WHERE id = ${palletId}`;
    expect(yield* stateOf()).toMatchObject({ state: "issued", issuedQty: 600 });
    expect(yield* rpc.listPallets({ boardToIssue: true, worksOrderNo: job.woNo })).toHaveLength(0);
  });

  it("needs no board for a bought-in item, and cuts a stock-sheet job from stock", function* () {
    const boughtIn = yield* boardJob({ boughtIn: true });
    const stockSheet = yield* boardJob({ stockSheet: true });
    const [a] = yield* rpc.jobBoardStatus({ asOf: today, woNo: boughtIn.woNo });
    const [b] = yield* rpc.jobBoardStatus({ asOf: today, woNo: stockSheet.woNo });
    expect(a?.state).toBe("not_needed");
    expect(b?.state).toBe("from_stock");
    // The tablet's shop floor staff see it too.
    const [floor] = yield* rpc
      .jobBoardStatus({ asOf: today, woNo: stockSheet.woNo })
      .pipe(asRoles(["shopfloor"]));
    expect(floor?.state).toBe("from_stock");
  });

  it("lists outstanding jobs with no route", function* () {
    const machine = yield* fixtures.machine();
    const bare = yield* boardJob();
    const routed = yield* boardJob({ machine });
    const jobs = yield* rpc.listJobsWithoutRoute({});
    const listed = jobs.find((j) => j.woNo === bare.woNo);
    expect(listed).toMatchObject({ specNo: bare.specNo, versionNo: 1, quantity: 1000 });
    expect(jobs.some((j) => j.woNo === routed.woNo)).toBe(false);
  });

  it("shows orders waiting for an acknowledgement, and orders changed since", function* () {
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const { orderNo, lineId } = yield* order(customerCode, partId);

    const awaiting = () =>
      rpc
        .listSalesOrders({ customerCode: customerCode as never, awaitingAcknowledgement: true })
        .pipe(Effect.map((rows) => rows.map((r) => [r.orderNo, r.acknowledgement])));
    expect(yield* awaiting()).toEqual([[orderNo, "not_sent"]]);
    const before = (yield* rpc.workQueues({ asOf: today })).ordersToAcknowledge!;
    expect(before).toBeGreaterThanOrEqual(1);

    yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect(yield* awaiting()).toEqual([]);
    const [sent] = yield* rpc.listSalesOrders({ customerCode: customerCode as never });
    expect(sent?.acknowledgement).toBe("sent");
    expect((yield* rpc.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(false);

    // A new quantity is not what the customer was told.
    yield* sql`UPDATE sales_order_lines SET quantity = 600 WHERE id = ${lineId}`;
    expect(yield* awaiting()).toEqual([[orderNo, "changed"]]);
    expect((yield* rpc.getSalesOrder({ orderNo })).ackChangedSinceSent).toBe(true);
    expect((yield* rpc.getOrderAcknowledgement({ orderNo })).changedSinceSent).toBe(true);

    // Sending it again puts it right; shipping some changes nothing it prints.
    const again = yield* rpc.markOrderAcknowledgementSent({ orderNo });
    expect(again.changedSinceSent).toBe(false);
    yield* sql`UPDATE sales_order_lines SET despatched_qty = 100 WHERE id = ${lineId}`;
    expect(yield* awaiting()).toEqual([]);
  });

  it("lists bought-in order lines to order and raises their POs", function* () {
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode, { boughtIn: true });
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const cheap = yield* fixtures.supplier();
    const dear = yield* fixtures.supplier();
    yield* sql`
        INSERT INTO supplier_part_prices (supplier_code, part_id, price, unit_code, supplier_ref)
        VALUES (${dear}, ${partId}, 1.25, 'EAC', 'D-1'), (${cheap}, ${partId}, 0.9, 'EAC', 'C-1')
      `;
    // What its quote counted on it costing, at 250 and at 1,000 each.
    yield* sql`DELETE FROM spec_qty_breaks WHERE spec_version_id = ${specVersionId}`;
    yield* sql`
        INSERT INTO spec_qty_breaks (spec_version_id, seq, quantity, total_cost_per_1000, price_each)
        VALUES (${specVersionId}, 1, 250, 820, 1.4), (${specVersionId}, 2, 1000, 760, 1.2)
      `;
    const { orderNo, lineId } = yield* order(customerCode, partId, "bought_in");

    const listed = (yield* rpc.listBoughtInLinesToOrder({})).find(
      (l) => l.salesOrderLineId === lineId,
    );
    expect(listed).toMatchObject({ orderNo, toOrderQty: 500, orderedQty: 0 });
    // 500 are ordered: the price of the break below.
    expect(listed?.quotedCostEach).toBe(0.82);
    expect(listed?.suppliers.map((s) => [s.supplierCode, s.price])).toEqual([
      [cheap, 0.9],
      [dear, 1.25],
    ]);
    // Supplier prices are costs.
    yield* rpc.listBoughtInLinesToOrder({}).pipe(asRoles(["shopfloor"]), refusedAs("Forbidden"));
    const noCosts = (yield* rpc.listBoughtInLinesToOrder({}).pipe(asRoles(["readonly"]))).find(
      (l) => l.salesOrderLineId === lineId,
    );
    expect(noCosts?.suppliers.every((s) => s.price === null)).toBe(true);
    expect(noCosts?.quotedCostEach).toBeNull();

    const queued = (yield* rpc.workQueues({ asOf: today })).boughtInToOrder!;
    expect(queued).toBeGreaterThanOrEqual(1);

    // Ordering 300 of the 500 from the cheapest supplier at its price on file.
    const [po] = yield* rpc.raiseBoughtInPurchaseOrders({
      lines: [{ salesOrderLineId: lineId, supplierCode: cheap as never, quantity: 300 }],
    });
    expect(po).toMatchObject({
      type: "back_to_back",
      supplierCode: cheap,
      salesOrderNo: orderNo,
    });
    expect(po?.lines.map((l) => [l.quantity, l.price, l.salesOrderLineId])).toEqual([
      [300, 0.9, lineId],
    ]);
    const left = (yield* rpc.listBoughtInLinesToOrder({})).find(
      (l) => l.salesOrderLineId === lineId,
    );
    expect(left).toMatchObject({ toOrderQty: 200, orderedQty: 300 });

    // The rest from the dearer one; then nothing is left and a second try is refused.
    yield* rpc.raiseBoughtInPurchaseOrders({
      lines: [{ salesOrderLineId: lineId, supplierCode: dear as never, quantity: 200 }],
    });
    expect(
      (yield* rpc.listBoughtInLinesToOrder({})).some((l) => l.salesOrderLineId === lineId),
    ).toBe(false);
    yield* rpc
      .raiseBoughtInPurchaseOrders({
        lines: [{ salesOrderLineId: lineId, supplierCode: dear as never, quantity: 1 }],
      })
      .pipe(refusedAs("InvalidState"));
  });

  it("shows each queue only to the staff who act on it", function* () {
    const admin = yield* rpc.workQueues({ asOf: today });
    expect(Object.values(admin).every((v) => typeof v === "number")).toBe(true);

    const readonly = yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["readonly"]));
    expect(Object.values(readonly).every((v) => v === null)).toBe(true);

    const buyer = yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["purchasing"]));
    expect(buyer.jobsNeedingBoard).not.toBeNull();
    expect(buyer.latePurchaseOrderLines).not.toBeNull();
    // Shipping is the warehouse's and planning's, not the buyer's.
    expect(buyer.linesReadyToShip).toBeNull();
    expect(yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["warehouse"]))).toMatchObject({
      linesReadyToShip: expect.any(Number),
      goodsDueToday: expect.any(Number),
      boardToIssue: expect.any(Number),
      latePurchaseOrderLines: null,
    });
    expect(buyer.quotesToApprove).toBeNull();
    expect(buyer.ordersToAcknowledge).toBeNull();
    expect(buyer.floorProblemsOpen).not.toBeNull();

    const estimator = yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["estimating"]));
    expect(estimator.quotesToApprove).not.toBeNull();
    expect(estimator.specsToApprove).not.toBeNull();
    // Only for those who can approve: the order desk asks for it instead (`askStaff`).
    const desk = yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["orderdesk"]));
    expect(desk.specsToApprove).toBeNull();
    expect(estimator.jobsToBookToStock).toBeNull();
    expect(estimator.floorProblemsOpen).toBeNull();

    // A supervisor on the Shop floor role answers problems from the tablets.
    const floor = yield* rpc.workQueues({ asOf: today }).pipe(asRoles(["shopfloor"]));
    expect(floor.floorProblemsOpen).not.toBeNull();
  });

  it("gives each role the queues of its own dashboard", function* () {
    const queues = (roles: Parameters<typeof asRoles>[0]) =>
      rpc.workQueues({ asOf: today }).pipe(asRoles(roles));

    const sales = yield* queues(["sales"]);
    expect(sales.myCrmTasksDue).not.toBeNull();
    expect(sales.quotesAwaitingReply).not.toBeNull();
    expect(sales.invoicesToIssue).toBeNull();
    expect(sales.planArrears).toBeNull();

    const planner = yield* queues(["production"]);
    expect(planner.planArrears).not.toBeNull();
    expect(planner.jobsWithoutRoute).not.toBeNull();
    expect(planner.myCrmTasksDue).toBeNull();

    const floor = yield* queues(["shopfloor"]);
    expect(floor.jobsToBookToStock).not.toBeNull();
    expect(floor.planArrears).toBeNull();

    const buyer = yield* queues(["purchasing"]);
    expect(buyer.goodsDueToday).not.toBeNull();
    expect(buyer.supplierFollowUps).not.toBeNull();
    expect(buyer.tripsToday).toBeNull();
    expect(buyer.supplierInvoicesToPost).toBeNull();

    // Goods in, board to issue and what goes out are the warehouse's.
    const warehouse = yield* queues(["warehouse"]);
    expect(warehouse.goodsDueToday).not.toBeNull();
    expect(warehouse.tripsToday).not.toBeNull();
    expect(warehouse.supplierFollowUps).toBeNull();

    const accounts = yield* queues(["accounts"]);
    expect(accounts.invoicesToIssue).not.toBeNull();
    expect(accounts.invoicesToPost).not.toBeNull();
    expect(accounts.billedNotShipped).not.toBeNull();
    expect(accounts.supplierInvoicesToPost).not.toBeNull();
    expect(accounts.samplesToMake).toBeNull();
  });

  it("counts only the signed-in user's CRM tasks due by today", function* () {
    const customerCode = yield* fixtures.customer();
    const taskType = yield* fixtures.referenceCode("crm_task_type", zz("T"));
    // A member of staff of their own, so tasks other tests raise can't move the count.
    const email = `${zz("U").toLowerCase()}@rlpackaging.ca`;
    const rep = staffUserWithRoles({ id: "zz-rep", email, name: "ZZ Rep" }, ["sales"]);
    const mine = () =>
      rpc.workQueues({ asOf: today }).pipe(
        as(rep),
        Effect.map((q) => q.myCrmTasksDue),
      );
    expect(yield* mine()).toBe(0);

    const task = (assignedTo: string, dueOn: string, done = false) =>
      sql`
          INSERT INTO crm_tasks (customer_code, task_type_code, assigned_to, due_on, completed_at)
          VALUES (${customerCode}, ${taskType}, ${assignedTo}, ${dueOn}::date,
                  ${done ? new Date() : null})
        `;
    yield* task(email, addDays(today, -2));
    yield* task(email, today);
    yield* task(email, addDays(today, 1));
    yield* task(email, today, true);
    yield* task("zz-someone-else@rlpackaging.ca", today);
    expect(yield* mine()).toBe(2);
  });

  it("counts plan arrears and jobs with no route", function* () {
    const machine = yield* fixtures.machine();
    const unrouted = yield* boardJob({ machine });
    const planned = yield* boardJob({ machine });
    // Other test files add, route and close jobs in the same database in parallel. One
    // snapshot for both counts leaves only what this test changes between them.
    yield* rolledBack(
      Effect.gen(function* () {
        yield* sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`;
        const before = yield* rpc.workQueues({ asOf: today });
        yield* sql`DELETE FROM job_operations WHERE wo_no = ${unrouted.woNo}`;
        yield* sql`
            UPDATE job_operations SET planned_on = ${addDays(today, -1)}::date
            WHERE wo_no = ${planned.woNo}
          `;
        const after = yield* rpc.workQueues({ asOf: today });
        expect(after.jobsWithoutRoute).toBe(before.jobsWithoutRoute! + 1);
        expect(after.planArrears).toBe(before.planArrears! + 1);
      }),
    );
  });

  it("counts finished jobs with nothing booked to stock", function* () {
    const machine = yield* fixtures.machine();
    const job = yield* boardJob({ machine });
    const count = () =>
      rpc.workQueues({ asOf: today }).pipe(Effect.map((q) => q.jobsToBookToStock!));
    const before = yield* count();
    yield* sql`UPDATE job_operations SET booked_qty = 1000 WHERE wo_no = ${job.woNo}`;
    yield* sql`UPDATE works_orders SET status = 'complete' WHERE wo_no = ${job.woNo}`;
    // Other test files add finished jobs to the same database in parallel, so the count can
    // only be checked to have gone up by at least this one.
    expect(yield* count()).toBeGreaterThanOrEqual(before + 1);
  });
});

/** Two suppliers' prices on file for a bought-in item; the suppliers the order line lists, cheapest first. */
const listed = (
  prices: Record<
    "first" | "second",
    { readonly price: number; readonly unitCode: string; readonly currency: "CAD" | "USD" }
  >,
) =>
  Effect.gen(function* () {
    const customer = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customer, { boughtIn: true });
    const partId = yield* fixtures.finishedPart(specVersionId, customer);
    const names = new Map<string, string>();
    for (const [name, p] of Object.entries(prices)) {
      const code = yield* fixtures.supplier();
      names.set(code, name);
      yield* sql`UPDATE suppliers SET currency_code = ${p.currency} WHERE code = ${code}`;
      yield* sql`
        INSERT INTO supplier_part_prices (supplier_code, part_id, price, unit_code)
        VALUES (${code}, ${partId}, ${p.price}, ${p.unitCode})
      `;
    }
    const { orderNo } = yield* order(customer, partId, "bought_in");
    const line = (yield* rpc.listBoughtInLinesToOrder({})).find((l) => l.orderNo === orderNo)!;
    return line.suppliers.map((s) => names.get(s.supplierCode));
  });

layer(TestLive)("the cheapest supplier of a bought-in item", (it) => {
  it("compares a price per thousand with a price each", function* () {
    // $900 a thousand is 90 cents.
    expect(
      yield* listed({
        first: { price: 900, unitCode: "THO", currency: "CAD" },
        second: { price: 1.25, unitCode: "EAC", currency: "CAD" },
      }),
    ).toEqual(["first", "second"]);
  });

  it.rolledBack("compares US and Canadian prices in Canadian dollars", function* () {
    yield* fixtures.referenceCode("currency", "USD");
    yield* sql`
          INSERT INTO fx_rates (rate_date, rate) VALUES (current_date, 1.38)
          ON CONFLICT (rate_date) DO UPDATE SET rate = 1.38
        `;
    // US$1.00 is C$1.38.
    expect(
      yield* listed({
        first: { price: 1.2, unitCode: "EAC", currency: "CAD" },
        second: { price: 1, unitCode: "EAC", currency: "USD" },
      }),
    ).toEqual(["first", "second"]);
  });
});
