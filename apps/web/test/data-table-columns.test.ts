import { describe, expect, it } from "vitest";
import { columnIds } from "../src/components/data-table.tsx";

const named = (...headers: Array<string>) => columnIds(headers.map((header) => ({ header })));

describe("columnIds", () => {
  it("keeps a column's name, and the menu's at the end, when another is added", () => {
    const before = named("", "Line", "Qty", "");
    const after = named("", "Line", "Board", "Qty", "");
    expect(before).toEqual(["start-0", "Line", "Qty", "end-0"]);
    expect(after.filter((id) => id !== "Board")).toEqual(before);
  });

  it("tells columns with the same heading apart", () => {
    expect(named("Qty", "Qty")).toEqual(["Qty", "Qty (2)"]);
  });
});
