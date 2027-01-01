import { describe, expect, it } from "vitest";
import { boardPriceLines, panelWarnings } from "../src/components/quotes/editor/panel-lines.ts";

const at = (qty: number, perMSF: number, tier: string, smallSheet?: number) => ({
  qty,
  values: { perMSF, tier, ...(smallSheet === undefined ? {} : { smallSheet }) },
});

describe("the board's price in the price panel", () => {
  const lists = ["ZZ Board", "ZZ Board West"];

  it("says a price once for the quantities that share it, a line for each price list", () => {
    const lines = boardPriceLines(
      [
        at(500, 149.11, "ZZ Board 1–5 MSF"),
        at(1000, 119.29, "ZZ Board 5–20 MSF"),
        at(2500, 110, "ZZ Board West 10+ MSF"),
        at(5000, 110, "ZZ Board West 25+ MSF"),
      ],
      lists,
    );
    expect(lines.map((l) => [l.list, l.prices.map((p) => [p.perMsf, p.quantities])])).toEqual([
      [
        "ZZ Board",
        [
          [149.11, [500]],
          [119.29, [1000]],
        ],
      ],
      ["ZZ Board West", [[110, [2500, 5000]]]],
    ]);
  });

  it("keeps apart the same price with and without a small sheet's charge", () => {
    const [line] = boardPriceLines(
      [at(500, 120, "ZZ Board A", 5), at(1000, 120, "ZZ Board A")],
      lists,
    );
    expect(line?.prices.map((p) => [p.smallSheet, p.quantities])).toEqual([
      [5, [500]],
      [0, [1000]],
    ]);
  });

  it("names a price off no list by what the engine says, and skips a quantity with none", () => {
    expect(
      boardPriceLines(
        [at(500, 200, "your $/MSF"), at(1000, 0, ""), at(0, 90, "ZZ Board A")],
        lists,
      ),
    ).toMatchObject([{ list: "your $/MSF", prices: [{ quantities: [500] }] }]);
  });
});

describe("the price panel's warnings", () => {
  it("says once what differs only in each quantity's own figure", () => {
    expect(
      panelWarnings([
        "Order is 3.46 MSF — below ZZ Board’s lowest tier (5–20 MSF); priced at that tier.",
        "Order is 4.1 MSF — below ZZ Board’s lowest tier (5–20 MSF); priced at that tier.",
        "No 5–20 MSF price listed for ZZ 32 — using the 1–5 MSF price.",
        "No 20+ MSF price listed for ZZ 32 — using the 1–5 MSF price.",
      ]),
    ).toEqual([
      "Orders of 3.46 and 4.1 MSF — below ZZ Board’s lowest tier (5–20 MSF); priced at that tier.",
      "No 5–20 MSF or 20+ MSF price listed for ZZ 32 — using the 1–5 MSF price.",
    ]);
  });

  it("puts a price that is wrong first and how it was worked out last", () => {
    const how = "No actual sheet size for small runs: using the calculated blank.";
    const tierNote = "1–5 MSF: ZZ orders this small are run on their own";
    const check =
      "ZZ Board prices are 90 days old (effective 2026-01-01) — check for a newer list.";
    const wrong = "No board price (not found): type a $/MSF in the Board card.";
    expect(panelWarnings([how, tierNote, check, wrong])).toEqual([wrong, check, how, tierNote]);
  });
});
