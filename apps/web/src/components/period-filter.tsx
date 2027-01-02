import { useHydrated } from "@tanstack/react-router";
import { useId } from "react";
import { Choice } from "@/components/choice";
import { Label } from "@/components/ui/label";
import { type Period, periodDays, periodLabels, periodOf, periods } from "@/lib/periods";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";

/**
 * Sets a From and a To together, and names the period they are now. `onClear` adds a choice for
 * every date.
 */
export function PeriodFilter({
  from,
  to,
  onChange,
  onClear,
  label = "Period",
  week = true,
  compact = false,
}: {
  readonly from: string | undefined;
  readonly to: string | undefined;
  readonly onChange: (days: { readonly from: string; readonly to: string }) => void;
  readonly onClear?: () => void;
  /** For a screen with two pairs of dates. */
  readonly label?: string;
  /** False where nobody works by the week. */
  readonly week?: boolean;
  /** For a toolbar: small, its name read out only. */
  readonly compact?: boolean;
}) {
  const id = useId();
  const today = useToday();
  // Some screens start from this device's date, so the period can differ from the server's: empty
  // until the browser takes over.
  const hydrated = useHydrated();
  const all = onClear !== undefined && !from && !to;
  return (
    <div className={cn("grid gap-1.5", compact && "contents")}>
      <Label htmlFor={id} className={cn(compact && "sr-only")}>
        {label}
      </Label>
      <Choice
        id={id}
        size={compact ? "sm" : "default"}
        className="w-32"
        placeholder="Other dates"
        value={!hydrated ? "unread" : all ? "all" : (periodOf(from, to, today) ?? "")}
        onChange={(next) => {
          // The select reports "" when the dates stop being a period.
          if (next === "all") onClear?.();
          else if (next !== "") onChange(periodDays(next as Period));
        }}
        options={[
          onClear && ["all", "All dates"],
          ...periods.map((p) => (week || p !== "week") && ([p, periodLabels[p]] as const)),
        ]}
      />
    </div>
  );
}
