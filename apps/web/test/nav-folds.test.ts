import { PERMISSIONS } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { visibleNavSections } from "../src/components/app/nav.ts";
import { anyFoldOpen, isFoldOpen, navFolds, setAllFolds } from "../src/components/app/nav-folds.ts";

const sections = visibleNavSections({ permissions: PERMISSIONS });
const all = navFolds(sections);
const keys = all.map((fold) => fold.key);

describe("sidebar folds", () => {
  it("lists every section that folds and its sub-groups, but never Overview", () => {
    expect(keys).not.toContain("Overview");
    expect(keys).toContain("Sales");
    expect(keys).toContain("Sales › Pricing");
    expect(all.find((fold) => fold.key === "Sales › Pricing")?.within).toBe("Sales");
  });

  it("starts with the sections open (Setup folded) and the sub-groups folded", () => {
    for (const fold of all) {
      expect(isFoldOpen({}, fold)).toBe(fold.key !== "Setup" && fold.within === undefined);
    }
  });

  it("folds everything at once, and opens everything at once", () => {
    const folded = setAllFolds({ Unrelated: true }, all, false);
    expect(anyFoldOpen(folded, all)).toBe(false);
    expect(all.every((fold) => !isFoldOpen(folded, fold))).toBe(true);
    // Keeps what it was not asked about.
    expect(folded.Unrelated).toBe(true);
    const opened = setAllFolds(folded, all, true);
    expect(all.every((fold) => isFoldOpen(opened, fold))).toBe(true);
  });

  it("doesn't count a sub-group left open inside a folded section", () => {
    const folded = { ...setAllFolds({}, all, false), "Sales › Pricing": true };
    expect(anyFoldOpen(folded, all)).toBe(false);
    expect(anyFoldOpen({ ...folded, Sales: true }, all)).toBe(true);
  });
});
