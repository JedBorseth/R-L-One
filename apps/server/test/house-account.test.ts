import { expect, layer } from "@effect/vitest";
import {
  type CustomerCode,
  CustomerRpcs,
  InvoiceRpcs,
  type IsoDate,
  OrderEntryRpcs,
  SalesOrderRpcs,
  StockRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { CustomerHandlers } from "../src/customers/handlers.ts";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { StockHandlers } from "../src/stock/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * The house account (OrderlineBOX's STOCK customer): it owns RL's own generic items, which any
 * customer orders, each at their own prices, and whose stock is Finish stock. Only one account
 * is the house account, so every test runs in a transaction that is rolled back: test files
 * running alongside never see it.
 */

const DUE = "2034-07-15" as IsoDate;
const code = (prefix: string) => zz(prefix) as CustomerCode;

const clients = Effect.all({
  customers: RpcTest.makeClient(CustomerRpcs),
  orders: RpcTest.makeClient(SalesOrderRpcs),
  entry: RpcTest.makeClient(OrderEntryRpcs),
  stock: RpcTest.makeClient(StockRpcs),
  invoices: RpcTest.makeClient(InvoiceRpcs),
});

/**
 * A fresh house account with a stock item (breaks 500 at 2.00 and 1000 at 1.50 each), and
 * two customers. Any house account already in the database stops being one, inside the
 * rolled-back transaction.
 */
const setup = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { customers } = yield* clients;
  yield* sql`UPDATE customers SET house_account = false WHERE house_account`.pipe(Effect.orDie);
  const house = yield* fixtures.customer(code("H"), { name: "ZZ House" });
  yield* customers.updateCustomer({ code: house as CustomerCode, houseAccount: true });
  const item = yield* fixtures.spec(house);
  const a = yield* fixtures.customer(code("A"), { name: "ZZ Buyer A" });
  const b = yield* fixtures.customer(code("B"), { name: "ZZ Buyer B" });
  return { house, item, a, b };
});

/** The customer's price list bands for a part: [from quantity, price each]. */
const priceList = (customerCode: string, partId: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{ fromQty: number; price: number }>`
      SELECT b.from_qty AS "fromQty", b.price_each::float8 AS price
      FROM customer_prices cp JOIN customer_price_bands b ON b.customer_price_id = cp.id
      WHERE cp.customer_code = ${customerCode} AND cp.part_id = ${partId}
      ORDER BY b.from_qty
    `.pipe(Effect.orDie);
    return rows.map((r) => [r.fromQty, r.price]);
  });

layer(
  testLayer(
    Layer.mergeAll(
      CustomerHandlers,
      SalesOrderHandlers,
      OrderEntryHandlers,
      StockHandlers,
      DespatchHandlers,
      InvoiceHandlers,
    ),
  ),
)("house account", (it) => {
  it.effect("is one account at most, and only setup may change it", () =>
    rolledBack(
      Effect.gen(function* () {
        const { customers } = yield* clients;
        const { house, a } = yield* setup;
        expect((yield* customers.getCustomer({ code: house as CustomerCode })).houseAccount).toBe(
          true,
        );
        const listed = yield* customers.listCustomers({ houseAccount: true });
        expect(listed.map((c) => c.code)).toEqual([house]);

        const second = yield* customers
          .updateCustomer({ code: a as CustomerCode, houseAccount: true })
          .pipe(Effect.flip);
        expect(second).toMatchObject({ _tag: "ValidationFailed" });
        expect(second.message).toContain(house);

        // Sales may edit the account, but not which one is the house account.
        const bySales = yield* customers
          .updateCustomer({ code: house as CustomerCode, houseAccount: false })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(bySales).toMatchObject({ _tag: "Forbidden", permission: "setup.edit" });

        const cleared = yield* customers.updateCustomer({
          code: house as CustomerCode,
          houseAccount: false,
        });
        expect(cleared.houseAccount).toBe(false);
        const moved = yield* customers.updateCustomer({
          code: a as CustomerCode,
          houseAccount: true,
        });
        expect(moved.houseAccount).toBe(true);
      }),
    ),
  );

  it.effect("puts a stock item's stock under Finish stock, a customer's under their product", () =>
    rolledBack(
      Effect.gen(function* () {
        const { stock } = yield* clients;
        const { house, item, a } = yield* setup;
        const own = yield* fixtures.spec(a);
        const housePart = yield* fixtures.finishedPart(item.specVersionId, house);
        const ownPart = yield* fixtures.finishedPart(own.specVersionId, a);
        expect((yield* stock.getPart({ id: housePart })).category).toBe("finishedStock");
        expect((yield* stock.getPart({ id: ownPart })).category).toBe("finished");

        // A customer's parts can bring the stock items along (the manual invoice's list).
        const theirs = yield* stock.listParts({ customerCode: a, kind: "finished" });
        expect(theirs.map((p) => p.id)).toEqual([ownPart]);
        const withStock = yield* stock.listParts({
          customerCode: a,
          kind: "finished",
          withStockItems: true,
        });
        expect(withStock.map((p) => p.id)).toEqual(expect.arrayContaining([ownPart, housePart]));
      }),
    ),
  );

  it.effect("lets any customer order a stock item, each with a price list of their own", () =>
    rolledBack(
      Effect.gen(function* () {
        const { orders, entry, stock } = yield* clients;
        const { house, item, a, b } = yield* setup;

        // Order entry offers the stock item to every customer, marked as one.
        const offered = yield* entry.listOrderItems({ customerCode: b, specNo: item.specNo });
        expect(offered).toHaveLength(1);
        expect(offered[0]).toMatchObject({ stockItem: true, deliveryAddressId: null });

        // A stock item on a new order names who orders it.
        const unnamed = yield* orders
          .createOrderFromSpec({ specNo: item.specNo, quantity: 500, dueOn: DUE })
          .pipe(Effect.flip);
        expect(unnamed._tag).toBe("ValidationFailed");
        // The house account never orders.
        const asHouse = yield* orders
          .createOrderFromSpec({
            specNo: item.specNo,
            customerCode: house,
            quantity: 500,
            dueOn: DUE,
          })
          .pipe(Effect.flip);
        expect(asHouse._tag).toBe("InvalidState");

        // Customer A orders it at the break; the part stays the house account's.
        const first = yield* orders.createOrderFromSpec({
          specNo: item.specNo,
          customerCode: a,
          quantity: 500,
          dueOn: DUE,
        });
        expect(first.order.customerCode).toBe(a);
        expect([first.line.price, first.line.priceSource]).toEqual([2, "break"]);
        const part = yield* stock.getPart({ id: first.line.partId });
        expect([part.customerCode, part.category]).toEqual([house, "finishedStock"]);
        expect(yield* priceList(a, part.id)).toEqual([[0, 2]]);
        expect(yield* priceList(house, part.id)).toEqual([]);

        // Customer B's preview is a first order at the break; A's is a repeat, with A's last order.
        const previewB = yield* entry.previewOrderLine({
          specNo: item.specNo,
          versionNo: 1,
          customerCode: b,
          quantity: 700,
        });
        expect(previewB).toMatchObject({
          firstOrder: true,
          lastOrder: null,
          proposed: { source: "break", price: 2, fromQuantity: 500 },
        });
        const previewA = yield* entry.previewOrderLine({
          specNo: item.specNo,
          versionNo: 1,
          customerCode: a,
          quantity: 700,
        });
        expect(previewA.firstOrder).toBe(false);
        expect(previewA.proposed).toMatchObject({ source: "break", price: 2 });
        expect(previewA.lastOrder).toMatchObject({ orderNo: first.order.orderNo, quantity: 500 });

        // Customer B orders it through order entry at a price of their own.
        const second = yield* entry.enterSalesOrder({
          customerCode: b,
          lines: [
            {
              specNo: item.specNo,
              quantity: 1000,
              price: 1.4,
              priceReason: "ZZ agreed",
              dueOn: DUE,
            },
          ],
        });
        expect(second.customerCode).toBe(b);
        expect(second.lines.map((l) => [l.partId, l.price])).toEqual([[part.id, 1.4]]);
        expect(yield* priceList(b, part.id)).toEqual([[0, 1.4]]);
        expect(yield* priceList(a, part.id)).toEqual([[0, 2]]);
        expect(
          (yield* entry.listOrderItems({ customerCode: b, specNo: item.specNo }))[0]?.lastOrderedOn,
        ).not.toBeNull();

        // A customer's own item is still theirs alone.
        const own = yield* fixtures.spec(a);
        const foreign = yield* orders
          .createOrderFromSpec({ specNo: own.specNo, customerCode: b, quantity: 500, dueOn: DUE })
          .pipe(Effect.flip);
        expect(foreign._tag).toBe("ValidationFailed");
        expect((yield* entry.listOrderItems({ customerCode: b, specNo: own.specNo })).length).toBe(
          0,
        );
      }),
    ),
  );

  it.effect("repeats a stock item on another customer's order", () =>
    rolledBack(
      Effect.gen(function* () {
        const { orders } = yield* clients;
        const { item, a, b } = yield* setup;
        const first = yield* orders.createOrderFromSpec({
          specNo: item.specNo,
          customerCode: a,
          quantity: 500,
          dueOn: DUE,
        });
        const own = yield* fixtures.spec(b);
        const bOrder = yield* orders.createOrderFromSpec({
          specNo: own.specNo,
          quantity: 500,
          dueOn: DUE,
        });
        const repeat = yield* orders.addOrderLine({
          orderNo: bOrder.order.orderNo,
          partId: first.line.partId,
          quantity: 1000,
          dueOn: DUE,
        });
        expect(repeat.order.customerCode).toBe(b);
        // B has no price list for it yet: the spec's 1,000 break prices it.
        expect([repeat.line.partId, repeat.line.price]).toEqual([first.line.partId, 1.5]);

        // Another customer's own part is still refused.
        const theirs = yield* orders
          .addOrderLine({
            orderNo: first.order.orderNo,
            partId: bOrder.line.partId,
            quantity: 500,
            dueOn: DUE,
          })
          .pipe(Effect.flip);
        expect(theirs._tag).toBe("ValidationFailed");
      }),
    ),
  );

  it.effect("invoices a stock item from stock to any customer", () =>
    rolledBack(
      Effect.gen(function* () {
        const { invoices } = yield* clients;
        const { house, item, a } = yield* setup;
        const partId = yield* fixtures.finishedPart(item.specVersionId, house);
        yield* (yield* StockLedger)
          .receive({
            type: "production_receipt",
            partId,
            quantity: 800,
            unitCost: 1,
            reference: "ZZ stock items",
          })
          .pipe(Effect.orDie);
        const defaults = yield* invoices.manualInvoiceLineDefaults({
          customerCode: a,
          partId,
          quantity: 500,
        });
        expect(defaults).toMatchObject({ price: 2, priceSource: "break" });
        const invoice = yield* invoices.createManualInvoice({
          customerCode: a,
          invoiceOnly: false,
          lines: [{ description: "", partId, quantity: 500 }],
        });
        expect(invoice.customerCode).toBe(a);
        expect(invoice.lines[0]).toMatchObject({ partId, goodsValue: 1000 });
        const sql = yield* SqlClient.SqlClient;
        const [left] = yield* sql<{ qty: number }>`
          SELECT coalesce(sum(quantity), 0)::float8 AS qty FROM pallets WHERE part_id = ${partId}
        `.pipe(Effect.orDie);
        expect(left?.qty).toBe(300);
      }),
    ),
  );
});
