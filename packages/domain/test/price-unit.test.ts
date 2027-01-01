import { expect, it } from "vitest";
import { isPieceUnit, linePriceFrom, NO_MEASURES, priceUnitOf, unitsOnce } from "../src/index.ts";

/** The units the old system's table gives, twins and all. */
const units = (
  [
    ["CAS", "quantity", 1],
    ["EAC", "quantity", 1],
    ["EA", "quantity", 1],
    ["HUN", "quantity", 100],
    ["THO", "quantity", 1000],
    ["LOT", "quantity", 0],
    ["MSF", "measure", 1000],
    ["LTR", "quantity", 1],
    ["M2", "measure", 1],
    ["SM", "quantity", 1],
    ["SQM", "measure", 1],
    ["TH", "quantity", 1000],
    ["TTH", "quantity", 10_000],
  ] as const
).map(([code, unitType, perValue]) => ({ code, attributes: { unitType, perValue } }));
const codes = (list: ReadonlyArray<{ readonly code: string }>) => list.map((u) => u.code);

it("offers a unit once, by the code the record has where it has one", () => {
  const once = ["CAS", "EAC", "HUN", "THO", "LOT", "MSF", "LTR", "M2", "TTH"];
  expect(codes(unitsOnce(units))).toEqual(once);
  expect(codes(unitsOnce(units, "SM"))).toEqual(once.map((c) => (c === "M2" ? "SM" : c)));
  // The usual code is retired: the one that is left stands for the unit.
  expect(codes(unitsOnce(units.filter((u) => u.code !== "M2")))).toContain("SM");
  expect(codes(unitsOnce(units, "ZZ"))).toEqual(once);
});

it("counts pieces only by units that do", () => {
  expect(codes(units.filter((u) => isPieceUnit(priceUnitOf(u))))).toEqual([
    "EAC",
    "EA",
    "HUN",
    "THO",
    "LOT",
    "TH",
    "TTH",
  ]);
});

it("prices a tonne and an MSF as one, though the old table has them as 1,000 kg and ft²", () => {
  const measures = { ...NO_MEASURES, weightLb: 4, areaSqFt: 32 };
  for (const perValue of [1, 1000]) {
    expect(linePriceFrom(500, { code: "TNE", unitType: "weight", perValue }, measures)).toEqual({
      price: 907.185,
      priceUnitCode: "THO",
    });
    expect(linePriceFrom(50, { code: "MSF", unitType: "measure", perValue }, measures)).toEqual({
      price: 1600,
      priceUnitCode: "THO",
    });
  }
});
