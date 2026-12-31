import type { InvoiceDetail, InvoiceLine, InvoiceSummary, InvoiceTax } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { invoiceCsvColumns } from "../src/components/exports/list-columns.ts";
import { documentTotals } from "../src/components/invoices/document-totals.ts";
import { lineRefText, printedTaxes } from "../src/components/invoices/invoice-wording.ts";
import { rebilledLines } from "../src/components/invoices/rebill.ts";

describe("the invoice list's CSV", () => {
  const amounts = (row: Partial<InvoiceSummary>) =>
    Object.fromEntries(
      invoiceCsvColumns
        .filter((c) => ["Goods and charges", "Charges", "Tax", "Total"].includes(c.header))
        .map((c) => [
          c.header,
          c.value({ currencyCode: "CAD", exchangeRate: null, ...row } as InvoiceSummary),
        ]),
    );
  const money = { goodsTotal: 100, chargesTotal: 0, taxTotal: 5, total: 105 };

  it("counts a credit note below nothing, so the column adds up", () => {
    expect(amounts({ type: "credit_note", ...money })).toEqual({
      "Goods and charges": -100,
      Charges: 0,
      Tax: -5,
      Total: -105,
    });
    expect(amounts({ type: "invoice", ...money })).toMatchObject({ Tax: 5, Total: 105 });
  });
});

describe("a form's totals", () => {
  it("shows no total while a line can't be read", () => {
    const line = { taxCode: "ZZ", ratePct: 5 };
    expect(
      documentTotals(
        [],
        [
          { ...line, goods: 10.3 },
          { ...line, goods: 10.3 },
        ],
      ),
    ).toEqual({ goods: 20.6, tax: 1.03 });
    expect(
      documentTotals(
        [],
        [
          { ...line, goods: 10.3 },
          { ...line, goods: Number.NaN },
        ],
      ),
    ).toEqual({ goods: Number.NaN, tax: Number.NaN });
  });
});

describe("the printed invoice", () => {
  it("prints a line's pallets only while they hold what it bills", () => {
    const line = {
      specNo: null,
      customerRef: "",
      deliveryRef: "",
      palletGroups: [
        { pallets: 2, quantity: 400 },
        { pallets: 1, quantity: 200 },
      ],
      originMarks: [],
    } as unknown as InvoiceLine;
    const invoice = { salesOrderNo: 1, lines: [] } as unknown as InvoiceDetail;
    expect(lineRefText(invoice, { ...line, quantity: 1000 })).toContain("Pallets");
    expect(lineRefText(invoice, { ...line, quantity: 900 })).not.toContain("Pallets");
  });

  it("prints a tax that two codes charge as one", () => {
    const tax = (taxCode: string, name: string, ratePct: number, on: number, value: number) =>
      ({
        taxCode,
        name,
        ratePct,
        goodsValue: on,
        taxValue: value,
        registrationNo: "",
      }) satisfies InvoiceTax;
    expect(
      printedTaxes([
        tax("G", "GST", 5, 100.1, 5.01),
        tax("GP", "GST", 5, 20.2, 1.01),
        tax("GP", "PST", 7, 20.2, 1.41),
      ]),
    ).toMatchObject([
      { name: "GST", goodsValue: 120.3, taxValue: 6.02, taxCodes: ["G", "GP"] },
      { name: "PST", goodsValue: 20.2, taxValue: 1.41, taxCodes: ["GP"] },
    ]);
  });
});

describe("billing another customer what a credit note credited", () => {
  const line = (l: Partial<InvoiceLine>) =>
    ({
      description: "ZZ boxes",
      deliveryRef: "",
      incomeAccount: null,
      quantity: 500,
      price: 250,
      priceUnitCode: "THO",
      goodsValue: 125,
      costPrice: null,
      isCharge: false,
      plussagePct: 0,
      discountPct: 0,
      taxCredit: false,
      ...l,
    }) as InvoiceLine;
  const lines = (...of: ReadonlyArray<InvoiceLine>) =>
    rebilledLines({
      lines: of,
      priceUnits: [{ code: "THO", perValue: 1000 }] as unknown as InvoiceDetail["priceUnits"],
    });

  it("takes each line over as it was, or as one amount when its price doesn't come to it", () => {
    expect(lines(line({}), line({ goodsValue: 131.25, plussagePct: 5 }))).toMatchObject([
      { quantity: 500, price: 250, priceUnitCode: "THO" },
      { quantity: 1, price: 131.25, priceUnitCode: "EAC" },
    ]);
  });

  it("leaves out tax alone, and everything when prices are hidden", () => {
    expect(lines(line({ taxCredit: true, goodsValue: 0 }), line({ price: null }))).toEqual([]);
  });
});
