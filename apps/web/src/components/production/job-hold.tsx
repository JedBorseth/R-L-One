import type { JobHold } from "@rl-one/domain";
import { CirclePauseIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productionKey, releaseWorksOrderAtom } from "@/rpc/production";
import { holdText } from "./job-hold-text";
import { JobNotice } from "./job-notice";
import { useToldChange } from "./use-told-change";

/** What the dialog and the banner need of a job. */
export interface HoldableJob {
  readonly woNo: number;
  readonly customerName: string | null;
  readonly partNo: string;
  readonly hold?: JobHold | null | undefined;
}

/** Why a job is held, on a planning card. */
export function HoldLine({
  hold,
  className,
}: {
  readonly hold: JobHold | null | undefined;
  readonly className?: string;
}) {
  if (!hold) return null;
  return (
    <span
      data-hold=""
      title={holdText(hold)}
      className={cn("text-critical-ink block truncate font-semibold", className)}
    >
      <CirclePauseIcon className="mr-1 inline size-3 align-[-2px]" aria-hidden />
      {holdText(hold)}
    </span>
  );
}

/** Takes a job off hold, and says so. */
export function useReleaseJob() {
  const release = useToldChange(releaseWorksOrderAtom, [productionKey], "Couldn't release the job");
  return (woNo: number) => release({ woNo }, `Job ${woNo} is off hold`);
}

/** On a held job's page: why, since when, and the button that releases it. */
export function JobHoldNotice({ job }: { readonly job: HoldableJob }) {
  const release = useReleaseJob();
  const [busy, setBusy] = useState(false);
  const canRelease = useAccess().canCall("releaseWorksOrder");
  if (!job.hold) return null;
  const { heldBy, heldOn } = job.hold;
  return (
    <JobNotice
      tone="critical"
      icon={CirclePauseIcon}
      aria-label="Job on hold"
      action={
        canRelease && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await release(job.woNo);
              setBusy(false);
            }}
          >
            {busy && <Loader2Icon className="animate-spin" />}
            Release job
          </Button>
        )
      }
    >
      <span className="font-medium">{holdText(job.hold)}</span>
      <span className="block">
        Held {heldBy ? `by ${heldBy} ` : ""}on {formatDate(heldOn)}. It can't be started on the
        tablets until it is released.
      </span>
    </JobNotice>
  );
}
