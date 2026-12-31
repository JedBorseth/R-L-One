import { useAtomValue } from "@effect/atom-react";
import { type AccountingPeriod, periodName } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useAccess } from "@/lib/access";
import { formatDate, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import { accountingCalendarAtom } from "@/rpc/finance";

/** The open accounting period; null with no calendar, while loading, and for who can't see it. */
export function useOpenPeriod(): AccountingPeriod | null {
  const allowed = useAccess().canCall("getAccountingCalendar");
  const result = useAtomValue(queryIf(allowed, () => accountingCalendarAtom));
  return AsyncResult.isSuccess(result) ? (result.value?.current ?? null) : null;
}

/** Whether a day (yyyy-mm-dd) is in a closed period. Today never counts as one. */
export const inClosedPeriod = (open: AccountingPeriod | null, day: string) =>
  open !== null && /^\d{4}-\d{2}-\d{2}$/.test(day) && day < open.startsOn && day < todayIso();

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
