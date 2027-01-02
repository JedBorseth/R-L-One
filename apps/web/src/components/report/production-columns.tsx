import type { DowntimeLine, ProductionReportLine, WasteLine } from "@rl-one/domain";
import type { ReportColumn, ReportGrouping } from "./report";
import { dateColumn, jobColumn } from "./report-columns";

/** What the production reports say of a booking: who, where, which job. */

/** A booking, or its job on one machine. */
type Job = Pick<ProductionReportLine, "woNo" | "orderNo" | "lineNo" | "partNo" | "customerPo">;
type Booking = Pick<
  ProductionReportLine,
  "day" | "operatorCode" | "operatorName" | "seq" | "operationCode"
>;

/** "ZZOP ZZ Operator"; empty when the booking named nobody. */
export const operatorText = ({ operatorCode, operatorName }: Booking) =>
  operatorCode ? [operatorCode, operatorName].filter(Boolean).join(" ") : "";

/** The step of the job's route: "20 DIE". */
export const stepText = (l: Booking) => [l.seq, l.operationCode].filter(Boolean).join(" ");

export const dayColumn = dateColumn("Date", (l: Booking) => l.day);
export const customerPoColumn: ReportColumn<Pick<Job, "customerPo">> = {
  header: "Customer PO",
  value: (l) => l.customerPo,
  className: "max-w-44 truncate",
};
/** Whose the job is, from the customer's PO to the customer. */
export const orderColumns: ReadonlyArray<
  ReportColumn<Job & Pick<ProductionReportLine, "customerRef" | "customerName">>
> = [
  customerPoColumn,
  { header: "Order", value: (l) => (l.orderNo === null ? "" : `${l.orderNo}/${l.lineNo}`) },
  { header: "Item", value: (l) => l.partNo },
  { header: "Customer ref", value: (l) => l.customerRef, className: "max-w-48 truncate" },
  { header: "Customer", value: (l) => l.customerName ?? "", className: "max-w-48 truncate" },
];

interface OnMachine {
  readonly machineCode: string;
  readonly machineDescription: string;
}

export const machineText = (l: OnMachine) => `${l.machineCode} ${l.machineDescription}`;

export const byMachine: ReportGrouping<OnMachine> = {
  key: (l) => l.machineCode,
  label: (rows) => machineText(rows[0]!),
};
export const byOperator: ReportGrouping<Booking> = {
  key: (l) => l.operatorCode ?? "~",
  label: (rows) => operatorText(rows[0]!) || "No operator named",
};

/** Time lost or scrap made, with the reason booked for it. */
type WithReason = Pick<DowntimeLine, keyof DowntimeLine & keyof WasteLine>;

export const reasonText = (l: WithReason) =>
  l.reasonCode ? (l.reasonDescription ?? l.reasonCode) : "No reason given";

export const reasonColumns: ReadonlyArray<ReportColumn<WithReason>> = [
  dayColumn,
  { header: "Machine", value: (l) => l.machineCode },
  { header: "Reason", value: reasonText },
  { header: "Operator", value: operatorText },
  jobColumn,
  { header: "Op", value: stepText },
  customerPoColumn,
  { header: "Item", value: (l) => l.partNo, className: "max-w-48 truncate" },
];

export const byReason: ReportGrouping<WithReason> = {
  key: (l) => l.reasonCode ?? "~",
  label: (rows) => reasonText(rows[0]!),
};

export const reasonKey = (l: WithReason) =>
  `${l.day}-${l.machineCode}-${l.reasonCode}-${l.operatorCode}-${l.woNo}-${l.seq}`;
