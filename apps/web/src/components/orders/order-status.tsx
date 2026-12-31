import type { SalesOrderStatus, SalesOrderType } from "@rl-one/domain";
import { CircleCheckIcon, CircleDashedIcon, CircleSlashIcon } from "lucide-react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { daysBetween, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";

export const statusTone: Record<SalesOrderStatus, Tone> = {
  open: "info",
  complete: "success",
  cancelled: "neutral",
};

export const orderStatusLabel: Record<SalesOrderStatus, string> = {
  open: "Open",
  complete: "Complete",
  cancelled: "Cancelled",
};

export const orderStatusOptions: ReadonlyArray<FacetOption> = [
  { value: "open", label: "Open", icon: CircleDashedIcon },
  { value: "complete", label: "Complete", icon: CircleCheckIcon },
  { value: "cancelled", label: "Cancelled", icon: CircleSlashIcon },
];

export function OrderStatusBadge({
  status,
  late,
}: {
  readonly status: SalesOrderStatus;
  /** An open order or line past its due date shows as late. */
  readonly late?: boolean;
}) {
  if (status === "open" && late) return <StatusBadge tone="warning">Late</StatusBadge>;
  return <StatusBadge tone={statusTone[status]}>{orderStatusLabel[status]}</StatusBadge>;
}

/** A line still to ship past its next due date. */
export const isLateLine = (line: {
  readonly status: SalesOrderStatus;
  readonly nextDueOn: string | null;
}) =>
  line.status === "open" && line.nextDueOn !== null && daysBetween(todayIso(), line.nextDueOn) < 0;

/** What `OrderStatusBadge` says of a line, for sorting and the CSV. */
export const orderLineStatusText = (line: Parameters<typeof isLateLine>[0]) =>
  isLateLine(line) ? "Late" : orderStatusLabel[line.status];

export const orderTypeLabel: Record<SalesOrderType, string> = {
  sales_and_works: "Make & sell",
  works_only: "Make only",
  sales_only: "Sell from stock",
  bought_in: "Bought in",
  stock: "Stock",
};

/** A slim bar for how much of a line has shipped. */
export function ShippedBar({
  shipped,
  total,
  className,
}: {
  readonly shipped: number;
  readonly total: number;
  readonly className?: string;
}) {
  const pct = total > 0 ? Math.min(100, Math.max(0, (shipped / total) * 100)) : 0;
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      aria-label="Shipped"
      className={cn("bg-muted h-1 w-full overflow-hidden rounded-full", className)}
    >
      <div
        className={cn("h-full rounded-full", pct >= 100 ? "bg-success" : "bg-foreground/70")}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
