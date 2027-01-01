import type { SalesOrderSummary } from "@rl-one/domain";
import { describe, expect, it } from "vitest";
import { csvColumnsOf } from "../src/components/data-table/export-context.ts";
import { salesOrderCsvColumns } from "../src/components/exports/list-columns.ts";
import { type ReportColumn, reportCsv } from "../src/components/report/report.tsx";
import { noLabourRateNotes } from "../src/components/report/report-notes.ts";
import { cents, csvOf, toCsv } from "../src/lib/csv.ts";
import { formatMoney, price } from "../src/lib/format.ts";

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

  it("writes money to the cent, and a unit price as it is set", () => {
    expect(cents(12.34567891)).toBe(12.35);
    expect(cents(null)).toBeNull();
    const columns: ReadonlyArray<ReportColumn<number>> = [
      { header: "Value", value: (n) => n, format: formatMoney },
      { header: "Price", value: (n) => n, format: price },
      { header: "Qty", value: (n) => n },
    ];
    expect(reportCsv(columns, [12.34567891])).toBe(
      "Value,Price,Qty\r\n12.35,12.34567891,12.34567891\r\n",
    );
  });

  it("says under the rows what the figures leave out", () => {
    const columns: ReadonlyArray<ReportColumn<number>> = [{ header: "Labour", value: (n) => n }];
    const notes = noLabourRateNotes(["ZZGLU", "ZZGLU"], "its labour reads $0.00");
    expect(reportCsv(columns, [0], notes)).toBe(
      'Labour\r\n0\r\n\r\n"Note: 1 machine has no labour rate, so its labour reads $0.00. Set the rate in Setup, Machines: ZZGLU."\r\n',
    );
  });

  it("dates what was entered in the evening on that day, by the plant's clock", () => {
    const entered = salesOrderCsvColumns.find((c) => c.header === "Entered")!;
    // 5 pm on December 24 in Vancouver, already the 25th in UTC.
    const createdAt = new Date("2026-12-25T01:00:00Z");
    expect(entered.value({ createdAt } as SalesOrderSummary)).toBe("2026-12-24");
  });
});

describe("a plain table's columns in a file", () => {
  interface Row {
    readonly code: string;
    readonly name: string;
    readonly at: Date | null;
    readonly status: string;
  }
  const row: Row = {
    code: "ZZ1",
    name: "ZZ Boxes",
    at: new Date("2026-12-25T01:05:00Z"),
    status: "in_progress",
  };

  it("writes what a column sorts by, its own value where it has one, and several where it holds several", () => {
    const columns = csvColumnsOf<Row>([
      {
        header: "Customer",
        sort: (r) => r.name,
        csv: [
          { header: "Code", value: (r) => r.code },
          { header: "Customer", value: (r) => r.name },
        ],
      },
      { header: "Status", sort: (r) => r.status, csv: () => "In progress" },
      { header: "Sent", sort: (r) => r.at },
      // Row buttons and a tick box are not data.
      { header: "" },
      { header: { a: "heading drawn as a control" }, sort: (r) => r.code },
    ]);
    // 6:05 pm on December 24 at the plant, already the 25th in UTC.
    expect(csvOf(columns, [row, { ...row, at: null }])).toBe(
      "Code,Customer,Status,Sent\r\nZZ1,ZZ Boxes,In progress,2026-12-24 18:05\r\nZZ1,ZZ Boxes,In progress,\r\n",
    );
  });
});
