import { describe, expect, it } from "vitest";
import { boardName, fluteMismatch, phoneCutShort } from "../src/index.ts";

describe("a board's name", () => {
  it("says the flute once, wherever the grade has it", () => {
    expect(boardName("ECT 48 BC", "BC")).toBe("ECT 48 BC");
    expect(boardName("ECT 32 B White", "B")).toBe("ECT 32 B White");
    expect(boardName("ECT32", "C")).toBe("ECT32 C");
    // A C in the flute BC is not the flute C.
    expect(boardName("ECT 48 BC", "C")).toBe("ECT 48 BC C");
    expect(boardName("NT C", null)).toBe("NT C");
    expect(boardName("", null)).toBe("");
  });
});

describe("an item's style and board of two flutes", () => {
  const says = (style: string | null, board: string | null) => fluteMismatch({ style, board });

  it("is said, by both flutes", () => {
    expect(says("C", "B")).toBe("The style is for C flute and the board is B flute.");
    expect(says("C", "BC")).toContain("BC flute");
    expect(says("D", "C")).toContain("double wall");
  });

  it("is not said of one flute, or of codes that are not flutes", () => {
    for (const [style, board] of [
      ["C", "C"],
      ["EB", "BE"],
      ["D", "BC"],
      [null, "B"],
      ["C", null],
      ["A", "B"],
      ["C", "Q"],
    ] as const)
      expect([style, board, says(style, board)]).toEqual([style, board, null]);
  });
});

describe("a phone number cut short", () => {
  it("is a North American one with digits missing", () => {
    for (const cut of ["(604) 555-01", "1-800-555-01", "604 555 01", "1 855-5551"])
      expect([cut, phoneCutShort(cut)]).toEqual([cut, true]);
  });

  it("is not a whole one, a local one or one from abroad", () => {
    for (const whole of [
      "",
      "(604) 555-0100",
      "604-555-0100",
      "1 800 555 0100",
      "(604) 555-0100 ext. 12",
      "555-0100",
      "+86 769 555 010",
      "+44 20 7946 01",
      "1-800-FLOWERS",
    ])
      expect([whole, phoneCutShort(whole)]).toEqual([whole, false]);
  });
});
