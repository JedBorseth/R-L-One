import { expect, layer } from "@effect/vitest";
import { DespatchRpcs, type InvoiceDetail, InvoiceRpcs, roundLinePrice } from "@rl-one/domain";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { RpcTest } from "effect/rpc";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { DespatchHandlers } from "../src/despatch/handlers.ts";
import { InvoiceHandlers } from "../src/invoicing/handlers.ts";
import { Sequences, StockLedger } from "../src/shared/index.ts";
import { fixtures, testLayer, zz } from "./support.ts";

/**
 * What holds of the money on every invoice, for any lines, prices, price units, tax codes, part
 * shipments and credits: its lines add up to its totals to the cent, and credited in full it
 * nets to nothing.
 */

const decodeIds = Schema.decodeUnknownEffect(Schema.Array(Schema.Struct({ id: Schema.Int })));

/** The same cases every run, so a pull request never fails on one it did not cause. */
const SEED = 20261231;

const cents = (n: number) => Math.round(n * 100);
const sum = (values: ReadonlyArray<number>) => values.reduce((total, n) => total + n, 0);

const PER = { EAC: 1, HUN: 100, THO: 1000, LOT: 0 } as const;
type Unit = keyof typeof PER;
/** What `quantity` comes to at `price` a unit, before rounding. */
const worth = (quantity: number, price: number, unit: Unit) =>
  unit === "LOT" ? price : (quantity / PER[unit]) * price;

/** Tax codes by their components' rates: none, one, and two printed apart. */
const TAXES = [[0], [5], [13], [5, 7], [5, 9.975]] as const;

const whole = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** A price of up to four decimals, on a line of up to 5,000. */
const PricedLine = Schema.Struct({
  quantity: whole(1, 5000),
  tenThousandths: whole(1, 3_000_000),
  unit: Schema.Literals(["EAC", "HUN", "THO", "LOT"]),
  tax: whole(0, TAXES.length - 1),
});
const Lines = Schema.Array(PricedLine).check(Schema.isMinLength(1), Schema.isMaxLength(4));

/** Part of what is left of each line, credited by quantity or as a price credit. */
const PartCredit = Schema.Struct({
  by: Schema.Literals(["quantity", "price"]),
  percent: whole(1, 99),
});
const Credits = Schema.Struct({
  parts: Schema.Array(PartCredit).check(Schema.isMaxLength(3)),
  rest: Schema.Literals(["quantity", "price"]),
});

const taxCode = (rates: ReadonlyArray<number>) =>
  fixtures.referenceCode("tax_code", zz("TX"), {
    ratePct: sum(rates),
    ...(rates.length > 1
      ? { components: rates.map((ratePct, i) => ({ name: `ZZ${i + 1}`, ratePct })) }
      : {}),
  });

/**
 * The totals are the lines', each line its price rounded once. Each tax is its rate on the total it
 * is charged on, whichever codes charge it. The cents that rounding the lines one by one would leave
 * over go to the largest, so a line can be off its own rate by half a cent for each line of the
 * invoice, for each tax it is charged.
 */
const expectAddsUp = (invoice: InvoiceDetail) => {
  const halfCent = 0.005 + 1e-6;
  for (const line of invoice.lines) {
    const goods = worth(line.quantity, line.price!, line.priceUnitCode as Unit);
    expect(Math.abs(line.goodsValue! - goods)).toBeLessThanOrEqual(halfCent);
    const tax = (line.goodsValue! * line.taxRatePct) / 100;
    const taxes = invoice.taxes.filter((t) => t.taxCode === line.taxCode).length;
    expect(Math.abs(line.taxValue! - tax)).toBeLessThanOrEqual(
      halfCent * taxes * invoice.lines.length,
    );
  }
  for (const { name, ratePct } of invoice.taxes) {
    const charged = invoice.taxes.filter((t) => t.name === name && t.ratePct === ratePct);
    const on = sum(charged.map((t) => cents(t.goodsValue!))) / 100;
    const tax = sum(charged.map((t) => cents(t.taxValue!))) / 100;
    expect(Math.abs(tax - (on * ratePct) / 100)).toBeLessThanOrEqual(halfCent);
  }
  const goodsTotal = sum(invoice.lines.map((l) => cents(l.goodsValue!)));
  const taxTotal = sum(invoice.lines.map((l) => cents(l.taxValue!)));
  expect(cents(invoice.goodsTotal!)).toBe(goodsTotal);
  expect(cents(invoice.taxTotal!)).toBe(taxTotal);
  expect(cents(invoice.total!)).toBe(goodsTotal + taxTotal);
  expect(sum(invoice.taxes.map((t) => cents(t.taxValue!)))).toBe(taxTotal);
};

/** Enters `lines` on a manual invoice, each at a tax code of its own, and credits it in full. */
const expectManualInvoice = (lines: typeof Lines.Type, credits: typeof Credits.Type) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(InvoiceRpcs);
    const customerCode = yield* fixtures.customer();
    const invoice = yield* client.createManualInvoice({
      customerCode,
      lines: yield* Effect.forEach(lines, (l) =>
        Effect.map(taxCode(TAXES[l.tax]!), (code) => ({
          description: "ZZ boxes",
          quantity: l.quantity,
          price: l.tenThousandths / 10_000,
          priceUnitCode: l.unit,
          taxCode: code,
        })),
      ),
    });
    // Entered to 3 decimals, whatever was typed.
    expect(invoice.lines.map((l) => l.price)).toEqual(
      lines.map((l) => roundLinePrice(l.tenThousandths / 1e4)),
    );
    expectAddsUp(invoice);
    yield* expectNetsToNothing(invoice, credits);
    return invoice;
  });

/** Issues an invoice and credits all of it, a part at a time; the credits come to all of it. */
const expectNetsToNothing = (invoice: InvoiceDetail, credits: typeof Credits.Type) =>
  Effect.gen(function* () {
    const client = yield* RpcTest.makeClient(InvoiceRpcs);
    yield* client.issueInvoices({ invoiceNos: [invoice.invoiceNo] });
    const left = invoice.lines.map((l) => ({
      id: l.id,
      quantity: l.quantity,
      goods: cents(l.goodsValue!),
      unit: l.priceUnitCode as Unit,
    }));
    let tax = cents(invoice.taxTotal!);
    for (const { by, percent } of [...credits.parts, { by: credits.rest, percent: 100 }]) {
      const lines = left.flatMap((l) => {
        if (by === "quantity") {
          const quantity = Math.ceil((l.quantity * percent) / 100);
          return quantity > 0 ? [{ invoiceLineId: l.id, quantity }] : [];
        }
        const goods = Math.ceil((l.goods * percent) / 100);
        // One, at the price that makes it `goods`.
        const price = (goods / 100) * (PER[l.unit] || 1);
        return goods > 0 ? [{ invoiceLineId: l.id, quantity: 1, price }] : [];
      });
      if (lines.length === 0) continue;
      const note = yield* client.createCreditNote({
        invoiceNo: invoice.invoiceNo,
        narrative: "ZZ credit",
        goodsBack: "not_returned",
        lines,
      });
      for (const [i, credited] of lines.entries()) {
        const line = left.find((l) => l.id === credited.invoiceLineId)!;
        line.goods -= cents(note.lines[i]!.goodsValue!);
        if (by === "quantity") line.quantity -= credited.quantity;
      }
      expect(cents(note.total!)).toBe(cents(note.goodsTotal!) + cents(note.taxTotal!));
      expect(sum(note.taxes.map((t) => cents(t.taxValue!)))).toBe(cents(note.taxTotal!));
      tax -= cents(note.taxTotal!);
    }
    expect({ goods: left.map((l) => l.goods), tax }).toEqual({ goods: left.map(() => 0), tax: 0 });
  });

layer(testLayer(Layer.mergeAll(DespatchHandlers, InvoiceHandlers)))(
  "the sums on invoices",
  (it) => {
    it.effect.prop(
      "a manual invoice adds up, and credited in full nets to nothing",
      { lines: Lines, credits: Credits },
      ({ lines, credits }) => expectManualInvoice(lines, credits),
      { timeout: 60_000, arbitrary: { runs: 25, seed: SEED } },
    );

    it.effect("four codes that share GST and PST leave both odd cents on the largest line", () =>
      Effect.gen(function* () {
        const lot = (tenThousandths: number) =>
          ({ quantity: 1, tenThousandths, unit: "LOT", tax: 3 }) as const;
        const invoice = yield* expectManualInvoice(
          [lot(2_420_845), lot(260_745), lot(559_631), lot(1_265_110)],
          {
            parts: [
              { by: "price", percent: 97 },
              { by: "quantity", percent: 60 },
            ],
            rest: "quantity",
          },
        );
        // GST 22.53 and PST 31.54 on 450.64. Rounded code by code the PST is 31.56: 2 cents too many.
        expect(invoice).toMatchObject({ goodsTotal: 450.64, taxTotal: 54.07 });
        // 242.09 at 12% is 29.0508: its GST 12.10 and PST 16.95, less the 2 cents.
        expect(invoice.lines.map((l) => l.taxValue)).toEqual([29.03, 3.13, 6.72, 15.19]);
      }),
    );

    it.effect.prop(
      "an order shipped in parts is billed for what it comes to, once",
      {
        lines: Lines,
        percents: Schema.Array(whole(1, 99)).check(Schema.isMaxLength(2)),
        tax: whole(0, TAXES.length - 1),
        credits: Credits,
      },
      ({ lines, percents, tax, credits }) =>
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;
          const despatches = yield* RpcTest.makeClient(DespatchRpcs);
          const invoices = yield* RpcTest.makeClient(InvoiceRpcs);
          const customerCode = yield* fixtures.customer(zz("C"), {
            taxCode: yield* taxCode(TAXES[tax]!),
          });
          const { specVersionId } = yield* fixtures.spec(customerCode);
          const partId = yield* fixtures.finishedPart(specVersionId, customerCode);
          const orderNo = yield* (yield* Sequences).next("sales_order");
          yield* sql`
          INSERT INTO sales_orders (order_no, customer_code) VALUES (${orderNo}, ${customerCode})
        `;
          const order: Array<{ id: number; left: number; billed: number }> = [];
          for (const [i, l] of lines.entries()) {
            const [row] = yield* sql`
            INSERT INTO sales_order_lines (order_no, line_no, part_id, order_type, quantity, price,
                                           price_unit_code, due_on)
            VALUES (${orderNo}, ${i + 1}, ${partId}, 'sales_only', ${l.quantity},
                    ${l.tenThousandths / 10_000}, ${l.unit}, '2026-12-01')
            RETURNING id
          `.pipe(Effect.flatMap(decodeIds));
            order.push({ id: row!.id, left: l.quantity, billed: 0 });
          }
          yield* (yield* StockLedger).receive({
            type: "production_receipt",
            partId,
            quantity: sum(lines.map((l) => l.quantity)),
            unitCost: 0.4,
            reference: "test stock",
          });
          const shipments = [...percents, 100];
          const billed: Array<InvoiceDetail> = [];
          for (const percent of shipments) {
            const shipped = order.flatMap((l) => {
              const quantity = Math.ceil((l.left * percent) / 100);
              l.left -= quantity;
              return quantity > 0 ? [{ salesOrderLineId: l.id, quantity }] : [];
            });
            if (shipped.length === 0) continue;
            const note = yield* despatches.createDespatch({ customerCode, lines: shipped });
            const invoice = yield* invoices.getInvoice({ invoiceNo: note.invoiceNo! });
            expectAddsUp(invoice);
            for (const line of invoice.lines) {
              order.find((l) => l.id === line.salesOrderLineId)!.billed += line.goodsValue!;
            }
            billed.push(invoice);
          }
          for (const invoice of billed) yield* expectNetsToNothing(invoice, credits);
          // Each shipment's share is rounded to the cent; a lot is one price, on the first.
          for (const [i, l] of lines.entries()) {
            const off = order[i]!.billed - worth(l.quantity, l.tenThousandths / 10_000, l.unit);
            const cent = l.unit === "LOT" ? 0.005 : 0.005 * shipments.length;
            expect(Math.abs(off)).toBeLessThanOrEqual(cent + 1e-6);
          }
        }),
      { timeout: 60_000, arbitrary: { runs: 12, seed: SEED } },
    );
  },
);
