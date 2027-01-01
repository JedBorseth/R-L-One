import { describe, expect, it } from "vitest";
import {
  decodeSaidYes,
  doubtfulCharge,
  doubtfulOvers,
  doubtsAbout,
  doubtsAboutBreak,
  encodeSaidYes,
  onRecord,
  questionOf,
  tooManyOvers,
  tooMuchForOneLine,
  tooMuchOnQuote,
} from "../src/Surprising.ts";

const line = { name: "ZZ100", quantity: 500, each: 2, value: 1_000, most: 500, dearest: 2 };

describe("what is asked about before a line is saved", () => {
  it("leaves an ordinary line alone, a big one for a known item included", () => {
    expect(doubtsAbout(line)).toEqual([]);
    expect(doubtsAbout({ ...line, quantity: 5_000, value: 10_000 })).toEqual([]);
    // Few pieces are ordinary, however few the item has gone out in before.
    expect(doubtsAbout({ ...line, quantity: 5_000, value: 10_000, most: 20 })).toEqual([]);
    expect(doubtsAbout({ ...line, quantity: 5_001, value: 10_002, most: 20 })).toHaveLength(1);
    expect(
      doubtsAbout({
        name: "ZZNEW",
        quantity: 100_000,
        each: 1,
        value: 100_000,
        most: 0,
        dearest: 0,
      }),
    ).toEqual([]);
  });

  it("gives the figures of a quantity and a price far past the item's own", () => {
    expect(doubtsAbout({ ...line, quantity: 50_000, value: 100_000 })).toEqual([
      "50,000 is 100 times the most ever ordered of ZZ100, 500.",
    ]);
    expect(doubtsAbout({ ...line, each: 250, value: 125_000 })).toEqual([
      "$250.00 each is 125 times the highest price of ZZ100 before, $2.00.",
    ]);
  });

  it("holds an item with no record to what the plant sells", () => {
    const fresh = { ...line, most: 0, dearest: 0 };
    expect(doubtsAbout({ ...fresh, quantity: 100_001, value: 200_002 })[0]).toContain(
      "nothing on record",
    );
    expect(doubtsAbout({ ...fresh, quantity: 10, each: 1_001, value: 10_010 })[0]).toContain(
      "no price on record",
    );
    // One of something dear is not ten of it.
    expect(doubtsAbout({ ...fresh, quantity: 1, each: 20_000, value: 20_000 })).toEqual([]);
  });

  it("takes what a record stood at for a record only beside others, or when it was asked about", () => {
    expect(onRecord(0, 10, 100_000)).toBe(0);
    expect(onRecord(0, 400_000, 100_000)).toBe(400_000);
    expect(onRecord(500, 10, 100_000)).toBe(500);
    expect(onRecord(500, 50_000, 100_000)).toBe(50_000);
  });

  it("multiplies the quantity by the price", () => {
    expect(
      doubtsAbout({ ...line, quantity: 4_000, each: 75, value: 300_000, dearest: 60, most: 4_000 }),
    ).toEqual(["4,000 for ZZ100 at $75.00 each comes to $300,000.00."]);
  });

  it("says nothing of money to somebody who may not see it", () => {
    expect(doubtsAbout({ ...line, each: null, value: null, dearest: 0 })).toEqual([]);
  });

  it("asks about one charge and the overs", () => {
    expect(doubtfulCharge("ZZ die", 25_000)).toBeNull();
    expect(doubtfulCharge("ZZ die", 250_000)).toContain("$250,000.00");
    expect(doubtfulOvers(50)).toBeNull();
    expect(doubtfulOvers(80)).toBe(
      "80% overs is a lot: 80 extra sheets for every 100 the job needs.",
    );
  });

  it("refuses more overs than the job itself needs, naming them and the limit", () => {
    expect(tooManyOvers(100)).toBeNull();
    expect(tooManyOvers(99_999_999)).toBe("99,999,999% overs is too much. It can be at most 100%");
  });

  it("names the spoilage by what its box is called", () => {
    expect(doubtfulOvers(80, "spoilage")).toContain("80% spoilage is a lot:");
    expect(tooManyOvers(101, "spoilage")).toBe("101% spoilage is too much. It can be at most 100%");
  });
});

describe("a quote's prices", () => {
  const worked = { quantity: 500, unitPrice: 2, calcUnitPrice: 2, total: 1_000 };

  it("holds a typed price against the one worked out", () => {
    expect(doubtsAboutBreak(worked)).toEqual([]);
    expect(doubtsAboutBreak({ ...worked, unitPrice: 200, total: 100_000 })).toEqual([
      "$200.00 each for 500 is 100 times the $2.00 it works out at.",
    ]);
  });

  it("leaves an ordinary price alone when the costs say nothing of it", () => {
    const partly = { ...worked, unitPrice: 90, calcUnitPrice: null, total: 45_000 };
    expect(doubtsAboutBreak(partly)).toEqual([]);
    expect(doubtsAboutBreak({ ...partly, unitPrice: 5_000, total: 2_500_000 })[0]).toContain(
      "no price on record",
    );
  });

  it("names the number that is too big, and the most it can be", () => {
    const kept = { ...worked, deliveredUnitPrice: null };
    expect(tooMuchOnQuote([kept], [])).toBeNull();
    expect(tooMuchOnQuote([{ ...kept, quantity: 99_999_999 }], [])).toBe(
      "The quantity 99,999,999 is too big. It can be at most 10,000,000",
    );
    expect(tooMuchOnQuote([{ ...kept, unitPrice: 5_000_000 }], [])).toBe(
      "The price each for 500 is too big. It can be at most $1,000,000.00",
    );
    expect(tooMuchOnQuote([{ ...kept, quantity: 1_000_000, unitPrice: 900_000 }], [])).toContain(
      "too much for one line",
    );
    expect(tooMuchOnQuote([kept], [{ label: "ZZ plates", amount: 1e9 }])).toContain("ZZ plates");
  });
});

describe("the question and its answer", () => {
  it("is one question, the same each time it is asked", () => {
    expect(questionOf([])).toBeNull();
    expect(questionOf(["A.", "A.", "B."])).toBe("A. B.");
    expect(questionOf(["A.", "B.", "C.", "D.", "E.", "F."])).toBe(
      "A. B. C. D. And 2 more like it.",
    );
  });

  it("goes back in a header, whatever letters are in it", () => {
    const questions = ['12" × 10" — “ZZ” is a lot.', "B."];
    expect(decodeSaidYes(encodeSaidYes(questions))).toEqual(questions);
    expect(decodeSaidYes(undefined)).toEqual([]);
    expect(decodeSaidYes("%%%")).toEqual([]);
    expect(decodeSaidYes(encodeURIComponent('{"a":1}'))).toEqual([]);
  });

  it("refuses a line that no plant could make", () => {
    expect(tooMuchForOneLine(10_000, 20)).toBeNull();
    expect(tooMuchForOneLine(10_000_000, 1_000_000)).toContain("too much for one line");
  });
});
