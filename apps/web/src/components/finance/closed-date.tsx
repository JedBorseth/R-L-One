import { useAtomValue } from "@effect/atom-react";
import { type AccountingPeriod, periodName } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { formatDate, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { accountingCalendarAtom } from "@/rpc/finance";

/** Whether a date box holds a whole day (yyyy-mm-dd). */
export const isDay = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day);

/** The accounting calendar; null while loading, with none, and for who can't see it. */
function useCalendar() {
  const allowed = useAccess().canCall("getAccountingCalendar");
  const result = useAtomValue(queryIf(allowed, () => accountingCalendarAtom));
  return AsyncResult.isSuccess(result) ? result.value : null;
}

/** The open accounting period; null with no calendar, while loading, and for who can't see it. */
export const useOpenPeriod = (): AccountingPeriod | null => useCalendar()?.current ?? null;

/** Whether a day (yyyy-mm-dd) is in a closed period. Today never counts as one. */
export const inClosedPeriod = (open: AccountingPeriod | null, day: string) =>
  open !== null && isDay(day) && day < open.startsOn && day < todayIso();

/**
 * Under a date field: the day typed is in a closed accounting period. The server refuses it,
 * except on a supplier's document (`supplier`), which keeps the date and counts in the open one.
 */
export function ClosedDateNote({
  date,
  supplier = false,
  className,
}: {
  readonly date: string;
  readonly supplier?: boolean;
  readonly className?: string;
}) {
  const open = useOpenPeriod();
  if (open === null || !inClosedPeriod(open, date)) return null;
  return (
    <p role="status" className={cn("text-warning-ink text-xs", className)}>
      {supplier
        ? `${formatDate(date)} is in a closed month. The date stays on it, for the due date and your records, and it counts in ${periodName(open)}, from ${formatDate(open.startsOn)}.`
        : `${formatDate(date)} is in a closed month, whose figures can't change: use ${formatDate(open.startsOn)} or later.`}
    </p>
  );
}

/** The month a day is in, as staff say it: "January 2027". */
const monthOf = (day: string) => {
  const startsOn = `${day.slice(0, 7)}-01`;
  const last = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)), 0));
  return periodName({ startsOn, endsOn: last.toISOString().slice(0, 10) });
};

/** The months, in order, of the days after the last account year made. */
export const monthsWithoutPeriod = (lastDay: string | null, days: ReadonlyArray<string>) =>
  lastDay === null
    ? []
    : [
        ...new Map(
          days
            .filter((day) => isDay(day) && day > lastDay)
            .sort()
            .map((day) => [day.slice(0, 7), monthOf(day)]),
        ).values(),
      ];

/**
 * The year of the last of these days when next year's calendar would not reach it, so more than one
 * year is to be made; null when next year is enough.
 */
export const yearsNeededTo = (nextYearEnds: string | null, days: ReadonlyArray<string>) => {
  const last = days.filter(isDay).sort().at(-1);
  return nextYearEnds !== null && last !== undefined && last > nextYearEnds
    ? last.slice(0, 4)
    : null;
};

/**
 * Beside a document's date: no account year has been made for it yet. It can still be saved: it
 * counts in no period until the year is made, which puts it in its own.
 */
export function NoPeriodNote({
  dates,
  className,
}: {
  readonly dates: ReadonlyArray<string>;
  readonly className?: string;
}) {
  const mayCreate = useAccess().canCall("createNextAccountingYear");
  const calendar = useCalendar();
  const months = monthsWithoutPeriod(calendar?.years.at(-1)?.endsOn ?? null, dates);
  if (months.length === 0) return null;
  const upTo = yearsNeededTo(calendar?.nextYear?.endsOn ?? null, dates);
  return (
    <p
      role="status"
      aria-label="No accounting period"
      className={cn("text-warning-ink text-xs", className)}
    >
      There is no accounting period for {months.join(", ")}
      {upTo === null ? ": " : `. Account years up to ${upTo} are needed: `}
      {mayCreate ? "create " : "ask accounting to create "}
      {upTo === null ? "next year" : "them"} in{" "}
      {mayCreate ? (
        // Out of the way of Tab, which goes from the date to the next box.
        <Link
          to="/finance/calendar"
          target="_blank"
          tabIndex={-1}
          className="underline underline-offset-2"
        >
          Accounting periods
        </Link>
      ) : (
        "Accounting periods"
      )}
      . Until then it counts in no period; making the year puts it in the right one.
    </p>
  );
}

/** On an issued document dated in a closed period: what can't be done to it, and what to do instead. */
export function ClosedDocumentNote({
  date,
  children,
}: {
  readonly date: string;
  readonly children: string;
}) {
  if (!inClosedPeriod(useOpenPeriod(), date)) return null;
  return (
    <p
      role="status"
      aria-label="Dated in a closed month"
      className="bg-warning-soft text-warning-ink rounded-md px-3 py-2 text-sm"
    >
      It is dated {formatDate(date)}, in a closed month, whose figures can't change. {children}
    </p>
  );
}
