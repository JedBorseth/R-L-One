import { describe, expect, it } from "vitest";
import { toCsv } from "../src/lib/csv.ts";

describe("CSV export", () => {
  it("quotes what needs quoting and leaves numbers bare", () => {
    expect(
      toCsv(
        ["Job", "Customer", "Good", "Note"],
        [
          [300101, "ZZ Boxes, Ltd", 1250.5, 'Said "rush"'],
          [300102, null, 0, "two\nlines"],
        ],
      ),
    ).toBe(
      'Job,Customer,Good,Note\r\n300101,"ZZ Boxes, Ltd",1250.5,"Said ""rush"""\r\n300102,,0,"two\nlines"\r\n',
    );
  });

  it("keeps text a spreadsheet would read as a formula as text", () => {
    expect(toCsv(["Ref"], [["=SUM(A1)"], ["-12"], [-12]])).toBe(
      "Ref\r\n'=SUM(A1)\r\n'-12\r\n-12\r\n",
    );
  });

  it("keeps leading zeros and long digit runs as text, and accents as they are", () => {
    expect(
      toCsv(["Code", "Barcode", "Qty", "Name"], [["007", "0123456789012345", 7, "Société"]]),
    ).toBe('Code,Barcode,Qty,Name\r\n"=""007""","=""0123456789012345""",7,Société\r\n');
    // A plain number stays a number; a lone zero needs no help.
    expect(toCsv(["A"], [["0"], ["123"]])).toBe("A\r\n0\r\n123\r\n");
  });
});
