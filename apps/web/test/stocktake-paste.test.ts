import { describe, expect, it } from "vitest";
import {
  leaveOutCounted,
  parseQuantity,
  readCountFile,
  splitCountRow,
} from "@/components/stock/count-rows";
import { toCsv } from "@/lib/csv";

const values = (input: string) => readCountFile(input).rows.map((r) => r.values);
const reasons = (input: string) => readCountFile(input).skipped.map((r) => [r.row, r.reason]);

describe("stocktake paste", () => {
  it("reads quoted CSV fields, with commas and doubled quotes inside", () => {
    expect(values('"ZZ-BOX-2","1,250","A2"\nZZ-BOX-3;"12";B1')).toEqual([
      { code: "ZZ-BOX-2", quantity: 1250, locationCode: "A2" },
      { code: "ZZ-BOX-3", quantity: 12, locationCode: "B1" },
    ]);
    expect(splitCountRow('"ZZ 12"" tube", 4')).toEqual(['ZZ 12" tube', "4"]);
  });

  it("reads plain comma and semicolon rows, Windows line ends and quoted tab cells", () => {
    expect(values('ZZ-A,5\r\nZZ-B;7;C9\r\n"ZZ-C"\t"3,000"')).toEqual([
      { code: "ZZ-A", quantity: 5 },
      { code: "ZZ-B", quantity: 7, locationCode: "C9" },
      { code: "ZZ-C", quantity: 3000 },
    ]);
  });

  it("strips separators only from the quantity cell", () => {
    expect(values("ZZ 1,000 SHEET\t1 000\tA 1")).toEqual([
      { code: "ZZ 1,000 SHEET", quantity: 1000, locationCode: "A 1" },
    ]);
  });

  it("accounts for every row: read, or left out with its number and the reason", () => {
    const file = readCountFile(
      "Part\tQuantity\tLocation\n\n  \nZZ-A\t-4\nZZ-B\t433 sheets\nZZ-C\t2.5\n\t9\nZZ-D\t\tWHSE\nZZ-E\t5\tbay #4!\n",
    );
    expect(file.rows.map((r) => [r.row, r.values])).toEqual([[6, { code: "ZZ-C", quantity: 2.5 }]]);
    expect(file.skipped.map((r) => [r.row, r.code, r.quantity, r.reason])).toEqual([
      [4, "ZZ-A", "-4", "A count can't be less than zero"],
      [5, "ZZ-B", "433 sheets", "“433 sheets” isn't a plain number"],
      [7, "", "9", "No part or pallet number"],
      [8, "ZZ-D", "", "No count"],
      [9, "ZZ-E", "5", "“bay #4!” isn't a location code"],
    ]);
    expect(file.total).toBe(6);
    // A first row that isn't headings is a row like any other.
    expect(reasons("ZZ-A,lots\nZZ-B,2")).toEqual([[1, "“lots” isn't a plain number"]]);
    // A stray quote (an inch mark) doesn't swallow the rows after it.
    expect(values('ZZ-A,1\nZZ-B,"2\nZZ-C,3').map((v) => v.code)).toEqual(["ZZ-A", "ZZ-B", "ZZ-C"]);
  });

  it("reads commas in thousands, and refuses what could be two numbers", () => {
    expect(["1,044", "12 500", "1,234,567.5", "0", " 7 "].map(parseQuantity)).toEqual([
      1044, 12500, 1234567.5, 0, 7,
    ]);
    expect(["1,5", "12,34", "1 2", "-3", "", "10x", "1e3"].map(parseQuantity)).toEqual(
      Array(7).fill(null),
    );
  });
});

describe("the exported count list, imported", () => {
  const exported = (rows: ReadonlyArray<ReadonlyArray<string | number | null>>) =>
    toCsv(
      ["Sheet", "Location", "Part", "Description", "Unit", "Book", "Now", "Counted", "Counts"],
      rows,
    );

  it("goes by its headings, whatever the description holds", () => {
    const csv = exported([
      [1, "WHSE", "ZZ-A", 'Pad; 12" x 9", white', "EAC", 20, 20, 18, 0],
      [1, "WHSE", "00123", "Two\nlines", "EAC", 5, 5, 0, 0],
      [2, "BOARD", "ZZ-B", "", "EAC", 9, 9, null, 0],
    ]);
    const file = readCountFile(`\uFEFF${csv}`);
    expect(file.rows.map((r) => r.values)).toEqual([
      { code: "ZZ-A", quantity: 18, locationCode: "WHSE", wholeLine: true },
      { code: "00123", quantity: 0, locationCode: "WHSE", wholeLine: true },
    ]);
    expect(file.skipped).toMatchObject([{ row: 4, code: "ZZ-B", reason: "No count" }]);
    // Saved again by a spreadsheet, tab separated: the same.
    const pasted = "Location\tPart\tBook\tCounted\nWHSE\tZZ-A\t20\t1,018";
    expect(values(pasted)).toEqual([
      { code: "ZZ-A", quantity: 1018, locationCode: "WHSE", wholeLine: true },
    ]);
  });

  it("leaves out lines already counted, which would count them twice", () => {
    const file = readCountFile(
      exported([
        [1, "WHSE", "ZZ-A", "", "EAC", 20, 20, 18, 1],
        [1, "WHSE", "ZZ-B", "", "EAC", 20, 20, 7, 1],
        [1, "BOARD", "ZZ-A", "", "EAC", 20, 20, 4, 0],
      ]),
    );
    const left = leaveOutCounted(file, [
      { partNo: "ZZ-A", locationCode: "WHSE", countedQty: 18 },
      { partNo: "ZZ-B", locationCode: "WHSE", countedQty: 5 },
      { partNo: "ZZ-A", locationCode: "BOARD", countedQty: null },
    ]);
    expect(left.rows.map((r) => r.row)).toEqual([4]);
    expect(left.skipped.map((r) => r.reason)).toEqual([
      "Already counted",
      "Already counted as 5: click its Counted figure to correct it",
    ]);
    expect(left.total).toBe(3);
    // A scanner's rows add up: the same part twice is two stacks.
    const scanned = readCountFile("ZZ-A,3\nZZ-A,4");
    expect(
      leaveOutCounted(scanned, [{ partNo: "ZZ-A", locationCode: "", countedQty: 1 }]).rows,
    ).toHaveLength(2);
  });
});
