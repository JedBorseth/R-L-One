import { expect } from "@effect/vitest";
import { specChargeAt } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import { draftInvoice, setUsdSell } from "./office-records.ts";
import { creditLines, intoStock, newSpec, orderItem, shipLines } from "./records.ts";
import { asRoles, day, refusedAs, rpc, sql, suite, update } from "./support.ts";

/**
 * Customers on US dollars are ordered and invoiced in US dollars (docs/sales.md, "Orders in
 * US dollars"; gap 6.3). The rate is the US$ selling divisor in quoting settings (`usdSell`),
 * fixed on the order when it is entered: lines added later, the despatch's invoice and its
 * credit note all keep it. Made-up ZZ data only.
 *
 * Each test sets `usdSell` in a transaction that is rolled back, so test files that read the
 * shared quoting settings in parallel never see it.
 */

/**
 * A customer with a 13% tax code, in `currency`, and two approved specs with breaks 500 at
 * C$2.00 and 1000 at C$1.50 each.
 */
const account = (currencyCode: "CAD" | "USD") =>
  Effect.gen(function* () {
    const customer = { name: "ZZ Dollars", currencyCode };
    const a = yield* newSpec({ taxPct: 13, customer, machines: 1 });
    const { customerCode } = a;
    const b = yield* newSpec({ customerCode, machines: 1 });
    return { customerCode, a, b };
  });

/** A line as it is entered: 500 of an item. */
const lineFor = ({ specNo }: { readonly specNo: string }, quantity = 500) => ({
  specNo,
  quantity,
  dueOn: day("2034-07-15"),
});

/** What an invoice charges for its goods, or for what else it has: how many, at what price. */
const billed = (invoiceNo: number, isCharge = false) =>
  rpc
    .getInvoice({ invoiceNo })
    .pipe(
      Effect.map((invoice) =>
        invoice.lines
          .filter((l) => l.isCharge === isCharge)
          .map((l) => [l.quantity, l.price, l.goodsValue]),
      ),
    );

/** A quote for 1,000 boxes at a divisor of 1.25, with a C$30 pallet and a C$330 cutting die. */
const quoteAt125 = (customerCode: string) =>
  Effect.gen(function* () {
    yield* rpc.updateQuotingSettings({
      settings: { usdSell: 1.25, minBreakValue: 0, approval: { required: "off" } },
    });
    const created = yield* rpc.createQuote({ quoteType: "slotted", customerCode });
    return yield* rpc.saveQuote({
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

suite("orders in US dollars", (it) => {
  it.rolledBack(
    "prices a US$ account's order at the divisor of the day and keeps it to the credit note",
    function* () {
      yield* setUsdSell(1.25);
      const { customerCode, a, b } = yield* account("USD");

      const order = yield* rpc.enterSalesOrder({
        customerCode,
        customerPo: "ZZPO-USD",
        lines: [lineFor(a)],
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
      const [listed] = yield* rpc.listSalesOrders({ customerCode });
      expect(listed).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
      const added = yield* rpc.addSalesOrderLines({
        orderNo: order.orderNo,
        lines: [lineFor(b, 1000)],
      });
      expect(added).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
      // C$1.50 ÷ 1.25 = US$1.20.
      expect(added.lines.map((l) => l.price)).toEqual([1.6, 1.2]);

      // A repeat order is priced from the break at its own rate, today's, and offers what the
      // first one paid.
      const repeat = yield* rpc.enterSalesOrder({
        customerCode,
        customerPo: "ZZPO-USD2",
        lines: [lineFor(a)],
      });
      expect(repeat).toMatchObject({ currencyCode: "USD", exchangeRate: 1.4 });
      expect(repeat.lines.map((l) => [l.price, l.priceSource])).toEqual([[1.429, "break"]]);
      const [list] = yield* sql<{ currency: string }>`
        SELECT currency_code AS currency FROM customer_prices
        WHERE customer_code = ${customerCode} AND part_id = ${order.lines[0]!.partId}
      `;
      expect(list?.currency).toBe("USD");

      // Despatched and invoiced at the order's prices, in its currency and at its rate.
      const [first, second] = added.lines;
      yield* intoStock(first!.partId, 500);
      yield* intoStock(second!.partId, 1000);
      const bol = yield* shipLines(customerCode, [
        [first!.id, 500],
        [second!.id, 1000],
      ]);
      // The BOL says so too, beside its invoice's total.
      expect(bol.invoiceCurrencyCode).toBe("USD");
      const invoiceNo = bol.invoiceNo!;
      const invoice = yield* rpc.getInvoice({ invoiceNo });
      expect(invoice).toMatchObject({
        salesOrderNo: order.orderNo,
        currencyCode: "USD",
        exchangeRate: 1.25,
      });
      expect(yield* billed(invoiceNo)).toEqual([
        [500, 1.6, 800],
        [1000, 1.2, 1200],
      ]);
      expect(
        invoice.lines.filter((l) => l.description === "ZZ cutting die").map((l) => l.goodsValue),
      ).toEqual([100]);

      // A credit note for it is in US dollars at the same rate.
      yield* rpc.issueInvoices({ invoiceNos: [invoiceNo] });
      const credit = yield* creditLines(invoiceNo, [[invoice.lines[0]!.id, 100]]);
      expect(credit).toMatchObject({
        type: "credit_note",
        currencyCode: "USD",
        exchangeRate: 1.25,
        goodsTotal: 160,
      });

      // A manual invoice naming the order prices at its rate; one with no order is in the
      // account's currency at today's.
      const defaults = yield* rpc.manualInvoiceLineDefaults({
        customerCode,
        partId: second!.partId,
        quantity: 1000,
        salesOrderNo: order.orderNo,
      });
      expect(defaults).toMatchObject({ currencyCode: "USD" });
      const manual = yield* draftInvoice(customerCode, [
        { description: "ZZ plates", quantity: 1, price: 50 },
      ]);
      expect(manual).toMatchObject({ currencyCode: "USD", exchangeRate: 1.4, goodsTotal: 50 });
    },
  );

  it.rolledBack("refuses to despatch lines of a US$ order and a C$ order together", function* () {
    yield* setUsdSell(1.25);
    const { customerCode, a, b } = yield* account("USD");
    const usd = yield* rpc.enterSalesOrder({ customerCode, lines: [lineFor(a)] });
    // The account moves to Canadian dollars: the US$ order stays in US dollars.
    yield* update("customers", { code: customerCode }, { currencyCode: "CAD" });
    const cad = yield* rpc.enterSalesOrder({ customerCode, lines: [lineFor(b)] });
    expect(cad).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
    expect(cad.lines[0]!.price).toBe(2);
    yield* intoStock(usd.lines[0]!.partId, 500);
    yield* intoStock(cad.lines[0]!.partId, 500);
    yield* shipLines(customerCode, [
      [usd.lines[0]!.id, 500],
      [cad.lines[0]!.id, 500],
    ]).pipe(refusedAs("ValidationFailed", "different currencies"));
  });

  it.rolledBack("leaves a C$ account's order and invoice as they were", function* () {
    yield* setUsdSell(1.25);
    const { customerCode, a } = yield* account("CAD");
    const order = yield* rpc.enterSalesOrder({ customerCode, lines: [lineFor(a)] });
    expect(order).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
    expect(order.lines.map((l) => [l.price, l.currencyCode])).toEqual([[2, "CAD"]]);
    yield* intoStock(order.lines[0]!.partId, 500);
    const bol = yield* shipLines(customerCode, [[order.lines[0]!.id, 500]]);
    const invoice = yield* rpc.getInvoice({ invoiceNo: bol.invoiceNo! });
    expect(invoice).toMatchObject({ currencyCode: "CAD", exchangeRate: null });
    expect(yield* billed(bol.invoiceNo!)).toEqual([[500, 2, 1000]]);
  });

  it.rolledBack(
    "converts a quote with its order at the quote's rate, pallets included",
    function* () {
      const { quoteNo } = yield* quoteAt125((yield* account("USD")).customerCode);
      // The divisor on Setup moves before the quote is won.
      yield* setUsdSell(1.5);
      const won = yield* rpc.convertQuote({
        quoteNo,
        boughtIn: "receive_to_stock",
        order: { breakSeq: 1 },
      });
      const order = yield* rpc.getSalesOrder({ orderNo: won.salesOrderNo! });
      expect(order).toMatchObject({ currencyCode: "USD", exchangeRate: 1.25 });
      // C$330 and C$30 ÷ 1.25.
      expect(order.charges.map((c) => [c.description, c.value])).toEqual([["Cutting die", 264]]);
      expect(order.lines[0]!.palletPrice).toBe(24);
    },
  );

  it.rolledBack(
    "prices a US$ order's pallets from the item's, or as typed for that order",
    function* () {
      yield* setUsdSell(1.25);
      const { customerCode, a } = yield* account("USD");
      yield* rpc.setSpecPalletPrice({ specNo: a.specNo, versionNo: 1, palletPrice: 18 });
      const line = lineFor(a);
      // C$18 ÷ 1.25, seen before the order is saved.
      const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
      const preview = yield* rpc.previewOrderLine(ask);
      expect(preview).toMatchObject({ currencyCode: "USD", palletPrice: 14.4, palletPriceCad: 18 });

      const order = yield* rpc.enterSalesOrder({
        customerCode,
        lines: [line, { ...line, palletPrice: 12 }, { ...line, palletPrice: null }],
      });
      expect(order.lines.map((l) => l.palletPrice)).toEqual([14.4, 12, null]);
      // The item keeps its own price.
      expect((yield* rpc.previewOrderLine(ask)).palletPriceCad).toBe(18);

      // Changed on the saved order, as typed: nothing is converted, and the invoice bills it.
      const first = order.lines[0]!;
      const changed = yield* rpc.updateOrderLine({ lineId: first.id, palletPrice: 12 });
      expect(changed.palletPrice).toBe(12);
      yield* intoStock(first.partId, 500);
      const bol = yield* shipLines(customerCode, [[first.id, 500, { palletCount: 2 }]]);
      const invoice = yield* rpc.getInvoice({ invoiceNo: bol.invoiceNo! });
      expect(invoice.currencyCode).toBe("USD");
      expect(yield* billed(bol.invoiceNo!, true)).toEqual([[2, 12, 24]]);

      // It is a selling price from Setup: typing one takes `prices.edit`.
      yield* rpc
        .enterSalesOrder({ customerCode, lines: [{ ...line, palletPrice: 12 }] })
        .pipe(asRoles(["sales"]), refusedAs("Forbidden", { permission: "prices.edit" }));
    },
  );

  it.rolledBack(
    "starts a US$ order's pallets at the standard US$ price, when one is set",
    function* () {
      yield* setUsdSell(1.25);
      const { customerCode, a, b } = yield* account("USD");
      const cad = yield* account("CAD");
      for (const { specNo } of [a, cad.a]) {
        yield* rpc.setSpecPalletPrice({ specNo, versionNo: 1, palletPrice: 18 });
      }
      const line = lineFor(a);
      const ask = { specNo: a.specNo, versionNo: 1, quantity: 500 };
      // Blank, as it starts: the item's own price, converted.
      expect(yield* rpc.previewOrderLine(ask)).toMatchObject({
        palletPrice: 14.4,
        palletPriceFrom: "item",
      });

      yield* rpc.updateQuotingSettings({ settings: { usdPalletPrice: 13 } });
      expect(yield* rpc.previewOrderLine(ask)).toMatchObject({
        palletPrice: 13,
        palletPriceCad: 18,
        palletPriceFrom: "usd_standard",
      });
      // One typed on the order wins, and an item with no pallet charge still has none.
      const order = yield* rpc.enterSalesOrder({
        customerCode,
        lines: [line, { ...line, palletPrice: 11 }, lineFor(b)],
      });
      expect(order.lines.map((l) => l.palletPrice)).toEqual([13, 11, null]);
      const inCad = yield* rpc.enterSalesOrder({
        customerCode: cad.customerCode,
        lines: [lineFor(cad.a)],
      });
      expect(inCad.lines[0]!.palletPrice).toBe(18);
    },
  );

  it.rolledBack(
    "offers a quote's one-time charges in the order's currency, at its rate",
    function* () {
      const { customerCode, a } = yield* account("USD");
      const { quoteNo } = yield* quoteAt125(customerCode);
      const saved = yield* rpc.enterSalesOrder({ customerCode, lines: [lineFor(a)] });
      const { specNo } = yield* rpc.convertQuote({ quoteNo, boughtIn: "receive_to_stock" });
      const amounts = [{ quantity: 1000, amount: 300 }];
      const charges = [{ description: "Cutting die", price: 330, amounts }];
      yield* rpc.setSpecCharges({ specNo, charges });
      yield* rpc.setSpecStatus({ specNo, status: "approved" });
      const offered = (orderNo?: number) =>
        rpc
          .listOrderItems({ customerCode, specNo, ...(orderNo === undefined ? {} : { orderNo }) })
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
      yield* update("customers", { code: customerCode }, { currencyCode: "CAD" });
      expect(yield* offered()).toEqual([[330, 300]]);
    },
  );

  it.rolledBack("holds a US$ line to the minimum order value in US dollars", function* () {
    yield* setUsdSell(1.25);
    /** 500 of an item at C$2.00 (C$1,000), whose 500 break has this C$ minimum. */
    const item = (currency: "CAD" | "USD", minOrderValue: number) =>
      Effect.gen(function* () {
        const { a } = yield* account(currency);
        yield* rpc.setSpecMinOrderValues({
          specNo: a.specNo,
          minimums: [{ quantity: 500, minOrderValue }],
        });
        return { specNo: a.specNo, quantity: 500 };
      });
    const preview = (line: { readonly specNo: string; readonly quantity: number }) =>
      rpc
        .previewOrderLine({ ...line, versionNo: 1 })
        .pipe(Effect.map((p) => [p.lineValue, p.minimum?.minOrderValue, p.belowMinimum]));
    expect(yield* preview(yield* item("CAD", 900))).toEqual([1000, 900, false]);
    expect(yield* preview(yield* item("CAD", 1100))).toEqual([1000, 1100, true]);

    // US$800 is the same C$1,000: above C$900 (US$720), below C$1,100 (US$880).
    const above = yield* item("USD", 900);
    expect(yield* preview(above)).toEqual([800, 720, false]);
    const { line, lineId } = yield* orderItem(above.specNo, { quantity: 500 });
    expect(line).toMatchObject({ price: 1.6, belowMinOrderValue: null });

    const below = yield* item("USD", 1100);
    expect(yield* preview(below)).toEqual([800, 880, true]);
    yield* orderItem(below.specNo, { quantity: 500 }).pipe(
      refusedAs("BelowMinimumOrderValue", { minOrderValue: 880, lineValue: 800 }),
    );
    const accepted = yield* orderItem(below.specNo, { quantity: 500, acceptBelowMinimum: true });
    expect(accepted.line.belowMinOrderValue).toBe(880);

    // Amending the line down checks it the same way: 440 at US$1.60 is US$704, under US$720.
    const amend = (quantity: number) => rpc.amendOrderLine({ lineId, quantity });
    expect((yield* amend(450)).lines[0]).toMatchObject({ quantity: 450, lineValue: 720 });
    yield* amend(440).pipe(refusedAs("BelowMinimumOrderValue", { minOrderValue: 720 }));
  });
});
