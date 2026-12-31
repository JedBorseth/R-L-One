import { describe, expect, it } from "vitest";
import { changedNames } from "../src/components/quotes/editor/draft.ts";
import { mergeDeep, mergeEdits, openedWith } from "../src/lib/shared-edit.ts";

describe("two people editing one record", () => {
  const opened = { customerPo: "ZZ-1", orderDate: "2033-01-05", notes: "" };

  it("keeps what was typed here and takes the rest of what they saved", () => {
    const merged = mergeEdits(
      opened,
      { ...opened, notes: "ZZ ring first" },
      { ...opened, customerPo: "ZZ-2" },
    );
    expect(merged.values).toEqual({
      customerPo: "ZZ-2",
      orderDate: "2033-01-05",
      notes: "ZZ ring first",
    });
    expect(merged.theirs).toEqual(["customerPo"]);
    expect(merged.clashes).toEqual([]);
  });

  it("names a field both changed, and leaves what was typed in it", () => {
    const merged = mergeEdits(
      opened,
      { ...opened, customerPo: "ZZ-MINE" },
      { ...opened, customerPo: "ZZ-THEIRS" },
    );
    expect(merged.values.customerPo).toBe("ZZ-MINE");
    expect(merged.clashes).toEqual(["customerPo"]);
    // The same answer from both is no clash.
    expect(
      mergeEdits(opened, { ...opened, notes: "same" }, { ...opened, notes: "same" }).clashes,
    ).toEqual([]);
  });

  it("merges a quote down to each size, and says what they changed", () => {
    const quote = { inputs: { L: 12, W: 9, columns: { values: [500, 1000] } }, title: "ZZ box" };
    const mine = { ...quote, inputs: { ...quote.inputs, W: 10 } };
    const theirs = {
      ...quote,
      inputs: { ...quote.inputs, L: 14, columns: { values: [500, 2500] } },
    };
    const merged = mergeDeep(quote, mine, theirs);
    expect(merged.values.inputs).toEqual({ L: 14, W: 10, columns: { values: [500, 2500] } });
    expect(merged.clashes).toEqual([]);
    expect(changedNames(merged.theirs)).toBe("length and quantities");
  });

  it("sends the fields as they were opened, one never filled in as null", () => {
    const record: { customerPo: string; contactId?: number; lines: string } = {
      customerPo: "ZZ-1",
      lines: "not asked",
    };
    expect(openedWith(record, ["customerPo", "contactId"])).toEqual({
      customerPo: "ZZ-1",
      contactId: null,
    });
  });
});
