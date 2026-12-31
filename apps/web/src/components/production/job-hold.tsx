import { useAtomSet } from "@effect/atom-react";
import type { JobHold } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, CirclePauseIcon, Loader2Icon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { useSharedEdit } from "@/components/shared-edit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import { useAccess } from "@/lib/access";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { holdWorksOrderAtom, productionKey, releaseWorksOrderAtom } from "@/rpc/production";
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

/** "Put on hold": asks why, since the floor sees the reason. `job` null keeps it shut. */
export function HoldJobDialog({
  job,
  onClose,
}: {
  readonly job: HoldableJob | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={job !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[480px]">
        {job && <HoldForm key={job.woNo} job={job} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

const heldFor = (job: HoldableJob) => ({ reason: job.hold?.reason ?? "" });

function HoldForm({ job, onClose }: { readonly job: HoldableJob; readonly onClose: () => void }) {
  const holdJob = useAtomSet(holdWorksOrderAtom, { mode: "promiseExit" });
  const [reason, setReason] = useState(job.hold?.reason ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shared = useSharedEdit({
    record: job,
    valuesOf: heldFor,
    values: { reason },
    onValues: (theirs) => theirs.reason !== undefined && setReason(theirs.reason),
    fields: { reason: { name: "Reason", show: (text) => text } },
  });

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (reason.trim() === "") return;
    setBusy(true);
    setError(null);
    const exit = await holdJob({
      payload: {
        woNo: job.woNo,
        reason: reason.trim(),
        opened: { reason: shared.opened.hold?.reason ?? null },
      },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${job.woNo} is on hold`);
      onClose();
    } else {
      setError(describeFailure(exit));
      shared.refused();
    }
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{job.hold ? "Change why it is on hold" : "Put job on hold"}</DialogTitle>
        <DialogDescription>
          Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
        </DialogDescription>
      </DialogHeader>
      <p className="text-sm">
        Nobody can start it on the tablets until it is released. It keeps its place in the plan, and
        a timer already running on it carries on until it is stopped.
      </p>
      <Field>
        <FieldLabel htmlFor="hold-reason">Reason</FieldLabel>
        <Textarea
          id="hold-reason"
          required
          maxLength={300}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="What it waits for. The tablets show this."
        />
      </Field>
      {shared.notice}
      {error && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy || reason.trim() === ""}>
          {busy && <Loader2Icon className="animate-spin" />}
          {job.hold ? "Save reason" : "Put on hold"}
        </Button>
      </DialogFooter>
    </form>
  );
}
