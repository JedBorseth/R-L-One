import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { StockLedger } from "../src/shared/index.ts";
import { draftInvoice, taxedCustomer } from "./office-records.ts";
import {
  creditLines,
  intoStock,
  issuedInvoice,
  newItem,
  readyToShip,
  salesOrder,
  shipLines,
} from "./records.ts";
import { day, fixtures, insert, refusedAs, rpc, sql, suite, update } from "./support.ts";

/** A customer charged 13%. */
const customer = Effect.map(taxedCustomer(13), (made) => made.customerCode);

/** What is left on a pallet. */
const leftOn = (palletId: number) =>
  sql<{ quantity: number }>`
    SELECT quantity::float8 AS quantity FROM pallets WHERE id = ${palletId}
  `.pipe(Effect.map(([pallet]) => pallet!.quantity));

suite("invoicing parity", (it) => {
  it("defaults a manual invoice line from the item break or the customer price", function* () {
    const { customerCode, partId } = yield* newItem();
    const defaultsFor = (quantity: number) =>
      rpc.manualInvoiceLineDefaults({ customerCode, partId, quantity });

    // The spec quotes 500 at 2.00 each (cost 1,300 per 1,000).
    expect(yield* defaultsFor(500)).toMatchObject({
      partId,
      price: 2,
      priceSource: "break",
      priceUnitCode: "EAC",
      costPrice: 1.3,
      description: "Test RSC",
    });

    // No break for 700 and no price list: nothing to default.
    const none = { price: null, priceSource: null, costPrice: 1.3 };
    expect(yield* defaultsFor(700)).toMatchObject(none);

    // The customer's price list from 600 up.
    const customerPriceId = yield* insert("customer_prices", { customerCode, partId });
    yield* insert("customer_price_bands", { customerPriceId, fromQty: 600, priceEach: 1.75 });
    expect(yield* defaultsFor(700)).toMatchObject({ price: 1.75, priceSource: "band" });

    // Another customer's part cannot be picked.
    yield* rpc
      .manualInvoiceLineDefaults({ customerCode: yield* customer, partId, quantity: 500 })
      .pipe(refusedAs("ValidationFailed"));
  });

  it("raises a manual invoice from a part, linked to our order", function* () {
    const { customerCode, partId } = yield* newItem({
      customer: { email: "ap@zz.example", emailInvoices: true },
    });
    const { orderNo } = yield* salesOrder(customerCode, [{ partId, quantity: 400, price: 2.5 }]);

    const invoice = yield* draftInvoice(
      customerCode,
      [
        // Price, unit, description and cost from the part's 500 break.
        { description: "", partId, quantity: 500 },
        // Keyed price wins; 10% plussage then 5% off: 1,000 x 1.1 x 0.95 = 1,045.
        {
          description: "ZZ rush run",
          quantity: 100,
          price: 10,
          costPrice: 4,
          plussagePct: 10,
          discountPct: 5,
        },
      ],
      { salesOrderNo: orderNo, haulier: "ZZ Freight", noteNo: "DN-ZZ1" },
    );
    expect(invoice).toMatchObject({
      salesOrderNo: orderNo,
      haulier: "ZZ Freight",
      noteNo: "DN-ZZ1",
      goodsTotal: 2045,
      itemCount: 2,
      chargesTotal: 0,
      customerEmail: "ap@zz.example",
      emailInvoices: true,
      lines: [
        { partId, description: "Test RSC", price: 2, costPrice: 1.3, goodsValue: 1000 },
        { plussagePct: 10, discountPct: 5, goodsValue: 1045 },
      ],
    });

    // A missing order is not found.
    const one = { description: "x", quantity: 1, price: 1 };
    yield* draftInvoice(customerCode, [one], { salesOrderNo: 1 }).pipe(refusedAs("NotFound"));

    // No price for 700 and none keyed: refused. A line without a part needs a price.
    yield* draftInvoice(customerCode, [{ description: "", partId, quantity: 700 }]).pipe(
      refusedAs("ValidationFailed"),
    );
    yield* draftInvoice(customerCode, [{ description: "x", quantity: 1 }]).pipe(
      refusedAs("ValidationFailed"),
    );
  });

  it("needs a cost price for a part that has none", function* () {
    const customerCode = yield* customer;
    const { partId } = yield* fixtures.boardPart();
    yield* update("parts", { id: partId }, { sheetCost: 0 });
    const line = { description: "", partId, quantity: 10, price: 5 };
    expect(
      (yield* rpc.manualInvoiceLineDefaults({ customerCode, partId, quantity: 10 })).costPrice,
    ).toBeNull();
    yield* draftInvoice(customerCode, [line]).pipe(refusedAs("ValidationFailed", "cost price"));
    const ok = yield* draftInvoice(customerCode, [{ ...line, costPrice: 3 }]);
    expect(ok.lines[0]).toMatchObject({ costPrice: 3, goodsValue: 50 });
  });

  it("shows the despatch on its invoice and finds invoices by part and number", function* () {
    const { customerCode, partId, lineId } = yield* readyToShip([{ quantity: 400 }]);
    const weights = { grossWeight: 820.5, netWeight: 760, volume: 96.25 };
    const despatch = yield* shipLines(customerCode, [[lineId, 400]], {
      despatchDate: day("2026-12-03"),
      haulier: "ZZ Haulage",
      ...weights,
    });
    expect(despatch).toMatchObject(weights);

    expect(yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! })).toMatchObject({
      haulier: "ZZ Haulage",
      despatchedOn: "2026-12-03",
      ...weights,
      stillages: 1,
      itemCount: 1,
    });

    const plates = { description: "ZZ plates", quantity: 1, price: 75 };
    const manual = yield* draftInvoice(customerCode, [plates]);
    expect(manual).toMatchObject({ despatchedOn: null, stillages: null, grossWeight: null });

    const byPart = yield* rpc.listInvoices({ partId });
    expect(byPart.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo]);
    const range = yield* rpc.listInvoices({
      customerCode,
      fromInvoiceNo: manual.invoiceNo,
      toInvoiceNo: manual.invoiceNo,
    });
    expect(range.map((i) => i.invoiceNo)).toEqual([manual.invoiceNo]);
    const byNumber = yield* rpc.listInvoices({ customerCode, order: "invoiceNo" });
    expect(byNumber.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo, manual.invoiceNo]);
  });

  it("finds an invoice of several orders by either order, and by its header", function* () {
    const customerCode = yield* customer;
    const first = yield* readyToShip([{ quantity: 400 }], { customerCode });
    const second = yield* readyToShip([{ quantity: 400 }], { customerCode });
    const untouched = yield* readyToShip([{ quantity: 400 }], { customerCode });
    const despatch = yield* shipLines(customerCode, [
      [first.lineId, 400],
      [second.lineId, 400],
    ]);
    expect((yield* rpc.getInvoice({ invoiceNo: despatch.invoiceNo! })).salesOrderNo).toBeNull();
    // Linked to the first order on its header only, with no order lines.
    const plates = { description: "ZZ plates", quantity: 1, price: 75, costPrice: 10 };
    const manual = yield* draftInvoice(customerCode, [plates], { salesOrderNo: first.orderNo });

    const byFirst = yield* rpc.listInvoices({ salesOrderNo: first.orderNo });
    expect(byFirst.map((i) => i.invoiceNo).sort((a, b) => a - b)).toEqual([
      despatch.invoiceNo,
      manual.invoiceNo,
    ]);
    const bySecond = yield* rpc.listInvoices({ salesOrderNo: second.orderNo });
    expect(bySecond.map((i) => i.invoiceNo)).toEqual([despatch.invoiceNo]);
    expect(yield* rpc.listInvoices({ salesOrderNo: untouched.orderNo })).toEqual([]);
  });

  it("issues with an optional invoice date", function* () {
    const customerCode = yield* customer;
    const line = { description: "ZZ", quantity: 1, price: 10 };
    const on = { invoiceDate: day("2026-12-01") };
    const a = yield* draftInvoice(customerCode, [line], on);
    const b = yield* draftInvoice(customerCode, [line], on);
    const [kept] = yield* rpc.issueInvoices({ invoiceNos: [a.invoiceNo] });
    expect(kept!.invoiceDate).toBe("2026-12-01");
    const [dated] = yield* rpc.issueInvoices({
      invoiceNos: [b.invoiceNo],
      invoiceDate: day("2026-12-10"),
    });
    expect(dated).toMatchObject({ status: "issued", invoiceDate: "2026-12-10" });
  });

  it("credits an overcharge at its own price, with its own reference and PO", function* () {
    const customerCode = yield* customer;
    const boxes = { description: "ZZ boxes", quantity: 400, price: 2.5 };
    const invoice = yield* issuedInvoice(customerCode, [boxes], { customerPo: "PO-ZZ1" });
    const { invoiceNo } = invoice;
    const lineId = invoice.lines[0]!.id;

    // Charged 2.50 where 2.00 was agreed: credit 400 at 0.50 = 200 + 26 tax.
    const refs = { creditRef: "CR-ZZ1", customerPo: "PO-ZZ2" };
    expect(yield* creditLines(invoiceNo, [[lineId, 400, 0.5]], refs)).toMatchObject({
      ...refs,
      goodsTotal: 200,
      taxTotal: 26,
      lines: [{ priceCredit: true, price: 0.5 }],
    });

    // More than the value left is refused.
    yield* creditLines(invoiceNo, [[lineId, 400, 2.1]]).pipe(refusedAs("ValidationFailed"));

    // The quantity is still all there to credit, for the value that is left.
    const rest = yield* creditLines(invoiceNo, [[lineId, 400]]);
    expect(rest).toMatchObject({ goodsTotal: 800, taxTotal: 104, customerPo: "PO-ZZ1" });

    // Two price credits that take the whole value take the whole tax: 13% of 10.10 is 1.31,
    // and of 5.05 is 0.66.
    const odd = yield* issuedInvoice(customerCode, [
      { description: "ZZ boxes", quantity: 2, price: 5.05 },
    ]);
    const half = creditLines(odd.invoiceNo, [[odd.lines[0]!.id, 1, 5.05]]);
    expect([odd.taxTotal, (yield* half).taxTotal, (yield* half).taxTotal]).toEqual([
      1.31, 0.66, 0.65,
    ]);
  });

  it("a manual invoice that is not invoice-only issues stock, and a void puts it back", function* () {
    const { customerCode, partId } = yield* newItem();
    const older = yield* intoStock(partId, 300);
    const newer = yield* intoStock(partId, 300);

    // Invoice-only (the default) leaves stock alone.
    const all = { description: "", partId, quantity: 500 };
    expect(yield* draftInvoice(customerCode, [all])).toMatchObject({
      invoiceOnly: true,
      lines: [{ pallets: [] }],
    });
    expect(yield* leftOn(older)).toBe(300);

    // Not invoice-only: 500 comes off the oldest pallets first.
    const ship = (line: Parameters<typeof draftInvoice>[1][number]) =>
      draftInvoice(customerCode, [line], { invoiceOnly: false });
    const shipped = yield* ship(all);
    expect(shipped.invoiceOnly).toBe(false);
    expect(shipped.lines[0]!.pallets).toEqual([
      { palletId: older, quantity: 300 },
      { palletId: newer, quantity: 200 },
    ]);
    expect(yield* leftOn(older)).toBe(0);
    expect(yield* leftOn(newer)).toBe(100);
    const [movement] = yield* sql<{ type: string; reference: string }>`
      SELECT type, reference FROM stock_movements
      WHERE pallet_id = ${newer} ORDER BY id DESC LIMIT 1
    `;
    expect(movement).toEqual({
      type: "despatch_issue",
      reference: `Manual invoice ${shipped.invoiceNo}`,
    });

    // More than the free stock is refused, and so is a pallet given for a job.
    yield* ship({ ...all, price: 1 }).pipe(
      refusedAs("InsufficientStock", { requested: 500, available: 100 }),
    );
    const pallets = [{ palletId: newer, quantity: 40 }];
    const some = { description: "", partId, price: 1, costPrice: 1, pallets };
    yield* ship({ ...some, quantity: 50 }).pipe(refusedAs("ValidationFailed"));

    // Named pallets: 40 off the newer one.
    const named = yield* ship({ ...some, quantity: 40 });
    expect(named.lines[0]!.pallets).toEqual(pallets);
    expect(yield* leftOn(newer)).toBe(60);

    // Voiding the pending invoice puts the stock back on its pallets.
    yield* rpc.voidInvoice({ invoiceNo: shipped.invoiceNo, reason: "ZZ test" });
    expect(yield* leftOn(older)).toBe(300);
    expect(yield* leftOn(newer)).toBe(260);
  });

  it("a credit note that returns goods puts them on a new pallet", function* () {
    const { customerCode, partId } = yield* newItem();
    const { invoiceNo, lines } = yield* issuedInvoice(customerCode, [
      { description: "", partId, quantity: 500 },
      { description: "ZZ setup", quantity: 1, price: 50 },
    ]);
    const [partLine, setupLine] = lines.map((l) => l.id) as [number, number];

    // Without 'Return Goods' nothing comes back, and a location needs it.
    const kept = yield* creditLines(invoiceNo, [[partLine, 10]]);
    expect(kept.lines[0]!.pallets).toEqual([]);
    yield* creditLines(invoiceNo, [[partLine, 10]], { returnLocationCode: "WHSE" }).pipe(
      refusedAs("ValidationFailed"),
    );

    // Returned: 100 back on a new pallet at the line's cost; the setup line returns nothing.
    const credit = yield* creditLines(
      invoiceNo,
      [
        [partLine, 100],
        [setupLine, 1],
      ],
      { goodsBack: "restocked" },
    );
    expect(credit).toMatchObject({
      goodsBack: "restocked",
      lines: [{ pallets: [{ quantity: 100 }] }, { pallets: [] }],
    });
    const { palletId } = credit.lines[0]!.pallets[0]!;
    const [pallet] = yield* sql<{
      partId: number;
      quantity: number;
      unitCost: number;
      locationCode: string;
    }>`
      SELECT part_id AS "partId", quantity::float8 AS quantity,
             unit_cost::float8 AS "unitCost", location_code AS "locationCode"
      FROM pallets WHERE id = ${palletId}
    `;
    expect(pallet).toEqual({ partId, quantity: 100, unitCost: 1.3, locationCode: "WHSE" });

    // Some of it has gone again: the credit note cannot be voided until it is back.
    const ledger = yield* StockLedger;
    const thirty = { type: "adjustment", palletId, quantity: 30, reference: "ZZ" } as const;
    yield* ledger.take(thirty);
    const voided = rpc.voidInvoice({ invoiceNo: credit.invoiceNo, reason: "ZZ" });
    yield* voided.pipe(refusedAs("InvalidState"));
    yield* ledger.addToPallet(thirty);
    yield* voided;
    expect(yield* leftOn(palletId)).toBe(0);
  });

  it.rolledBack("keeps the company details printed on invoices", function* () {
    const company = {
      name: "ZZ Packaging",
      addressLines: ["1 ZZ Way", " "],
      city: "Testville",
      region: "BC",
      postcode: "V0V 0V0",
      country: "Canada",
      phone: "555-0100",
      email: "ar@zz.example",
    };
    const saved = yield* rpc.updateCompanySettings({
      ...company,
      taxRegistrations: [{ name: "GST", number: "ZZ123 RT0001" }],
      paymentInstructions: " Cheques payable to ZZ Packaging ",
    });
    expect(saved).toMatchObject({
      name: "ZZ Packaging",
      addressLines: ["1 ZZ Way"],
      taxRegistrations: [{ name: "GST", number: "ZZ123 RT0001" }],
      paymentInstructions: "Cheques payable to ZZ Packaging",
    });
    yield* rpc
      .updateCompanySettings({
        ...company,
        taxRegistrations: [
          { name: "GST", number: "1" },
          { name: "gst", number: "2" },
        ],
      })
      .pipe(refusedAs("ValidationFailed"));
  });
});
