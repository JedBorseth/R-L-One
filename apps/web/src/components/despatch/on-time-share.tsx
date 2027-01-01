import { onTimeRate, onTimeStarted } from "@rl-one/domain";
import type { ReactNode } from "react";
import {
  addDays,
  formatDate,
  formatInteger,
  formatMonthName,
  formatPercent,
  todayIso,
} from "@/lib/format";

/** "28 carried over from December, still not all shipped": late since before the days from `from`. */
export const carriedOverText = (count: number, from: string) =>
  `${formatInteger(count)} carried over from ${
    from.endsWith("-01") ? formatMonthName(addDays(from, -1)) : `before ${formatDate(from)}`
  }, still not all shipped`;

/**
 * The share of deliveries on or before due, as On-time shipping and By shipped line both say it.
 * Nothing after today is counted (`onTimeDeliveries.ts`), so a later **To** date is said to be cut
 * back. Days that haven't started, or have only lines carried over, have no share (`onTimeRate`).
 */
export function OnTimeShare({
  onTime,
  counted,
  carriedOver = 0,
  from,
  to,
  ahead,
  children,
}: {
  readonly onTime: number;
  readonly counted: number;
  /** Of `counted`, those late since before `from`. */
  readonly carriedOver?: number;
  /** The first day asked for. */
  readonly from: string | undefined;
  /** The last day asked for. */
  readonly to: string | undefined;
  /** What is listed of days that haven't started, where the screen lists some. */
  readonly ahead?: string;
  /** What the figure counts, where the screen doesn't say so already. */
  readonly children?: ReactNode;
}) {
  const started = onTimeStarted(from);
  if (started && counted === 0) return null;
  const rate = onTimeRate(from, { onTime, counted, carriedOver });
  const carried = from !== undefined && carriedOver > 0 && carriedOverText(carriedOver, from);
  return (
    <p className="text-muted-foreground text-sm" data-testid="on-time-share">
      {!started ? (
        <>
          These dates haven't started yet, so there is no on-time figure.
          {ahead !== undefined && ` ${ahead}`}
        </>
      ) : rate === null ? (
        <>No on-time figure: nothing from these dates to count yet. {carried}.</>
      ) : (
        <>
          <span className="text-foreground font-medium">{formatPercent(rate)}</span> ·{" "}
          {formatInteger(onTime)} of {formatInteger(counted)} on or before due
          {to !== undefined && to > todayIso() && ", up to today"}
          {carried && `, with ${carried}`}
          {children}
        </>
      )}
    </p>
  );
}
