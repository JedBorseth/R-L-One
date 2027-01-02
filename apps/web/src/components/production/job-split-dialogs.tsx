import type { IsoDate, MergeableJob, WorksOrder } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import { useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { DialogButtons, DialogHead, submits } from "@/components/dialog-parts";
import { InputField } from "@/components/field-box";
import { Refusal } from "@/components/refusal";
import { TickBox } from "@/components/tick-box";
import { formatDate, formatInteger } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { mergeWorksOrdersAtom, productionKey, splitWorksOrderAtom } from "@/rpc/production";
import { FormDialog, type JobDialogProps } from "./job-dialog";
import { describeFailure } from "./status";

/** Splitting a job nobody has started in two, and merging such jobs back into one. */

/** "Split job": some of the job's quantity goes onto a new job with the same steps. */
export const SplitJobDialog = ({ job, ...dialog }: JobDialogProps) => (
  <FormDialog {...dialog} className="sm:max-w-[460px]">
    {(close) => <SplitForm job={job} onDone={close} />}
  </FormDialog>
);

const ToMake = ({ job }: { readonly job: WorksOrder }) => (
  <>
    {job.customerName ?? "Stock job"} · {job.partNo} · {formatInteger(job.quantity)} to make
  </>
);

function SplitForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const id = useId();
  const split = useSave(splitWorksOrderAtom, [productionKey], describeFailure);
  const [quantity, setQuantity] = useState("");
  const [dueOn, setDueOn] = useState<string>(job.dueOn);
  const moved = Number(quantity);
  const valid = Number.isInteger(moved) && moved > 0 && moved < job.quantity;
  useDirtyDialog(quantity !== "" || dueOn !== job.dueOn);

  const submit = async () => {
    if (!valid)
      return split.refuse(
        `Enter a whole number of 1 or more, and fewer than ${formatInteger(job.quantity)}`,
      );
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return split.refuse("Choose when the new job is due");
    const made = await split.run({ woNo: job.woNo, quantity: moved, dueOn: dueOn as IsoDate });
    if (!made) return;
    toast.success(`Job ${job.woNo} split`, {
      description: `Job ${made.value.woNo} makes ${formatInteger(made.value.quantity)}. Print a job sheet for each.`,
    });
    onDone();
  };

  return (
    <form noValidate onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title={<>Split job {job.woNo}</>}>
        <ToMake job={job} />
      </DialogHead>
      <div className="grid gap-4 sm:grid-cols-2">
        <InputField
          id={`${id}-quantity`}
          label="Quantity for the new job"
          hint={
            valid
              ? `Job ${job.woNo} keeps ${formatInteger(job.quantity - moved)}.`
              : `Job ${job.woNo} keeps the rest.`
          }
          inputMode="numeric"
          autoComplete="off"
          autoFocus
          value={quantity}
          onValue={setQuantity}
        />
        <InputField
          id={`${id}-due`}
          label="New job due"
          type="date"
          value={dueOn}
          onValue={setDueOn}
        />
      </div>
      <p className="text-muted-foreground text-sm">
        The new job has the same steps and notes
        {job.orderNo === null ? "" : `, and is for the same line of order ${job.orderNo}`}. Its
        steps are planned from its due date.
      </p>
      <Refusal message={split.error} />
      <DialogButtons onCancel={onDone} save="Split job" busy={split.busy} />
    </form>
  );
}

/** "Merge jobs": other jobs of the same line, or for stock of the same item, join this one. */
export const MergeJobsDialog = ({
  job,
  candidates,
  ...dialog
}: JobDialogProps & { readonly candidates: ReadonlyArray<MergeableJob> }) => (
  <FormDialog {...dialog} className="sm:max-w-[460px]">
    {(close) => <MergeForm job={job} candidates={candidates} onDone={close} />}
  </FormDialog>
);

function MergeForm({
  job,
  candidates,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly candidates: ReadonlyArray<MergeableJob>;
  readonly onDone: () => void;
}) {
  const merge = useSave(mergeWorksOrdersAtom, [productionKey], describeFailure);
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(candidates.length === 1 ? [candidates[0]!.woNo] : []),
  );
  const others = candidates.filter((c) => chosen.has(c.woNo));
  const total = others.reduce((sum, c) => sum + c.quantity, job.quantity);

  const submit = async () => {
    if (others.length === 0) return merge.refuse("Tick the jobs to merge");
    const merged = await merge.run({ woNo: job.woNo, otherWoNos: others.map((c) => c.woNo) });
    if (!merged) return;
    const { woNo, quantity } = merged.value;
    toast.success(`Merged into job ${woNo}`, {
      description: `It makes ${formatInteger(quantity)}. The other jobs are cancelled.`,
    });
    onDone();
    // The line's own job is the one kept, which may not be the one on screen.
    if (woNo !== job.woNo)
      void navigate({ to: "/production/$woNo", params: { woNo: String(woNo) } });
  };

  return (
    <form noValidate onSubmit={submits(submit)} className="grid gap-5">
      <DialogHead title={<>Merge jobs with job {job.woNo}</>}>
        <ToMake job={job} />
      </DialogHead>
      <div className="grid gap-2.5">
        {candidates.map((c) => (
          <TickBox
            key={c.woNo}
            checked={chosen.has(c.woNo)}
            onChange={(on) => {
              const next = new Set(chosen);
              if (on) next.add(c.woNo);
              else next.delete(c.woNo);
              setChosen(next);
            }}
            label={`Job ${c.woNo} · ${formatInteger(c.quantity)} · due ${formatDate(c.dueOn)}`}
          />
        ))}
      </div>
      <p className="text-muted-foreground text-sm">
        One job makes {formatInteger(total)}, due on the earliest of their dates, and the others are
        cancelled.
        {job.orderNo !== null && " The order line keeps its first job."}
      </p>
      <Refusal message={merge.error} />
      <DialogButtons onCancel={onDone} save="Merge jobs" busy={merge.busy} />
    </form>
  );
}
