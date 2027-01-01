import type { WorksOrderStatus } from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import { StatusBadge, type Tone } from "@/components/app/page";
import type { FacetOption } from "@/components/data-table/features";
import { describeCause, describeError, entityName } from "@/lib/errors";
import { daysBetween, formatDue, todayIso } from "@/lib/format";
import { describePartNo } from "@/lib/units";
import { cn } from "@/lib/utils";

export const worksOrderStatusLabel: Record<WorksOrderStatus, string> = {
  open: "Open",
  in_progress: "In progress",
  complete: "Complete",
  cancelled: "Cancelled",
};

export const worksOrderStatusTone: Record<WorksOrderStatus, Tone> = {
  open: "neutral",
  in_progress: "info",
  complete: "success",
  cancelled: "neutral",
};

export const worksOrderStatusOptions: ReadonlyArray<FacetOption> = (
  ["open", "in_progress", "complete", "cancelled"] as const
).map((value) => ({ value, label: worksOrderStatusLabel[value] }));

export const isOutstanding = (status: WorksOrderStatus) =>
  status === "open" || status === "in_progress";

export function WorksOrderStatusBadge({ status }: { readonly status: WorksOrderStatus }) {
  return (
    <StatusBadge
      tone={worksOrderStatusTone[status]}
      className={cn(status === "cancelled" && "line-through decoration-1")}
    >
      {worksOrderStatusLabel[status]}
    </StatusBadge>
  );
}

/**
 * An unfinished job whose order line has shipped in full, from stock or another job, or was closed
 * short: there is nothing to make, only to complete.
 */
export function ShippedBadge({
  closedShort = false,
}: {
  readonly closedShort?: boolean | undefined;
}) {
  return (
    <span
      title={`Its order ${closedShort ? "was closed short" : "has shipped in full"}. Open the job to cancel it, or to complete it, so it leaves Production.`}
    >
      <StatusBadge tone="info">{closedShort ? "Order closed short" : "Order shipped"}</StatusBadge>
    </span>
  );
}

/** The same on a planning card, where there is room for a tag only. */
export function OrderShippedTag({ shipped }: { readonly shipped: boolean | undefined }) {
  if (!shipped) return null;
  return (
    <span
      data-whole=""
      title="Nothing is left to ship on its order. Open the job to cancel it, or to complete it."
      className="bg-info-soft text-info-ink shrink-0 rounded px-1 text-[10px] font-semibold"
    >
      Shipped
    </span>
  );
}

/** Late jobs are critical, jobs due within two days a warning; finished jobs are quiet. */
export const dueTone = (dueOn: string, status: WorksOrderStatus, today = todayIso()) => {
  if (!isOutstanding(status)) return "neutral" as const;
  const days = daysBetween(today, dueOn);
  if (days < 0) return "critical" as const;
  if (days <= 2) return "warning" as const;
  return "neutral" as const;
};

export const dueText: Record<"neutral" | "warning" | "critical", string> = {
  neutral: "text-muted-foreground",
  warning: "text-warning-ink",
  critical: "text-critical-ink",
};

/** "in 3 days" / "2 days late", coloured by urgency, for an outstanding job. */
export function DueLabel({
  dueOn,
  status,
  className,
}: {
  readonly dueOn: string;
  readonly status: WorksOrderStatus;
  readonly className?: string;
}) {
  const tone = dueTone(dueOn, status);
  return (
    <span className={cn("text-xs font-medium", dueText[tone], className)}>
      {isOutstanding(status) ? formatDue(dueOn) : "—"}
    </span>
  );
}

/** A thin progress bar; `value` is 0–1. */
export function Meter({
  value,
  tone = "brand",
  className,
  label,
}: {
  readonly value: number;
  readonly tone?: "brand" | "success" | "info" | "serious" | "critical" | "muted";
  readonly className?: string;
  readonly label?: string;
}) {
  const pct = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0)) * 100;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pct)}
      className={cn("bg-muted relative h-1.5 w-full overflow-hidden rounded-full", className)}
    >
      <div
        className={cn(
          "h-full rounded-full transition-[width] duration-500",
          tone === "brand" && "bg-brand",
          tone === "success" && "bg-success",
          tone === "info" && "bg-info",
          tone === "serious" && "bg-serious",
          tone === "critical" && "bg-critical",
          tone === "muted" && "bg-muted-foreground/40",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/** A friendly sentence for a failed production mutation (the contract's tagged errors). */
export const describeFailure = (exit: Exit.Exit<unknown, unknown>): string => {
  if (Exit.isSuccess(exit)) return "";
  const found = Cause.findError(exit.cause);
  const error = Result.isSuccess(found) ? found.success : undefined;
  if (error && typeof error === "object" && "_tag" in error) {
    const e = error as { _tag: string } & Record<string, unknown>;
    switch (e._tag) {
      case "NotFound":
        return `That ${entityName(e.entity)} no longer exists. Reload and try again.`;
      case "InvalidState":
        return capitalise(String(e.message ?? "That change isn't allowed right now."));
      case "ValidationFailed":
        return capitalise(String(e.message ?? "Some values aren't valid."));
      case "AlreadyExists":
        return "Something already sits at that place on the route. Reload and try again.";
      case "JobRouteChanged":
        return describeError(error);
      case "UnknownReference":
        return `Unknown ${String(e.field)
          .replace(/([A-Z])/g, " $1")
          .toLowerCase()} “${String(e.value)}”.`;
      case "InsufficientStock":
        return `Only ${String(e.available)} of ${describePartNo(String(e.partNo))} is free (asked for ${String(e.requested)}).`;
    }
  }
  return describeCause(exit.cause);
};

const capitalise = (s: string) => (s ? s[0]?.toUpperCase() + s.slice(1) : s);
