import type { SalesOrderStatus, SalesOrderType } from "@rl-one/domain";
import { CircleCheckIcon, CircleDashedIcon, CircleSlashIcon } from "lucide-react";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { daysBetween, formatInteger, todayIso } from "@/lib/format";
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

/** What an order says in place of Complete while a load of it was short, refused or came back. */
const NOT_ALL_DELIVERED = "Shipped, not all delivered";

export function OrderStatusBadge({
  status,
  late,
  undelivered = false,
  closedShort = false,
}: {
  readonly status: SalesOrderStatus;
  /** An open order or line past its due date shows as late. */
  readonly late?: boolean;
  /** Not all that shipped arrived (`SalesOrder.undelivered`). */
  readonly undelivered?: boolean;
  /** The line, or one of the order's, ended with some of it never to ship (`isClosedShort`). */
  readonly closedShort?: boolean;
}) {
  if (status === "complete" && undelivered) {
    return (
      <StatusBadge tone="warning" wrap className="min-w-32">
        {NOT_ALL_DELIVERED}
      </StatusBadge>
    );
  }
  if (closedShort) return <StatusBadge tone="neutral">{CLOSED_SHORT}</StatusBadge>;
  if (status === "open" && late) return <StatusBadge tone="warning">Late</StatusBadge>;
  return <StatusBadge tone={statusTone[status]}>{orderStatusLabel[status]}</StatusBadge>;
}

/** A line still to ship past its next due date. */
export const isLateLine = (line: {
  readonly status: SalesOrderStatus;
  readonly nextDueOn: string | null;
}) =>
  line.status === "open" && line.nextDueOn !== null && daysBetween(todayIso(), line.nextDueOn) < 0;

/** What it says of an order, in the CSV. */
export const orderStatusText = (order: {
  readonly status: SalesOrderStatus;
  readonly undelivered: boolean;
  readonly closedShort: boolean;
}) =>
  order.status === "complete" && order.undelivered
    ? NOT_ALL_DELIVERED
    : order.closedShort
      ? CLOSED_SHORT
      : orderStatusLabel[order.status];

interface ShippedLine {
  readonly status: SalesOrderStatus;
  readonly quantity: number;
  readonly despatchedQty: number;
}

/** What a line says in place of Complete when it was closed with less shipped than was ordered. */
const CLOSED_SHORT = "Closed short";

/** The line is closed with some of it never to ship: nothing is outstanding, but not all shipped. */
export const isClosedShort = (line: ShippedLine) =>
  line.status === "complete" && line.despatchedQty < line.quantity;

/** "100 of 125": how much of a line closed short shipped. */
export const shippedOf = (line: Omit<ShippedLine, "status">) =>
  `${formatInteger(line.despatchedQty)} of ${formatInteger(line.quantity)}`;

/** What `OrderStatusBadge` says of a line, for sorting and the CSV. */
export const orderLineStatusText = (line: Parameters<typeof isLateLine>[0] & ShippedLine) =>
  isLateLine(line) ? "Late" : isClosedShort(line) ? CLOSED_SHORT : orderStatusLabel[line.status];

export const orderTypeLabel: Record<SalesOrderType, string> = {
  sales_and_works: "Make & sell",
  works_only: "Make only",
  sales_only: "Sell from stock",
  bought_in: "Bought in",
  stock: "Stock",
};

/** A percentage as staff read it: 99.6 is 99, and only all of it is 100. */
export const wholePercent = (pct: number) => (pct >= 100 ? 100 : Math.min(Math.round(pct), 99));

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
      aria-valuenow={wholePercent(pct)}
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
