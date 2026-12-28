import { expect, layer } from "@effect/vitest";
import {
  ExpectedDeliveryRpcs,
  linesNeedingItem,
  PurchasingRpcs,
  poLineItemCode,
  supplierPoRef,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { ExpectedDeliveryHandlers } from "../src/purchasing/expectedDeliveryHandlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { fixtures, testLayer } from "./support.ts";

/**
 * Board POs for a customer order carry a disguised item code after the PO number (Trello card
 * 120): worked out from the line's job or order line, kept as it was when the PO went to the
 * supplier, and left off stock sheets.
 */

const TestLive = testLayer(Layer.mergeAll(PurchasingHandlers, ExpectedDeliveryHandlers));

const decodeNumber = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ n: Schema.Int })));

/** A customer's item and a job for it; the item is numbered ZZS<n>, so its code is Z<n>S. */
const jobForItem = () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const customer = yield* fixtures.customer();
    const { specId, specVersionId, specNo } = yield* fixtures.spec(customer);
    const partId = yield* fixtures.finishedPart(specVersionId, customer);
    const [row] = yield* sql`
      INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
      VALUES (next_number('sales_order'), ${partId}, 1000, current_date + 14)
      RETURNING wo_no AS n
    `.pipe(Effect.flatMap(decodeNumber), Effect.orDie);
    return { woNo: row!.n, specId, specNo, partId, customer, code: `Z${specNo.slice(3)}S` };
  });

const boardFor = (supplierCode: string) =>
  Effect.gen(function* () {
    const { partId, materialId } = yield* fixtures.boardPart();
    yield* fixtures.supplies(supplierCode, materialId);
    return partId;
  });

layer(TestLive)("board PO item codes", (it) => {
  it.effect("puts the job's item code after the PO number, and none on stock sheets", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const board = yield* boardFor(supplierCode);
      const job = yield* jobForItem();
      const other = yield* jobForItem();

      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [
          { partId: board, quantity: 300, price: 100, worksOrderNo: job.woNo },
          { partId: board, quantity: 200, price: 100, worksOrderNo: other.woNo },
          { partId: board, quantity: 100, price: 100 },
        ],
      });
      const [forJob, forOther, stock] = po.lines;
      expect(forJob!.itemNo).toBe(job.specNo);
      expect(poLineItemCode(forJob!)).toBe(job.code);
      expect(supplierPoRef(po.poNo, poLineItemCode(forJob!))).toBe(`${po.poNo}-${job.code}`);
      // Each line has its own item's code.
      expect(poLineItemCode(forOther!)).toBe(other.code);
      expect(stock!.itemNo).toBeNull();
      expect(poLineItemCode(stock!)).toBeNull();

      const stockOnly = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board, quantity: 100, price: 100 }],
      });
      expect(stockOnly.lines.map(poLineItemCode)).toEqual([null]);
      expect(linesNeedingItem(stockOnly)).toEqual([]);

      // Printed: the code is kept as sent, and stays when the item is renumbered.
      yield* client.markPurchaseOrdersPrinted({ poNos: [po.poNo] });
      const printed = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(printed.lines.map((l) => l.sentItemCode)).toEqual([job.code, other.code, ""]);
      yield* sql`UPDATE specs SET item_no = ${`ZZR${job.specNo.slice(3)}`} WHERE id = ${job.specId}`;
      const renumbered = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(renumbered.lines[0]!.itemNo).toBe(`ZZR${job.specNo.slice(3)}`);
      expect(poLineItemCode(renumbered.lines[0]!)).toBe(job.code);

      // Given another job after unlocking, the line takes that job's item's code when sent.
      yield* client.unlockPurchaseOrder({ poNo: po.poNo });
      const moved = yield* client.updatePurchaseOrderLine({
        id: stock!.id,
        worksOrderNo: other.woNo,
      });
      expect(moved.sentItemCode).toBeNull();
      expect(poLineItemCode(moved)).toBe(other.code);
      yield* client.recordPurchaseOrderSent({ poNo: po.poNo, method: "email" });
      const sent = yield* client.getPurchaseOrder({ poNo: po.poNo });
      expect(sent.lines[2]!.sentItemCode).toBe(other.code);

      // Expected deliveries show the same code.
      const deliveries = yield* RpcTest.makeClient(ExpectedDeliveryRpcs);
      const rows = yield* deliveries.listExpectedDeliveries({ supplierCode });
      const row = rows.find((d) => d.poLineId === forJob!.id);
      expect(row && poLineItemCode(row)).toBe(job.code);
    }),
  );

  it.effect("takes the item of the PO's sales order when that order is all one item", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const sql = yield* SqlClient.SqlClient;
      const supplierCode = yield* fixtures.supplier();
      const board = yield* boardFor(supplierCode);
      const job = yield* jobForItem();
      const [order] = yield* sql`
        INSERT INTO sales_orders (order_no, customer_code)
        VALUES (next_number('sales_order'), ${job.customer})
        RETURNING order_no AS n
      `.pipe(Effect.flatMap(decodeNumber), Effect.orDie);
      const orderNo = order!.n;
      const addLine = (lineNo: number, partId: number) => sql`
        INSERT INTO sales_order_lines (order_no, line_no, part_id, description, order_type,
                                       quantity, price, price_unit_code, due_on)
        VALUES (${orderNo}, ${lineNo}, ${partId}, 'Test', 'sales_and_works', 100, 1, 'EAC',
                current_date)
      `;
      yield* addLine(1, job.partId);
      // Board raised against the order, with no job or order line on the line itself, as many
      // POs brought over from the old system are.
      yield* sql`
        INSERT INTO purchase_orders (po_no, type, category, supplier_code, currency_code,
                                     sales_order_no)
        VALUES (next_number('purchase'), 'board', 'raw_material', ${supplierCode}, 'CAD',
                ${orderNo})
      `;
      const [po] = yield* sql`
        SELECT po_no AS n FROM purchase_orders WHERE supplier_code = ${supplierCode}
      `.pipe(Effect.flatMap(decodeNumber), Effect.orDie);
      yield* sql`
        INSERT INTO purchase_order_lines (po_no, line_no, part_id, description, quantity,
                                          unit_code, price, price_basis, sheet_ft2)
        VALUES (${po!.n}, 1, ${board}, 'Board', 100, 'EAC', 100, 'per_msf', 26.67)
      `;
      const single = yield* client.getPurchaseOrder({ poNo: po!.n });
      expect(poLineItemCode(single.lines[0]!)).toBe(job.code);
      expect(linesNeedingItem(single)).toEqual([]);

      // A second item on the order: which one the board is for is not known, so staff are
      // asked to give the line its job.
      const second = yield* jobForItem();
      yield* addLine(2, second.partId);
      const mixed = yield* client.getPurchaseOrder({ poNo: po!.n });
      expect(poLineItemCode(mixed.lines[0]!)).toBeNull();
      expect(linesNeedingItem(mixed).map((l) => l.lineNo)).toEqual([1]);
    }),
  );

  it.effect("finds the PO in the list by its number with the item code after it", () =>
    Effect.gen(function* () {
      const client = yield* RpcTest.makeClient(PurchasingRpcs);
      const supplierCode = yield* fixtures.supplier();
      const board = yield* boardFor(supplierCode);
      const job = yield* jobForItem();
      const po = yield* client.createPurchaseOrder({
        type: "board",
        supplierCode,
        lines: [{ partId: board, quantity: 300, price: 100, worksOrderNo: job.woNo }],
      });
      for (const search of [`${po.poNo}-${job.code}`, String(po.poNo)]) {
        const page = yield* client.pagePurchaseOrders({ search, supplierCode });
        expect(page.rows.map((r) => r.poNo)).toEqual([po.poNo]);
      }
    }),
  );
});
