import { useAtomSet } from "@effect/atom-react";
import * as Exit from "effect/Exit";
import { type FormEvent, useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { holdWorksOrderAtom, productionKey } from "@/rpc/production";
import type { HoldableJob } from "./job-hold";
import { describeFailure } from "./status";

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
      <DialogHead title={job.hold ? "Change why it is on hold" : "Put job on hold"}>
        Job {job.woNo} · {job.customerName ?? "Stock job"} · {job.partNo}
      </DialogHead>
      <p className="text-sm">
        Nobody can start it on the tablets until it is released. It keeps its place in the plan, and
        a timer already running on it carries on until it is stopped.
      </p>
      <FieldBox id="hold-reason" label="Reason">
        <Textarea
          id="hold-reason"
          required
          maxLength={300}
          rows={2}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="What it waits for. The tablets show this."
        />
      </FieldBox>
      {shared.notice}
      <Refusal message={error} />
      <DialogButtons
        onCancel={onClose}
        save={job.hold ? "Save reason" : "Put on hold"}
        busy={busy}
        disabled={reason.trim() === ""}
      />
    </form>
  );
}
