import { JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { operationTexts, sheetFluteMismatch } from "@/components/production/docket-facts";
import * as fx from "../scripts/pdf/production-fixtures.ts";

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
    expect([...operationTexts(sheet).values()]).toEqual(["Long", "Short", "—"]);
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
