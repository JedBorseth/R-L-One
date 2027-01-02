import { useAtomSet } from "@effect/atom-react";
import type { JobHold } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { CirclePauseIcon, Loader2Icon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { productionKey, releaseWorksOrderAtom } from "@/rpc/production";
import { holdText } from "./job-hold-text";
import { describeFailure } from "./status";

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
  const release = useAtomSet(releaseWorksOrderAtom, { mode: "promiseExit" });
  return async (woNo: number) => {
    const exit = await release({ payload: { woNo }, reactivityKeys: [productionKey] });
    if (Exit.isSuccess(exit)) toast.success(`Job ${woNo} is off hold`);
    else toast.error("Couldn't release the job", { description: describeFailure(exit) });
  };
}

/** On a held job's page: why, since when, and the button that releases it. */
export function JobHoldNotice({ job }: { readonly job: HoldableJob }) {
  const release = useReleaseJob();
  const [busy, setBusy] = useState(false);
  const canRelease = useAccess().canCall("releaseWorksOrder");
  if (!job.hold) return null;
  return (
    <div
      role="status"
      aria-label="Job on hold"
      className="bg-critical-soft text-critical-ink flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <CirclePauseIcon className="size-4 shrink-0" />
      <span className="flex-1">
        <span className="font-medium">{holdText(job.hold)}</span>
        <span className="block">
          Held {job.hold.heldBy ? `by ${job.hold.heldBy} ` : ""}on {formatDate(job.hold.heldOn)}. It
          can't be started on the tablets until it is released.
        </span>
      </span>
      {canRelease && (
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
      )}
    </div>
  );
}
