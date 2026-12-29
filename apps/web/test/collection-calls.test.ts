import { describe, expect, it } from "vitest";
import { supplierCalls } from "../src/components/trips/collection-calls.ts";

const address = (line: string) => ({
  name: "ZZ Supplier",
  lines: [line],
  city: "Testville",
  region: "",
  postcode: "V0V 0V0",
  country: "",
  phone: "",
});

const line = (supplierCode: string, at: string) => ({
  supplierCode,
  collectFrom: address(at),
});

describe("a collection trip's calls", () => {
  it("is one call per run of lines from the same supplier and address", () => {
    const calls = supplierCalls([
      line("ZZA", "1 ZZ Road"),
      line("ZZA", "1 ZZ Road"),
      line("ZZB", "9 ZZ Lane"),
      line("ZZA", "1 ZZ Road"),
    ]);
    expect(calls.map((c) => [c.supplierCode, c.lines.length])).toEqual([
      ["ZZA", 2],
      ["ZZB", 1],
      ["ZZA", 1],
    ]);
  });

  it("starts another call when the same supplier's goods are at another address", () => {
    const calls = supplierCalls([line("ZZA", "1 ZZ Road"), line("ZZA", "2 ZZ Yard")]);
    expect(calls.map((c) => c.lines[0]?.collectFrom)).toEqual([
      address("1 ZZ Road"),
      address("2 ZZ Yard"),
    ]);
  });
});
