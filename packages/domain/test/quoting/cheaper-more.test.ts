import { describe, expect, it } from "vitest";
import {
  cheaperForQuote,
  makeQuotingContext,
  quoteEngine,
  runQuote,
} from "../../src/quoting/index.ts";

/** A break that costs more in total than a larger one (docs/quoting.md, "When more costs less"). */
const book = (prices: ReadonlyArray<number>) =>
  makeQuotingContext(
    {
      settings: {},
      rates: {},
      books: [
        {
          code: "zz",
          name: "ZZ book",
          supplierCode: null,
          currency: "CAD",
          effectiveDate: null,
          active: true,
          body: {
            source: "ZZ",
            tiers: [
              { key: "a", label: "small", minMsf: 0 },
              { key: "b", label: "large", minMsf: 20 },
            ],
            grades: [
              {
                id: "g",
                key: "ECT32",
                label: "ECT32",
                wall: "SW",
                flutes: ["B", "C", "E"],
                liner: "kraft",
                top: "35",
                mediums: 1,
                prices,
              },
            ],
            adders: [],
            surcharges: [],
            sizeAdders: [],
            setup: [],
          },
        } as never,
      ],
    },
    "2026-12-01",
  );

const box = (ctx: ReturnType<typeof book>, values: ReadonlyArray<number>) =>
  runQuote(
    "slotted",
    {
      ...quoteEngine("slotted").defaults(ctx),
      board: {
        wall: "SW",
        flute: "C",
        grade: "ECT32",
        liner: "kraft",
        upgrades: {},
        supplier: "auto",
      },
      length: 12,
      width: 9,
      depth: 6,
      columns: { mode: "qty", values },
    },
    ctx,
  );

describe("a larger quantity that costs less in total", () => {
  const ctx = book([100, 100]);

  it("says which, and that the small-run rules make it so", () => {
    const sqft = Number(box(ctx, [1000]).result.columns[0]?.sqft) / 1000;
    // Just under 5,000 sq ft of board.
    const small = Math.floor(4900 / sqft);
    const run = box(ctx, [small, small * 20]);
    const [found, ...rest] = cheaperForQuote("slotted", run, ctx);
    expect(rest).toEqual([]);
    expect(found?.columnKey).toBe(`q${small}`);
    expect(found?.qty).toBe(Math.ceil(5000 / sqft));
    expect(found?.why).toContain("small run, under 5,000 sq ft");
    // The offer is what the quote prices that quantity at.
    const there = box(ctx, [found?.qty ?? 0]).result.columns[0];
    expect(found?.pricePerPc).toBeCloseTo(there?.pricePerPc ?? 0, 3);
    expect(found?.total).toBeLessThan(run.result.columns[0]?.total ?? 0);
  });

  it("names the board's price step", () => {
    const steep = book([200, 60]);
    const sqft = Number(box(steep, [1000]).result.columns[0]?.sqft) / 1000;
    const [found] = cheaperForQuote("slotted", box(steep, [Math.floor(19_000 / sqft)]), steep);
    expect(found?.why).toContain("The board's price drops");
  });

  it("says nothing where more costs more", () => {
    expect(cheaperForQuote("slotted", box(ctx, [5000, 10_000]), ctx)).toEqual([]);
  });
});
