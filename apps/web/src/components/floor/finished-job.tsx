import { useAtomValue } from "@effect/atom-react";
import type { JobSheet } from "@rl-one/domain";
import { ArrowLeftIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { jobSheetQuery } from "@/rpc/production";
import { FloorJobActions } from "./job-actions";
import { PrintTagButton, type TagStep } from "./job-print";
import { lastKnown } from "./live";
import { card } from "./touch";

/** The last step of the job finished on these machines: what its production tags are for. */
export const finishedStep = (
  sheet: Pick<JobSheet, "woNo" | "operations">,
  machines: ReadonlyArray<string>,
): TagStep | null => {
  const steps = [...sheet.operations].sort((a, b) => a.seq - b.seq);
  const at = steps.findLastIndex(
    (o) => o.completedAt !== null && o.outsideProcess === null && machines.includes(o.machineCode),
  );
  const step = steps[at];
  if (step === undefined) return null;
  const next = steps[at + 1];
  return {
    woNo: sheet.woNo,
    seq: step.seq,
    remainingQty: 0,
    nextMachineCode:
      next === undefined ? null : next.outsideProcess !== null ? "outwork" : next.machineCode,
  };
};

/**
 * A job with nothing to run on this machine: print the tags for the pallets it made, book its
 * stock and print its labels.
 */
export function FinishedJob({
  woNo,
  reason,
  machines,
  booked,
  onBack,
}: {
  readonly woNo: number;
  /** Why a job that was looked up can't run here; null when it was just finished here. */
  readonly reason: string | null;
  /** The tablet's machines. */
  readonly machines: ReadonlyArray<string>;
  /** The good quantity just booked here, to put on the tags. */
  readonly booked?: number | undefined;
  readonly onBack: () => void;
}) {
  const sheet = lastKnown(useAtomValue(jobSheetQuery(woNo)))?.value ?? null;
  const step = sheet === null ? null : finishedStep(sheet, machines);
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
      {step && <PrintTagButton job={step} quantity={booked} className="min-h-20 w-full text-xl" />}
      <FloorJobActions woNo={woNo} />
    </section>
  );
}
