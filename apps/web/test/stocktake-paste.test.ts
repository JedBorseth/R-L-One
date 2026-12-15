import { describe, expect, it } from "vitest";
import { parseCountRows, splitCountRow } from "@/components/stock/count-rows";

describe("stocktake paste", () => {
  it("keeps a thousands separator in a spreadsheet (tab) paste", () => {
    expect(parseCountRows("ZZ-BOX-1\t1,000\tA1")).toEqual([
      { code: "ZZ-BOX-1", quantity: 1000, locationCode: "A1" },
    ]);
    // A comma in another cell is not a separator either.
    expect(splitCountRow("ZZ-BOX-1\t2,500\tBay 3, top")).toEqual([
      "ZZ-BOX-1",
      "2,500",
      "Bay 3, top",
    ]);
  });

  it("reads quoted CSV fields, with commas and doubled quotes inside", () => {
    expect(parseCountRows('"ZZ-BOX-2","1,250","A2"\nZZ-BOX-3;"12";B1')).toEqual([
      { code: "ZZ-BOX-2", quantity: 1250, locationCode: "A2" },
      { code: "ZZ-BOX-3", quantity: 12, locationCode: "B1" },
    ]);
    expect(splitCountRow('"ZZ 12"" tube", 4')).toEqual(['ZZ 12" tube', "4"]);
  });

  it("reads plain comma and semicolon rows, Windows line ends and quoted tab cells", () => {
    expect(parseCountRows('ZZ-A,5\r\nZZ-B;7;C9\r\n"ZZ-C"\t"3,000"')).toEqual([
      { code: "ZZ-A", quantity: 5 },
      { code: "ZZ-B", quantity: 7, locationCode: "C9" },
      { code: "ZZ-C", quantity: 3000 },
    ]);
  });

  it("skips a header row, blank lines, negative and non-numeric counts", () => {
    expect(
      parseCountRows("Part\tQuantity\tLocation\n\n  \nZZ-A\t-4\nZZ-B\tabc\nZZ-C\t2.5\n\t9"),
    ).toEqual([{ code: "ZZ-C", quantity: 2.5 }]);
  });

  it("strips separators only from the quantity cell", () => {
    expect(parseCountRows("ZZ 1,000 SHEET\t1 000\tA 1")).toEqual([
      { code: "ZZ 1,000 SHEET", quantity: 1000, locationCode: "A 1" },
    ]);
  });
});
