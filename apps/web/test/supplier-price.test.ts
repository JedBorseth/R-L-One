import { MAX_PRICE_EXTRAS } from "@rl-one/domain/quoting";
import { describe, expect, it } from "vitest";
import {
  boardPlaces,
  fieldsToConfirm,
  guessPriceUse,
  perMsf,
  quoteRoll,
  rollTrimOf,
  type SupplierCost,
  supplierCost,
  supplierCostByQuantity,
  withBoardAt,
  withRollPrice,
  withSupplierCost,
} from "../src/lib/supplier-price.ts";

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

describe("a supplier's price by weight", () => {
  const ton = { price: 900, unitCode: "TON", quantity: 20 };
  it("is per MSF from what the stock weighs, with the trim off the roll", () => {
    // 110 lb per MSF is 0.055 ton.
    expect(perMsf(ton, null, { lbPerMsf: 110, trim: 0 })).toBe(49.5);
    expect(perMsf({ ...ton, price: 0.45, unitCode: "LB" }, null, { lbPerMsf: 110, trim: 0 })).toBe(
      49.5,
    );
    expect(perMsf(ton, null)).toBeNull();
    // Two 21 in sheets across a 48 in roll leave 6 in of it.
    const trim = rollTrimOf({ width: 21, length: 50 }, 48)?.wastePct ?? 0;
    expect(trim).toBeCloseTo(6 / 48, 6);
    expect(perMsf(ton, null, { lbPerMsf: 110, trim })).toBe(56.57);
    expect(rollTrimOf({ width: 50, length: 60 }, 48)).toBeNull();
  });
  it("goes on a sheeter quote per ton and on a chipboard partition at every bracket", () => {
    const sheeter = { quoteType: "sheeter", inputs: { sheetW: 40, sheetL: 48 }, results: null };
    expect(quoteRoll(sheeter, 100)).toEqual({ lbPerMsf: null, sheet: { width: 40, length: 48 } });
    expect(withRollPrice(sheeter, "ZZ chip", 49.5, 110)).toMatchObject({
      material: "ZZ chip",
      costPerTon: 900,
      weightPerMSF: 110,
    });
    const chip = {
      quoteType: "partition",
      inputs: { material: "chip" },
      results: { columns: [{ orderSheets: [{ sheetW: 36, sheetL: 70 }] }] },
    };
    expect(quoteRoll(chip, 100)).toEqual({ lbPerMsf: 100, sheet: { width: 36, length: 70 } });
    expect(withRollPrice(chip, "ZZ chip", 49.5, 110)).toMatchObject({
      chipLabel: "ZZ chip",
      chipPrices: [49.5, 49.5, 49.5, 49.5, 49.5],
    });
    // Pads off a roll price their own trim, so it isn't added to the supplier's price.
    const pad = {
      quoteType: "pad",
      inputs: { rollStock: { cut: "die", weightPerMSF: 104 } },
      results: null,
    };
    expect(quoteRoll(pad, 100)).toEqual({ lbPerMsf: 104, sheet: null, pricesTrim: true });
    expect(withRollPrice(pad, "ZZ chip", 49.5, 110)).toEqual({
      rollStock: { cut: "die", material: "ZZ chip", costPerTon: 900, weightPerMSF: 110 },
    });
    expect(withRollPrice({ quoteType: "pad", inputs: {} }, "ZZ chip", 49.5, 110)).toBeNull();
    const board = { quoteType: "partition", inputs: { material: "board" }, results: null };
    expect(quoteRoll(board, 100)).toBeNull();
    expect(withRollPrice(board, "ZZ chip", 49.5, 110)).toBeNull();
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

describe("a supplier's price that is not for board", () => {
  const at = (price: number, unitCode: string, quantity = 500) => ({ price, unitCode, quantity });
  it("costs a piece, the order, or once for all of them, in CAD", () => {
    expect(supplierCost(at(42, "HUN"), "outside", 1)).toEqual({ amount: 0.42, per: "piece" });
    expect(supplierCost(at(0.5, "EAC"), "bought_in", 1.4)).toEqual({ amount: 0.7, per: "piece" });
    expect(supplierCost(at(300, "LOT"), "outside", 1)).toEqual({ amount: 300, per: "order" });
    expect(supplierCost(at(450, "EAC", 2), "one_time", 1)).toEqual({ amount: 900, per: "once" });
    expect(supplierCost(at(90, "MSF"), "outside", 1)).toBeNull();
  });
  it("goes where the quote's type keeps such costs, and replaces the line of its name", () => {
    const piece = { amount: 0.42, per: "piece" } as const;
    const put = (quoteType: string, inputs: object, use: "outside" | "one_time" = "outside") =>
      withSupplierCost(
        { quoteType, inputs },
        use,
        "ZZ coating",
        use === "one_time" ? { amount: 450, per: "once" } : piece,
        true,
      );
    const line = { kind: "outside", label: "ZZ coating", cost: 0.42, per: "piece", markup: true };
    expect(put("slotted", { oversPct: 2 })).toEqual({ oversPct: 2, priceExtras: [line] });
    expect(put("slotted", { priceExtras: [{ ...line, cost: 9 }] })).toEqual({
      priceExtras: [line],
    });
    // Every type keeps them with its extras; an older quote's own list has its line replaced there.
    expect(put("custom", {})).toEqual({ priceExtras: [line] });
    expect(put("kitting", {})).toEqual({ priceExtras: [line] });
    expect(
      put("custom", { extras: [{ desc: "zz coating", cost: 9, per: "job", markup: false }] }),
    ).toEqual({ extras: [{ desc: "ZZ coating", cost: 0.42, per: "unit", markup: true }] });
    expect(put("kitting", { costs: [{ id: "x1", desc: "ZZ coating", amount: 9 }] })).toEqual({
      costs: [{ id: "x1", desc: "ZZ coating", amount: 0.42, per: "kit" }],
    });
    // The die that was to be confirmed has its price now.
    expect(
      put(
        "slotted",
        { oneTimeCharges: [{ label: "zz Coating", amount: 0, toConfirm: true }] },
        "one_time",
      ),
    ).toEqual({ oneTimeCharges: [{ label: "ZZ coating", amount: 450 }] });
    const full = Array.from({ length: MAX_PRICE_EXTRAS }, (_, i) => ({
      ...line,
      label: `ZZ ${i}`,
    }));
    expect(put("slotted", { priceExtras: full })).toBeNull();
  });
  it("keeps each quantity's own price", () => {
    const cost = supplierCostByQuantity(
      [at(0.6, "EAC", 6000), at(750, "THO", 1500)],
      "bought_in",
      1,
    )!;
    const costs = [
      { quantity: 1500, cost: 0.75 },
      { quantity: 6000, cost: 0.6 },
    ];
    expect(cost).toEqual({ amount: 0.75, per: "piece", costs });
    const use = (inputs: unknown, of: SupplierCost) =>
      withSupplierCost({ quoteType: "custom", inputs }, "bought_in", "ZZ part", of, true);
    const line = { kind: "bought_in", label: "ZZ part", cost: 0.75, per: "piece", markup: true };
    // An older Custom quote's own list has one cost a line, so the line moves to the extras.
    const other = { desc: "ZZ other", cost: 1 };
    const inputs = use({ extras: [{ desc: "ZZ part", cost: 9 }, other] }, cost);
    expect(inputs).toEqual({ extras: [other], priceExtras: [{ ...line, costs }] });
    // One price used after it is that price at every quantity.
    expect(use(inputs, { amount: 0.7, per: "piece" })?.priceExtras).toEqual([
      { ...line, cost: 0.7 },
    ]);
    // A price each and a price for the lot don't go on one line.
    expect(
      supplierCostByQuantity([at(1, "EAC", 500), at(300, "LOT", 1500)], "outside", 1),
    ).toBeNull();
  });
  it("is what its words and unit say until somebody picks", () => {
    expect(guessPriceUse("ZZ anything", "MSF")).toBe("board");
    expect(guessPriceUse("ZZ anything", "TON")).toBe("roll");
    expect(guessPriceUse("ZZ cutting die", "EAC")).toBe("one_time");
    expect(guessPriceUse("48 x 36 ZZ sheets", "THO")).toBe("board");
    expect(guessPriceUse("ZZ plastic handle", "EAC")).toBe("bought_in");
  });
  it("leaves a die the quote's own field prices to that field", () => {
    const oneTime = [
      { key: "die", label: "Cutting die", toConfirm: true },
      { key: "extra0", label: "ZZ plates", toConfirm: true },
      { key: "plates", label: "Print plates", amount: 5 },
    ];
    expect(fieldsToConfirm({ oneTime })).toEqual(["Cutting die"]);
    expect(fieldsToConfirm(null)).toEqual([]);
  });
});
