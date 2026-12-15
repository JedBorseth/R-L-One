import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { FloorJobActions } from "./job-actions";
import { card } from "./touch";

/** A job with nothing to run on this machine: book its stock and print its labels. */
export function FinishedJob({
  woNo,
  reason,
  onBack,
}: {
  readonly woNo: number;
  /** Why a job that was looked up can't run here; null when it was just finished here. */
  readonly reason: string | null;
  readonly onBack: () => void;
}) {
  return (
    <section
      aria-label={reason === null ? `Job ${woNo} finished` : `Job ${woNo}`}
      className="space-y-4"
    >
      <header className={cn(card, "flex items-start gap-4 p-5")}>
        <Button
          variant="outline"
          className="size-16 shrink-0 rounded-xl"
          aria-label="All jobs"
          onClick={onBack}
        >
          <ArrowLeftIcon className="size-7" />
        </Button>
        <div className="min-w-0 flex-1">
          <h2 className="text-3xl font-semibold tracking-[-0.02em]">
            Job <span className="font-mono">{woNo}</span>
          </h2>
          <p className="text-muted-foreground mt-1 text-xl">
            {reason ?? "Finished on this machine."}
          </p>
        </div>
      </header>
      <FloorJobActions woNo={woNo} />
    </section>
  );
}
