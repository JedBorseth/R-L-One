import {
  businessDate,
  type CsvColumn,
  csvOf,
  DELIVERY_KIND_LABELS,
  type EtaPart,
  EXPECTED_DELIVERY_STATUS_LABELS,
  type ExpectedDelivery,
  type ExpectedDeliveryStatus,
} from "@rl-one/domain";
import type { Tone } from "@/components/app/page";
import { date, formatNumber, inches } from "@/lib/format";

/** Expected deliveries: wording and figures the list, calendar and forklift view share. */

export const PART_LABELS: Record<EtaPart, string> = { am: "AM", pm: "PM" };

export const STATUS_TONES: Record<ExpectedDeliveryStatus, Tone> = {
  not_confirmed: "warning",
  confirmed: "success",
  late: "critical",
  part_received: "info",
};

export const statusLabel = (status: ExpectedDeliveryStatus) =>
  EXPECTED_DELIVERY_STATUS_LABELS[status];

/** "12/23/26 AM", or "No date". */
export const etaText = (d: Pick<ExpectedDelivery, "etaOn" | "etaPart">) =>
  d.etaOn === null ? "No date" : `${date(d.etaOn)}${d.etaPart ? ` ${PART_LABELS[d.etaPart]}` : ""}`;

/** A sheet's width × length in inches (`48" × 80"`), a roll's width, else "". */
export const sizeText = (d: Pick<ExpectedDelivery, "width16ths" | "length16ths">) =>
  d.width16ths === null
    ? ""
    : d.length16ths === null
      ? `${inches(d.width16ths)} roll`
      : `${inches(d.width16ths)} × ${inches(d.length16ths)}`;

/** What is coming, in a few words: size and grade for board, else the line's description. */
export const whatText = (
  d: Pick<ExpectedDelivery, "kind" | "width16ths" | "length16ths" | "boardGrade" | "description">,
) =>
  d.kind === "sheets" || d.kind === "rolls"
    ? [sizeText(d), d.boardGrade ?? ""].filter((s) => s !== "").join(" · ") || d.description
    : d.description;

/** "+3 days" late against the due date, "2 days early", "on time"; "" without both dates. */
export const lateText = (daysLate: number | null) =>
  daysLate === null
    ? ""
    : daysLate === 0
      ? "on time"
      : daysLate > 0
        ? `${daysLate} day${daysLate === 1 ? "" : "s"} late`
        : `${-daysLate} day${daysLate === -1 ? "" : "s"} early`;

/** Where it is unloaded: staging, a machine, or the job's next machine as a hint. */
export const unloadText = (d: ExpectedDelivery) =>
  d.unloadSpot === "staging"
    ? "Staging"
    : d.unloadSpot === "machine"
      ? `Machine ${d.unloadMachineCode ?? ""}`
      : "";

/** What was last said of the ETA, by whom and when; null for one nobody changed. */
export const changeText = (d: ExpectedDelivery) =>
  d.changedAt &&
  `${d.lastNote ? `"${d.lastNote}" · ` : ""}${d.changedByName ?? "System"}, ${date(businessDate(d.changedAt))}`;

/** "~4" for an estimate; null when there is nothing to work it out from. */
export const palletsText = (d: ExpectedDelivery) =>
  d.pallets === null ? null : `${d.palletsSet ? "" : "~"}${d.pallets}`;

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
/** "Wed" for an ISO date. */
export const weekdayOf = (iso: string) => weekday.format(new Date(`${iso}T00:00:00Z`));

/** The list's day groups: late ones first, then each day, then lines with no date. */
export const groupKey = (d: ExpectedDelivery, today: string) =>
  d.etaOn === null ? "none" : d.etaOn < today ? "late" : d.etaOn;

/** What a day group sorts by, in that order. */
export const dayRank = (key: string) => (key === "late" ? "0" : key === "none" ? "2" : `1${key}`);

export const groupTitle = (key: string, today: string, tomorrow: string) =>
  key === "late"
    ? "Late: expected before today, still to come"
    : key === "none"
      ? "No date"
      : `${key === today ? "Today, " : key === tomorrow ? "Tomorrow, " : ""}${weekdayOf(key)} ${date(key)}`;

/** Totals for a set of lines: sheets (board lines' quantity), pallets and lines. */
export const totals = (rows: ReadonlyArray<ExpectedDelivery>) => ({
  lines: rows.length,
  sheets: rows.filter((r) => r.kind === "sheets").reduce((s, r) => s + r.outstandingQty, 0),
  pallets: rows.reduce((s, r) => s + (r.pallets ?? 0), 0),
  unknownPallets: rows.some((r) => r.pallets === null),
});

export const totalsText = (rows: ReadonlyArray<ExpectedDelivery>) => {
  const t = totals(rows);
  return [
    `${t.lines} line${t.lines === 1 ? "" : "s"}`,
    ...(t.sheets > 0 ? [`${formatNumber(t.sheets)} sheets`] : []),
    `${t.unknownPallets ? "at least " : ""}${formatNumber(t.pallets)} pallet${t.pallets === 1 ? "" : "s"}`,
  ].join(" · ");
};

/** How the list sorts inside each day. */
export const SORTS = ["eta", "supplier", "po", "jobRun"] as const;
export type Sort = (typeof SORTS)[number];
export const SORT_LABELS: Record<Sort, string> = {
  eta: "ETA (AM first)",
  supplier: "Supplier",
  po: "PO number",
  jobRun: "Job run date",
};

const partRank = (p: EtaPart | null) => (p === "am" ? 0 : p === "pm" ? 1 : 2);

/** The lines in day groups (late first), sorted inside each day by `sort`. */
export const arrange = (
  rows: ReadonlyArray<ExpectedDelivery>,
  today: string,
  sort: Sort,
): ReadonlyArray<ExpectedDelivery> => {
  const rank = (d: ExpectedDelivery) => dayRank(groupKey(d, today));
  const within = (a: ExpectedDelivery, b: ExpectedDelivery) => {
    switch (sort) {
      case "supplier":
        return a.supplierName.localeCompare(b.supplierName) || a.poNo - b.poNo;
      case "po":
        return a.poNo - b.poNo || a.lineNo - b.lineNo;
      case "jobRun":
        return (a.jobRunOn ?? "9999").localeCompare(b.jobRunOn ?? "9999") || a.poNo - b.poNo;
      default:
        return (
          (a.etaOn ?? "").localeCompare(b.etaOn ?? "") ||
          partRank(a.etaPart) - partRank(b.etaPart) ||
          a.supplierName.localeCompare(b.supplierName) ||
          a.poNo - b.poNo ||
          a.lineNo - b.lineNo
        );
    }
  };
  return [...rows].sort((a, b) => rank(a).localeCompare(rank(b)) || within(a, b));
};

const csvColumns: ReadonlyArray<CsvColumn<ExpectedDelivery>> = [
  { header: "ETA", value: (d) => d.etaOn },
  { header: "AM/PM", value: (d) => (d.etaPart ? PART_LABELS[d.etaPart] : "") },
  { header: "Status", value: (d) => statusLabel(d.status) },
  { header: "Supplier", value: (d) => d.supplierCode },
  { header: "Supplier name", value: (d) => d.supplierName },
  { header: "Our pickup", value: (d) => (d.ourPickup ? "Yes" : "No") },
  { header: "PO", value: (d) => d.poNo },
  { header: "Line", value: (d) => d.lineNo },
  { header: "Kind", value: (d) => DELIVERY_KIND_LABELS[d.kind] },
  { header: "Description", value: (d) => d.description },
  { header: "Width (in)", value: (d) => (d.width16ths === null ? null : d.width16ths / 16) },
  { header: "Length (in)", value: (d) => (d.length16ths === null ? null : d.length16ths / 16) },
  { header: "Grade", value: (d) => d.boardGrade },
  { header: "To come", value: (d) => d.outstandingQty },
  { header: "Unit", value: (d) => d.unitCode },
  { header: "Pallets", value: (d) => d.pallets },
  { header: "Customer", value: (d) => d.customerCode },
  { header: "Customer name", value: (d) => d.customerName },
  { header: "Job", value: (d) => d.worksOrderNo },
  { header: "Job runs", value: (d) => d.jobRunOn },
  { header: "ETA after job run", value: (d) => (d.afterJobRun ? "Yes" : "No") },
  { header: "Due", value: (d) => d.dueOn },
  { header: "Days late", value: (d) => d.daysLate },
  { header: "Unload", value: (d) => unloadText(d) },
  { header: "Last note", value: (d) => d.lastNote },
  { header: "Changed by", value: (d) => d.changedByName },
];

/** The list as CSV, for Excel: every column the screen has, each in its own. */
export const deliveriesCsv = (rows: ReadonlyArray<ExpectedDelivery>) => csvOf(csvColumns, rows);

/** Monday of the week `iso` is in. */
export const mondayOf = (iso: string) => {
  const d = new Date(`${iso}T00:00:00Z`);
  const back = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - back);
  return d.toISOString().slice(0, 10);
};
