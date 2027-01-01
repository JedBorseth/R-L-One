import { describe, expect, it } from "vitest";
import { sortableWords, wordsIn } from "../src/components/data-table/sort-by-cell.ts";
import { sortRows } from "../src/components/data-table/sort-heading.tsx";
import { moneyIn } from "../src/components/money-in.tsx";

const sorted = (cells: ReadonlyArray<string>, desc = false, numeric = false) =>
  sortRows(cells, (cell) => sortableWords(cell, numeric), desc);

describe("a heading that sorts by what its cells say", () => {
  it("puts dates in order of the year first", () => {
    expect(sorted(["01/04/27", "12/31/26", "02/01/26"])).toEqual([
      "02/01/26",
      "12/31/26",
      "01/04/27",
    ]);
  });

  it("puts figures in order of size, a credit below 0", () => {
    expect(sorted(["$1,234.50", "$900.00", "-$20.00", "$10,000"])).toEqual([
      "-$20.00",
      "$900.00",
      "$1,234.50",
      "$10,000",
    ]);
    expect(sorted(["12 of 20", "3 of 400"], false, true)).toEqual(["3 of 400", "12 of 20"]);
  });

  it("puts codes in order of their numbers", () => {
    expect(sorted(["ZZ10", "ZZ9", "ZZ100"])).toEqual(["ZZ9", "ZZ10", "ZZ100"]);
  });

  it("keeps rows with nothing in the column last both ways", () => {
    expect(sorted(["—", "ZZ2", "", "ZZ1"])).toEqual(["ZZ1", "ZZ2", "—", ""]);
    expect(sorted(["—", "ZZ2", "", "ZZ1"], true)).toEqual(["ZZ2", "ZZ1", "—", ""]);
  });

  it("reads the words of a cell's elements, and of a cell component by what it is given", () => {
    const Name = (_: { readonly code: string; readonly name: string }) => null;
    expect(
      wordsIn(
        <span>
          Job <b>{12}</b>
          {null}
          {false}
        </span>,
      ),
    ).toBe("Job 12");
    expect(wordsIn(<Name code="ZZ1" name="ZZ Mill" />)).toBe("ZZ1 ZZ Mill");
  });

  it("sorts a US dollar amount by the amount", () => {
    const usd = { currencyCode: "USD", exchangeRate: 1.38 } as const;
    expect(wordsIn(moneyIn(1234.5, usd))).toBe("$1,234.50 USD ($1,703.61 CAD)");
    expect(sortableWords(wordsIn(moneyIn(1234.5, usd)), true)).toBe(1234.5);
  });
});
