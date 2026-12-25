import { expect, layer } from "@effect/vitest";
import {
  BoardDecisionRpcs,
  businessDate,
  FloorRpcs,
  type IsoDate,
  ProductionPlanRpcs,
  ProductionRpcs,
  PurchasingRpcs,
  QueueRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { FloorHandlers } from "../src/floor/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { ProductionPlanHandlers } from "../src/production/ProductionPlanRepo.ts";
import { BoardDecisionHandlers } from "../src/purchasing/boardDecisionHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { asRoles, fixtures, testLayer } from "./support.ts";

const TestLive = testLayer(
  Layer.mergeAll(
    ProductionPlanHandlers,
    ProductionHandlers,
    FloorHandlers,
    PurchasingHandlers,
    BoardDecisionHandlers,
    QueueHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/**
 * An open job for 1000, due in two weeks on an order line with a PO, for a spec 2 up with the
 * customer's reference ZZ-REF-1, cut from a stock sheet or on mill board from a supplier, with
 * one operation on each of `machines`, the first planned today. `spec` sets anything else on
 * the item.
 */
const boardJob = (options: {
  readonly stockSheet: boolean;
  readonly machines: number;
  readonly spec?: Record<string, unknown>;
}) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customerCode = yield* fixtures.customer();
    const { specVersionId } = yield* fixtures.spec(customerCode);
    const board = yield* fixtures.boardPart();
    const supplierCode = yield* fixtures.supplier();
    yield* sql`
      UPDATE spec_versions SET customer_ref = 'ZZ-REF-1', number_out_deckle = 2, pallet_qty = 400,
                               printed = true, closure = 'glue'
      WHERE id = ${specVersionId}
    `.pipe(Effect.orDie);
    if (options.stockSheet) {
      yield* sql`
        UPDATE spec_versions SET stock_board_part_id = ${board.partId} WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    } else {
      const supplierMaterialId = yield* firstId(sql`
        INSERT INTO supplier_materials (material_id, supplier_code)
        VALUES (${board.materialId}, ${supplierCode}) RETURNING id
      `);
      yield* sql`
        UPDATE spec_versions SET supplier_material_id = ${supplierMaterialId}
        WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    }
    if (options.spec) {
      yield* sql`
        UPDATE spec_versions SET ${sql.update(options.spec)} WHERE id = ${specVersionId}
      `.pipe(Effect.orDie);
    }
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const orderNo = yield* firstId(sql`
      INSERT INTO sales_orders (order_no, customer_code, customer_po)
      VALUES (next_number('sales_order'), ${customerCode}, 'ZZ-PO-7') RETURNING order_no AS id
    `);
    const lineId = yield* firstId(sql`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 2, current_date + 14)
      RETURNING id
    `);
    const woNo = yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on, sales_order_line_id)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14, ${lineId})
      RETURNING wo_no AS id
    `);
    const machines: Array<string> = [];
    for (let i = 0; i < options.machines; i++) {
      const machine = yield* fixtures.machine();
      machines.push(machine);
      yield* sql`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, planned_on)
        VALUES (${woNo}, ${10 * (i + 1)}, ${machine}, 1000,
                ${i === 0 ? sql`current_date` : sql`NULL`})
      `.pipe(Effect.orDie);
    }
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

const today = businessDate();

/** The job's board on the plan. */
const planBoard = (job: { readonly woNo: number; readonly customerCode: string }) =>
  Effect.gen(function* () {
    const plan = yield* RpcTest.makeClient(ProductionPlanRpcs);
    const [row] = yield* plan.productionPlan({
      dueTo: addDays(today, 30) as IsoDate,
      customerCode: job.customerCode as never,
    });
    return row!.board;
  });

/** Board on hand, held for `woNo` when given. */
const receiveBoard = (partId: number, quantity: number, woNo: number | null = null) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO pallets (part_id, quantity, works_order_no) VALUES (${partId}, ${quantity}, ${woNo})
    `;
  }).pipe(Effect.orDie);

layer(TestLive)("production plan", (it) => {
  it.effect("narrows the plan to one customer or one sales order", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* RpcTest.makeClient(ProductionPlanRpcs);
      const a = yield* boardJob({ stockSheet: true, machines: 1 });
      const b = yield* boardJob({ stockSheet: true, machines: 1 });
      const dueTo = addDays(today, 30) as IsoDate;
      const jobs = (filters: { customerCode?: string; orderNo?: number; dueTo?: IsoDate }) =>
        plan.productionPlan({ dueTo, ...filters } as never).pipe(
          Effect.map((rows) => rows.map((r) => r.woNo)),
          Effect.orDie,
        );

      expect(yield* jobs({ customerCode: a.customerCode })).toEqual([a.woNo]);
      expect(yield* jobs({ orderNo: a.orderNo })).toEqual([a.woNo]);
      expect(yield* jobs({ orderNo: b.orderNo })).toEqual([b.woNo]);
      // The filters narrow each other and the due dates.
      expect(yield* jobs({ orderNo: a.orderNo, customerCode: b.customerCode })).toEqual([]);
      expect(yield* jobs({ orderNo: a.orderNo, dueTo: today })).toEqual([]);

      // A kit's component job has no order line of its own: it is found under the kit's order.
      const componentWoNo = yield* firstId(sql`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on, kit_wo_no)
        VALUES (next_number('sales_order'), ${a.partId}, 100, current_date + 14, ${a.woNo})
        RETURNING wo_no AS id
      `);
      expect(yield* jobs({ orderNo: a.orderNo })).toEqual(
        [a.woNo, componentWoNo].sort((x, y) => x - y),
      );
    }),
  );

  it.effect("shows each job's board, route, order line and the board in stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* RpcTest.makeClient(ProductionPlanRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const stockJob = yield* boardJob({ stockSheet: true, machines: 2 });
      const millJob = yield* boardJob({ stockSheet: false, machines: 1 });
      const rowsFor = (
        customerCode: string,
        board: "all" | "in_stock" | "short" = "all",
      ): Effect.Effect<ReadonlyArray<{ woNo: number }>> =>
        plan
          .productionPlan({
            dueTo: addDays(today, 30) as IsoDate,
            customerCode: customerCode as never,
            board,
          })
          .pipe(Effect.orDie);

      const [row] = yield* plan.productionPlan({
        dueFrom: today,
        dueTo: addDays(today, 30) as IsoDate,
        customerCode: stockJob.customerCode as never,
      });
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
      });
      // 1000 at 2 up: 500 sheets, none in stock yet.
      expect(row?.board).toMatchObject({
        state: "from_stock",
        source: "stock",
        sheetsRequired: 500,
        stockQty: 0,
        locations: [],
        inStock: false,
      });
      expect(row?.board?.partNo).toMatch(/^ZZ/);
      expect((yield* rowsFor(stockJob.customerCode, "short")).map((r) => r.woNo)).toEqual([
        stockJob.woNo,
      ]);
      expect(yield* rowsFor(stockJob.customerCode, "in_stock")).toEqual([]);

      // Free stock of the sheet, enough for the job: in stock, and where it is.
      yield* sql`
        INSERT INTO pallets (part_id, quantity) VALUES (${stockJob.boardPartId}, 300),
                                                      (${stockJob.boardPartId}, 250)
      `.pipe(Effect.orDie);
      const [inStock] = yield* rowsFor(stockJob.customerCode, "in_stock").pipe(
        Effect.map((rows) => rows as ReadonlyArray<{ woNo: number; board: unknown }>),
      );
      expect(inStock).toMatchObject({
        woNo: stockJob.woNo,
        board: { stockQty: 550, locations: ["WHSE"], inStock: true },
      });

      // Mill board on order: the PO, its supplier and when it is due; short until it is in.
      const dueOn = addDays(today, 5) as IsoDate;
      const po = yield* purchasing.createPurchaseOrder({
        type: "board",
        supplierCode: millJob.supplierCode as never,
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
      const [mill] = yield* plan.productionPlan({
        dueTo: addDays(today, 30) as IsoDate,
        customerCode: millJob.customerCode as never,
      });
      expect(mill?.board).toMatchObject({
        state: "ordered",
        source: "mill",
        poNo: po.poNo,
        supplierCode: millJob.supplierCode,
        dueOn,
        onOrderQty: 500,
        inStock: false,
      });
      yield* sql`
        INSERT INTO pallets (part_id, quantity, works_order_no, location_code)
        VALUES (${millJob.boardPartId}, 500, ${millJob.woNo}, 'WHSE')
      `.pipe(Effect.orDie);
      const [held] = yield* plan.productionPlan({
        dueTo: addDays(today, 30) as IsoDate,
        customerCode: millJob.customerCode as never,
        board: "in_stock",
      });
      expect(held?.board).toMatchObject({ state: "received", heldQty: 500, inStock: true });

      // Shop floor staff read it too; a range the wrong way round is refused.
      const floor = yield* plan
        .productionPlan({
          dueTo: addDays(today, 30) as IsoDate,
          customerCode: millJob.customerCode as never,
        })
        .pipe(asRoles(["shopfloor"]));
      expect(floor).toHaveLength(1);
      const refused = yield* plan
        .productionPlan({ dueFrom: addDays(today, 2) as IsoDate, dueTo: today })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("ValidationFailed");
    }),
  );

  it.effect("puts the board on the machine schedule, the tablet and the job list", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const floor = yield* RpcTest.makeClient(FloorRpcs);
      const job = yield* boardJob({ stockSheet: true, machines: 2 });
      yield* sql`
        INSERT INTO pallets (part_id, quantity) VALUES (${job.boardPartId}, 800)
      `.pipe(Effect.orDie);
      const machine = job.machines[0]!;

      const schedule = yield* production.machineSchedule({
        machineCode: machine as never,
        from: today,
        to: today,
      });
      const [op] = schedule.operations;
      expect(op).toMatchObject({
        woNo: job.woNo,
        customerPo: "ZZ-PO-7",
        customerRef: "ZZ-REF-1",
        route: job.machines.join(" "),
        board: { source: "stock", stockQty: 800, locations: ["WHSE"], inStock: true },
      });

      const tablet = yield* floor.floorMachine({ machineCode: machine as never });
      const listed = tablet.jobs.find((j) => j.woNo === job.woNo);
      expect(listed?.board).toMatchObject({ stockQty: 800, locations: ["WHSE"], inStock: true });

      const [summary] = yield* production.listWorksOrders({
        customerCode: job.customerCode as never,
      });
      expect(summary).toMatchObject({ customerPo: "ZZ-PO-7", customerRef: "ZZ-REF-1" });
    }),
  );

  it.effect("counts order sheets, each of several press sheets", () =>
    Effect.gen(function* () {
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      // 1,000 at 2 up on 500 press sheets, 2 to an order sheet: 250 sheets twice as wide.
      const job = yield* boardJob({
        stockSheet: false,
        machines: 1,
        spec: { order_across: 2, sheet_deckle_16ths: 320, sheet_chop_16ths: 640 },
      });
      yield* receiveBoard(job.boardPartId, 249, job.woNo);
      expect((yield* planBoard(job))?.inStock).toBe(false);
      yield* receiveBoard(job.boardPartId, 1, job.woNo);
      const enough = {
        sheetsRequired: 250,
        sheetWidth16ths: 640,
        sheetLength16ths: 640,
        heldQty: 250,
        inStock: true,
      };
      expect(yield* planBoard(job)).toMatchObject(enough);
      const schedule = yield* production.machineSchedule({
        machineCode: job.machines[0] as never,
        from: today,
        to: today,
      });
      expect(schedule.operations.map((o) => o.board)).toMatchObject([enough]);
    }),
  );

  it.effect("still needs the lid's board when stock sheets are chosen for the tray", () =>
    Effect.gen(function* () {
      const decisions = yield* RpcTest.makeClient(BoardDecisionRpcs);
      const job = yield* boardJob({
        stockSheet: false,
        machines: 1,
        spec: { blank2_width_16ths: 200, blank2_length_16ths: 300 },
      });
      const chosen = yield* fixtures.boardPart();
      yield* receiveBoard(chosen.partId, 500);
      yield* decisions.useStockBoardForJob({
        woNo: job.woNo,
        stockPartId: chosen.partId,
        sheets: 500,
      });
      // 500 for the trays and 1,000 for the lids, of which none has come.
      expect(yield* planBoard(job)).toMatchObject({ sheetsRequired: 1500, inStock: false });
    }),
  );

  it.effect("does not take a laminated job's inner sleeves for its board", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const queues = yield* RpcTest.makeClient(QueueRpcs);
      const inner = yield* fixtures.boardPart();
      const job = yield* boardJob({
        stockSheet: false,
        machines: 1,
        spec: {
          inner_sleeve: true,
          inner_supplier_material_id: yield* fixtures.supplies(
            yield* fixtures.supplier(),
            inner.materialId,
          ),
        },
      });
      const states = Effect.gen(function* () {
        const [status] = yield* queues.jobBoardStatus({ asOf: today, woNo: job.woNo });
        const board = yield* planBoard(job);
        return [status?.state, board?.state, board?.inStock];
      });
      yield* receiveBoard(inner.partId, 1000, job.woNo);
      expect(yield* states).toEqual(["to_order", "to_order", false]);
      yield* sql`
        INSERT INTO material_issues (wo_no, pallet_id, part_id, quantity)
        SELECT works_order_no, id, part_id, quantity FROM pallets WHERE part_id = ${inner.partId}
      `.pipe(Effect.orDie);
      expect(yield* states).toEqual(["to_order", "to_order", false]);
      yield* receiveBoard(job.boardPartId, 500, job.woNo);
      expect(yield* states).toEqual(["received", "received", true]);
    }),
  );

  it.effect("filters the plan and the job list on each job's current machine", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const plan = yield* RpcTest.makeClient(ProductionPlanRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const job = yield* boardJob({ stockSheet: true, machines: 2 });
      const [first, second] = job.machines as [string, string];
      const planned = (currentMachineCode: string) =>
        plan
          .productionPlan({
            dueTo: addDays(today, 30) as IsoDate,
            currentMachineCode: currentMachineCode as never,
          })
          .pipe(Effect.map((rows) => rows.map((r) => [r.woNo, r.nextMachineCode])));
      const listed = (currentMachineCode: string) =>
        production
          .listWorksOrders({ currentMachineCode: currentMachineCode as never })
          .pipe(Effect.map((rows) => rows.map((r) => [r.woNo, r.nextMachineCode])));

      // Not started: the first step's machine is its current one.
      expect(yield* planned(first)).toEqual([[job.woNo, first]]);
      expect(yield* listed(first)).toEqual([[job.woNo, first]]);
      expect(yield* planned(second)).toEqual([]);
      expect(yield* listed(second)).toEqual([]);

      // The first step done: the job moves on to the second machine.
      yield* sql`
        UPDATE job_operations SET completed_at = now() WHERE wo_no = ${job.woNo} AND seq = 10
      `.pipe(Effect.orDie);
      expect(yield* planned(second)).toEqual([[job.woNo, second]]);
      expect(yield* listed(second)).toEqual([[job.woNo, second]]);
      expect(yield* listed(first)).toEqual([]);

      // Every step done: no current machine.
      yield* sql`
        UPDATE job_operations SET completed_at = now() WHERE wo_no = ${job.woNo}
      `.pipe(Effect.orDie);
      const [done] = yield* production.listWorksOrders({ customerCode: job.customerCode as never });
      expect(done?.nextMachineCode).toBeNull();
      expect(yield* listed(second)).toEqual([]);
    }),
  );
});
