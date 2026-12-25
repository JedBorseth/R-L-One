import { useAtomSet } from "@effect/atom-react";
import type { SpecSample, SpecSampleJob, SpecSampleMaking } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as Exit from "effect/Exit";
import { FactoryIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { JobLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { date, formatInteger } from "@/lib/format";
import { productionKey } from "@/rpc/production";
import { makeSpecSampleMutation, specSamplesKey } from "@/rpc/specs";

export const sampleMakingLabel: Record<SpecSampleMaking, string> = {
  to_make: "To make",
  being_made: "Being made",
  made: "Made",
};

const makingTone: Record<SpecSampleMaking, Tone> = {
  to_make: "warning",
  being_made: "info",
  made: "success",
};

/** Where a job still being made is: "2 of 5 made · next on FFG". */
const jobProgress = (job: SpecSampleJob) =>
  [
    `${formatInteger(job.madeQty)} of ${formatInteger(job.quantity)} made`,
    ...(job.status === "complete" || job.nextMachineCode === null
      ? []
      : [job.nextMachineCode === "outwork" ? "with a supplier" : `next on ${job.nextMachineCode}`]),
  ].join(" · ");

/**
 * How far making a sample has got: its job and where that is, or the button that raises the
 * job. Blank for a sample answered without one.
 */
export function SampleMaking({ sample }: { readonly sample: SpecSample }) {
  const { canCall } = useAccess();
  if (sample.making === null) return <>—</>;
  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex items-center gap-2">
        <StatusBadge tone={makingTone[sample.making]}>
          {sampleMakingLabel[sample.making]}
        </StatusBadge>
        {sample.job !== null && (
          <span className="text-sm" data-whole>
            Job <JobLink woNo={sample.job.woNo} />
          </span>
        )}
      </div>
      {sample.job !== null ? (
        <span className="text-muted-foreground text-xs">{jobProgress(sample.job)}</span>
      ) : (
        canCall("makeSpecSample") && <MakeSampleButton sample={sample} />
      )}
    </div>
  );
}

/** Raises the job that makes a pending sample. A second press finds the first one's job. */
function MakeSampleButton({ sample }: { readonly sample: SpecSample }) {
  const make = useAtomSet(makeSpecSampleMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const onMake = async () => {
    setBusy(true);
    const exit = await make({
      payload: { id: sample.id },
      reactivityKeys: [specSamplesKey, productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit) && exit.value.job !== null) {
      toast.success(`Job ${exit.value.job.woNo} raised for sample ${sample.sampleNo}`, {
        description: `Item ${itemNumber(sample.specNo, sample.versionNo)}, due ${date(exit.value.job.dueOn)}`,
      });
    } else if (Exit.isFailure(exit)) {
      // Often a list of what the item still needs, so it stays up long enough to read.
      toast.error("Couldn't make the sample", {
        description: describeExit(exit),
        duration: 12_000,
      });
    }
  };
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="h-7"
      disabled={busy}
      onClick={onMake}
      aria-label={`Make sample ${sample.sampleNo} of item ${sample.specNo}`}
    >
      {busy ? <Loader2Icon className="animate-spin" /> : <FactoryIcon />}
      Make sample
    </Button>
  );
}
