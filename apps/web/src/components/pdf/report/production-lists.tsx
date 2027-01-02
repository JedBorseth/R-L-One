import type { MachineJob, ScheduledOperation } from "@rl-one/domain";
import {
  bold,
  type Line,
  mono,
  muted,
  type PdfColumn,
  rowItems,
} from "@/components/pdf/kit/report-table";
import { timesSigns } from "@/components/pdf/kit/text";
import { boardGradeText, boardWhereText } from "@/components/production/job-board";
import { sampleText } from "@/components/production/job-sample";
import { shownStep, stepLine } from "@/components/production/job-step-text";
import { bookableText, isOverdue } from "@/components/production/machine-jobs-export";
import { date, formatInteger, formatNumber } from "@/lib/format";
import { orderNumber } from "@/lib/order-ref";
import type { ListSheets } from "./sheet-pdf";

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
    { ...mono(String(j.woNo)), weight: 600 },
    muted(`op ${j.seq}${opNote}`),
    ...(step ? [shownStep(j.step)?.state === "later" ? muted(step) : bold(step)] : []),
  ];
};

const customerCell = (j: JobLike): ReadonlyArray<Line> => {
  const sample = j.sample ? sampleText(j.sample) : null;
  return [
    j.customerName ?? "Stock job",
    ...(sample ? [bold(sample)] : []),
    ...(j.orderNo !== null
      ? [
          muted(
            `${j.customerPo ? `PO ${j.customerPo} · ` : ""}${orderNumber({ orderNo: j.orderNo, lineNo: j.lineNo })}`,
          ),
        ]
      : []),
  ];
};

const itemCell = (j: JobLike): ReadonlyArray<Line> => {
  const ref = timesSigns([j.customerRef, j.description].filter(Boolean).join(" · "));
  return [mono(j.partNo), ...(ref ? [muted(ref)] : [])];
};

const qtyColumn = <T,>(header: string, value: (row: T) => number): PdfColumn<T> => ({
  header,
  align: "right",
  cell: (row) => formatInteger(value(row)),
});

const hoursText = (hours: number) => formatNumber(Math.round(hours * 10) / 10);

const machineFact = (code: string, description: string) =>
  ["Machine", `${code}${description ? ` ${description}` : ""}`] as const;
const hoursFact = (jobs: ReadonlyArray<{ readonly estimatedHours: number }>) =>
  ["Hours", hoursText(jobs.reduce((sum, j) => sum + j.estimatedHours, 0))] as const;

const machineJobColumns = (today: string): ReadonlyArray<PdfColumn<MachineJob>> => [
  {
    header: "Planned",
    cell: (j) => [date(j.plannedOn), ...(isOverdue(j, today) ? [bold("Overdue")] : [])],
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
export const machineJobsSheets = ({
  machine,
  description,
  through,
  today,
  rows,
}: MachineJobsPrint): ListSheets<MachineJob> => {
  const title = `Outstanding jobs ${machine}`;
  return {
    title,
    orientation: "landscape",
    sheets: [
      {
        key: machine,
        title: "Outstanding jobs",
        subtitle: `Planned through ${date(through)}`,
        label: title,
        facts: [
          machineFact(machine, description),
          ["Jobs", formatInteger(rows.length)],
          ["Overdue", formatInteger(rows.filter((j) => isOverdue(j, today)).length)],
          hoursFact(rows),
        ],
        columns: machineJobColumns(today),
        items: rowItems(rows, (j) => String(j.operationId)),
      },
    ],
  };
};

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
      ...(op.plannedOn < day ? [bold(`Overdue: planned ${date(op.plannedOn)}`)] : []),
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
            muted(boardWhereText(op.board)),
          ]
        : "—",
  },
];

export interface WorkToPrint {
  readonly day: string;
  readonly lists: ReadonlyArray<WorkToList>;
}

/** Planning › Work-to lists for a day: a sheet per machine, overdue jobs first. */
export const workToSheets = ({ day, lists }: WorkToPrint): ListSheets<RunRow> => ({
  title: `Work-to list ${date(day)}`,
  orientation: "portrait",
  sheets: lists.map((list) => {
    const overdue = list.operations.filter((op) => op.plannedOn < day).length;
    return {
      key: list.code,
      title: "Work-to list",
      subtitle: date(day),
      label: `Work-to list ${list.code} ${date(day)}`,
      facts: [
        machineFact(list.code, list.description),
        ["Jobs", formatInteger(list.operations.length)],
        ...(overdue > 0 ? [["Overdue", formatInteger(overdue)] as const] : []),
        hoursFact(list.operations),
      ],
      columns: workToColumns(list, day),
      items: rowItems(
        list.operations.map((op, i) => ({ n: i + 1, op })),
        ({ op }) => String(op.operationId),
      ),
    };
  }),
});
