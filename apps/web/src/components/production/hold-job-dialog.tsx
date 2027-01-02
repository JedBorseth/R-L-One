import { useState } from "react";
import { toast } from "sonner";
import { DialogButtons, DialogFor, DialogHead, submits } from "@/components/dialog-parts";
import { FieldBox } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { useSharedEdit } from "@/components/shared-edit";
import { Textarea } from "@/components/ui/textarea";
import { useSave } from "@/lib/use-save";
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
    <DialogFor on={job} onClose={onClose} className="sm:max-w-[480px]">
      {(held) => <HoldForm key={held.woNo} job={held} onClose={onClose} />}
    </DialogFor>
  );
}

const heldFor = (job: HoldableJob) => ({ reason: job.hold?.reason ?? "" });

function HoldForm({ job, onClose }: { readonly job: HoldableJob; readonly onClose: () => void }) {
  const save = useSave(holdWorksOrderAtom, [productionKey], describeFailure);
  const [reason, setReason] = useState(job.hold?.reason ?? "");
  const shared = useSharedEdit({
    record: job,
    valuesOf: heldFor,
    values: { reason },
    onValues: (theirs) => theirs.reason !== undefined && setReason(theirs.reason),
    fields: { reason: { name: "Reason", show: (text) => text } },
  });

  const submit = async () => {
    if (reason.trim() === "") return;
    const held = await save.run({
      woNo: job.woNo,
      reason: reason.trim(),
      opened: { reason: shared.opened.hold?.reason ?? null },
    });
    if (!held) return shared.refused();
    toast.success(`Job ${job.woNo} is on hold`);
    onClose();
  };

  return (
    <form onSubmit={submits(submit)} className="grid gap-4">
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
      <Refusal message={save.error} />
      <DialogButtons
        onCancel={onClose}
        save={job.hold ? "Save reason" : "Put on hold"}
        busy={save.busy}
        disabled={reason.trim() === ""}
      />
    </form>
  );
}
