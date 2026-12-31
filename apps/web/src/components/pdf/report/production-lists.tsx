import type { MachineJob, ScheduledOperation } from "@rl-one/domain";
import type { OnLayout } from "@/components/pdf/kit/layout";
import { type Line, type PdfColumn, rowItems } from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import { shownStep, stepLine } from "@/components/production/job-step-text";
import { bookableText, isOverdue } from "@/components/production/machine-jobs-export";
import { date, formatInteger, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import { type ListSheet, ListSheetPdf } from "./sheet-pdf";

/**
 * Bookings › Print (a machine's outstanding jobs, landscape) and Planning › Work-to lists (a
 * sheet per machine, portrait) as PDFs: the same columns and words the printed pages had.
 * The step a job is at prints bold when it is the one to run, muted when it comes later (in
 * words and weight, not colour alone: the lists print in black and white).
 */

interface JobLike {
  readonly woNo: number;
  readonly seq: number;
  readonly step?: MachineJob["step"];
  readonly sample?: MachineJob["sample"];
  readonly customerName: string | null;
  readonly customerPo: string;
  readonly orderNo: number | null;
  readonly lineNo: number | null;
  readonly partNo: string;
  readonly customerRef?: string | null | undefined;
  readonly description: string;
}

/** Job number, op, and the step it is at. */
const jobCell = (j: JobLike, opNote = ""): ReadonlyArray<Line> => {
  const step = stepLine(j.step);
  return [
    { text: String(j.woNo), mono: true, weight: 600 },
    { text: `op ${j.seq}${opNote}`, muted: true },
    ...(step
      ? [
          shownStep(j.step)?.state === "later"
            ? { text: step, muted: true }
            : { text: step, weight: 600 as const },
        ]
      : []),
  ];
};

const customerCell = (j: JobLike): ReadonlyArray<Line> => {
  const sample = j.sample ? sampleText(j.sample) : null;
  return [
    j.customerName ?? "Stock job",
    ...(sample ? [{ text: sample, weight: 600 as const }] : []),
    ...(j.orderNo !== null
      ? [
          {
            text: `${j.customerPo ? `PO ${j.customerPo} · ` : ""}${orderNumber({ orderNo: j.orderNo, lineNo: j.lineNo })}`,
            muted: true,
          },
        ]
      : []),
  ];
};

const itemCell = (j: JobLike): ReadonlyArray<Line> => {
  const ref = timesSigns([j.customerRef, j.description].filter(Boolean).join(" · "));
  return [{ text: j.partNo, mono: true }, ...(ref ? [{ text: ref, muted: true }] : [])];
};

const qtyColumn = <T,>(header: string, value: (row: T) => number): PdfColumn<T> => ({
  header,
  align: "right",
  cell: (row) => formatInteger(value(row)),
});

const hoursText = (hours: number) => formatNumber(Math.round(hours * 10) / 10);

const machineJobColumns = (today: string): ReadonlyArray<PdfColumn<MachineJob>> => [
  {
    header: "Planned",
    cell: (j) => [
      date(j.plannedOn),
      ...(isOverdue(j, today) ? [{ text: "Overdue", weight: 600 as const }] : []),
    ],
  },
  { header: "Job", cell: (j) => jobCell(j) },
  { header: "Customer · PO", wrap: "wrap", cell: customerCell },
  { header: "Item · ref", wrap: "wrap", cell: itemCell },
  qtyColumn("Order qty", (j) => j.orderQty),
  qtyColumn("Planned qty", (j) => j.plannedQty),
  qtyColumn("Loaded", (j) => j.loadedQty),
  qtyColumn("Booked", (j) => j.bookedQty),
  qtyColumn("To make", (j) => j.remainingQty),
  { header: "Due", cell: (j) => date(j.jobDueOn) },
  { header: "Bookable", cell: bookableText },
];

export interface MachineJobsPrint {
  readonly machine: string;
  readonly description: string;
  readonly through: string;
  readonly today: string;
  readonly rows: ReadonlyArray<MachineJob>;
}

/** A machine's outstanding jobs through a day, as Bookings › Print has them. */
export function MachineJobsPdf({
  print,
  onLayout,
}: {
  readonly print: MachineJobsPrint;
  readonly onLayout?: OnLayout | undefined;
}) {
  const { machine, description, through, today, rows } = print;
  const overdue = rows.filter((j) => isOverdue(j, today)).length;
  const hours = rows.reduce((sum, j) => sum + j.estimatedHours, 0);
  return (
    <ListSheetPdf
      title={`Outstanding jobs ${machine}`}
      orientation="landscape"
      onLayout={onLayout}
      sheets={[
        {
          key: machine,
          title: "Outstanding jobs",
          subtitle: `Planned through ${date(through)}`,
          label: `Outstanding jobs ${machine}`,
          facts: [
            ["Machine", `${machine}${description ? ` ${description}` : ""}`],
            ["Jobs", formatInteger(rows.length)],
            ["Overdue", formatInteger(overdue)],
            ["Hours", hoursText(hours)],
          ],
          columns: machineJobColumns(today),
          items: rowItems(rows, (j) => String(j.operationId)),
        },
      ]}
    />
  );
}

export interface WorkToList {
  readonly code: string;
  readonly description: string;
  /** Overdue ones first, oldest first, then the day's in run order. */
  readonly operations: ReadonlyArray<ScheduledOperation>;
}

/** An operation and its place in the run order. */
interface RunRow {
  readonly n: number;
  readonly op: ScheduledOperation;
}

const workToColumns = (list: WorkToList, day: string): ReadonlyArray<PdfColumn<RunRow>> => [
  { header: "#", cell: ({ n }) => String(n) },
  {
    header: "Job",
    cell: ({ op }) => [
      ...jobCell(op, op.machineCode !== list.code ? ` ${op.machineCode}` : ""),
      ...(op.plannedOn < day
        ? [{ text: `Overdue: planned ${date(op.plannedOn)}`, weight: 600 as const }]
        : []),
    ],
  },
  { header: "Customer · PO", wrap: "wrap", cell: ({ op }) => customerCell(op) },
  { header: "Item · ref", wrap: "wrap", cell: ({ op }) => itemCell(op) },
  qtyColumn("To make", ({ op }) => op.remainingQty),
  { header: "Hours", align: "right", cell: ({ op }) => hoursText(op.estimatedHours) },
  { header: "Due", cell: ({ op }) => date(op.jobDueOn) },
  {
    header: "Board · where",
    wrap: "wrap",
    cell: ({ op }) =>
      op.board
        ? [
            {
              text: boardGradeText(op.board),
              weight: 500,
              icon: op.board.inStock ? "tick" : "cross",
            },
            { text: boardWhereText(op.board), muted: true },
          ]
        : "—",
  },
];

export interface WorkToPrint {
  readonly day: string;
  readonly lists: ReadonlyArray<WorkToList>;
}

/** Planning › Work-to lists for a day: a sheet per machine, overdue jobs first. */
export function WorkToPdf({
  print,
  onLayout,
}: {
  readonly print: WorkToPrint;
  readonly onLayout?: OnLayout | undefined;
}) {
  const sheets: ReadonlyArray<ListSheet<RunRow>> = print.lists.map((list) => {
    const hours = list.operations.reduce((sum, op) => sum + op.estimatedHours, 0);
    const overdue = list.operations.filter((op) => op.plannedOn < print.day).length;
    return {
      key: list.code,
      title: "Work-to list",
      subtitle: date(print.day),
      label: `Work-to list ${list.code} ${date(print.day)}`,
      facts: [
        ["Machine", `${list.code}${list.description ? ` ${list.description}` : ""}`],
        ["Jobs", formatInteger(list.operations.length)],
        ...(overdue > 0 ? [["Overdue", formatInteger(overdue)] as const] : []),
        ["Hours", hoursText(hours)],
      ],
      columns: workToColumns(list, print.day),
      items: rowItems(
        list.operations.map((op, i) => ({ n: i + 1, op })),
        ({ op }) => String(op.operationId),
      ),
    };
  });
  return (
    <ListSheetPdf
      title={`Work-to list ${date(print.day)}`}
      orientation="portrait"
      sheets={sheets}
      onLayout={onLayout}
    />
  );
}
