import { arrivesAfterRun } from "@rl-one/domain";
import { formatDate, formatNumber, todayIso } from "@/lib/format";

/** The most a price box takes: past it is a slipped digit, and past what a PO line keeps. */
const MAX_PRICE = 1_000_000;

/** A typed price that can't go on a PO; one left blank can. */
export const isBadPrice = (price: number | undefined) =>
  price !== undefined && !(price >= 0 && price <= MAX_PRICE);

export const badPriceText = "Enter a price per MSF from 0 to 1,000,000, or leave it blank.";

/** Said under a due date that has gone by; null for one that hasn't. */
export const dayPassedText = (dueOn: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(dueOn) && dueOn < todayIso() ? "That day has passed." : null;

/** Said under a job board's due date that comes after the job runs; null for one in time. */
export const afterRunText = (dueOn: string, runsOn: string | null) =>
  /^\d{4}-\d{2}-\d{2}$/.test(dueOn) && runsOn !== null && arrivesAfterRun(dueOn, runsOn)
    ? `The job runs ${formatDate(runsOn)}, before this.`
    : null;

/** Said under a number of sheets far past what the job is short of; null when it isn't. */
export const manyTimesText = (sheets: number | undefined, needed: number) =>
  sheets !== undefined && needed > 0 && sheets >= needed * 3
    ? `That is ${formatNumber(Math.round(sheets / needed))} times the ${formatNumber(needed)} the job needs.`
    : null;
