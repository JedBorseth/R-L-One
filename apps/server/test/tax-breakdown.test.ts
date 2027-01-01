import { describe, expect, it } from "@effect/vitest";
import { printedBases, type TaxCodeInfo, taxBreakdown } from "../src/invoicing/taxBreakdown.ts";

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

  it("comes to each tax's rate when two combined codes share it, and leaves each code's tax", () => {
    const [gst, pst] = [
      { name: "GST", ratePct: 5 },
      { name: "PST", ratePct: 7 },
    ];
    const combined = {
      description: "GST 5% + PST 7%",
      attributes: { ratePct: 12, components: [gst!, pst!] },
    };
    const two = new Map([
      ["ZZA", { code: "ZZA", ...combined }],
      ["ZZB", { code: "ZZB", ...combined }],
    ]);
    // GST on 1,014,249.70 is 50,712.49 and PST 70,997.48. Split code by code, a cent of the GST
    // was printed as PST.
    const taxes = taxBreakdown(
      [line("ZZA", 12, 36.68, 4.4), line("ZZB", 12, 1014213.02, 121705.57)],
      two,
    );
    const of = (key: "name" | "taxCode", is: string) =>
      taxes.filter((t) => t[key] === is).reduce((sum, t) => sum + t.taxValue! * 100, 0) / 100;
    expect(of("name", "GST")).toBeCloseTo(50712.49, 5);
    expect(of("name", "PST")).toBeCloseTo(70997.48, 5);
    expect(of("taxCode", "ZZB")).toBeCloseTo(121705.57, 5);
  });

  it("does not split a line charged at an older rate", () => {
    const [only, ...rest] = taxBreakdown([line("GP12", 11, 100, 11)], codes);
    expect(rest).toEqual([]);
    expect(only).toMatchObject({ name: "GST 5% + PST 7%", ratePct: 11, taxValue: 11 });
  });
});

describe("printedBases", () => {
  const tax = (ratePct: number, goodsValue: number, taxValue: number) => ({
    taxCode: "ZZ",
    name: "GST",
    ratePct,
    goodsValue,
    taxValue,
    registrationNo: "",
  });

  it("prints what the tax is charged on when some of it was credited before", () => {
    expect(printedBases([tax(5, 300, 9)], 1)).toEqual([tax(5, 180, 9)]);
  });

  it("leaves a tax at its rate alone, and one a cent a line off", () => {
    const fine = [tax(5, 300, 15), tax(5, 300, 15.02), tax(0, 300, 0)];
    expect(printedBases(fine, 2)).toEqual(fine);
  });
});
