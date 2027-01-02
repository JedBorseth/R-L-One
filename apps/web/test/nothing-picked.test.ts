import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { NOTHING, pickedValue } from "../src/lib/nothing-picked.ts";

const src = join(import.meta.dirname, "../src");
const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((file) =>
  /\.tsx?$/.test(file),
);
const textOf = (file: string) => readFileSync(join(src, file), "utf8");
/** The values lists give a "None" row of their own. */
const ownValues = new Set(
  files.flatMap((file) =>
    [...textOf(file).matchAll(/\b(?:NONE|NO_[A-Z_]+|NOT_[A-Z_]+) = "([^"]*)"/g)].map(
      (found) => found[1] ?? "",
    ),
  ),
);

describe("the row for nothing in a list", () => {
  it("is never taken for a None row a list has itself", () => {
    expect(ownValues.size).toBeGreaterThan(1);
    expect(ownValues).toContain("__none");
    for (const value of ownValues) {
      expect(pickedValue(value, undefined), value).toBe(value);
      expect(pickedValue(value, "None"), value).toBe(value);
    }
  });

  it("gives nothing only where it was asked for, and nobody else writes its value", () => {
    expect(pickedValue(NOTHING, "None")).toBe("");
    expect(pickedValue(NOTHING, undefined)).toBe(NOTHING);
    expect(files.filter((file) => textOf(file).includes(NOTHING))).toEqual([
      "lib/nothing-picked.ts",
    ]);
  });
});
