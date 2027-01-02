import { expect } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import {
  asRoles,
  fixtures,
  layer,
  refusedAs,
  rpc,
  sql,
  testLayer,
  testUser,
  zz,
} from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A stock job for a part; returns its number. */
const worksOrder = (partId: number) =>
  firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS id
    `);

/** A customer with a finished part, a bought-in order line for it and a delivery address. */
const boughtInOrder = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer();
  const { specVersionId } = yield* fixtures.spec(customerCode, { boughtIn: true });
  const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
  const orderNo = yield* firstId(sql`
    INSERT INTO sales_orders (order_no, customer_code) VALUES (next_number('sales_order'), ${customerCode})
    RETURNING order_no AS id
  `);
  const salesOrderLineId = yield* firstId(sql`
    INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
    VALUES (${orderNo}, 1, ${partId}, 'bought_in', 500, 2, current_date + 21)
    RETURNING id
  `);
  const deliveryAddressId = yield* firstId(sql`
    INSERT INTO delivery_addresses (customer_code, number, name) VALUES (${customerCode}, 1, 'Test site')
    RETURNING id
  `);
  return { customerCode, partId, orderNo, salesOrderLineId, deliveryAddressId };
});

const otherPart = Effect.gen(function* () {
  return yield* firstId(sql`
    INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'Test glue')
    RETURNING id
  `);
});

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, StockHandlers, ProductionHandlers));

layer(TestLive)("purchasing RPCs", (it) => {
  it("blanks supplier prices for staff without costs.view", function* () {
    const supplierCode = yield* fixtures.supplier();
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ description: "Tape", quantity: 10, price: 4 }],
    });
    expect(po.totalValue).toBe(40);

    const readonly = asRoles(["readonly"]);
    const hidden = yield* rpc.getPurchaseOrder({ poNo: po.poNo }).pipe(readonly);
    expect(hidden.totalValue).toBeNull();
    expect(hidden.lines.map((l) => [l.price, l.value, l.quantity])).toEqual([[null, null, 10]]);
    const [summary] = yield* rpc.listPurchaseOrders({ supplierCode }).pipe(readonly);
    expect(summary?.totalValue).toBeNull();
    const [line] = yield* rpc.listPurchaseOrderLines({ poNo: po.poNo }).pipe(readonly);
    expect(line?.price).toBeNull();
    expect(line?.value).toBeNull();
    expect(line?.outstandingQty).toBe(10);

    const purchasing = asRoles(["purchasing"]);
    const seen = yield* rpc.getPurchaseOrder({ poNo: po.poNo }).pipe(purchasing);
    expect(seen.totalValue).toBe(40);
    expect(seen.lines[0]?.price).toBe(4);
    const [seenLine] = yield* rpc.listPurchaseOrderLines({ poNo: po.poNo }).pipe(purchasing);
    expect(seenLine?.value).toBe(40);

    yield* rpc
      .receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }] })
      .pipe(readonly, refusedAs("Forbidden", { permission: "goods.receive" }));
    yield* rpc
      .createPurchaseOrder({ type: "sundry", supplierCode })
      .pipe(readonly, refusedAs("Forbidden", { permission: "purchasing.edit" }));
  });

  it("counts the lines a PO's value is without, as they have no price", function* () {
    const supplierCode = yield* fixtures.supplier();
    const raise = (...prices: ReadonlyArray<number>) =>
      rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: prices.map((price) => ({ description: "ZZ tape", quantity: 10, price })),
      });
    const none = yield* raise(0, 0);
    const some = yield* raise(0, 4);
    // A cancelled line is out of the value, so its price isn't missing from it.
    const cancelled = yield* raise(0, 4);
    yield* rpc.cancelPurchaseOrderLine({ id: cancelled.lines[0]!.id });

    const listed = yield* rpc.pagePurchaseOrders({ supplierCode });
    const values = new Map(listed.rows.map((po) => [po.poNo, [po.totalValue, po.noPriceLines]]));
    expect(values.get(none.poNo)).toEqual([0, 2]);
    expect(values.get(some.poNo)).toEqual([40, 1]);
    expect(values.get(cancelled.poNo)).toEqual([40, 0]);

    const hidden = yield* rpc.pagePurchaseOrders({ supplierCode }).pipe(asRoles(["readonly"]));
    expect(hidden.rows.map((po) => po.noPriceLines)).toEqual([null, null, null]);
  });

  it("raises a board PO, values it per MSF and receives it onto pallets", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { partId: stockBoard, materialId: stockGrade } = yield* fixtures.boardPart();
    const { partId: jobBoard, materialId: jobGrade } = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, stockGrade);
    yield* fixtures.supplies(supplierCode, jobGrade);
    const woNo = yield* worksOrder(jobBoard);

    const po = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      notes: "Test order",
      lines: [
        { partId: stockBoard, quantity: 12, price: 100 },
        { partId: jobBoard, quantity: 100, price: 100, worksOrderNo: woNo },
      ],
    });
    expect(po.poNo).toBeGreaterThanOrEqual(70000);
    expect(po.category).toBe("raw_material");
    expect(po.status).toBe("open");
    expect(po.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    const [first, second] = po.lines;
    expect(first!.priceBasis).toBe("per_msf");
    expect(first!.sheetFt2).toBeCloseTo(26.6667, 3);
    expect(first!.value).toBe(32);
    expect(po.totalValue).toBeCloseTo(32 + 266.67, 2);

    const onOrder = yield* rpc.getPart({ id: jobBoard });
    expect(onOrder.onOrder).toBe(100);

    const otherId = yield* otherPart;
    yield* rpc
      .addPurchaseOrderLine({ poNo: po.poNo, line: { partId: otherId, quantity: 1 } })
      .pipe(refusedAs("ValidationFailed"));
    yield* rpc
      .addPurchaseOrderLine({
        poNo: po.poNo,
        line: { partId: stockBoard, quantity: 1, priceBasis: "per_unit" },
      })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .addPurchaseOrderLine({ poNo: po.poNo, line: { partId: stockBoard, quantity: 0.5 } })
      .pipe(refusedAs("ValidationFailed", "whole sheets"));
    yield* rpc
      .updatePurchaseOrderLine({ id: first!.id, quantity: 12.5 })
      .pipe(refusedAs("ValidationFailed", "whole sheets"));
    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        receivedOn: "2099-01-01" as IsoDate,
        lines: [{ poLineId: first!.id, quantity: 12 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: first!.id, quantity: 12, pallets: [{ quantity: 5 }] }],
      })
      .pipe(refusedAs("ValidationFailed"));

    const key = `test-${zz()}`;
    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      supplierAdviceNo: "ADV1",
      idempotencyKey: key,
      lines: [
        { poLineId: first!.id, quantity: 12 },
        { poLineId: second!.id, quantity: 40 },
      ],
    });
    expect(grn.poNo).toBe(po.poNo);
    // Board comes in as one lot of sheets per line, traced by its PO.
    expect(grn.lines.map((l) => l.palletIds.length)).toEqual([1, 1]);

    const again = yield* rpc.receiveGoods({
      poNo: po.poNo,
      idempotencyKey: key,
      lines: [{ poLineId: second!.id, quantity: 40 }],
    });
    expect(again.grnNo).toBe(grn.grnNo);

    const afterReceipt = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(afterReceipt.lines.map((l) => l.status)).toEqual(["complete", "part_received"]);
    expect(afterReceipt.lines[1]!.receivedQty).toBe(40);
    expect(afterReceipt.lines[1]!.outstandingQty).toBe(60);
    expect(afterReceipt.receipts.map((r) => r.grnNo)).toEqual([grn.grnNo]);
    expect(afterReceipt.status).toBe("open");

    const stockBoardPart = yield* rpc.getPart({ id: stockBoard });
    expect(stockBoardPart.physical).toBe(12);
    expect(stockBoardPart.free).toBe(12);
    expect(stockBoardPart.pallets.map((p) => p.unitCost)).toEqual([2.66666667]);
    expect(stockBoardPart.pallets.map((p) => p.poRef)).toEqual([String(po.poNo)]);
    const jobBoardPart = yield* rpc.getPart({ id: jobBoard });
    expect(jobBoardPart.allocated).toBe(40);
    expect(jobBoardPart.free).toBe(0);
    expect(jobBoardPart.onOrder).toBe(60);
    expect(jobBoardPart.pallets[0]!.worksOrderNo).toBe(woNo);
    const movements = yield* rpc.listStockMovements({ partId: stockBoard });
    expect(movements.every((m) => m.type === "goods_receipt")).toBe(true);

    yield* rpc.cancelPurchaseOrderLine({ id: second!.id }).pipe(refusedAs("InvalidState"));

    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: second!.id, quantity: 60 }],
    });
    const done = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(done.status).toBe("complete");
    const receipts = yield* rpc.listGoodsReceipts({ poNo: po.poNo });
    expect(receipts).toHaveLength(2);
    const fetched = yield* rpc.getGoodsReceipt({ grnNo: grn.grnNo });
    expect(fetched.supplierAdviceNo).toBe("ADV1");
  });

  it("values sundry lines per unit and keeps complete lines closed", function* () {
    const supplierCode = yield* fixtures.supplier();

    yield* rpc
      .createPurchaseOrder({ type: "sundry", supplierCode, lines: [{ quantity: 1 }] })
      .pipe(refusedAs("ValidationFailed"));

    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      category: "out_work",
      supplierCode,
      lines: [
        { description: "Labels", quantity: 5000, unitCode: "THO", price: 20, discountPct: 10 },
        { description: "Die repair", quantity: 1, unitCode: "LOT", price: 250 },
        { description: "Ink", quantity: 10, price: 4 },
      ],
    });
    expect(po.category).toBe("out_work");
    expect(po.lines.map((l) => l.value)).toEqual([90, 250, 40]);
    expect(po.lines[0]!.partId).toBeNull();
    expect(po.totalValue).toBe(380);

    const [labels, repair, ink] = po.lines;
    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: labels!.id, quantity: 3000 }],
    });
    expect(grn.lines[0]!.palletIds).toEqual([]);
    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: ink!.id, quantity: 10, pallets: [{ quantity: 10 }] }],
      })
      .pipe(refusedAs("ValidationFailed"));

    const completed = yield* rpc.completePurchaseOrderLine({ id: labels!.id });
    expect(completed.status).toBe("complete");
    expect(completed.outstandingQty).toBe(0);

    yield* rpc
      .updatePurchaseOrderLine({ id: labels!.id, quantity: 6000 })
      .pipe(refusedAs("InvalidState"));
    yield* rpc
      .updatePurchaseOrderLine({ id: labels!.id, quantity: 3000, reopen: true })
      .pipe(refusedAs("InvalidState"));
    const inkChanged = yield* rpc.updatePurchaseOrderLine({
      id: ink!.id,
      quantity: 1,
      price: 5,
    });
    expect(inkChanged.value).toBe(5);

    const reopened = yield* rpc.updatePurchaseOrderLine({
      id: labels!.id,
      quantity: 6000,
      reopen: true,
    });
    expect(reopened.status).toBe("part_received");
    expect(reopened.outstandingQty).toBe(3000);
    yield* rpc
      .updatePurchaseOrderLine({ id: labels!.id, quantity: 2000 })
      .pipe(refusedAs("ValidationFailed"));

    const priceOnly = yield* rpc.updatePurchaseOrderLine({ id: repair!.id, price: 300 });
    expect(priceOnly.value).toBe(300);

    yield* rpc.cancelPurchaseOrderLine({ id: repair!.id });
    yield* rpc.completePurchaseOrderLine({ id: labels!.id });
    yield* rpc.completePurchaseOrderLine({ id: ink!.id });
    const closed = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(closed.status).toBe("complete");
    expect(closed.totalValue).toBe(108 + 5); // 6000 labels after the reopen, plus the ink

    yield* rpc.completePurchaseOrderLine({ id: repair!.id }).pipe(refusedAs("InvalidState"));
  });

  it("filters the order book by the supplier's buyer", function* () {
    const buyer = yield* fixtures.referenceCode("buyer", zz("B"));
    const mine = yield* fixtures.supplier();
    const other = yield* fixtures.supplier();
    yield* sql`UPDATE suppliers SET buyer_code = ${buyer} WHERE code = ${mine}`;
    for (const supplierCode of [mine, other]) {
      yield* rpc.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "ZZ tape", quantity: 2, price: 3 }],
      });
    }
    const lines = yield* rpc.listPurchaseOrderLines({ buyerCode: buyer });
    expect(lines.map((l) => [l.supplierCode, l.buyerCode])).toEqual([[mine, buyer]]);
  });

  it("raises stocked-product and back-to-back POs in the one purchase series", function* () {
    const supplierCode = yield* fixtures.supplier();
    const order = yield* boughtInOrder;
    const { partId: boardId, materialId: boardGrade } = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, boardGrade);

    yield* rpc
      .createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: boardId, quantity: 10 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    const stocked = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [{ partId: order.partId, quantity: 1000, unitCode: "THO", price: 450 }],
    });
    expect(stocked.poNo).toBeGreaterThanOrEqual(70000);
    expect(stocked.category).toBe("bought_in");
    expect(stocked.lines[0]!.value).toBe(450);

    yield* rpc
      .createPurchaseOrder({
        type: "back_to_back",
        supplierCode,
        lines: [{ partId: order.partId, quantity: 500 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    yield* rpc
      .createPurchaseOrder({ type: "back_to_back", supplierCode, deliverTo: "customer" })
      .pipe(refusedAs("ValidationFailed"));

    const backToBack = yield* rpc.createPurchaseOrder({
      type: "back_to_back",
      supplierCode,
      deliverTo: "customer",
      customerDeliveryAddressId: order.deliveryAddressId,
      lines: [{ salesOrderLineId: order.salesOrderLineId, quantity: 500, price: 1.2 }],
    });
    expect(backToBack.salesOrderNo).toBe(order.orderNo);
    expect(backToBack.lines[0]!.partId).toBe(order.partId);
    expect(backToBack.lines[0]!.value).toBe(600);

    const updated = yield* rpc.updatePurchaseOrder({
      poNo: backToBack.poNo,
      notes: "Ship direct",
      deliverTo: "company",
    });
    expect(updated.notes).toBe("Ship direct");
    expect(updated.deliverTo).toBe("company");

    const listed = yield* rpc.listPurchaseOrders({ supplierCode, outstandingOnly: true });
    expect(listed.map((p) => p.poNo).sort()).toEqual([stocked.poNo, backToBack.poNo].sort());
    const lines = yield* rpc.listPurchaseOrderLines({ supplierCode, type: "back_to_back" });
    expect(lines).toHaveLength(1);
    expect(lines[0]!.poType).toBe("back_to_back");

    yield* rpc.getPurchaseOrder({ poNo: 1 }).pipe(refusedAs("NotFound"));
    yield* rpc
      .createPurchaseOrder({ type: "sundry", supplierCode: "ZZNOSUCH" })
      .pipe(refusedAs("NotFound"));
  });

  it("splits bought-in goods over pallets as they are received", function* () {
    const sql = yield* SqlClient.SqlClient;
    const supplierCode = yield* fixtures.supplier();
    const order = yield* boughtInOrder;
    const quantities = (palletIds: ReadonlyArray<number>) =>
      sql`
          SELECT quantity::float8 AS value, unit_cost::float8 AS cost, part_id AS "partId"
          FROM pallets WHERE id IN ${sql.in(palletIds)} ORDER BY quantity, id
        `.pipe(
        Effect.flatMap(
          Schema.decodeUnknownEffect(
            Schema.Array(
              Schema.Struct({ value: Schema.Number, cost: Schema.Number, partId: Schema.Int }),
            ),
          ),
        ),
        Effect.orDie,
      );

    const stocked = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [{ partId: order.partId, quantity: 1000, price: 0.45 }],
    });
    const lineId = stocked.lines[0]!.id;

    // A breakdown that does not add up books nothing.
    yield* rpc
      .receiveGoods({
        poNo: stocked.poNo,
        lines: [
          { poLineId: lineId, quantity: 1000, pallets: [{ quantity: 300 }, { quantity: 300 }] },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
    // Nor does one finer than stock is kept: each pallet would round on its own.
    yield* rpc
      .receiveGoods({
        poNo: stocked.poNo,
        lines: [
          {
            poLineId: lineId,
            quantity: 10,
            pallets: [{ quantity: 3.334 }, { quantity: 3.334 }, { quantity: 3.332 }],
          },
        ],
      })
      .pipe(refusedAs("ValidationFailed", "at most 2 decimals"));
    expect((yield* rpc.getPurchaseOrder({ poNo: stocked.poNo })).receipts).toEqual([]);

    // A part delivery on two pallets, then the rest with no breakdown: one pallet.
    const first = yield* rpc.receiveGoods({
      poNo: stocked.poNo,
      lines: [{ poLineId: lineId, quantity: 200, pallets: [{ quantity: 120 }, { quantity: 80 }] }],
    });
    expect(first.lines[0]!.palletIds).toHaveLength(2);
    expect(yield* quantities(first.lines[0]!.palletIds)).toEqual([
      { value: 80, cost: 0.45, partId: order.partId },
      { value: 120, cost: 0.45, partId: order.partId },
    ]);
    const rest = yield* rpc.receiveGoods({
      poNo: stocked.poNo,
      lines: [{ poLineId: lineId, quantity: 800 }],
    });
    expect((yield* quantities(rest.lines[0]!.palletIds)).map((p) => p.value)).toEqual([800]);
    const done = yield* rpc.getPurchaseOrder({ poNo: stocked.poNo });
    expect(done.lines[0]).toMatchObject({ status: "complete", receivedQty: 1000 });

    // A back-to-back line splits the same way, and cancelling the receipt empties every
    // pallet it made.
    const backToBack = yield* rpc.createPurchaseOrder({
      type: "back_to_back",
      supplierCode,
      lines: [{ salesOrderLineId: order.salesOrderLineId, quantity: 500, price: 1.2 }],
    });
    const grn = yield* rpc.receiveGoods({
      poNo: backToBack.poNo,
      lines: [
        {
          poLineId: backToBack.lines[0]!.id,
          quantity: 500,
          pallets: [{ quantity: 200 }, { quantity: 200 }, { quantity: 100 }],
        },
      ],
    });
    const made = grn.lines[0]!.palletIds;
    expect((yield* quantities(made)).map((p) => p.value)).toEqual([100, 200, 200]);
    yield* rpc.cancelGoodsReceipt({ grnNo: grn.grnNo, reason: "ZZ booked twice" });
    expect((yield* quantities(made)).map((p) => p.value)).toEqual([0, 0, 0]);
    const reopened = yield* rpc.getPurchaseOrder({ poNo: backToBack.poNo });
    expect(reopened.lines[0]).toMatchObject({ status: "open", receivedQty: 0 });
  });

  it("receives an item on full pallets and one for the rest, with a load tag each", function* () {
    const supplierCode = yield* fixtures.supplier();
    const order = yield* boughtInOrder;
    yield* sql`
        UPDATE spec_versions SET pallet_qty = 300
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${order.partId})
      `;
    const po = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [{ partId: order.partId, quantity: 1200, price: 0.45 }],
    });
    expect(po.lines[0]).toMatchObject({ palletQty: 300 });
    const poLineId = po.lines[0]!.id;
    const receipt = yield* rpc.receiveGoods({
      poNo: po.poNo,
      receivedOn: "2026-12-01" as IsoDate,
      lines: [{ poLineId, quantity: 1000 }],
    });
    const tags = yield* rpc.goodsReceiptTags({ grnNo: receipt.grnNo });
    expect(tags).toMatchObject({
      poNo: po.poNo,
      supplierName: "Test Supplier",
      receivedOn: "2026-12-01",
    });
    expect(tags.lines).toHaveLength(1);
    expect(tags.lines[0]).toMatchObject({
      customerName: "Test Customer",
      woNo: null,
      length16ths: 192,
    });
    expect(tags.lines[0]!.pallets.map((p) => p.quantity)).toEqual([300, 300, 300, 100]);
    expect(tags.lines[0]!.pallets.map((p) => p.palletId)).toEqual(receipt.lines[0]!.palletIds);

    // What the receiver says it came on wins.
    const one = yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId, quantity: 200, pallets: [{ quantity: 50 }, { quantity: 150 }] }],
    });
    const [split] = (yield* rpc.goodsReceiptTags({ grnNo: one.grnNo })).lines;
    expect(split!.pallets.map((p) => p.quantity)).toEqual([50, 150]);

    // One delivery note over several POs takes a line's own breakdown too.
    const more = yield* rpc.createPurchaseOrder({
      type: "stocked_product",
      supplierCode,
      lines: [
        { partId: order.partId, quantity: 400, price: 0.45 },
        { partId: order.partId, quantity: 400, price: 0.45 },
      ],
    });
    const [note] = yield* rpc.receiveSupplierDelivery({
      supplierCode,
      lines: [
        {
          poLineId: more.lines[0]!.id,
          quantity: 400,
          pallets: [{ quantity: 180 }, { quantity: 220 }],
        },
        { poLineId: more.lines[1]!.id, quantity: 400 },
      ],
    });
    const noted = (yield* rpc.goodsReceiptTags({ grnNo: note!.grnNo })).lines;
    expect(noted.map((l) => l.pallets.map((p) => p.quantity))).toEqual([
      [180, 220],
      [300, 100],
    ]);

    // A cancelled receipt leaves nothing to tag.
    yield* rpc.cancelGoodsReceipt({ grnNo: one.grnNo, reason: "ZZ booked twice" });
    expect((yield* rpc.goodsReceiptTags({ grnNo: one.grnNo })).lines).toEqual([]);
    yield* rpc.goodsReceiptTags({ grnNo: 2_000_000_000 }).pipe(refusedAs("NotFound"));
  });

  it("holds receipts to the tolerance and flags lines to follow up with the supplier", function* () {
    const supplierCode = yield* fixtures.supplier();
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [
        { description: "ZZ over", quantity: 100, price: 1 },
        { description: "ZZ short and damaged", quantity: 100, price: 1 },
        { description: "ZZ short within tolerance", quantity: 50, price: 1 },
        { description: "ZZ closed from the order", quantity: 20, price: 1 },
      ],
    });
    const [over, shortDamaged, nearlyAll, closedLater] = po.lines;
    expect(po.followUps).toEqual([]);

    // Over the outstanding quantity needs confirming; beyond 10% over is refused.
    yield* rpc
      .receiveGoods({ poNo: po.poNo, lines: [{ poLineId: over!.id, quantity: 105 }] })
      .pipe(refusedAs("ValidationFailed"));
    const refused = yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: over!.id, quantity: 111, acceptOverReceipt: true }],
      })
      .pipe(refusedAs("OverReceiptRefused"));
    if (refused._tag === "OverReceiptRefused") {
      expect(refused.maxQuantity).toBe(110);
      expect(refused.tolerancePct).toBe(10);
      expect(refused.lineNo).toBe(1);
    }
    const nothingBooked = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(nothingBooked.receipts).toEqual([]);

    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: shortDamaged!.id, quantity: 5, damagedQty: 6 }],
      })
      .pipe(refusedAs("ValidationFailed"));

    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [
        { poLineId: over!.id, quantity: 108, acceptOverReceipt: true },
        {
          poLineId: shortDamaged!.id,
          quantity: 50,
          markComplete: true,
          damagedQty: 5,
          damageNote: "Crushed corners",
        },
        { poLineId: nearlyAll!.id, quantity: 46, markComplete: true },
      ],
    });
    expect(grn.lines.map((l) => [l.damagedQty, l.damageNote])).toEqual([
      [0, ""],
      [5, "Crushed corners"],
      [0, ""],
    ]);

    // Up to 10% over is booked; the order can't take any more.
    yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: closedLater!.id, quantity: 23, acceptOverReceipt: true }],
      })
      .pipe(refusedAs("OverReceiptRefused"));

    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: closedLater!.id, quantity: 10 }],
    });
    yield* rpc.completePurchaseOrderLine({ id: closedLater!.id });

    const order = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(order.lines[0]!.receivedQty).toBe(108);
    expect(order.lines[0]!.status).toBe("complete");
    expect(order.openFollowUps).toBe(4);
    const byLine = order.followUps
      .map((f) => [f.lineNo, f.reason, f.action, f.quantity, f.grnNo])
      .sort((a, b) => String(a).localeCompare(String(b)));
    expect(byLine).toEqual([
      [1, "over_received", "ask_for_credit", 8, grn.grnNo],
      [2, "damaged", "ask_for_credit", 5, grn.grnNo],
      [2, "short", "ask_to_send_rest", 50, grn.grnNo],
      [4, "short", "ask_to_send_rest", 10, null],
    ]);
    const damaged = order.followUps.find((f) => f.reason === "damaged")!;
    expect(damaged.note).toBe("Crushed corners");
    expect(damaged.raisedBy).toBe(testUser.name);

    // Clearing records who and when, once.
    const short = order.followUps.find((f) => f.reason === "short" && f.lineNo === 2)!;
    const cleared = yield* rpc.clearPurchaseFollowUp({
      id: short.id,
      note: "Supplier is sending the rest",
    });
    expect(cleared.clearedAt).not.toBeNull();
    expect(cleared.clearedBy).toBe(testUser.name);
    expect(cleared.clearNote).toBe("Supplier is sending the rest");
    yield* rpc.clearPurchaseFollowUp({ id: short.id }).pipe(refusedAs("InvalidState"));
    yield* rpc.clearPurchaseFollowUp({ id: 2_000_000_000 }).pipe(refusedAs("NotFound"));

    const open = yield* rpc.listPurchaseFollowUps({ poNo: po.poNo, openOnly: true });
    expect(open).toHaveLength(3);
    const all = yield* rpc.listPurchaseFollowUps({ supplierCode });
    expect(all).toHaveLength(4);
    expect(all.at(-1)!.id).toBe(short.id);
    const [summary] = yield* rpc.listPurchaseOrders({ supplierCode });
    expect(summary!.openFollowUps).toBe(3);
  });

  it("holds receipts to the supplier's own shipping tolerance", function* () {
    const supplierCode = yield* fixtures.supplier();
    yield* sql`UPDATE suppliers SET board_tolerance_pct = 5 WHERE code = ${supplierCode}`;
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [
        { description: "ZZ over", quantity: 100, price: 1 },
        { description: "ZZ short", quantity: 100, price: 1 },
      ],
    });
    expect(po.receiptTolerancePct).toBe(5);
    const [over, short] = po.lines;

    // 5% over is the most this supplier may ship: 106 is refused where 10% would allow it.
    const refused = yield* rpc
      .receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: over!.id, quantity: 106, acceptOverReceipt: true }],
      })
      .pipe(refusedAs("OverReceiptRefused"));
    if (refused._tag === "OverReceiptRefused") {
      expect(refused).toMatchObject({ maxQuantity: 105, tolerancePct: 5 });
      expect(refused.message).toContain("5% over");
    }
    yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [
        { poLineId: over!.id, quantity: 105, acceptOverReceipt: true },
        // 7 short is more than 5%: flagged, where 10% would not.
        { poLineId: short!.id, quantity: 93, markComplete: true },
      ],
    });
    const order = yield* rpc.getPurchaseOrder({ poNo: po.poNo });
    expect(order.followUps.map((f) => [f.lineNo, f.reason, f.quantity]).sort()).toEqual([
      [1, "over_received", 5],
      [2, "short", 7],
    ]);
  });

  it("keeps job board received against a job reserved for that job", function* () {
    const supplierCode = yield* fixtures.supplier();
    const { partId: board, materialId: boardGrade } = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, boardGrade);
    const jobNo = yield* worksOrder(board);
    const otherJobNo = yield* worksOrder(board);

    const po = yield* rpc.createPurchaseOrder({
      type: "board",
      supplierCode,
      lines: [{ partId: board, quantity: 100, price: 100, worksOrderNo: jobNo }],
    });
    const grn = yield* rpc.receiveGoods({
      poNo: po.poNo,
      lines: [{ poLineId: po.lines[0]!.id, quantity: 100 }],
    });
    const [palletId] = grn.lines[0]!.palletIds;

    const reserved = yield* rpc.listPallets({ worksOrderNo: jobNo });
    expect(reserved.map((p) => p.id)).toEqual([palletId]);

    // Another job can't take it; its own job can.
    yield* rpc
      .issueMaterial({ woNo: otherJobNo, palletId: palletId!, quantity: 10 })
      .pipe(refusedAs("InvalidState"));
    const [issued] = yield* rpc.issueMaterial({
      woNo: jobNo,
      palletId: palletId!,
      quantity: 10,
    });
    expect(issued!.quantity).toBe(10);
  });

  it("refuses a save over what a colleague changed on the PO or its line", function* () {
    const po = yield* rpc.createPurchaseOrder({
      type: "sundry",
      supplierCode: yield* fixtures.supplier(),
      notes: "ZZ as raised",
      lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
    });
    yield* rpc.updatePurchaseOrder({
      poNo: po.poNo,
      notes: "ZZ first",
      opened: { notes: "ZZ as raised" },
    });
    yield* rpc
      .updatePurchaseOrder({
        poNo: po.poNo,
        notes: "ZZ second",
        opened: { notes: "ZZ as raised" },
      })
      .pipe(refusedAs("InvalidState", "Someone else changed the notes"));

    const id = po.lines[0]!.id;
    yield* rpc.updatePurchaseOrderLine({ id, quantity: 12, opened: { quantity: 10 } });
    yield* rpc
      .updatePurchaseOrderLine({ id, quantity: 15, opened: { quantity: 10 } })
      .pipe(refusedAs("InvalidState"));
    const now = yield* rpc.updatePurchaseOrderLine({ id, price: 5, opened: { price: 4 } });
    expect(now).toMatchObject({ quantity: 12, price: 5 });
  });
});
