import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { addDays } from "../src/production/Calendar.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { QueueHandlers } from "../src/queues/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { ScheduleHandlers } from "../src/transport/scheduleHandlers.ts";
import { fixtures, layer, rpc, sql, testLayer, zz } from "./support.ts";

/**
 * What the screens link between records with (navigation links between stages): a job's board
 * POs and BOLs, a BOL's trip and items, an invoice's items, a schedule row's item, the jobs of
 * an item and the purchase order lines bought for a sales order.
 */

const TestLive = testLayer(
  Layer.mergeAll(
    DespatchHandlers,
    InvoiceHandlers,
    ProductionHandlers,
    PurchasingHandlers,
    QueueHandlers,
    ScheduleHandlers,
  ),
);

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

const today = new Date().toISOString().slice(0, 10) as IsoDate;

layer(TestLive)("links between records", (it) => {
  it("returns the records each stage links to", function* () {
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 5 });
    const customerCode = yield* fixtures.customer(zz("C"), { taxCode });
    const { specVersionId, specNo } = yield* fixtures.spec(customerCode);
    const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
    const supplierCode = yield* fixtures.supplier();
    const board = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, board.materialId);

    // An order of one line with its job.
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`
        INSERT INTO sales_orders (order_no, customer_code, customer_po)
        VALUES (${orderNo}, ${customerCode}, 'ZZ-PO-LINKS')
      `;
    const lineId = yield* firstId(sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                       due_on)
        VALUES (${orderNo}, 1, ${partId}, 'sales_and_works', 1000, 2, ${today}::date + 3)
        RETURNING id
      `);
    const woNo = orderNo * 100 + 1;
    yield* sql`
        INSERT INTO works_orders (wo_no, sales_order_line_id, part_id, quantity, due_on)
        VALUES (${woNo}, ${lineId}, ${partId}, 1000, ${today}::date + 3)
      `;

    // Its board on a PO: the job's board status and the order's PO lines name it.
    const po = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode: supplierCode as never,
      lines: [
        {
          partId: board.partId,
          quantity: 600,
          price: 100,
          priceBasis: "per_msf",
          worksOrderNo: woNo,
          dueOn: today,
        },
      ],
    });
    const [status] = yield* rpc.jobBoardStatus({ asOf: today, woNo });
    expect(status?.poNos).toEqual([po.poNo]);
    const bought = yield* rpc.listPurchaseOrderLines({ salesOrderNo: orderNo });
    expect(bought.map((l) => [l.poNo, l.worksOrderNo, l.linkedOrderNo])).toEqual([
      [po.poNo, woNo, orderNo],
    ]);
    // An order number no test file running beside this one will reach.
    expect(yield* rpc.listPurchaseOrderLines({ salesOrderNo: orderNo + 1_000_000 })).toEqual([]);

    // The item's jobs.
    const jobs = yield* rpc.listWorksOrders({ specNo: specNo as never });
    expect(jobs.map((j) => j.woNo)).toEqual([woNo]);

    // The schedule row names the item.
    const rows = yield* rpc.deliverySchedule({
      from: today,
      to: addDays(today, 7) as IsoDate,
    });
    expect(rows.find((r) => r.salesOrderLineId === lineId)).toMatchObject({
      partId,
      specNo,
      versionNo: 1,
      worksOrderNo: woNo,
    });

    // Shipped on a BOL that goes on a trip.
    yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity: 1000,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: woNo,
    });
    const despatch = yield* rpc.createDespatch({
      customerCode: customerCode as never,
      despatchDate: today,
      lines: [{ salesOrderLineId: lineId, quantity: 400 }],
    });
    expect(despatch).toMatchObject({ tripNo: null, tripDate: null });
    expect(despatch.lines[0]).toMatchObject({ woNo, specNo, versionNo: 1 });

    const truck = zz("T").slice(0, 10);
    yield* sql`INSERT INTO trucks (code, name, floor_spots, max_weight_lb)
                 VALUES (${truck}, 'ZZ Truck', 24, 10000)`;
    const tripNo = yield* (yield* Sequences).next("trip");
    yield* sql`INSERT INTO trips (trip_no, trip_date, truck_code)
                 VALUES (${tripNo}, ${today}, ${truck})`;
    yield* sql`INSERT INTO trip_stops (trip_no, seq, despatch_no)
                 VALUES (${tripNo}, 1, ${despatch.despatchNo})`;
    expect(yield* rpc.getDespatch({ despatchNo: despatch.despatchNo })).toMatchObject({
      tripNo,
      tripDate: today,
    });
    const listed = yield* rpc.listDespatches({ orderNo });
    expect(listed.map((d) => [d.despatchNo, d.tripNo])).toEqual([[despatch.despatchNo, tripNo]]);

    // The job knows the BOLs that shipped its line.
    const job = yield* rpc.getWorksOrder({ woNo });
    expect(job.despatches).toEqual([
      { despatchNo: despatch.despatchNo, despatchDate: today, quantity: 400 },
    ]);

    // The invoice's goods line names the item.
    const invoice = yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! });
    const goods = invoice.lines.find((l) => l.partId === partId);
    expect(goods).toMatchObject({ specNo, versionNo: 1 });
  });
});
