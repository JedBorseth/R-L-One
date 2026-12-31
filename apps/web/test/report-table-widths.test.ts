import { describe, expect, it } from "vitest";
import {
  layoutColumns,
  type PdfColumn,
  reportLook,
  rowItems,
} from "@/components/pdf/kit/report-table";
import { pdfColumnOf } from "@/components/pdf/report/report-pdf";
import { reportPdfFile } from "@/components/pdf/report/report-pdf-file";
import type { ReportColumn } from "@/components/report/report";
import { printTable } from "@/components/report/report-print";
import { registerNodePdfFonts } from "../scripts/pdf/node-fonts.ts";

/** An order list, wider than its page: made-up lines with one very long PO among them. */
interface Row {
  readonly id: number;
  readonly customer: string;
  readonly po: string;
  readonly description: string;
}
const rows: ReadonlyArray<Row> = Array.from({ length: 60 }, (_, id) => ({
  id,
  customer: "ZZ\u00a0Northern\u00a0Lifecycle\u00a0Partners\u00a0Limited",
  po: id === 7 ? "ZZ-4500012345 release 7 for the third call-off of the blanket order" : `ZZ-${id}`,
  description: "ZZ printed carton with two colours, a divider and a die cut handle on each end",
}));
const plain = (header: string, value: (row: Row) => string): PdfColumn<Row> => ({
  header,
  cell: value,
});
const columns = [
  plain("Order", (r) => `30${r.id}/1`),
  plain("Customer", (r) => r.customer),
  plain("Customer PO", (r) => r.po),
  plain("Description", (r) => r.description),
  ...["Ordered", "Shipped", "Left", "Value"].map((header) => plain(header, () => "1,234,567")),
];

describe("a printed list wider than its page", () => {
  const { widths } = layoutColumns(
    columns,
    rowItems(rows, (r) => String(r.id)),
    reportLook,
    760,
  );
  const width = (header: string) => widths[columns.findIndex((c) => c.header === header)] ?? 0;

  it("gives the room to what every row needs, not to one long PO number", () => {
    expect(width("Description")).toBeGreaterThan(1.5 * width("Customer PO"));
    expect(width("Customer")).toBeGreaterThan(width("Customer PO"));
  });

  it("prints a name pasted with no-break spaces inside its column", async () => {
    registerNodePdfFonts();
    const report = (customer: string) => {
      const listed: ReadonlyArray<ReportColumn<Row>> = columns.map((c) => ({
        header: c.header,
        value: (r) => (c.header === "Customer" ? customer : String(c.cell(r))),
      }));
      return reportPdfFile({
        title: "ZZ list",
        parameters: [],
        tables: [printTable({ columns: listed, rows, rowKey: (r) => String(r.id) })],
      });
    };
    // Long enough to be the tallest cell of its row, once it wraps.
    const name =
      "ZZ Northern Lifecycle Partners and Associated Companies of Canada Limited, West".repeat(2);
    const [pasted, typed] = await Promise.all([
      report(name.replaceAll(" ", "\u00a0")),
      report(name),
    ]);
    // It wraps as the same name typed does, so the list takes as many pages.
    expect(pasted?.pageCount).toBe(typed?.pageCount);
  }, 30_000);
});

describe("a printed column of several facts", () => {
  it("puts each on a line of its own, and leaves out the blank ones", () => {
    const { cell } = pdfColumnOf<Row>({
      header: "Order and customer",
      value: (r) => r.po,
      lines: (r) => [r.po, "", r.customer],
    });
    const row = { id: 1, customer: "ZZ Mill", po: "ZZ-1", description: "" };
    expect(cell(row)).toEqual(["ZZ-1", { text: "ZZ Mill", muted: true }]);
    expect(cell({ ...row, po: "", customer: "" })).toEqual(["—"]);
  });
});
