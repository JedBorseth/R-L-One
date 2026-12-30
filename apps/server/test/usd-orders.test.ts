import { expect, layer } from "@effect/vitest";
import {
  DespatchRpcs,
  InvoiceRpcs,
  type IsoDate,
  OrderEntryRpcs,
  QuoteRpcs,
  SalesOrderRpcs,
  SpecRpcs,
  specChargeAt,
} from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { QuoteHandlers } from "../src/quoting/handlers.ts";
import { OrderEntryHandlers, SalesOrderHandlers } from "../src/sales/handlers.ts";
import { StockLedger } from "../src/shared/index.ts";
import { SpecHandlers } from "../src/specs/handlers.ts";
import { asRoles, fixtures, rolledBack, testLayer, zz } from "./support.ts";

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
  quotes: RpcTest.makeClient(QuoteRpcs),
  specs: RpcTest.makeClient(SpecRpcs),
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

/** A quote for 1,000 boxes at a divisor of 1.25, with a C$30 pallet and a C$330 cutting die. */
const quoteAt125 = (customerCode: string) =>
  Effect.gen(function* () {
    const { quotes } = yield* clients;
    yield* quotes.updateQuotingSettings({
      settings: { usdSell: 1.25, minBreakValue: 0, approval: { required: "off" } },
    });
    const created = yield* quotes.createQuote({ quoteType: "slotted", customerCode });
    return yield* quotes.saveQuote({
      quoteNo: created.quoteNo,
      inputs: {
        ...(created.inputs as object),
        msfOverride: 100,
        oneTimeCharges: [{ label: "Cutting die", amount: 330 }],
        columns: { mode: "qty", values: [1000] },
      },
      copy: { palletPrice: 30 },
    });
  });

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
    Layer.mergeAll(
      OrderEntryHandlers,
      SalesOrderHandlers,
      DespatchHandlers,
      InvoiceHandlers,
      QuoteHandlers,
      SpecHandlers,
    ),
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
          // The BOL says so too, beside its invoice's total.
          expect(shipped.invoiceCurrencyCode).toBe("USD");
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
            goodsBack: "not_returned",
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

  it.effect("converts a quote with its order at the quote's rate, pallets included", () =>
    rolledBack(
      Effect.gen(function* () {
        const { orders, quotes } = yield* clients;
        const { quoteNo } = yield* quoteAt125((yield* account("USD")).customerCode);
        // The divisor on Setup moves before the quote is won.
        yield* setUsdSell(1.5);
        const won = yield* quotes.convertQuote({
          quoteNo,
          boughtIn: "receive_to_stock",
          order: { breakSeq: 1 },
        });
        const order = yield* orders.getSalesOrder({ orderNo: won.salesOrderNo! });
        expect(order).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
        // C$330 and C$30 ÷ 1.25.
        expect(order.charges.map((c) => [c.description, c.value])).toEqual([["Cutting die", 264]]);
        expect(order.lines[0]!.palletPrice).toBe(24);
      }),
    ),
  );

  it.effect("prices a US$ order's pallets from the item's, or as typed for that order", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* setUsdSell(1.25);
        const { entry, orders, despatch, invoices, specs } = yield* clients;
        const { customerCode, a } = yield* account("USD");
        yield* specs.setSpecPalletPrice({ specNo: a.specNo, versionNo: 1, palletPrice: 18 });
        const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
        // C$18 ÷ 1.25, seen before the order is saved.
        const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
        const preview = yield* entry.previewOrderLine(ask);
        expect(preview).toMatchObject({
          currencyCode: "USD",
          palletPrice: 14.4,
          palletPriceCad: 18,
        });

        const order = yield* entry.enterSalesOrder({
          customerCode,
          lines: [line, { ...line, palletPrice: 12 }, { ...line, palletPrice: null }],
        });
        expect(order.lines.map((l) => l.palletPrice)).toEqual([14.4, 12, null]);
        // The item keeps its own price.
        const again = yield* entry.previewOrderLine(ask);
        expect(again.palletPriceCad).toBe(18);

        // Changed on the saved order, as typed: nothing is converted, and the invoice bills it.
        const first = order.lines[0]!;
        const changed = yield* orders.updateOrderLine({ lineId: first.id, palletPrice: 12 });
        expect(changed.palletPrice).toBe(12);
        yield* stock(first.partId, 500);
        const shipped = yield* despatch.createDespatch({
          customerCode,
          despatchDate: day("2026-12-11"),
          lines: [{ salesOrderLineId: first.id, quantity: 500, palletCount: 2 }],
        });
        const invoice = yield* invoices.getInvoice({ invoiceNo: shipped.invoiceNo! });
        expect(invoice.currencyCode).toBe("USD");
        expect(
          invoice.lines.filter((l) => l.isCharge).map((l) => [l.quantity, l.price, l.goodsValue]),
        ).toEqual([[2, 12, 24]]);

        // It is a selling price from Setup: typing one takes `prices.edit`.
        const refused = yield* entry
          .enterSalesOrder({ customerCode, lines: [{ ...line, palletPrice: 12 }] })
          .pipe(asRoles(["sales"]), Effect.flip);
        expect(refused).toMatchObject({ _tag: "Forbidden", permission: "prices.edit" });
      }),
    ),
  );

  it.effect("starts a US$ order's pallets at the standard US$ price, when one is set", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* setUsdSell(1.25);
        const { entry, quotes, specs } = yield* clients;
        const { customerCode, a, b } = yield* account("USD");
        const cad = yield* account("CAD");
        for (const { specNo } of [a, cad.a]) {
          yield* specs.setSpecPalletPrice({ specNo, versionNo: 1, palletPrice: 18 });
        }
        const line = { specNo: a.specNo, quantity: 500, dueOn: DUE };
        const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
        // Blank, as it starts: the item's own price, converted.
        expect(yield* entry.previewOrderLine(ask)).toMatchObject({
          palletPrice: 14.4,
          palletPriceFrom: "item",
        });

        yield* quotes.updateQuotingSettings({ settings: { usdPalletPrice: 13 } });
        expect(yield* entry.previewOrderLine(ask)).toMatchObject({
          palletPrice: 13,
          palletPriceCad: 18,
          palletPriceFrom: "usd_standard",
        });
        // One typed on the order wins, and an item with no pallet charge still has none.
        const order = yield* entry.enterSalesOrder({
          customerCode,
          lines: [line, { ...line, palletPrice: 11 }, { ...line, specNo: b.specNo }],
        });
        expect(order.lines.map((l) => l.palletPrice)).toEqual([13, 11, null]);
        const inCad = yield* entry.enterSalesOrder({
          customerCode: cad.customerCode,
          lines: [{ ...line, specNo: cad.a.specNo }],
        });
        expect(inCad.lines[0]!.palletPrice).toBe(18);
      }),
    ),
  );

  it.effect("offers a quote's one-time charges in the order's currency, at its rate", () =>
    rolledBack(
      Effect.gen(function* () {
        const { entry, quotes, specs } = yield* clients;
        const usd = yield* account("USD");
        const { quoteNo } = yield* quoteAt125(usd.customerCode);
        const saved = yield* entry.enterSalesOrder({
          customerCode: usd.customerCode,
          lines: [{ specNo: usd.a.specNo, quantity: 500, dueOn: DUE }],
        });
        const { specNo } = yield* quotes.convertQuote({ quoteNo, boughtIn: "receive_to_stock" });
        yield* specs.setSpecCharges({
          specNo,
          charges: [
            {
              description: "Cutting die",
              price: 330,
              amounts: [{ quantity: 1000, amount: 300 }],
            },
          ],
        });
        yield* specs.setSpecStatus({ specNo, status: "approved" });
        const offered = (orderNo?: number) =>
          entry
            .listOrderItems({
              customerCode: usd.customerCode,
              specNo,
              ...(orderNo === undefined ? {} : { orderNo }),
            })
            .pipe(
              Effect.map(([item]) =>
                item!.quoteCharges.map((c) =>
                  [500, 1000].map((q) => specChargeAt({ price: c.value, amounts: c.amounts }, q)),
                ),
              ),
            );
        // C$330 and C$300 ÷ 1.25.
        expect(yield* offered()).toEqual([[264, 240]]);

        // A new order takes today's divisor; the order already entered keeps its own.
        yield* setUsdSell(1.5);
        expect(yield* offered()).toEqual([[220, 200]]);
        expect(yield* offered(saved.orderNo)).toEqual([[264, 240]]);

        // The account moves to Canadian dollars: they are as the item keeps them.
        const sql = yield* SqlClient.SqlClient;
        yield* sql`UPDATE customers SET currency_code = 'CAD' WHERE code = ${usd.customerCode}`;
        expect(yield* offered()).toEqual([[330, 300]]);
      }),
    ),
  );

  it.effect("holds a US$ line to the minimum order value in US dollars", () =>
    rolledBack(
      Effect.gen(function* () {
        yield* setUsdSell(1.25);
        const { entry, orders, specs } = yield* clients;
        /** 500 of an item at C$2.00 (C$1,000), whose 500 break has this C$ minimum. */
        const item = (currency: "CAD" | "USD", minOrderValue: number) =>
          Effect.gen(function* () {
            const { a } = yield* account(currency);
            yield* specs.setSpecMinOrderValues({
              specNo: a.specNo,
              minimums: [{ quantity: 500, minOrderValue }],
            });
            return { specNo: a.specNo, quantity: 500 };
          });
        const preview = (line: { readonly specNo: string; readonly quantity: number }) =>
          entry
            .previewOrderLine({ ...line, versionNo: 1 })
            .pipe(Effect.map((p) => [p.lineValue, p.minimum?.minOrderValue, p.belowMinimum]));
        expect(yield* preview(yield* item("CAD", 900))).toEqual([1000, 900, false]);
        expect(yield* preview(yield* item("CAD", 1100))).toEqual([1000, 1100, true]);

        // US$800 is the same C$1,000: above C$900 (US$720), below C$1,100 (US$880).
        const above = yield* item("USD", 900);
        expect(yield* preview(above)).toEqual([800, 720, false]);
        const { line } = yield* orders.createOrderFromSpec({ ...above, dueOn: DUE });
        expect(line).toMatchObject({ price: 1.6, belowMinOrderValue: null });

        const below = yield* item("USD", 1100);
        expect(yield* preview(below)).toEqual([800, 880, true]);
        const enter = { ...below, dueOn: DUE };
        expect(yield* orders.createOrderFromSpec(enter).pipe(Effect.flip)).toMatchObject({
          _tag: "BelowMinimumOrderValue",
          minOrderValue: 880,
          lineValue: 800,
        });
        const accepted = yield* orders.createOrderFromSpec({ ...enter, acceptBelowMinimum: true });
        expect(accepted.line.belowMinOrderValue).toBe(880);

        // Amending the line down checks it the same way: 440 at US$1.60 is US$704, under US$720.
        const amend = (quantity: number) => orders.amendOrderLine({ lineId: line.id, quantity });
        expect((yield* amend(450)).lines[0]).toMatchObject({ quantity: 450, lineValue: 720 });
        const refused = yield* amend(440).pipe(Effect.flip);
        expect(refused).toMatchObject({ _tag: "BelowMinimumOrderValue", minOrderValue: 720 });
      }),
    ),
  );
});
