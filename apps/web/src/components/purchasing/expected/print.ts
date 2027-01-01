import type { ExpectedDelivery } from "@rl-one/domain";
import { businessDate, poLineItemCode, supplierPoRef } from "@rl-one/domain";
import type { ReportColumn } from "@/components/report/report";
import { printTable, type ReportPrint } from "@/components/report/report-print";
import { addDays, date, formatNumber } from "@/lib/format";
import { countWord } from "@/lib/units";
import {
  arrange,
  etaText,
  groupKey,
  groupTitle,
  lateText,
  type Sort,
  statusLabel,
  totalsText,
  unloadText,
  whatText,
} from "./model";

/**
 * Expected deliveries as their PDF prints them: the list's columns as words, without the tick
 * boxes and menus, under a heading per day with late ones first (the list's own order).
 */

const columns: ReadonlyArray<ReportColumn<ExpectedDelivery>> = [
  { header: "ETA", value: etaText },
  { header: "Status", value: (d) => statusLabel(d.status) },
  {
    header: "Supplier",
    className: "whitespace-normal",
    value: (d) => `${d.supplierCode} ${d.supplierName}${d.ourPickup ? " · Our pickup" : ""}`,
  },
  {
    header: "PO",
    value: (d) => {
      const code = poLineItemCode(d);
      return `${d.poNo}/${d.lineNo}${code === null ? "" : ` · ${supplierPoRef(d.poNo, code)}`}`;
    },
  },
  {
    header: "Size / grade or item",
    className: "whitespace-normal max-w-xs",
    value: (d) => whatText(d) || d.partNo || "—",
  },
  {
    header: "To come",
    numeric: true,
    value: (d) => `${formatNumber(d.outstandingQty)} ${countWord(d.unitCode, d.outstandingQty)}`,
  },
  {
    header: "Pallets",
    numeric: true,
    value: (d) => (d.pallets === null ? "—" : d.palletsSet ? String(d.pallets) : `~${d.pallets}`),
  },
  {
    header: "Customer",
    className: "whitespace-normal",
    value: (d) => (d.customerCode ? `${d.customerCode} ${d.customerName ?? ""}`.trim() : "—"),
  },
  {
    header: "Job / runs",
    value: (d) =>
      d.worksOrderNo === null
        ? "—"
        : `${d.worksOrderNo} ${d.jobRunOn ? date(d.jobRunOn) : "not planned"}${d.afterJobRun ? " (after the run)" : ""}`,
  },
  {
    header: "Due",
    value: (d) =>
      `${date(d.dueOn)}${d.daysLate !== null && d.daysLate !== 0 ? ` ${lateText(d.daysLate)}` : ""}`,
  },
  {
    header: "Unload",
    value: (d) => unloadText(d) || (d.jobMachineCode ? `${d.jobMachineCode}?` : "—"),
  },
  {
    header: "Last change",
    className: "whitespace-normal",
    value: (d) =>
      d.changedAt === null
        ? "—"
        : `${d.lastNote ? `"${d.lastNote}" · ` : ""}${d.changedByName ?? "System"}, ${date(businessDate(d.changedAt))}`,
  },
];

/** The list's day groups in its order: late, then each day, then no date. */
const dayRank = (key: string) => (key === "late" ? "0" : key === "none" ? "2" : `1${key}`);

export const expectedDeliveriesPrint = ({
  rows,
  sort,
  today,
  parameters,
}: {
  readonly rows: ReadonlyArray<ExpectedDelivery>;
  readonly sort: Sort;
  readonly today: string;
  readonly parameters: ReadonlyArray<readonly [string, string]>;
}): ReportPrint => {
  const tomorrow = addDays(today, 1);
  return {
    title: "Expected deliveries",
    eyebrow: "Purchasing",
    parameters: [...parameters, ["", rows.length === 0 ? "Nothing expected" : totalsText(rows)]],
    tables: [
      printTable({
        columns,
        rows: arrange(rows, today, sort),
        rowKey: (d) => String(d.poLineId),
        groupBy: {
          key: (d) => dayRank(groupKey(d, today)),
          label: (group) => {
            const first = group[0];
            if (!first) return "";
            return `${groupTitle(groupKey(first, today), today, tomorrow)} · ${totalsText(group)}`;
          },
        },
        empty: "Nothing expected.",
      }),
    ],
  };
};
