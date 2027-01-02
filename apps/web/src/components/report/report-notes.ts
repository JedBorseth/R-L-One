import {
  type EfficiencyLine,
  hasNoSpeed,
  type JobProfitLine,
  type PurchaseOrderBookLine,
} from "@rl-one/domain";
import { leftOutOfTotal } from "@/components/purchasing/po-meta";
import { formatInteger, formatMoney, formatNumber } from "@/lib/format";
import { jobCostGap } from "@/lib/job-cost-gap";

/**
 * What a report's figures leave out: an input that is missing (a machine's rate, a price, a
 * cost, an exchange rate) and what it does to the totals. One wording for the screen, the CSV and
 * the printed copy (`ReportNotes`, `ReportPrint.notes`), so no copy reads as if nothing were
 * missing.
 */
export interface ReportNote {
  readonly text: string;
  /** Machines whose setup puts it right: named after the text, each a link on screen. */
  readonly machines?: ReadonlyArray<string>;
}

/** The note as plain text, for the CSV and the printed copy. */
export const noteText = ({ text, machines }: ReportNote) =>
  machines === undefined ? text : `${text} ${machines.join(", ")}.`;

/** "1 line has", "1,200 lines have". */
export const counted = (n: number, one: string, many: string) =>
  `${formatInteger(n)} ${n === 1 ? one : many}`;

const distinct = (codes: ReadonlyArray<string>) => [...new Set(codes)].sort();

/** A note, when there is something left out to note. */
export const noteIf = (
  missing: boolean,
  text: string,
  machines?: ReadonlyArray<string>,
): ReadonlyArray<ReportNote> => (missing ? [{ text, ...(machines ? { machines } : {}) }] : []);

/** Labour costed at $0.00 because the machine has no hourly rate. */
export const noLabourRateNotes = (
  machineCodes: ReadonlyArray<string>,
  /** What the missing labour does to this report's figures. */
  so: string,
) => {
  const machines = distinct(machineCodes);
  return noteIf(
    machines.length > 0,
    `${counted(machines.length, "machine has", "machines have")} no labour rate, so ${so}. Set the rate in Setup, Machines:`,
    machines,
  );
};

/** Lines whose step has no run speed: no standard time to value or measure. */
export const noSpeedNotes = (lines: ReadonlyArray<EfficiencyLine>) => {
  const without = lines.filter(hasNoSpeed);
  return noteIf(
    without.length > 0,
    `${counted(without.length, "line shows a dash and is", "lines show a dash and are")} left out of the efficiency totals: the steps had no run speed, so there is no standard time to measure against. Set one in Setup, Machines:`,
    distinct(without.map((l) => l.machineCode)),
  );
};

/** Jobs with nothing booked to them, with costs that look short, or with labour at no rate. */
export const jobProfitNotes = (rows: ReadonlyArray<JobProfitLine>): ReadonlyArray<ReportNote> => {
  const none = rows.filter((l) => l.actualCost === null).length;
  const short = rows.filter((l) => jobCostGap(l) !== null).length;
  return [
    ...noteIf(
      none > 0,
      none === rows.length
        ? "No costs recorded: nothing was booked to these jobs, so their profit isn't known."
        : `${counted(none, "job has", "jobs have")} no costs recorded. The actual cost and gross profit totals leave ${none === 1 ? "it" : "them"} out; the sales total doesn't.`,
    ),
    ...noteIf(
      short > 0,
      `${counted(short, "job looks", "jobs look")} short of costs, so ${short === 1 ? "its margin" : "their margins"} and the totals may read too high. The Check column says why: book the material or time on the job.`,
    ),
    ...noLabourRateNotes(
      rows.flatMap((l) => l.noRateMachines),
      "the time booked on them costs $0.00 here and the profit reads too high",
    ),
  ];
};

/** What a total of PO lines leaves out; none for staff who see no costs. */
export const purchaseOrderNotes = (
  lines: ReadonlyArray<PurchaseOrderBookLine>,
): ReadonlyArray<ReportNote> => {
  const { noPriceLines: noPrice, noRatePos: noRate } = leftOutOfTotal(lines);
  return [
    ...noteIf(
      noPrice > 0,
      `${counted(noPrice, "line has", "lines have")} no price, so the total is short by what ${noPrice === 1 ? "it costs" : "they cost"}. Put the price on the PO line.`,
    ),
    ...noteIf(
      noRate > 0,
      `${counted(noRate, "PO is", "POs are")} in another currency with no exchange rate, so the C$ total leaves ${noRate === 1 ? "it" : "them"} out. Set the rate on the PO.`,
    ),
  ];
};

/** Rows whose C$ value isn't known for want of an exchange rate. */
export const noExchangeRateNotes = (without: number, what: readonly [string, string]) =>
  noteIf(
    without > 0,
    `${counted(without, `${what[0]} is`, `${what[1]} are`)} in another currency with no exchange rate, so the C$ totals leave ${without === 1 ? "it" : "them"} out. Enter the rate on the purchase order.`,
  );

/** Stock held at $0.00 that should have a cost, and parts not listed. */
export const valuationNotes = (
  valuation: {
    readonly lines: ReadonlyArray<unknown>;
    readonly lineCount?: number;
    readonly noCostLines: number;
    readonly datedLater: number;
  },
  noCostOnly: boolean,
): ReadonlyArray<ReportNote> => {
  const { noCostLines, datedLater } = valuation;
  const listed = valuation.lines.length;
  const all = valuation.lineCount ?? listed;
  return [
    ...noteIf(
      listed < all,
      `First ${formatNumber(listed)} of ${formatNumber(all)} parts listed. The totals cover all of them: narrow the filters to list the rest.`,
    ),
    ...noteIf(
      noCostLines > 0 && !noCostOnly,
      `${counted(noCostLines, "part holds", "parts hold")} stock at no cost, so the total is short by what it is worth.`,
    ),
    ...noteIf(
      datedLater !== 0 && !noCostOnly,
      `BOLs and other documents dated after this day ${datedLater < 0 ? "take off" : "add"} ${formatMoney(Math.abs(datedLater))}. The stock list's quantities already count them; this value does from their date.`,
    ),
  ];
};
