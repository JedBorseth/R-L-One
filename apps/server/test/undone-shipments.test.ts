import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  type IsoDate,
  ProductionRpcs,
  PurchasingRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { Sequences } from "../src/shared/index.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/** What a cancelled BOL, or board issued and returned, must not go on standing in the way of. */

const TestLive = testLayer(
  Layer.mergeAll(DespatchHandlers, ProductionHandlers, PurchasingHandlers, StockHandlers),
);

/** An order of one line for `quantity` of `partId`, shipped from stock with no job of its own. */
const order = (customerCode: string, partId: number, quantity: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const orderNo = yield* (yield* Sequences).next("sales_order");
    yield* sql`INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})`;
    const [line] = yield* sql<{ id: number }>`
      INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price, due_on)
      VALUES (${orderNo}, 1, ${partId}, 'sales_only', ${quantity}, 2.5, '2034-05-01')
      RETURNING id`;
    return line!.id;
  });

/** 400 of a fresh item booked to stock off a job, with an order for 300 of it. */
const made = Effect.gen(function* () {
  const jobs = yield* RpcTest.makeClient(ProductionRpcs);
  const despatch = yield* RpcTest.makeClient(DespatchRpcs);
  const customerCode = yield* fixtures.customer();
  const machine = yield* fixtures.machine();
  const spec = yield* fixtures.spec(customerCode, { machines: [machine] });
  const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
  const { woNo } = yield* jobs.createStockWorksOrder({
    partId,
    quantity: 400,
    dueOn: "2034-05-01" as IsoDate,
  });
  const receipt = yield* jobs.bookToStock({ woNo, quantity: 400, reason: "ZZ counted" });
  const salesOrderLineId = yield* order(customerCode, partId, 300);
  const ship = despatch.createDespatch({
    customerCode,
    lines: [{ salesOrderLineId, quantity: 300 }],
  });
  const shipAll = Effect.gen(function* () {
    const all = yield* order(customerCode, partId, 400);
    return yield* despatch.createDespatch({
      customerCode,
      lines: [{ salesOrderLineId: all, quantity: 400 }],
    });
  });
  return { jobs, despatch, woNo, receipt, partId, ship, shipAll };
});

layer(TestLive)("what a cancelled shipment leaves behind", (it) => {
  it.effect("reverses a receipt once the BOL that shipped it is cancelled, not before", () =>
    Effect.gen(function* () {
      const { jobs, despatch, woNo, receipt, ship } = yield* made;
      const bol = yield* ship;
      const reverse = jobs.reverseJobReceipt({ receiptId: receipt.id, reason: "ZZ wrong job" });
      const refused = yield* reverse.pipe(Effect.flip);
      expect(refused).toMatchObject({
        _tag: "InvalidState",
        message: `pallet ${receipt.palletIds[0]} has been shipped; cancel the shipment first`,
      });

      yield* despatch.cancelDespatch({ despatchNo: bol.despatchNo, reason: "ZZ never left" });
      // A second BOL of the same pallet, cancelled too.
      const again = yield* ship;
      yield* despatch.cancelDespatch({ despatchNo: again.despatchNo, reason: "ZZ never left" });
      expect(yield* reverse).toMatchObject({ quantity: -400, reversalOf: receipt.id });
      expect((yield* jobs.getWorksOrder({ woNo })).pallets.map((p) => p.quantity)).toEqual([0]);
    }),
  );

  it.effect("says a pallet has shipped only while a BOL that took it stands", () =>
    Effect.gen(function* () {
      const { jobs, despatch, woNo, receipt, partId, shipAll } = yield* made;
      const stock = yield* RpcTest.makeClient(StockRpcs);
      const palletId = receipt.palletIds[0]!;
      const onJob = Effect.map(jobs.getWorksOrder({ woNo }), (job) => job.pallets[0]);
      const inList = Effect.map(
        stock.listPallets({ partId, includeClosed: true }),
        (pallets) => pallets[0],
      );
      const bol = yield* shipAll;
      expect(yield* onJob).toMatchObject({ palletId, quantity: 0, shipped: true });
      expect(yield* inList).toMatchObject({ id: palletId, quantity: 0 });

      yield* despatch.cancelDespatch({ despatchNo: bol.despatchNo, reason: "ZZ never left" });
      expect(yield* onJob).toMatchObject({ quantity: 400, locationCode: "WHSE", shipped: false });
      // The pallet list and the tablet's "Move a pallet" read the same.
      const back = { id: palletId, quantity: 400, locationCode: "WHSE", closedAt: null };
      expect(yield* inList).toMatchObject(back);
      expect(yield* stock.listPallets({ palletId })).toMatchObject([back]);

      // Emptied with nothing shipped: it is empty, not gone to the customer.
      yield* jobs.reverseJobReceipt({ receiptId: receipt.id, reason: "ZZ wrong job" });
      expect(yield* onJob).toMatchObject({ quantity: 0, shipped: false });
      expect(yield* stock.listPallets({ palletId })).toEqual([]);
    }),
  );

  it.effect("amends a receipt down off a pallet whose BOL was cancelled", () =>
    Effect.gen(function* () {
      const { jobs, despatch, woNo, receipt, ship } = yield* made;
      const bol = yield* ship;
      const amend = jobs.amendJobReceipt({
        receiptId: receipt.id,
        quantity: 250,
        reason: "ZZ miscount",
      });
      expect((yield* amend.pipe(Effect.flip))._tag).toBe("InvalidState");
      yield* despatch.cancelDespatch({ despatchNo: bol.despatchNo, reason: "ZZ never left" });
      yield* amend;
      expect((yield* jobs.getWorksOrder({ woNo })).pallets.map((p) => p.quantity)).toEqual([250]);
    }),
  );

  it.effect("cancels a goods receipt once its BOL is cancelled and its board is returned", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const { jobs, despatch, woNo } = yield* made;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const customerCode = yield* fixtures.customer();
      const spec = yield* fixtures.spec(customerCode);
      const partId = yield* fixtures.finishedPart(spec.specVersionId, customerCode);
      const supplierCode = yield* fixtures.supplier();
      const [poLine] = yield* sql<{ id: number; poNo: number }>`
        WITH po AS (
          INSERT INTO purchase_orders (po_no, type, category, supplier_code)
          VALUES (next_number('purchase'), 'stocked_product', 'bought_in', ${supplierCode}) RETURNING po_no)
        INSERT INTO purchase_order_lines (po_no, line_no, part_id, quantity)
        SELECT po_no, 1, ${partId}, 300 FROM po RETURNING id, po_no AS "poNo"`;
      const grn = yield* purchasing.receiveGoods({
        poNo: poLine!.poNo,
        lines: [{ poLineId: poLine!.id, quantity: 300 }],
      });
      const palletId = grn.lines[0]!.palletIds[0]!;
      const cancel = purchasing.cancelGoodsReceipt({ grnNo: grn.grnNo, reason: zz("wrong PO ") });

      const salesOrderLineId = yield* order(customerCode, partId, 100);
      const bol = yield* despatch.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId, quantity: 100 }],
      });
      expect((yield* cancel.pipe(Effect.flip)) as { message: string }).toMatchObject({
        message: expect.stringContaining("cancel the shipment before cancelling the receipt"),
      });
      yield* despatch.cancelDespatch({ despatchNo: bol.despatchNo, reason: "ZZ never left" });

      const [issue] = yield* jobs.issueMaterial({ woNo, palletId, quantity: 50 });
      expect((yield* cancel.pipe(Effect.flip)) as { message: string }).toMatchObject({
        message: expect.stringContaining(`has been issued to job ${woNo}`),
      });
      yield* jobs.reverseMaterialIssue({ issueId: issue!.id });

      expect((yield* cancel).cancelledAt).not.toBeNull();
    }),
  );
});
