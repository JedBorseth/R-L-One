import { JobSheet } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { sheetChecks } from "@/components/production/sheet-gaps";
import * as fx from "../scripts/pdf/production-fixtures.ts";

describe("what a job sheet says two ways", () => {
  it("asks about a die the size of more blanks than the item says it cuts", () => {
    const checks = sheetChecks(fx.dieCutWrongOut);
    expect(checks).toHaveLength(3);
    expect(checks[0]).toContain("no step here is on a die cutter");
    expect(checks[1]).toContain("the size of 2 blanks, but the item says 1 out");
    expect(checks[2]).toBe("Ask the office before making it.");
  });

  it("says nothing about a sheet that agrees, or a die that nests its pieces", () => {
    const { dieCutWrongOut: _, ...whole } = fx;
    for (const sheet of Object.values(whole).filter((v) => v instanceof JobSheet)) {
      expect(sheetChecks(sheet), `job ${sheet.woNo}`).toEqual([]);
    }
  });
});
