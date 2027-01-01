import { useId } from "react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { type Period, periodDays, periodLabels, periodOf, periods } from "@/lib/periods";
import { cn } from "@/lib/utils";

/**
 * Sets a From and a To together: this week, this or last month, this or last year. It stands beside
 * the two date boxes of every report and list that has them, and names the period they are now.
 * `onClear` is for a list that can show every date, and adds that choice.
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
  /** Says which dates, on a screen with two pairs. */
  readonly label?: string;
  /** False where nobody works by the week: a tax return. */
  readonly week?: boolean;
  /** In a list's toolbar: small, its name read out only. */
  readonly compact?: boolean;
}) {
  const id = useId();
  const all = onClear !== undefined && !from && !to;
  return (
    <div className={cn("grid gap-1.5", compact && "contents")}>
      <Label htmlFor={id} className={cn(compact && "sr-only")}>
        {label}
      </Label>
      <Select
        value={all ? "all" : (periodOf(from, to) ?? "")}
        onValueChange={(next) => {
          // The select itself reports "" when the dates stop being a period.
          if (next === "all") onClear?.();
          else if (next !== "") onChange(periodDays(next as Period));
        }}
      >
        <SelectTrigger id={id} size={compact ? "sm" : "default"} className="w-32">
          <SelectValue placeholder="Other dates" />
        </SelectTrigger>
        <SelectContent>
          {onClear && <SelectItem value="all">All dates</SelectItem>}
          {periods
            .filter((period) => week || period !== "week")
            .map((period) => (
              <SelectItem key={period} value={period}>
                {periodLabels[period]}
              </SelectItem>
            ))}
        </SelectContent>
      </Select>
    </div>
  );
}
