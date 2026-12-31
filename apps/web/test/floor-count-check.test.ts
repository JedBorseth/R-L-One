import { describe, expect, it } from "vitest";
import { countDoubt, countOver } from "../src/components/floor/count-check.ts";

const job = { woNo: 10001, plannedQty: 10_000, bookedQty: 0, goodQty: 0, scrapQty: 0 };

describe("a count typed on the tablet", () => {
  it("passes when it is near what is planned", () => {
    expect(countDoubt(job)).toBeNull();
    expect(countDoubt({ ...job, goodQty: 10_200, scrapQty: 50 })).toBeNull();
  });

  it("is doubted when it is the job's number, even where that would pass for a quantity", () => {
    expect(countDoubt({ ...job, goodQty: 10_001 })).toContain("10001 is this job's number");
    expect(countDoubt({ ...job, scrapQty: 10_001 })).toContain("10001 is this job's number");
  });

  it("is doubted when it takes the job far past what is planned", () => {
    expect(countDoubt({ ...job, bookedQty: 9000, goodQty: 6001 })).toContain("10,000 planned");
    expect(countDoubt({ ...job, plannedQty: 0, goodQty: 6001 })).toBeNull();
  });
});

describe("a count past what there was to make it from", () => {
  const before = {
    seq: 10,
    machineCode: "ZZSLI",
    plannedQty: 120,
    bookedQty: 46,
    completedAt: new Date("2026-12-31T12:00:00Z"),
    outsideProcess: null,
    piece: "outer",
  };
  const own = { ...before, seq: 20, machineCode: "ZZGLU", bookedQty: 0, completedAt: null };
  const step = { seq: 20, plannedQty: 120, bookedQty: 0, scrappedQty: 0 };
  const layout = {
    numberUp: 2,
    numberOutDeckle: 1,
    blanksWidth16ths: null,
    blanksLength16ths: null,
    otherSheets: 0,
  };
  const facts = {
    boards: [{ sheets: 53, numberUp: 2 }],
    jobQty: 120,
    orderQty: 120,
    layout,
    needsBoard: true,
    noOverruns: false,
    piecesPerBox: 1,
  } as unknown as NonNullable<Parameters<typeof countOver>[0]["facts"]>;
  const typed = { step, route: [own], facts, goodQty: 0, scrapQty: 0 };

  it("is asked about over what the sheets issued make, with the figures", () => {
    expect(countOver({ ...typed, goodQty: 106 })).toBeNull();
    expect(countOver({ ...typed, goodQty: 120 })).toBe(
      "That makes 120 here, more than the 106 that the 53 sheets issued can make.",
    );
    expect(countOver({ ...typed, goodQty: 100, scrapQty: 10 })).toContain(
      "That makes 110 here, scrap included",
    );
    // Two sheets a box: half as many.
    expect(countOver({ ...typed, facts: { ...facts, piecesPerBox: 2 }, goodQty: 60 })).toContain(
      "more than the 53",
    );
  });

  it("is asked about over what the machine before sent", () => {
    const route = [before, own];
    expect(countOver({ ...typed, route, goodQty: 46 })).toBeNull();
    expect(countOver({ ...typed, route, goodQty: 60 })).toBe(
      "That makes 60 here, more than the 46 that came from ZZSLI.",
    );
    expect(
      countOver({ ...typed, route: [{ ...before, completedAt: null }, own], goodQty: 60 }),
    ).toContain("more than the 46 booked on ZZSLI so far.");
    // The other piece of the box is no measure of this one, nor is a step counted in sheets.
    for (const other of [{ piece: "sleeve" }, { plannedQty: 60 }, { bookedQty: 0 }]) {
      expect(
        countOver({ ...typed, facts: null, route: [{ ...before, ...other }, own], goodQty: 60 }),
      ).toBeNull();
    }
  });

  it("is asked about over the order only on a job that is not to go over", () => {
    const order = { ...facts, boards: [], jobQty: 120, orderQty: 80 };
    expect(countOver({ ...typed, facts: order, goodQty: 84 })).toBeNull();
    expect(countOver({ ...typed, facts: { ...order, noOverruns: true }, goodQty: 84 })).toBe(
      "That makes 84 good, more than the 80 ordered, and this job is not to go over.",
    );
    expect(countOver({ ...typed, facts: { ...order, noOverruns: true }, goodQty: 80 })).toBeNull();
  });

  it("asks nothing when what there was is not known", () => {
    expect(countOver({ ...typed, facts: null, goodQty: 5000 })).toBeNull();
    expect(countOver({ ...typed, facts: { ...facts, boards: [] }, goodQty: 5000 })).toBeNull();
    expect(countOver(typed)).toBeNull();
  });
});
