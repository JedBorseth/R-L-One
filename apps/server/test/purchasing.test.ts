import { expect, layer } from "@effect/vitest";
import type { IsoDate } from "@rl-one/domain";
import { ProductionRpcs, PurchasingRpcs, StockRpcs } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, testLayer, testUser, zz } from "./support.ts";

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));
const firstId = <E, R>(rows: Effect.Effect<ReadonlyArray<unknown>, E, R>) =>
  rows.pipe(
    Effect.flatMap(decodeIds),
    Effect.map((r) => r[0]!.id),
    Effect.orDie,
  );

/** A stock job for a part; returns its number. */
const worksOrder = (partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    return yield* firstId(sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS id
    `);
  });

/** A customer with a finished part, a bought-in order line for it and a delivery address. */
const boughtInOrder = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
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
  const sql = yield* SqlClient.SqlClient;
  return yield* firstId(sql`
    INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'Test glue')
    RETURNING id
  `);
});

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, StockHandlers, ProductionHandlers));

layer(TestLive)("purchasing RPCs", (it) => {
  it.effect("blanks supplier prices for staff without costs.view", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode,
        lines: [{ description: "Tape", quantity: 10, price: 4 }],
      });
      expect(po.totalValue).toBe(40);

      const readonly = asRoles(["readonly"]);
      const hidden = yield* client.getPurchaseOrder({ poNo: po.poNo }).pipe(readonly);
      expect(hidden.totalValue).toBeNull();
      expect(hidden.lines.map((l) => [l.price, l.value, l.quantity])).toEqual([[null, null, 10]]);
      const [summary] = yield* client.listPurchaseOrders({ supplierCode }).pipe(readonly);
      expect(summary?.totalValue).toBeNull();
      const [line] = yield* client.listPurchaseOrderLines({ poNo: po.poNo }).pipe(readonly);
      expect(line?.price).toBeNull();
      expect(line?.value).toBeNull();
      expect(line?.outstandingQty).toBe(10);

      const purchasing = asRoles(["purchasing"]);
      const seen = yield* client.getPurchaseOrder({ poNo: po.poNo }).pipe(purchasing);
      expect(seen.totalValue).toBe(40);
      expect(seen.lines[0]?.price).toBe(4);
      const [seenLine] = yield* client.listPurchaseOrderLines({ poNo: po.poNo }).pipe(purchasing);
      expect(seenLine?.value).toBe(40);

      const receive = yield* client
        .receiveGoods({ poNo: po.poNo, lines: [{ poLineId: po.lines[0]!.id, quantity: 10 }] })
        .pipe(readonly, Effect.flip);
      expect(receive).toMatchObject({ _tag: "Forbidden", permission: "goods.receive" });
      const create = yield* client
        .createPurchaseOrder({ type: "sundry", supplierCode })
        .pipe(readonly, Effect.flip);
      expect(create).toMatchObject({ _tag: "Forbidden", permission: "purchasing.edit" });
    }),
  );

  it.effect("counts the lines a PO's value is without, as they have no price", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const raise = (...prices: ReadonlyArray<number>) =>
        client.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: prices.map((price) => ({ description: "ZZ tape", quantity: 10, price })),
        });
      const none = yield* raise(0, 0);
      const some = yield* raise(0, 4);
      // A cancelled line is out of the value, so its price isn't missing from it.
      const cancelled = yield* raise(0, 4);
      yield* client.cancelPurchaseOrderLine({ id: cancelled.lines[0]!.id });

      const listed = yield* client.pagePurchaseOrders({ supplierCode });
      const values = new Map(listed.rows.map((po) => [po.poNo, [po.totalValue, po.noPriceLines]]));
      expect(values.get(none.poNo)).toEqual([0, 2]);
      expect(values.get(some.poNo)).toEqual([40, 1]);
      expect(values.get(cancelled.poNo)).toEqual([40, 0]);

      const hidden = yield* client.pagePurchaseOrders({ supplierCode }).pipe(asRoles(["readonly"]));
      expect(hidden.rows.map((po) => po.noPriceLines)).toEqual([null, null, null]);
    }),
  );

  it.effect("raises a board PO, values it per MSF and receives it onto pallets", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const supplierCode = yield* fixtures.supplier();
      const { partId: stockBoard, materialId: stockGrade } = yield* fixtures.boardPart();
      const { partId: jobBoard, materialId: jobGrade } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, stockGrade);
      yield* fixtures.supplies(supplierCode, jobGrade);
      const woNo = yield* worksOrder(jobBoard);

      const po = yield* client.createPurchaseOrder({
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

      const onOrder = yield* stock.getPart({ id: jobBoard });
      expect(onOrder.onOrder).toBe(100);

      const otherId = yield* otherPart;
      const wrongPart = yield* client
        .addPurchaseOrderLine({ poNo: po.poNo, line: { partId: otherId, quantity: 1 } })
        .pipe(Effect.flip);
      expect(wrongPart._tag).toBe("ValidationFailed");
      const wrongBasis = yield* client
        .addPurchaseOrderLine({
          poNo: po.poNo,
          line: { partId: stockBoard, quantity: 1, priceBasis: "per_unit" },
        })
        .pipe(Effect.flip);
      expect(wrongBasis._tag).toBe("ValidationFailed");

      const half = yield* client
        .addPurchaseOrderLine({ poNo: po.poNo, line: { partId: stockBoard, quantity: 0.5 } })
        .pipe(Effect.flip);
      expect(half).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("whole sheets"),
      });
      const toHalf = yield* client
        .updatePurchaseOrderLine({ id: first!.id, quantity: 12.5 })
        .pipe(Effect.flip);
      expect(toHalf).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("whole sheets"),
      });
      const future = yield* client
        .receiveGoods({
          poNo: po.poNo,
          receivedOn: "2099-01-01" as IsoDate,
          lines: [{ poLineId: first!.id, quantity: 12 }],
        })
        .pipe(Effect.flip);
      expect(future._tag).toBe("ValidationFailed");

      const badSplit = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: first!.id, quantity: 12, pallets: [{ quantity: 5 }] }],
        })
        .pipe(Effect.flip);
      expect(badSplit._tag).toBe("ValidationFailed");

      const key = `test-${zz()}`;
      const grn = yield* client.receiveGoods({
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

      const again = yield* client.receiveGoods({
        poNo: po.poNo,
        idempotencyKey: key,
        lines: [{ poLineId: second!.id, quantity: 40 }],
      });
      expect(again.grnNo).toBe(grn.grnNo);

      const afterReceipt = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(afterReceipt.lines.map((l) => l.status)).toEqual(["complete", "part_received"]);
      expect(afterReceipt.lines[1]!.receivedQty).toBe(40);
      expect(afterReceipt.lines[1]!.outstandingQty).toBe(60);
      expect(afterReceipt.receipts.map((r) => r.grnNo)).toEqual([grn.grnNo]);
      expect(afterReceipt.status).toBe("open");

      const stockBoardPart = yield* stock.getPart({ id: stockBoard });
      expect(stockBoardPart.physical).toBe(12);
      expect(stockBoardPart.free).toBe(12);
      expect(stockBoardPart.pallets.map((p) => p.unitCost)).toEqual([2.66666667]);
      expect(stockBoardPart.pallets.map((p) => p.poRef)).toEqual([String(po.poNo)]);
      const jobBoardPart = yield* stock.getPart({ id: jobBoard });
      expect(jobBoardPart.allocated).toBe(40);
      expect(jobBoardPart.free).toBe(0);
      expect(jobBoardPart.onOrder).toBe(60);
      expect(jobBoardPart.pallets[0]!.worksOrderNo).toBe(woNo);
      const movements = yield* stock.listStockMovements({ partId: stockBoard });
      expect(movements.every((m) => m.type === "goods_receipt")).toBe(true);

      const cancelReceived = yield* client
        .cancelPurchaseOrderLine({ id: second!.id })
        .pipe(Effect.flip);
      expect(cancelReceived._tag).toBe("InvalidState");

      yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: second!.id, quantity: 60 }],
      });
      const done = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(done.status).toBe("complete");
      const receipts = yield* client.listGoodsReceipts({ poNo: po.poNo });
      expect(receipts).toHaveLength(2);
      const fetched = yield* client.getGoodsReceipt({ grnNo: grn.grnNo });
      expect(fetched.supplierAdviceNo).toBe("ADV1");
    }),
  );

  it.effect("values sundry lines per unit and keeps complete lines closed", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();

      const missingDescription = yield* client
        .createPurchaseOrder({ type: "sundry", supplierCode, lines: [{ quantity: 1 }] })
        .pipe(Effect.flip);
      expect(missingDescription._tag).toBe("ValidationFailed");

      const po = yield* client.createPurchaseOrder({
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
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: labels!.id, quantity: 3000 }],
      });
      expect(grn.lines[0]!.palletIds).toEqual([]);
      const noPallets = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: ink!.id, quantity: 10, pallets: [{ quantity: 10 }] }],
        })
        .pipe(Effect.flip);
      expect(noPallets._tag).toBe("ValidationFailed");

      const completed = yield* client.completePurchaseOrderLine({ id: labels!.id });
      expect(completed.status).toBe("complete");
      expect(completed.outstandingQty).toBe(0);

      const silentReopen = yield* client
        .updatePurchaseOrderLine({ id: labels!.id, quantity: 6000 })
        .pipe(Effect.flip);
      expect(silentReopen._tag).toBe("InvalidState");
      const notAbove = yield* client
        .updatePurchaseOrderLine({ id: labels!.id, quantity: 3000, reopen: true })
        .pipe(Effect.flip);
      expect(notAbove._tag).toBe("InvalidState");
      const inkChanged = yield* client.updatePurchaseOrderLine({
        id: ink!.id,
        quantity: 1,
        price: 5,
      });
      expect(inkChanged.value).toBe(5);

      const reopened = yield* client.updatePurchaseOrderLine({
        id: labels!.id,
        quantity: 6000,
        reopen: true,
      });
      expect(reopened.status).toBe("part_received");
      expect(reopened.outstandingQty).toBe(3000);
      const tooLow = yield* client
        .updatePurchaseOrderLine({ id: labels!.id, quantity: 2000 })
        .pipe(Effect.flip);
      expect(tooLow._tag).toBe("ValidationFailed");

      const priceOnly = yield* client.updatePurchaseOrderLine({ id: repair!.id, price: 300 });
      expect(priceOnly.value).toBe(300);

      yield* client.cancelPurchaseOrderLine({ id: repair!.id });
      yield* client.completePurchaseOrderLine({ id: labels!.id });
      yield* client.completePurchaseOrderLine({ id: ink!.id });
      const closed = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(closed.status).toBe("complete");
      expect(closed.totalValue).toBe(108 + 5); // 6000 labels after the reopen, plus the ink

      const cancelled = yield* client
        .completePurchaseOrderLine({ id: repair!.id })
        .pipe(Effect.flip);
      expect(cancelled._tag).toBe("InvalidState");
    }),
  );

  it.effect("filters the order book by the supplier's buyer", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const sql = yield* SqlClient.SqlClient;
      const buyer = yield* fixtures.referenceCode("buyer", zz("B"));
      const mine = yield* fixtures.supplier();
      const other = yield* fixtures.supplier();
      yield* sql`UPDATE suppliers SET buyer_code = ${buyer} WHERE code = ${mine}`;
      for (const supplierCode of [mine, other]) {
        yield* client.createPurchaseOrder({
          type: "sundry",
          supplierCode,
          lines: [{ description: "ZZ tape", quantity: 2, price: 3 }],
        });
      }
      const lines = yield* client.listPurchaseOrderLines({ buyerCode: buyer });
      expect(lines.map((l) => [l.supplierCode, l.buyerCode])).toEqual([[mine, buyer]]);
    }),
  );

  it.effect("raises stocked-product and back-to-back POs in the one purchase series", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const order = yield* boughtInOrder;
      const { partId: boardId, materialId: boardGrade } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, boardGrade);

      const notFinished = yield* client
        .createPurchaseOrder({
          type: "stocked_product",
          supplierCode,
          lines: [{ partId: boardId, quantity: 10 }],
        })
        .pipe(Effect.flip);
      expect(notFinished._tag).toBe("ValidationFailed");

      const stocked = yield* client.createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: order.partId, quantity: 1000, unitCode: "THO", price: 450 }],
      });
      expect(stocked.poNo).toBeGreaterThanOrEqual(70000);
      expect(stocked.category).toBe("bought_in");
      expect(stocked.lines[0]!.value).toBe(450);

      const noLink = yield* client
        .createPurchaseOrder({
          type: "back_to_back",
          supplierCode,
          lines: [{ partId: order.partId, quantity: 500 }],
        })
        .pipe(Effect.flip);
      expect(noLink._tag).toBe("ValidationFailed");

      const noAddress = yield* client
        .createPurchaseOrder({ type: "back_to_back", supplierCode, deliverTo: "customer" })
        .pipe(Effect.flip);
      expect(noAddress._tag).toBe("ValidationFailed");

      const backToBack = yield* client.createPurchaseOrder({
        type: "back_to_back",
        supplierCode,
        deliverTo: "customer",
        customerDeliveryAddressId: order.deliveryAddressId,
        lines: [{ salesOrderLineId: order.salesOrderLineId, quantity: 500, price: 1.2 }],
      });
      expect(backToBack.salesOrderNo).toBe(order.orderNo);
      expect(backToBack.lines[0]!.partId).toBe(order.partId);
      expect(backToBack.lines[0]!.value).toBe(600);

      const updated = yield* client.updatePurchaseOrder({
        poNo: backToBack.poNo,
        notes: "Ship direct",
        deliverTo: "company",
      });
      expect(updated.notes).toBe("Ship direct");
      expect(updated.deliverTo).toBe("company");

      const listed = yield* client.listPurchaseOrders({ supplierCode, outstandingOnly: true });
      expect(listed.map((p) => p.poNo).sort()).toEqual([stocked.poNo, backToBack.poNo].sort());
      const lines = yield* client.listPurchaseOrderLines({ supplierCode, type: "back_to_back" });
      expect(lines).toHaveLength(1);
      expect(lines[0]!.poType).toBe("back_to_back");

      const missing = yield* client.getPurchaseOrder({ poNo: 1 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
      const unknownSupplier = yield* client
        .createPurchaseOrder({ type: "sundry", supplierCode: "ZZNOSUCH" })
        .pipe(Effect.flip);
      expect(unknownSupplier._tag).toBe("NotFound");
    }),
  );

  it.effect("splits bought-in goods over pallets as they are received", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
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

      const stocked = yield* client.createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: order.partId, quantity: 1000, price: 0.45 }],
      });
      const lineId = stocked.lines[0]!.id;

      // A breakdown that does not add up books nothing.
      const short = yield* client
        .receiveGoods({
          poNo: stocked.poNo,
          lines: [
            { poLineId: lineId, quantity: 1000, pallets: [{ quantity: 300 }, { quantity: 300 }] },
          ],
        })
        .pipe(Effect.flip);
      expect(short._tag).toBe("ValidationFailed");
      // Nor does one finer than stock is kept: each pallet would round on its own.
      const fine = yield* client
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
        .pipe(Effect.flip);
      expect(fine).toMatchObject({
        _tag: "ValidationFailed",
        message: expect.stringContaining("at most 2 decimals"),
      });
      expect((yield* client.getPurchaseOrder({ poNo: stocked.poNo })).receipts).toEqual([]);

      // A part delivery on two pallets, then the rest with no breakdown: one pallet.
      const first = yield* client.receiveGoods({
        poNo: stocked.poNo,
        lines: [
          { poLineId: lineId, quantity: 200, pallets: [{ quantity: 120 }, { quantity: 80 }] },
        ],
      });
      expect(first.lines[0]!.palletIds).toHaveLength(2);
      expect(yield* quantities(first.lines[0]!.palletIds)).toEqual([
        { value: 80, cost: 0.45, partId: order.partId },
        { value: 120, cost: 0.45, partId: order.partId },
      ]);
      const rest = yield* client.receiveGoods({
        poNo: stocked.poNo,
        lines: [{ poLineId: lineId, quantity: 800 }],
      });
      expect((yield* quantities(rest.lines[0]!.palletIds)).map((p) => p.value)).toEqual([800]);
      const done = yield* client.getPurchaseOrder({ poNo: stocked.poNo });
      expect(done.lines[0]).toMatchObject({ status: "complete", receivedQty: 1000 });

      // A back-to-back line splits the same way, and cancelling the receipt empties every
      // pallet it made.
      const backToBack = yield* client.createPurchaseOrder({
        type: "back_to_back",
        supplierCode,
        lines: [{ salesOrderLineId: order.salesOrderLineId, quantity: 500, price: 1.2 }],
      });
      const grn = yield* client.receiveGoods({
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
      yield* client.cancelGoodsReceipt({ grnNo: grn.grnNo, reason: "ZZ booked twice" });
      expect((yield* quantities(made)).map((p) => p.value)).toEqual([0, 0, 0]);
      const reopened = yield* client.getPurchaseOrder({ poNo: backToBack.poNo });
      expect(reopened.lines[0]).toMatchObject({ status: "open", receivedQty: 0 });
    }),
  );

  it.effect("receives an item on full pallets and one for the rest, with a load tag each", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const order = yield* boughtInOrder;
      yield* sql`
        UPDATE spec_versions SET pallet_qty = 300
        WHERE id = (SELECT spec_version_id FROM parts WHERE id = ${order.partId})
      `;
      const po = yield* client.createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [{ partId: order.partId, quantity: 1200, price: 0.45 }],
      });
      expect(po.lines[0]).toMatchObject({ palletQty: 300 });
      const poLineId = po.lines[0]!.id;
      const receipt = yield* client.receiveGoods({
        poNo: po.poNo,
        receivedOn: "2026-12-01" as IsoDate,
        lines: [{ poLineId, quantity: 1000 }],
      });
      const tags = yield* client.goodsReceiptTags({ grnNo: receipt.grnNo });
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
      const one = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId, quantity: 200, pallets: [{ quantity: 50 }, { quantity: 150 }] }],
      });
      const [split] = (yield* client.goodsReceiptTags({ grnNo: one.grnNo })).lines;
      expect(split!.pallets.map((p) => p.quantity)).toEqual([50, 150]);

      // One delivery note over several POs takes a line's own breakdown too.
      const more = yield* client.createPurchaseOrder({
        type: "stocked_product",
        supplierCode,
        lines: [
          { partId: order.partId, quantity: 400, price: 0.45 },
          { partId: order.partId, quantity: 400, price: 0.45 },
        ],
      });
      const [note] = yield* client.receiveSupplierDelivery({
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
      const noted = (yield* client.goodsReceiptTags({ grnNo: note!.grnNo })).lines;
      expect(noted.map((l) => l.pallets.map((p) => p.quantity))).toEqual([
        [180, 220],
        [300, 100],
      ]);

      // A cancelled receipt leaves nothing to tag.
      yield* client.cancelGoodsReceipt({ grnNo: one.grnNo, reason: "ZZ booked twice" });
      expect((yield* client.goodsReceiptTags({ grnNo: one.grnNo })).lines).toEqual([]);
      const missing = yield* client.goodsReceiptTags({ grnNo: 2_000_000_000 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");
    }),
  );

  it.effect("holds receipts to the tolerance and flags lines to follow up with the supplier", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const po = yield* client.createPurchaseOrder({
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
      const unconfirmed = yield* client
        .receiveGoods({ poNo: po.poNo, lines: [{ poLineId: over!.id, quantity: 105 }] })
        .pipe(Effect.flip);
      expect(unconfirmed._tag).toBe("ValidationFailed");
      const refused = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: over!.id, quantity: 111, acceptOverReceipt: true }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("OverReceiptRefused");
      if (refused._tag === "OverReceiptRefused") {
        expect(refused.maxQuantity).toBe(110);
        expect(refused.tolerancePct).toBe(10);
        expect(refused.lineNo).toBe(1);
      }
      const nothingBooked = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(nothingBooked.receipts).toEqual([]);

      const tooMuchDamage = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: shortDamaged!.id, quantity: 5, damagedQty: 6 }],
        })
        .pipe(Effect.flip);
      expect(tooMuchDamage._tag).toBe("ValidationFailed");

      const grn = yield* client.receiveGoods({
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
      const full = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: closedLater!.id, quantity: 23, acceptOverReceipt: true }],
        })
        .pipe(Effect.flip);
      expect(full._tag).toBe("OverReceiptRefused");

      yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: closedLater!.id, quantity: 10 }],
      });
      yield* client.completePurchaseOrderLine({ id: closedLater!.id });

      const order = yield* client.getPurchaseOrder({ poNo: po.poNo });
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
      const cleared = yield* client.clearPurchaseFollowUp({
        id: short.id,
        note: "Supplier is sending the rest",
      });
      expect(cleared.clearedAt).not.toBeNull();
      expect(cleared.clearedBy).toBe(testUser.name);
      expect(cleared.clearNote).toBe("Supplier is sending the rest");
      const twice = yield* client.clearPurchaseFollowUp({ id: short.id }).pipe(Effect.flip);
      expect(twice._tag).toBe("InvalidState");
      const missing = yield* client.clearPurchaseFollowUp({ id: 2_000_000_000 }).pipe(Effect.flip);
      expect(missing._tag).toBe("NotFound");

      const open = yield* client.listPurchaseFollowUps({ poNo: po.poNo, openOnly: true });
      expect(open).toHaveLength(3);
      const all = yield* client.listPurchaseFollowUps({ supplierCode });
      expect(all).toHaveLength(4);
      expect(all.at(-1)!.id).toBe(short.id);
      const [summary] = yield* client.listPurchaseOrders({ supplierCode });
      expect(summary!.openFollowUps).toBe(3);
    }),
  );

  it.effect("holds receipts to the supplier's own shipping tolerance", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      yield* sql`UPDATE suppliers SET board_tolerance_pct = 5 WHERE code = ${supplierCode}`;
      const po = yield* client.createPurchaseOrder({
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
      const refused = yield* client
        .receiveGoods({
          poNo: po.poNo,
          lines: [{ poLineId: over!.id, quantity: 106, acceptOverReceipt: true }],
        })
        .pipe(Effect.flip);
      expect(refused._tag).toBe("OverReceiptRefused");
      if (refused._tag === "OverReceiptRefused") {
        expect(refused).toMatchObject({ maxQuantity: 105, tolerancePct: 5 });
        expect(refused.message).toContain("5% over");
      }
      yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [
          { poLineId: over!.id, quantity: 105, acceptOverReceipt: true },
          // 7 short is more than 5%: flagged, where 10% would not.
          { poLineId: short!.id, quantity: 93, markComplete: true },
        ],
      });
      const order = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(order.followUps.map((f) => [f.lineNo, f.reason, f.quantity]).sort()).toEqual([
        [1, "over_received", 5],
        [2, "short", 7],
      ]);
    }),
  );

  it.effect("keeps job board received against a job reserved for that job", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const supplierCode = yield* fixtures.supplier();
      const { partId: board, materialId: boardGrade } = yield* fixtures.boardPart();
      yield* fixtures.supplies(supplierCode, boardGrade);
      const jobNo = yield* worksOrder(board);
      const otherJobNo = yield* worksOrder(board);

      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board, quantity: 100, price: 100, worksOrderNo: jobNo }],
      });
      const grn = yield* client.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: po.lines[0]!.id, quantity: 100 }],
      });
      const [palletId] = grn.lines[0]!.palletIds;

      const reserved = yield* stock.listPallets({ worksOrderNo: jobNo });
      expect(reserved.map((p) => p.id)).toEqual([palletId]);

      // Another job can't take it; its own job can.
      const borrowed = yield* production
        .issueMaterial({ woNo: otherJobNo, palletId: palletId!, quantity: 10 })
        .pipe(Effect.flip);
      expect(borrowed._tag).toBe("InvalidState");
      const [issued] = yield* production.issueMaterial({
        woNo: jobNo,
        palletId: palletId!,
        quantity: 10,
      });
      expect(issued!.quantity).toBe(10);
    }),
  );

  it.effect("refuses a save over what a colleague changed on the PO or its line", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const po = yield* client.createPurchaseOrder({
        type: "sundry",
        supplierCode: yield* fixtures.supplier(),
        notes: "ZZ as raised",
        lines: [{ description: "ZZ tape", quantity: 10, price: 4 }],
      });
      yield* client.updatePurchaseOrder({
        poNo: po.poNo,
        notes: "ZZ first",
        opened: { notes: "ZZ as raised" },
      });
      const refused = yield* client
        .updatePurchaseOrder({
          poNo: po.poNo,
          notes: "ZZ second",
          opened: { notes: "ZZ as raised" },
        })
        .pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: expect.stringContaining("Someone else changed the notes"),
      });

      const id = po.lines[0]!.id;
      yield* client.updatePurchaseOrderLine({ id, quantity: 12, opened: { quantity: 10 } });
      const line = yield* client
        .updatePurchaseOrderLine({ id, quantity: 15, opened: { quantity: 10 } })
        .pipe(Effect.flip);
      expect(line._tag).toBe("InvalidState");
      const now = yield* client.updatePurchaseOrderLine({ id, price: 5, opened: { price: 4 } });
      expect(now).toMatchObject({ quantity: 12, price: 5 });
    }),
  );
});
