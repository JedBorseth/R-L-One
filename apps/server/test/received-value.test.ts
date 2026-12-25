import { expect, layer } from "@effect/vitest";
import {
  type IsoDate,
  OutworkRpcs,
  ProductionRpcs,
  PurchaseInvoiceRpcs,
  PurchasingRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { OutworkHandlers } from "../src/outwork/handlers.ts";
import { ProductionHandlers } from "../src/production/handlers.ts";
import { PurchasingHandlers } from "../src/purchasing/handlers.ts";
import { PurchaseInvoiceHandlers } from "../src/purchasing/invoiceHandlers.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * What received goods are worth adds up to what the supplier is owed: a lot price is one sum
 * whatever turns up and however many deliveries it takes (docs/departures.md, "Lot prices").
 * Goods are worth the same in stock, however small one piece's price is.
 */

const today = "2033-03-31" as IsoDate;

const TestLive = testLayer(
  Layer.mergeAll(
    OutworkHandlers,
    ProductionHandlers,
    PurchaseInvoiceHandlers,
    PurchasingHandlers,
    StockHandlers,
  ),
);

/** A sundry PO line for a stocked part at one price for the lot, from a new supplier. */
const orderedLot = (quantity: number, price: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
    const invoices = yield* RpcTest.makeClient(PurchaseInvoiceRpcs);
    const supplierCode = yield* fixtures.supplier();
    const [part] = yield* sql<{ id: number }>`
      INSERT INTO parts (part_no, kind, description) VALUES (${zz("O")}, 'other', 'ZZ labels')
      RETURNING id
    `;
    const po = yield* purchasing.createPurchaseOrder({
      type: "sundry",
      supplierCode,
      lines: [{ partId: part!.id, description: "ZZ labels", quantity, unitCode: "LOT", price }],
    });
    const poLineId = po.lines[0]!.id;
    return {
      purchasing,
      supplierCode,
      poLineId,
      lineValue: po.lines[0]!.value,
      receive: (received: number) =>
        purchasing.receiveGoods({
          poNo: po.poNo,
          lines: [
            // A part that comes once the line is met is over-received: both are confirmed.
            { poLineId, quantity: received, acceptOverReceipt: true, acceptCompleteLine: true },
          ],
        }),
      /** Received and not invoiced, receipt by receipt. */
      owed: invoices
        .listUnallocatedReceipts({ poNo: po.poNo })
        .pipe(Effect.map((rows) => rows.map((r) => r.unallocatedValue))),
      invoices,
    };
  });

const total = (values: ReadonlyArray<number>) =>
  Math.round(values.reduce((s, v) => s + v, 0) * 100) / 100;

layer(TestLive)("what received goods are worth", (it) => {
  // However the parts fall, and whether the line is closed short, met or over-received.
  it.effect.prop(
    "the receipts of a lot are owed its one sum, to the cent",
    {
      cents: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
      parts: Schema.Array(Schema.Int.check(Schema.isBetween({ minimum: 20, maximum: 500 }))).check(
        Schema.isMinLength(1),
        Schema.isMaxLength(5),
      ),
      // How much more was ordered than came, %: down to 5% over-received, inside the tolerance.
      shortPct: Schema.Int.check(Schema.isBetween({ minimum: -5, maximum: 50 })),
    },
    ({ cents, parts, shortPct }) =>
      Effect.gen(function* () {
        const came = parts.reduce((s, n) => s + n, 0);
        const ordered = Math.round((came * (100 + shortPct)) / 100);
        const lot = yield* orderedLot(ordered, cents / 100);
        for (const part of parts) yield* lot.receive(part);
        if (ordered > came) yield* lot.purchasing.completePurchaseOrderLine({ id: lot.poLineId });
        expect(lot.lineValue).toBe(cents / 100);
        expect(total(yield* lot.owed)).toBe(cents / 100);
      }),
    // Each run is a PO and up to five receipts: few runs, and time for a busy machine.
    { arbitrary: { runs: 6 }, timeout: 60_000 },
  );

  it.effect("the supplier's bill for a lot received short matches without a difference", () =>
    Effect.gen(function* () {
      const short = yield* orderedLot(1000, 500);
      const grn = yield* short.receive(900);
      yield* short.purchasing.completePurchaseOrderLine({ id: short.poLineId });
      const invoice = yield* short.invoices
        .allocatePurchaseInvoice({
          supplierCode: short.supplierCode,
          invoiceNo: zz("I"),
          invoiceDate: grn.receivedOn,
          receipts: [{ grnLineId: grn.lines[0]!.id, value: 500 }],
        })
        .pipe(
          Effect.map(() => "matched"),
          Effect.catchTag("ValidationFailed", (e) => Effect.succeed(e.message)),
        );
      expect(invoice).toBe("matched");
    }),
  );

  it.effect("work sent out at a lot price costs the job the lot when it comes back short", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const outwork = yield* RpcTest.makeClient(OutworkRpcs);
      const production = yield* RpcTest.makeClient(ProductionRpcs);
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const customer = yield* fixtures.customer();
      const machine = yield* fixtures.machine();
      const { specVersionId } = yield* fixtures.spec(customer, { machines: [machine] });
      const partId = yield* fixtures.finishedPart(specVersionId, customer);
      yield* fixtures.referenceCode("outside_process", "ZZPRINT");
      const [job] = yield* sql<{ woNo: number }>`
        INSERT INTO works_orders (wo_no, part_id, quantity, due_on)
        VALUES (next_number('sales_order'), ${partId}, 1000, ${today}) RETURNING wo_no AS "woNo"
      `;
      const [step] = yield* sql<{ id: number }>`
        INSERT INTO job_operations (wo_no, seq, machine_code, planned_qty, setup_minutes,
                                    run_speed, operators)
        VALUES (${job!.woNo}, 20, ${machine}, 1000, 30, 1000, 2) RETURNING id
      `;
      const po = yield* outwork.raiseOutworkOrder({
        operationId: step!.id,
        outsideProcessCode: "ZZPRINT",
        supplierCode: yield* fixtures.supplier(),
        quantity: 1000,
        price: 0.5,
        dueOn: today,
      });
      const id = po.lines[0]!.id;
      // $500 for the lot, instead of 50 cents each.
      yield* purchasing.updatePurchaseOrderLine({ id, unitCode: "LOT", price: 500 });
      yield* purchasing.receiveGoods({
        poNo: po.poNo,
        lines: [{ poLineId: id, quantity: 900, markComplete: true }],
      });
      const { costs } = yield* production.getWorksOrder({ woNo: job!.woNo });
      expect(costs!.outwork).toBe(500);
    }),
  );

  it.effect("a lot received in three parts is owed its one sum, to the cent", () =>
    Effect.gen(function* () {
      const lot = yield* orderedLot(3, 100);
      for (let i = 0; i < 3; i++) yield* lot.receive(1);
      expect(total(yield* lot.owed)).toBe(100);
    }),
  );

  it.effect("100,000 labels at $4.54 a thousand are $454 of stock", () =>
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      const purchasing = yield* RpcTest.makeClient(PurchasingRpcs);
      const stock = yield* RpcTest.makeClient(StockRpcs);
      /** The PO's value for 100,000 at `price` a thousand, and the stock's once received. */
      const bought = (price: number) =>
        Effect.gen(function* () {
          const [part] = yield* sql<{ id: number }>`
            INSERT INTO parts (part_no, kind, description)
            VALUES (${zz("L")}, 'other', 'ZZ label') RETURNING id
          `;
          const po = yield* purchasing.createPurchaseOrder({
            type: "sundry",
            supplierCode: yield* fixtures.supplier(),
            lines: [{ partId: part!.id, quantity: 100_000, unitCode: "THO", price }],
          });
          yield* purchasing.receiveGoods({
            poNo: po.poNo,
            lines: [{ poLineId: po.lines[0]!.id, quantity: 100_000 }],
          });
          const valued = yield* stock.stockValuation({ partId: part!.id });
          return [po.totalValue, valued.totalValue];
        });
      expect(yield* bought(4.5)).toEqual([450, 450]);
      expect(yield* bought(4.54)).toEqual([454, 454]);
    }),
  );
});
