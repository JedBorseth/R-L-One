import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  OrderEntryRpcs,
  SalesOrderRpcs,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { fixtures, rolledBack, testLayer, zz } from "./support.ts";

/**
 * Customers on US dollars are ordered and invoiced in US dollars (docs/sales.md, "Orders in
 * US dollars"; gap 6.3). The rate is the US$ selling divisor in quoting settings (`usdSell`),
 * fixed on the order when it is entered: lines added later, the despatch's invoice and its
 * credit note all keep it. Made-up ZZ data only.
 *
 * Each test sets `usdSell` in a transaction that is rolled back, so test files that read the
 * shared quoting settings in parallel never see it.
 */

const day = (s: string) => s as IsoDate;
const DUE = day("2034-07-15");

const clients = Effect.all({
  entry: RpcTest.makeClient(OrderEntryRpcs),
  orders: RpcTest.makeClient(SalesOrderRpcs),
  despatch: RpcTest.makeClient(DespatchRpcs),
  invoices: RpcTest.makeClient(InvoiceRpcs),
});

/** Sets the US$ selling divisor (Canadian dollars per US dollar). */
const setUsdSell = (rate: number) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`
      INSERT INTO quoting_settings (id, value) VALUES (1, jsonb_build_object('usdSell', ${rate}::float8))
      ON CONFLICT (id) DO UPDATE
      SET value = quoting_settings.value || jsonb_build_object('usdSell', ${rate}::float8)
    `;
  }).pipe(Effect.orDie);

/**
 * A customer with a 13% tax code, in `currency`, and two approved specs with breaks 500 at
 * C$2.00 and 1000 at C$1.50 each.
 */
const account = (currency: "CAD" | "USD") =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const taxCode = yield* fixtures.referenceCode("tax_code", zz("TX"), { ratePct: 13 });
    const customerCode = yield* fixtures.customer(zz("C"), { name: "ZZ Dollars", taxCode });
    yield* sql`UPDATE customers SET currency_code = ${currency} WHERE code = ${customerCode}`;
    const machine = yield* fixtures.machine();
    const a = yield* fixtures.spec(customerCode, { machines: [machine] });
    const b = yield* fixtures.spec(customerCode, { machines: [machine] });
    return { customerCode, a, b };
  }).pipe(Effect.orDie);

/** Free stock of a part, so a despatch can take it. */
const stock = (partId: number, quantity: number) =>
  Effect.gen(function* () {
    return yield* (yield* StockLedger).receive({
      type: "production_receipt",
      partId,
      quantity,
      unitCost: 0.4,
      reference: "ZZ test stock",
      worksOrderNo: null,
    });
  });

layer(
  testLayer(
    Layer.mergeAll(OrderEntryHandlers, SalesOrderHandlers, DespatchHandlers, InvoiceHandlers),
  ),
)("orders in US dollars", (it) => {
  it.effect(
    "prices a US$ account's order at the divisor of the day and keeps it to the credit note",
    () =>
      rolledBack(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          yield* setUsdSell(1.25);
          const { entry, orders, despatch, invoices } = yield* clients;
          const { customerCode, a, b } = yield* account("USD");

          const order = yield* entry.enterSalesOrder({
            customerCode,
            customerPo: "ZZPO-USD",
            lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
            charges: [{ description: "ZZ cutting die", value: 100 }],
          });
          // The C$2.00 break ÷ 1.25 = US$1.60; the charge is typed in the order's currency.
          expect(order).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
          expect(order.lines.map((l) => [l.price, l.priceSource, l.currencyCode])).toEqual([
            [1.6, "break", "USD"],
          ]);

          // The divisor changes: the order keeps its rate, and a line added later takes it too.
          yield* setUsdSell(1.4);
          // The list carries the rate, so its figures can be added up in C$.
          const [listed] = yield* orders.listSalesOrders({ customerCode });
          expect(listed).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
          expect(yield* orders.getSalesOrder({ orderNo: order.orderNo })).toMatchObject({
            currencyCode: "USD",
            exchangeRate: 1.25,
          });
          const added = yield* entry.addSalesOrderLines({
            orderNo: order.orderNo,
            lines: [{ specNo: b.specNo, quantity: 1000, dueOn: DUE }],
          });
          expect(added).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
          // C$1.50 ÷ 1.25 = US$1.20.
          expect(added.lines.map((l) => l.price)).toEqual([1.6, 1.2]);

          // The first order started the customer's price list, in US dollars: a repeat order
          // takes it as it is, though its own rate is today's.
          const repeat = yield* entry.enterSalesOrder({
            customerCode,
            customerPo: "ZZPO-USD2",
            lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
          });
          expect(repeat).toMatchObject({ currencyCode: "USD", exchangeRate: 1.4 });
          expect(repeat.lines.map((l) => [l.price, l.priceSource])).toEqual([[1.6, "band"]]);
          const [list] = yield* sql<{ currency: string }>`
          SELECT currency_code AS currency FROM customer_prices
          WHERE customer_code = ${customerCode} AND part_id = ${order.lines[0]!.partId}
        `;
          expect(list?.currency).toBe("USD");

          // Despatched and invoiced at the order's prices, in its currency and at its rate.
          const [first, second] = added.lines;
          yield* stock(first!.partId, 500);
          yield* stock(second!.partId, 1000);
          const shipped = yield* despatch.createDespatch({
            customerCode,
            despatchDate: day("2026-12-11"),
            lines: [
              { salesOrderLineId: first!.id, quantity: 500 },
              { salesOrderLineId: second!.id, quantity: 1000 },
            ],
          });
          const invoice = yield* invoices.getInvoice({ invoiceNo: shipped.invoiceNo! });
          expect(invoice).toMatchObject({
            salesOrderNo: order.orderNo,
            currencyCode: "USD",
            exchangeRate: 1.25,
          });
          expect(
            invoice.lines.filter((l) => !l.isCharge).map((l) => [l.price, l.goodsValue]),
          ).toEqual([
            [1.6, 800],
            [1.2, 1200],
          ]);
          expect(
            invoice.lines
              .filter((l) => l.description === "ZZ cutting die")
              .map((l) => l.goodsValue),
          ).toEqual([100]);

          // A credit note for it is in US dollars at the same rate.
          yield* invoices.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
          const credit = yield* invoices.createCreditNote({
            invoiceNo: invoice.invoiceNo,
            narrative: "ZZ damaged",
            lines: [{ invoiceLineId: invoice.lines[0]!.id, quantity: 100 }],
          });
          expect(credit).toMatchObject({
            type: "credit_note",
            currencyCode: "USD",
            exchangeRate: 1.25,
            goodsTotal: 160,
          });

          // A manual invoice naming the order prices at its rate; one with no order is in the
          // account's currency at today's.
          const defaults = yield* invoices.manualInvoiceLineDefaults({
            customerCode,
            partId: second!.partId,
            quantity: 1000,
            salesOrderNo: order.orderNo,
          });
          expect(defaults).toMatchObject({ currencyCode: "USD" });
          const manual = yield* invoices.createManualInvoice({
            customerCode,
            lines: [{ description: "ZZ plates", quantity: 1, price: 50 }],
          });
          expect(manual).toMatchObject({ currencyCode: "USD", exchangeRate: 1.4, goodsTotal: 50 });
        }),
      ),
  );

  it.effect("refuses to despatch lines of a US$ order and a C$ order together", () =>
    rolledBack(
      Effect.gen(function* () {
        const sql = yield* SqlClient.SqlClient;
        yield* setUsdSell(1.25);
        const { entry, despatch } = yield* clients;
        const { customerCode, a, b } = yield* account("USD");
        const usd = yield* entry.enterSalesOrder({
          customerCode,
          lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
        });
        // The account moves to Canadian dollars: the US$ order stays in US dollars.
        yield* sql`UPDATE customers SET currency_code = 'CAD' WHERE code = ${customerCode}`;
        const cad = yield* entry.enterSalesOrder({
          customerCode,
          lines: [{ specNo: b.specNo, quantity: 500, dueOn: DUE }],
        });
        expect(cad).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
        expect(cad.lines[0]!.price).toBe(2);
        yield* stock(usd.lines[0]!.partId, 500);
        yield* stock(cad.lines[0]!.partId, 500);
        const refused = yield* despatch
          .createDespatch({
            customerCode,
            despatchDate: day("2026-12-11"),
            lines: [
              { salesOrderLineId: usd.lines[0]!.id, quantity: 500 },
              { salesOrderLineId: cad.lines[0]!.id, quantity: 500 },
            ],
          })
          .pipe(Effect.flip);
        expect(refused).toMatchObject({
          _tag: "ValidationFailed",
          message: expect.stringContaining("different currencies"),
        });
      }),
    ),
  );

  it.effect("leaves a C$ account's order and invoice as they were", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* setUsdSell(1.25);
        const { entry, despatch, invoices } = yield* clients;
        const { customerCode, a } = yield* account("CAD");
        const order = yield* entry.enterSalesOrder({
          customerCode,
          lines: [{ specNo: a.specNo, quantity: 500, dueOn: DUE }],
        });
        expect(order).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
        expect(order.lines.map((l) => [l.price, l.currencyCode])).toEqual([[2, "CAD"]]);
        yield* stock(order.lines[0]!.partId, 500);
        const shipped = yield* despatch.createDespatch({
          customerCode,
          despatchDate: day("2026-12-11"),
          lines: [{ salesOrderLineId: order.lines[0]!.id, quantity: 500 }],
        });
        const invoice = yield* invoices.getInvoice({ invoiceNo: shipped.invoiceNo! });
        expect(invoice).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
        expect(
          invoice.lines.filter((l) => !l.isCharge).map((l) => [l.price, l.goodsValue]),
        ).toEqual([[2, 1000]]);
      }),
    ),
  );
});
