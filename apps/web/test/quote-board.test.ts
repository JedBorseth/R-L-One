import { ConversionBoard, type ConversionPricedBy, type PriceBook } from "@rl-one/domain";
import { DEFAULT_SETTINGS, makeBoardPricer } from "@rl-one/domain/quoting";
import { describe, expect, it } from "vitest";
import {
  boardDifference,
  innerBoardDifference,
  itemBoardDifference,
  pieceBoardDifference,
  pricedFor,
  pricedOnText,
} from "../src/components/quotes/convert-board.ts";
import { gradeChangeText, withFlute } from "../src/components/quotes/flute-change.ts";

const grade = (key: string, wall: "SW" | "DW", flutes: ReadonlyArray<string>, price: number) => ({
  id: `${key}-${wall}`,
  key,
  label: key,
  wall,
  flutes,
  liner: "kraft",
  mediums: wall === "SW" ? 1 : 2,
  prices: [price],
});

/** 32 ECT in single wall only, 48 ECT in both walls. */
const pricer = makeBoardPricer(
  [
    {
      code: "ZZBOARD",
      name: "ZZ board",
      supplierCode: null,
      currency: "CAD",
      effectiveDate: "2026-01-01",
      active: true,
      body: {
        tiers: [{ key: "t1", label: "Any", minMsf: 0 }],
        grades: [
          grade("ECT32", "SW", ["C", "B"], 78),
          grade("ECT48", "SW", ["C"], 98),
          grade("ECT48", "DW", ["BC"], 130),
        ],
        adders: [],
        surcharges: [],
        sizeAdders: [],
        setup: [],
      },
    } as unknown as PriceBook,
  ],
  DEFAULT_SETTINGS,
);

const board = {
  wall: "SW" as const,
  flute: "C",
  grade: "ECT32",
  liner: "kraft" as const,
  upgrades: {},
  supplier: "auto",
};

describe("changing the flute", () => {
  const toBC = withFlute(pricer, board, "BC", "DW", null);
  const change = { before: board, after: toBC.spec };

  it("says the grade another wall does not sell was changed, and what that costs", () => {
    expect(toBC).toMatchObject({ spec: { grade: "ECT48", flute: "BC" }, gradeWas: "ECT32" });
    expect(gradeChangeText(pricer, board, toBC.spec, 1, (n) => `CAD ${n}`)).toMatch(
      /^Grade changed from .*32.* to .*48.*, and the board from CAD .+ to CAD .+ per MSF\.$/,
    );
  });

  it("gives back the board it changed when the flute goes back", () => {
    expect(withFlute(pricer, toBC.spec, "C", "SW", change).spec).toEqual(board);
    // Something else changed meanwhile stays; the grade still comes back.
    const white = { ...toBC.spec, upgrades: { zz: 1 } } as unknown as typeof board;
    expect(withFlute(pricer, white, "B", "SW", change).spec).toMatchObject({
      grade: "ECT32",
      upgrades: { zz: 1 },
      flute: "B",
    });
  });

  it("leaves the grade alone within a wall", () => {
    expect(withFlute(pricer, board, "B", "SW", null)).toEqual({
      spec: { ...board, flute: "B" },
      gradeWas: null,
    });
  });
});

describe("the board an item is set up with", () => {
  const from = (supplierCode: string | null, seq = 1) =>
    ({
      seq,
      supplier: supplierCode ?? "ZZ list",
      supplierCode,
      suggestedBoard: null,
    }) as unknown as ConversionPricedBy;
  const bought = new ConversionBoard({
    kind: "supplier",
    id: 1 as never,
    grade: "ECT32 C",
    fluteCode: "C",
    supplierCode: "ZZMILL" as never,
    supplierName: "ZZ Mill",
    partNo: null,
    sheetW: null,
    sheetL: null,
    matches: true,
  });
  const says = (priced: ConversionPricedBy | undefined, matches = true, b = bought) =>
    boardDifference(b, { label: "32 ECT C", matches, priced });

  it("says when it is not the one the quantity was priced on", () => {
    expect(says(from("ZZMILL"))).toBeNull();
    expect(says(undefined)).toBeNull();
    expect(says(from("ZZOTHER"))).toMatch(/priced on ZZOTHER, and this buys from ZZ Mill/);
    expect(says(from(null))).toMatch(/goes with no supplier in RL One/);
    expect(says(from("ZZMILL"), false)).toMatch(/isn't the board quoted, which was 32 ECT C/);
    // Sheets on hand are not bought for the job.
    const onHand = new ConversionBoard({ ...bought, kind: "stock" });
    expect(says(from("ZZOTHER"), true, onHand)).toBeNull();
  });

  it("is one rule for an item, its pieces and its sleeve, ordered or rebuilt", () => {
    const pricedBy = [from("ZZOTHER", 1), from("ZZMILL", 2)];
    const ref = [{ kind: "supplier" as const, id: bought.id }];
    const about = { boardLabel: "32 ECT C", boardRequired: true, pricedBy };
    const item = { ...about, rollGrade: null, suggestedBoard: null };
    const part = { ...about, matchingBoards: ref };
    const other = /priced on ZZOTHER, and this buys from ZZ Mill/;
    // Without a quantity ordered (a rebuild), the first one says who was priced.
    expect(itemBoardDifference(item, bought)).toMatch(other);
    expect(pieceBoardDifference(part, bought)).toMatch(other);
    expect(innerBoardDifference(part, bought)).toMatch(other);
    expect(itemBoardDifference(item, bought, 2)).toBeNull();
    expect(pieceBoardDifference(part, bought, 2)).toBeNull();
    expect(innerBoardDifference(part, bought, 2)).toBeNull();
    // A board that is not the quoted one is said whoever sells it.
    const wrong = /isn't the board quoted/;
    expect(
      itemBoardDifference(item, new ConversionBoard({ ...bought, matches: false }), 2),
    ).toMatch(wrong);
    expect(pieceBoardDifference({ ...part, matchingBoards: [] }, bought, 2)).toMatch(wrong);
    expect(innerBoardDifference({ ...part, matchingBoards: [] }, bought, 2)).toMatch(wrong);
    expect(itemBoardDifference(item, null)).toBeNull();
  });

  it("ends a name that ends in a full stop with one", () => {
    expect(pricedOnText({ ...from("ZZA"), supplier: "ZZ Paper Ltd." })).toBe(
      " Priced on ZZ Paper Ltd.",
    );
  });

  it("goes by the quantity ordered", () => {
    const both = [from("ZZA", 1), from("ZZB", 2)];
    expect(pricedFor(both, 2)?.supplierCode).toBe("ZZB");
    expect(pricedFor(both, undefined)?.supplierCode).toBe("ZZA");
  });
});
