import { emptyBoardCombination, JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import {
  boardLiner,
  isSolidBoard,
  noStepsText,
  operationTexts,
  sheetFluteMismatch,
  toIssueOf,
} from "@/components/production/docket-facts";
import * as fx from "../scripts/pdf/production-fixtures.ts";

describe("the liner a docket names", () => {
  const withOutside = (paper: "white" | "mottled" | "coated" | "kraft" | null) => {
    const plain = emptyBoardCombination();
    return { ...plain, plies: plain.plies.map((p, i) => (i === 0 ? { ...p, paper } : p)) };
  };

  it("follows the item's own combination before the grade's words", () => {
    expect(boardLiner(null)).toBeNull();
    expect(boardLiner({ grade: "ECT 32 C" })).toBe("kraft");
    expect(boardLiner({ grade: "ECT 32 C", boardCombination: withOutside("mottled") })).toBe(
      "white",
    );
    expect(boardLiner({ grade: "ECT 32 C", boardCombination: withOutside("coated") })).toBe(
      "coated",
    );
    // A combination that doesn't say leaves the grade's word.
    expect(boardLiner({ grade: "ECT 32 B White", boardCombination: withOutside(null) })).toBe(
      "white",
    );
  });

  it("sends nobody to the office over a layer that arrives cut to size", () => {
    expect(noStepsText({ jobNotes: "" })).toContain("Ask the office");
    expect(noStepsText({ jobNotes: "ZZ\nBought cut to size: no machine step" })).toBe(
      "Nothing to run: it arrives cut to size.",
    );
  });

  it("knows chipboard has none", () => {
    expect(isSolidBoard({ grade: "40pt chipboard", fluteCode: null })).toBe(true);
    expect(isSolidBoard({ grade: "ECT 32", fluteCode: "C" })).toBe(false);
    expect(isSolidBoard({ grade: "ECT 32", fluteCode: null })).toBe(false);
  });
});

describe("the sheets a docket says to issue", () => {
  const board = { ...fx.partition.board!, source: "stock" as const, sheetsRequired: 100 };
  const rest = {
    sheets: 50,
    sheetDeckle16ths: 384,
    sheetChop16ths: 1120,
    numberUp: 6,
    grade: "ECT 48 BC",
    fluteCode: "BC",
  };

  it("adds the extra to the stock sheets only, and says what was added to what", () => {
    expect(toIssueOf(board, null, 5)).toEqual({ sheets: 105, how: "+5% at issue" });
    expect(toIssueOf({ ...board, rest }, null, 5)).toEqual({
      sheets: 155,
      how: "100 from stock + 5% = 105, and 50 of its own board",
    });
  });
});

const [slot, assemble] = fx.partition.operations;
if (!slot || !assemble) throw new Error("the partition has two steps");

describe("what a docket's steps do", () => {
  it("tells a partition's two slotter steps apart by their pieces", () => {
    const sheet = new JobSheet({
      ...fx.partition,
      operations: [
        { ...slot, seq: 10, operationCode: null, operationDescription: "" },
        { ...slot, seq: 20, operationCode: null, operationDescription: "" },
        { ...assemble, seq: 30, operationCode: null, operationDescription: "" },
      ],
    });
    expect([...operationTexts(sheet).values()]).toEqual([
      "Long",
      "Short",
      assemble.machineDescription,
    ]);
  });

  it("says a supplier does outside work, not what the machine it stands on does", () => {
    const ours = { ...assemble, operationCode: "ZZGLU", operationDescription: "ZZ Gluer" };
    const text = (outsideProcess: string, operation: typeof assemble = ours) =>
      operationTexts(
        new JobSheet({ ...fx.partition, operations: [{ ...operation, outsideProcess }] }),
      ).get(operation.seq);
    expect(text("ZZ wax coating")).toBe("Done by a supplier");
    // With no name for the work, the operation is all that says what it is.
    expect(text("Other outside work")).toBe("ZZ Gluer");
    const blank = { ...ours, operationCode: null, operationDescription: "" };
    expect(text("Other outside work", blank)).toBe("Done by a supplier");
  });

  it("leaves other steps as they are", () => {
    expect([...operationTexts(fx.partition).values()]).toEqual([
      "Slot long and short pieces",
      "Assemble partitions",
    ]);
  });
});

describe("a docket whose board is not the style's flute", () => {
  it("says so", () => {
    expect(sheetFluteMismatch({ styleFluteCode: "C", fluteCode: "B" })).toContain("B flute");
    expect(sheetFluteMismatch(fx.plainRsc)).toBeNull();
  });
});
