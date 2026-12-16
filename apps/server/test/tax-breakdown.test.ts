import { describe, expect, it } from "@effect/vitest";
import { type TaxCodeInfo, taxBreakdown } from "../src/invoicing/taxBreakdown.ts";

const codes = new Map<string, TaxCodeInfo>([
  [
    "GP12",
    {
      code: "GP12",
      description: "GST 5% + PST 7%",
      attributes: {
        ratePct: 12,
        components: [
          { name: "GST", ratePct: 5, registrationNo: "ZZ1" },
          { name: "PST", ratePct: 7 },
        ],
      },
    },
  ],
  [
    "GQ",
    {
      code: "GQ",
      description: "GST 5% + QST 9.975%",
      attributes: {
        ratePct: 14.975,
        components: [
          { name: "GST", ratePct: 5 },
          { name: "QST", ratePct: 9.975 },
        ],
      },
    },
  ],
  [
    "H13",
    { code: "H13", description: "HST 13%", attributes: { ratePct: 13, registrationNo: "ZZ2" } },
  ],
]);
const line = (
  taxCode: string | null,
  taxRatePct: number,
  goodsValue: number,
  taxValue: number,
) => ({
  taxCode,
  taxRatePct,
  goodsValue,
  taxValue,
});

describe("taxBreakdown", () => {
  it("splits a combined code by rate and keeps the cents", () => {
    const taxes = taxBreakdown([line("GP12", 12, 10, 1.2), line("GP12", 12, 0.1, 0.01)], codes);
    expect(taxes).toEqual([
      {
        taxCode: "GP12",
        name: "GST",
        ratePct: 5,
        goodsValue: 10.1,
        taxValue: 0.5,
        registrationNo: "ZZ1",
      },
      {
        taxCode: "GP12",
        name: "PST",
        ratePct: 7,
        goodsValue: 10.1,
        taxValue: 0.71,
        registrationNo: "",
      },
    ]);
  });

  it("prints a single code, an unknown code and no tax as they are", () => {
    expect(
      taxBreakdown([line("H13", 13, 100, 13), line("ZZX", 5, 20, 1), line(null, 0, 5, 0)], codes),
    ).toEqual([
      {
        taxCode: "H13",
        name: "HST 13%",
        ratePct: 13,
        goodsValue: 100,
        taxValue: 13,
        registrationNo: "ZZ2",
      },
      { taxCode: "ZZX", name: "ZZX", ratePct: 5, goodsValue: 20, taxValue: 1, registrationNo: "" },
      { taxCode: null, name: "No tax", ratePct: 0, goodsValue: 5, taxValue: 0, registrationNo: "" },
    ]);
  });

  it("does not split a line charged at an older rate", () => {
    const [only, ...rest] = taxBreakdown([line("GP12", 11, 100, 11)], codes);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ name: "GST 5% + PST 7%", ratePct: 11, taxValue: 11 });
  });

  it("splits Quebec's GST and QST so the parts add up to the tax charged", () => {
    expect(
      taxBreakdown([line("GQ", 14.975, 100, 14.98)], codes).map((t) => [t.name, t.taxValue]),
    ).toEqual([
      ["GST", 5],
      ["QST", 9.98],
    ]);
  });
});
