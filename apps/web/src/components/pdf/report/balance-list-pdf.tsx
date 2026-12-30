import type { DespatchableLine } from "@rl-one/domain";
import { deliverToLabel } from "@/components/despatch/model";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { type PdfColumn, rowItems } from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { formatDate, qty } from "@/lib/format";
import { ListSheetPdf } from "./sheet-pdf";

/**
 * Shipping › Balance list as a PDF: the lines ticked, what goes now against each and what is
 * still owed after it, under the letterhead. Letter portrait; a long list runs onto more pages
 * with its headers repeated.
 */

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
    cell: ({ line }) => [
      { text: line.partNo, mono: true },
      { text: timesSigns(line.description), muted: true },
    ],
  },
  { header: "Required", align: "right", cell: ({ line }) => qty(line.outstanding) },
  { header: "Ship", align: "right", cell: ({ despatch }) => qty(despatch) },
  {
    header: "Balance",
    align: "right",
    cell: ({ line, despatch }) => [
      { text: qty(Math.max(0, line.outstanding - despatch)), weight: 600 },
    ],
  },
];

export function BalanceListPdf({
  print,
  onLayout,
}: {
  readonly print: BalanceListPrint;
  readonly onLayout?: OnLayout | undefined;
}) {
  const places = [...new Set(print.lines.map((l) => deliverToLabel(l.line)))];
  return (
    <ListSheetPdf
      title={`Balance list ${print.customerCode}`}
      orientation="portrait"
      onLayout={onLayout}
      sheets={[
        {
          key: print.customerCode,
          title: "Balance list",
          subtitle: "What goes now and what is still owed after it.",
          label: `Balance list ${print.customerCode}`,
          facts: [
            ["Customer", `${print.customerName} (${print.customerCode})`],
            ["Deliver to", places.length === 1 ? (places[0] ?? "") : "Several addresses"],
            ["Due by", formatDate(print.dueBy)],
            ["Printed", print.printedOn],
          ],
          columns,
          items: rowItems(print.lines, (l) => l.key),
        },
      ]}
    />
  );
}
