import type { DespatchableLine } from "@rl-one/domain";
import { deliverToLabel } from "@/components/despatch/model";
import { bold, mono, muted, type PdfColumn, rowItems } from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { formatDate, qty } from "@/lib/format";
import type { ListSheets } from "./sheet-pdf";

export interface BalanceListLine {
  readonly key: string;
  readonly line: DespatchableLine;
  /** The quantity going now. */
  readonly despatch: number;
}

export interface BalanceListPrint {
  readonly customerCode: string;
  readonly customerName: string;
  readonly dueBy: string;
  readonly printedOn: string;
  readonly lines: ReadonlyArray<BalanceListLine>;
}

const columns: ReadonlyArray<PdfColumn<BalanceListLine>> = [
  { header: "Due", cell: ({ line }) => formatDate(line.dueOn) },
  {
    header: "Order / line",
    cell: ({ line }) =>
      `${line.orderNo}/${line.lineNo}${line.callOffSeq !== null ? ` (call-off ${line.callOffSeq})` : ""}`,
  },
  { header: "Customer PO", wrap: "wrap", cell: ({ line }) => line.customerPo || "—" },
  { header: "Customer ref", wrap: "wrap", cell: ({ line }) => line.customerRef || "—" },
  {
    header: "Item",
    wrap: "wrap",
    cell: ({ line }) => [mono(line.partNo), muted(timesSigns(line.description))],
  },
  { header: "Required", align: "right", cell: ({ line }) => qty(line.outstanding) },
  { header: "Ship", align: "right", cell: ({ despatch }) => qty(despatch) },
  {
    header: "Balance",
    align: "right",
    cell: ({ line, despatch }) => [bold(qty(Math.max(0, line.outstanding - despatch)))],
  },
];

/** Shipping › Balance list as a PDF, under the letterhead. */
export const balanceListSheets = (print: BalanceListPrint): ListSheets<BalanceListLine> => {
  const places = [...new Set(print.lines.map((l) => deliverToLabel(l.line)))];
  const title = `Balance list ${print.customerCode}`;
  return {
    title,
    orientation: "portrait",
    sheets: [
      {
        key: print.customerCode,
        title: "Balance list",
        subtitle: "What goes now and what is still owed after it.",
        label: title,
        facts: [
          ["Customer", `${print.customerName} (${print.customerCode})`],
          ["Deliver to", places.length === 1 ? (places[0] ?? "") : "Several addresses"],
          ["Due by", formatDate(print.dueBy)],
          ["Printed", print.printedOn],
        ],
        columns,
        items: rowItems(print.lines, (l) => l.key),
      },
    ],
  };
};
