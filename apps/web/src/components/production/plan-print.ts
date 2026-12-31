import type { ProductionPlanRow } from "@rl-one/domain";
import { currentMachineText } from "@/components/production/current-machine";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import type { ReportColumn } from "@/components/report/report";
import { date, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";

type Row = ProductionPlanRow;

/** What the job is for: the order with its customer PO, the sample, or stock. */
export const orderText = (r: Row) =>
  r.orderNo === null
    ? (sampleText(r.sample) ?? "Stock")
    : [r.customerPo && `PO ${r.customerPo}`, `${r.orderNo}/${r.lineNo ?? 1}`]
        .filter(Boolean)
        .join(" ");

const wraps = "whitespace-normal";

/** Whose board it is and where: its PO and what is in inventory too, unless "where" says them. */
const boardSupply = (board: NonNullable<Row["board"]>): ReadonlyArray<string> => {
  const where = boardWhereText(board);
  const inventory = board.heldQty + board.stockQty;
  return [
    board.supplierName ?? "",
    where,
    board.poNo === null || where.startsWith("PO ")
      ? ""
      : `PO ${board.poNo}${board.dueOn ? ` due ${date(board.dueOn)}` : ""}`,
    inventory === 0 || /^\d/.test(where) ? "" : `${formatInteger(inventory)} in inventory`,
  ];
};

/**
 * The plan on paper: every fact of the screen's columns, several to a cell. Side by side, 22
 * columns leave the names and descriptions a word or two to a line.
 */
export const productionPlanPrint: ReadonlyArray<ReportColumn<Row>> = [
  {
    header: "Due",
    value: (r) => r.dueOn,
    lines: (r) => [date(r.dueOn), r.plannedOn ? `Plan ${date(r.plannedOn)}` : "Not planned"],
  },
  { header: "Job", value: (r) => r.woNo },
  {
    header: "Order and customer",
    className: wraps,
    value: orderText,
    lines: (r) => [orderText(r), r.customerName ?? ""],
  },
  {
    header: "Item",
    className: wraps,
    value: (r) => r.partNo,
    lines: (r) => [
      r.partNo,
      r.description,
      [
        r.customerRef && `Ref ${r.customerRef}`,
        r.printed ? "Printed" : "Not printed",
        r.closure === "none" ? "no closure" : r.closure.replaceAll("_", " "),
      ]
        .filter(Boolean)
        .join(", "),
    ],
  },
  {
    header: "Qty",
    value: (r) => r.quantity,
    numeric: true,
    lines: (r) => [
      formatInteger(r.quantity),
      r.pallets === null
        ? ""
        : `${formatInteger(r.pallets)} ${r.pallets === 1 ? "pallet" : "pallets"}`,
    ],
  },
  {
    header: "Board",
    value: (r) => (r.board ? boardGradeText(r.board) : ""),
    lines: (r) =>
      r.board
        ? [
            boardGradeText(r.board),
            `${formatInteger(r.board.sheetsRequired)} sheets, ${r.board.inStock ? "in stock" : "short"}`,
          ]
        : [],
  },
  {
    header: "Board supply",
    className: cn(wraps, "min-w-36"),
    value: (r) => r.board?.supplierName ?? "",
    lines: (r) => (r.board ? boardSupply(r.board) : []),
  },
  {
    header: "Route",
    className: wraps,
    value: (r) => r.route,
    lines: (r) => [
      r.route,
      r.nextMachineCode ? `Now ${currentMachineText(r.nextMachineCode)}` : "",
    ],
  },
];
