import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  OrderEntryRpcs,
  SalesOrderRpcs,
  SpecRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, testLayer, zz } from "./support.ts";

/**
 * A ship-to of its own on an order line, and what a shipment out of Canada needs for customs
 * (docs/sales.md, "A ship-to per line"; docs/transport.md, "Cross-border").
 */

const DUE = "2034-07-15" as IsoDate;

const clients = Effect.all({
  entry: RpcTest.makeClient(OrderEntryRpcs),
  orders: RpcTest.makeClient(SalesOrderRpcs),
  despatches: RpcTest.makeClient(DespatchRpcs),
  invoices: RpcTest.makeClient(InvoiceRpcs),
  specs: RpcTest.makeClient(SpecRpcs),
});

const address = (customerCode: string, number: number, region: string, country: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const [row] = yield* sql<{ id: number }>`
      INSERT INTO delivery_addresses (customer_code, number, name, city, region, country)
      VALUES (${customerCode}, ${number}, ${`ZZ depot ${number}`}, 'Testville', ${region},
              ${country}) RETURNING id
    `;
    return row!.id;
  }).pipe(Effect.orDie);

/** A customer with two orderable items and two depots, one of them in the US. */
const setup = Effect.gen(function* () {
  const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Ship-to" });
  const machine = yield* fixtures.machine();
  const a = yield* fixtures.spec(customerCode, { machines: [machine] });
  const b = yield* fixtures.spec(customerCode, { machines: [machine] });
  const depot = yield* address(customerCode, 1, "BC", "CA");
  const us = yield* address(customerCode, 2, "WA", "US");
  return { customerCode, a, b, depot, us };
});

const stock = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "test stock",
      worksOrderNo: null,
    });
  });

layer(
  testLayer(
    Layer.mergeAll(
      OrderEntryHandlers,
      SalesOrderHandlers,
      DespatchHandlers,
      InvoiceHandlers,
      SpecHandlers,
    ),
  ),
)("a ship-to per order line", (it) => {
  it.effect("ships each ship-to on a BOL of its own", () =>
    Effect.gen(function* () {
      const { entry, orders, despatches } = yield* clients;
      const { customerCode, a, b, depot, us } = yield* setup;
      const order = yield* entry.enterSalesOrder({
        customerCode,
        deliveryAddressId: depot,
        lines: [
          { specNo: a.specNo, quantity: 500, price: 2, dueOn: DUE },
          { specNo: b.specNo, quantity: 500, price: 2, dueOn: DUE, deliveryAddressId: us },
          // Naming the order's own address is the same as naming none.
          { specNo: a.specNo, quantity: 500, price: 2, dueOn: DUE, deliveryAddressId: depot },
        ],
      });
      expect(order.lines.map((l) => [l.shipTo?.deliveryAddressId, l.shipToCountry])).toEqual([
        [undefined, "CA"],
        [us, "US"],
        [undefined, "CA"],
      ]);
      const [first, second] = order.lines;
      yield* stock(first!.partId, 1000);
      yield* stock(second!.partId, 500);

      const ready = yield* despatches.listDespatchableLines({ customerCode });
      expect(
        Object.fromEntries(ready.map((l) => [l.salesOrderLineId, l.deliveryAddressId])),
      ).toMatchObject({ [first!.id]: depot, [second!.id]: us });

      const mixed = yield* despatches
        .createDespatch({
          customerCode,
          lines: [first!, second!].map((l) => ({ salesOrderLineId: l.id, quantity: 500 })),
        })
        .pipe(Effect.flip);
      expect(mixed.message).toContain("different delivery addresses");
      const bol = yield* despatches.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: second!.id, quantity: 100 }],
      });
      expect(bol.deliveryAddressId).toBe(us);

      // The customer reads it on their acknowledgement, and an order that moves leaves it be.
      const ack = yield* orders.getOrderAcknowledgement({ orderNo: order.orderNo });
      expect(ack.lines.map((l) => l.shipTo?.name)).toEqual([undefined, "ZZ depot 2", undefined]);
      const moved = yield* orders.updateSalesOrder({
        orderNo: order.orderNo,
        deliveryAddressId: null,
      });
      expect(moved.lines.map((l) => l.shipTo?.deliveryAddressId)).toEqual([
        undefined,
        us,
        undefined,
      ]);
    }),
  );

  it.effect("changes a line's ship-to, back to the order's, and only to the customer's own", () =>
    Effect.gen(function* () {
      const { entry, orders } = yield* clients;
      const { customerCode, a, depot, us } = yield* setup;
      const other = yield* setup;
      const order = yield* entry.enterSalesOrder({
        customerCode,
        deliveryAddressId: depot,
        lines: [{ specNo: a.specNo, quantity: 500, price: 2, dueOn: DUE }],
      });
      const lineId = order.lines[0]!.id;
      const shipTo = (deliveryAddressId: number | null) =>
        orders
          .updateOrderLine({ lineId, deliveryAddressId })
          .pipe(Effect.map((line) => line.shipTo?.deliveryAddressId));

      expect(yield* shipTo(us)).toBe(us);
      // The account's own address is a ship-to of its own too, not "none".
      expect(yield* shipTo(null)).toBeNull();
      expect(yield* shipTo(depot)).toBeUndefined();
      const refused = yield* shipTo(other.depot).pipe(Effect.flip);
      expect(refused).toMatchObject({ _tag: "ValidationFailed" });
    }),
  );

  it.effect("gives a BOL to the US what its commercial invoice says, and none within Canada", () =>
    Effect.gen(function* () {
      const { entry, orders, despatches, specs } = yield* clients;
      const { customerCode, a, b, depot, us } = yield* setup;
      yield* specs.setSpecCustoms({ specNo: a.specNo, hsCode: "4819.10", originCountry: null });
      const order = yield* entry.enterSalesOrder({
        customerCode,
        deliveryAddressId: us,
        lines: [
          { specNo: a.specNo, quantity: 500, price: 2, dueOn: DUE },
          { specNo: b.specNo, quantity: 400, price: 900, dueOn: DUE },
          { specNo: a.specNo, quantity: 100, price: 2, dueOn: DUE, deliveryAddressId: depot },
        ],
      });
      const [each, lot, home] = order.lines;
      const sql = yield* SqlClient.SqlClient;
      yield* sql`
        UPDATE sales_order_lines SET price_unit_code = (
          SELECT code FROM reference_codes
          WHERE kind = 'unit' AND (attributes->>'perValue')::numeric = 0 LIMIT 1)
        WHERE id = ${lot!.id}
      `;
      yield* stock(each!.partId, 1000);
      yield* stock(lot!.partId, 400);

      const bol = yield* despatches.createDespatch({
        customerCode,
        lines: [
          { salesOrderLineId: each!.id, quantity: 250 },
          { salesOrderLineId: lot!.id, quantity: 100 },
        ],
      });
      expect(bol.crossBorder).toBe(true);
      expect(bol.customs).toMatchObject({
        destinationCountry: "US",
        currencyCode: "CAD",
        // A quarter of the lot shipped is worth a quarter of its price at the border.
        lines: [
          { quantity: 250, hsCode: "4819.10", originCountry: "CA", unitValue: 2, value: 500 },
          { quantity: 100, hsCode: "", originCountry: "CA", unitValue: 2.25, value: 225 },
        ],
        total: 725,
      });
      // Its invoice's price was corrected: customs reads what the customer is billed.
      yield* sql`
        UPDATE invoice_lines SET price = 1.0525, goods_value = 263.13
        WHERE despatch_line_id = ${bol.lines[0]!.id}
      `;
      const corrected = yield* despatches.getDespatch({ despatchNo: bol.despatchNo });
      expect(corrected.customs).toMatchObject({
        lines: [
          { quantity: 250, unitValue: 1.0525, value: 263.13 },
          { quantity: 100, unitValue: 2.25, value: 225 },
        ],
        total: 488.13,
      });
      // A line's discount is in it: 10% off $2.
      yield* sql`
        UPDATE invoice_lines SET price = 2, discount_pct = 10, goods_value = 450
        WHERE despatch_line_id = ${bol.lines[0]!.id}
      `;
      const discounted = yield* despatches.getDespatch({ despatchNo: bol.despatchNo });
      expect(discounted.customs).toMatchObject({
        lines: [{ unitValue: 1.8, value: 450 }, { value: 225 }],
        total: 675,
      });
      const floor = yield* despatches
        .getDespatch({ despatchNo: bol.despatchNo })
        .pipe(asRoles(["shopfloor"]));
      expect(floor.customs).toMatchObject({
        total: null,
        lines: [
          { unitValue: null, value: null },
          { unitValue: null, value: null },
        ],
      });

      const local = yield* despatches.createDespatch({
        customerCode,
        lines: [{ salesOrderLineId: home!.id, quantity: 100 }],
      });
      expect(local).toMatchObject({ crossBorder: false, customs: null });

      const book = yield* orders.listSalesOrders({ customerCode });
      expect(book[0]).toMatchObject({ orderNo: order.orderNo, crossBorder: true });
    }),
  );

  it.effect("values goods for customs at what an invoice ahead billed, its percentages in", () =>
    Effect.gen(function* () {
      const { entry, despatches, invoices } = yield* clients;
      const { customerCode, a, b, us } = yield* setup;
      const order = yield* entry.enterSalesOrder({
        customerCode,
        deliveryAddressId: us,
        lines: [
          { specNo: a.specNo, quantity: 300, price: 2.235, dueOn: DUE },
          { specNo: b.specNo, quantity: 400, price: 2, dueOn: DUE },
        ],
      });
      const [ahead, part] = order.lines;
      yield* stock(ahead!.partId, 300);
      yield* stock(part!.partId, 400);
      const billed = yield* invoices.createManualInvoice({
        customerCode,
        salesOrderNo: order.orderNo,
        lines: [
          {
            description: "ZZ ahead",
            quantity: 300,
            salesOrderLineId: ahead!.id,
            plussagePct: 7,
            discountPct: 12.5,
          },
          { description: "ZZ part", quantity: 100, salesOrderLineId: part!.id, discountPct: 50 },
        ],
      });
      const bol = yield* despatches.createDespatch({
        customerCode,
        lines: [
          { salesOrderLineId: ahead!.id, quantity: 300 },
          { salesOrderLineId: part!.id, quantity: 400 },
        ],
      });
      // 100 at half price on the one invoice, 300 at $2 on the other.
      const rest = yield* invoices.getInvoice({ invoiceNo: bol.invoiceNo! });
      expect(rest.goodsTotal).toBe(600);
      const values = bol.customs!.lines.map((l) => l.value!);
      expect(values).toEqual([billed.lines[0]!.goodsValue, 700]);
      expect(bol.customs!.total).toBeCloseTo(billed.goodsTotal! + rest.goodsTotal!, 5);
      // The unit value printed comes to the line's value.
      for (const line of bol.customs!.lines) {
        expect(Number((line.unitValue! * line.quantity).toFixed(2))).toBe(line.value);
      }
    }),
  );
});
