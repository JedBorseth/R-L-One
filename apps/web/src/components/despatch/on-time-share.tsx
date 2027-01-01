import type { ReactNode } from "react";
import { formatInteger, formatPercent, todayIso } from "@/lib/format";

/**
 * The share of deliveries on or before due, as On-time shipping and By shipped line both say it.
 * Nothing after today is counted (`onTimeDeliveries.ts`), so a later **To** date is said to be cut back,
 * and days that haven't started (`onTimeStarted`) have no share.
 */
export function OnTimeShare({
  onTime,
  counted,
  started = true,
  to,
  ahead,
  children,
}: {
  readonly onTime: number;
  readonly counted: number;
  readonly started?: boolean;
  /** The last day asked for. */
  readonly to: string | undefined;
  /** What is listed of days that haven't started, where the screen lists some. */
  readonly ahead?: string;
  /** What the figure counts, where the screen doesn't say so already. */
  readonly children?: ReactNode;
}) {
  if (!started) {
    return (
      <p className="text-muted-foreground text-sm" data-testid="on-time-share">
        These dates haven't started yet, so there is no on-time figure.
        {ahead !== undefined && ` ${ahead}`}
      </p>
    );
  }
  if (counted === 0) return null;
  return (
    <p className="text-muted-foreground text-sm" data-testid="on-time-share">
      <span className="text-foreground font-medium">{formatPercent(onTime / counted)}</span> ·{" "}
      {formatInteger(onTime)} of {formatInteger(counted)} on or before due
      {to !== undefined && to > todayIso() && ", up to today"}
      {children}
    </p>
  );
}
