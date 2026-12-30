import type { IsoDate } from "@rl-one/domain";
import * as Schema from "effect/Schema";
import { todayIso } from "@/lib/format";

/** The day stock changed, on the dialogs that correct or use it: today unless keyed later. */

export const STOCK_DATE_HINT = "The day it happened. Stock value at a date goes by this.";

/** What is wrong with a day typed for a stock change, or null. */
export const stockDateProblem = (day: string) =>
  !/^\d{4}-\d{2}-\d{2}$/.test(day)
    ? "Enter the day it happened."
    : day > todayIso()
      ? "The day can't be in the future."
      : null;

/** A date field holding such a day. */
export const StockDate = Schema.String.check(
  Schema.makeFilter((day: string) => stockDateProblem(day) === null, {
    message: "Enter the day it happened, today or earlier.",
  }),
);

/** Sent only when it isn't today, so the server's own clock dates the rest. */
export const movedOnPayload = (day: string) =>
  day === todayIso() ? {} : { movedOn: day as IsoDate };
