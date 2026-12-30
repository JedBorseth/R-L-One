import { describe, expect, it } from "vitest";
import { boardPlaces, perMsf, withBoardAt } from "../src/lib/supplier-price.ts";

const board = (grade: string) => ({
  wall: "SW" as const,
  flute: "C",
  grade,
  liner: "kraft" as const,
  supplier: "auto",
  upgrades: {},
});

describe("a supplier's price per MSF", () => {
  // 48 x 36 in is 12 sq ft, so 1,000 sq ft is 83.33 sheets.
  const sheet = { width: 48, length: 36 };
  it("keeps a price per MSF and works out one for sheets", () => {
    const at = (price: number, unitCode: string) => ({ price, unitCode, quantity: 500 });
    expect(perMsf(at(92.5, "MSF"), null)).toBe(92.5);
    expect(perMsf(at(0.0925, "FT2"), null)).toBe(92.5);
    expect(perMsf(at(1.2, "EAC"), sheet)).toBe(100);
    expect(perMsf(at(1200, "THO"), sheet)).toBe(100);
    expect(perMsf(at(600, "LOT"), sheet)).toBe(100);
  });
  it("gives nothing when the size is needed and missing, or the unit is a pallet", () => {
    expect(perMsf({ price: 1.2, unitCode: "EAC", quantity: 500 }, null)).toBeNull();
    expect(perMsf({ price: 80, unitCode: "PAL", quantity: 2 }, sheet)).toBeNull();
    expect(perMsf({ price: 1, unitCode: "EAC", quantity: 1 }, { width: 0, length: 36 })).toBeNull();
  });
});

describe("the boards of a quote's inputs", () => {
  it("finds each one and replaces only the one asked for", () => {
    const inputs = { board: board("ECT32"), parts: [{ qty: 1 }, { board: board("ECT44") }] };
    const places = boardPlaces(inputs);
    expect(places.map((p) => p.board.grade)).toEqual(["ECT32", "ECT44"]);
    expect(withBoardAt(inputs, places[1]!.path, board("ECT51"))).toEqual({
      board: board("ECT32"),
      parts: [{ qty: 1 }, { board: board("ECT51") }],
    });
  });
});
