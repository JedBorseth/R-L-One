import { useAtomSet } from "@effect/atom-react";
import type { IsoDate, MergeableJob, WorksOrder } from "@rl-one/domain";
import { useNavigate } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import { AlertCircleIcon, Loader2Icon, SplitIcon } from "lucide-react";
import { type FormEvent, Fragment, useId, useState } from "react";
import { toast } from "sonner";
import { useDirtyDialog } from "@/components/confirm";
import { JobLink } from "@/components/links";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDate, formatInteger } from "@/lib/format";
import { mergeWorksOrdersAtom, productionKey, splitWorksOrderAtom } from "@/rpc/production";
import { canCancel } from "./job-plan-dialogs";
import { describeFailure } from "./status";

/** Splitting a job nobody has started in two, and merging such jobs back into one. */

/**
 * The job's quantity can still move to or from another job: nothing was done on it, and it is
 * not tied to a kit or a sample. The server checks its board and outside work too.
 */
export const canChangeShape = (job: WorksOrder) =>
  canCancel(job) && job.kitWoNo === null && job.sample === null;

function ServerError({ message }: { readonly message: string | null }) {
  if (message === null) return null;
  return (
    <div
      role="alert"
      className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
    >
      <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
      {message}
    </div>
  );
}

/** Where the rest of a split job is being made, or where a merged job went. */
export function JobSplitNotice({ job }: { readonly job: WorksOrder }) {
  // A job raised for goods sent back points at the job that made them, but was never part of it:
  // `RedoNotice` says what it is.
  const splitFrom = job.redoFor?.source === "return" ? null : job.splitFrom;
  if (job.mergedInto === null && splitFrom === null && job.splitJobs.length === 0) return null;
  return (
    <div
      role="status"
      aria-label="Split job"
      className="bg-info-soft text-info-ink flex items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <SplitIcon className="size-4 shrink-0" />
      <span className="flex-1">
        {job.mergedInto !== null ? (
          <>
            Merged into job <JobLink woNo={job.mergedInto} />, which makes its quantity.
          </>
        ) : splitFrom !== null ? (
          <>
            Split from job <JobLink woNo={splitFrom} />.
            {job.orderNo !== null &&
              ` What it makes is held for order ${job.orderNo} with that job's.`}
          </>
        ) : (
          <>
            Part of this job was split off to{" "}
            {job.splitJobs.map((woNo, i) => (
              <Fragment key={woNo}>
                {i > 0 && ", "}
                job <JobLink woNo={woNo} />
              </Fragment>
            ))}
            .
          </>
        )}
      </span>
    </div>
  );
}

/** "Split job": some of the job's quantity goes onto a new job with the same steps. */
export function SplitJobDialog({
  job,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        {open && <SplitForm job={job} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function SplitForm({ job, onDone }: { readonly job: WorksOrder; readonly onDone: () => void }) {
  const id = useId();
  const split = useAtomSet(splitWorksOrderAtom, { mode: "promiseExit" });
  const [quantity, setQuantity] = useState("");
  const [dueOn, setDueOn] = useState<string>(job.dueOn);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const moved = Number(quantity);
  const valid = Number.isInteger(moved) && moved > 0 && moved < job.quantity;
  useDirtyDialog(quantity !== "" || dueOn !== job.dueOn);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) {
      return setError(
        `Enter a whole number of 1 or more, and fewer than ${formatInteger(job.quantity)}`,
      );
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) return setError("Choose when the new job is due");
    setError(null);
    setBusy(true);
    const exit = await split({
      payload: { woNo: job.woNo, quantity: moved, dueOn: dueOn as IsoDate },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${job.woNo} split`, {
        description: `Job ${exit.value.woNo} makes ${formatInteger(exit.value.quantity)}. Print a job sheet for each.`,
      });
      onDone();
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Split job {job.woNo}</DialogTitle>
        <DialogDescription>
          {job.customerName ?? "Stock job"} · {job.partNo} · {formatInteger(job.quantity)} to make
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel htmlFor={`${id}-quantity`}>Quantity for the new job</FieldLabel>
          <Input
            id={`${id}-quantity`}
            inputMode="numeric"
            autoComplete="off"
            autoFocus
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
          />
          <FieldDescription>
            {valid
              ? `Job ${job.woNo} keeps ${formatInteger(job.quantity - moved)}.`
              : `Job ${job.woNo} keeps the rest.`}
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-due`}>New job due</FieldLabel>
          <Input
            id={`${id}-due`}
            type="date"
            value={dueOn}
            onChange={(e) => setDueOn(e.target.value)}
          />
        </Field>
      </div>
      <p className="text-muted-foreground text-sm">
        The new job has the same steps and notes
        {job.orderNo === null ? "" : `, and is for the same line of order ${job.orderNo}`}. Its
        steps are planned from its due date.
      </p>
      <ServerError message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Split job
        </Button>
      </DialogFooter>
    </form>
  );
}

/** "Merge jobs": other jobs of the same line, or for stock of the same item, join this one. */
export function MergeJobsDialog({
  job,
  candidates,
  open,
  onOpenChange,
}: {
  readonly job: WorksOrder;
  readonly candidates: ReadonlyArray<MergeableJob>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[460px]">
        {open && <MergeForm job={job} candidates={candidates} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function MergeForm({
  job,
  candidates,
  onDone,
}: {
  readonly job: WorksOrder;
  readonly candidates: ReadonlyArray<MergeableJob>;
  readonly onDone: () => void;
}) {
  const id = useId();
  const merge = useAtomSet(mergeWorksOrdersAtom, { mode: "promiseExit" });
  const navigate = useNavigate();
  const [chosen, setChosen] = useState<ReadonlySet<number>>(
    () => new Set(candidates.length === 1 ? [candidates[0]!.woNo] : []),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const others = candidates.filter((c) => chosen.has(c.woNo));
  const total = others.reduce((sum, c) => sum + c.quantity, job.quantity);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (others.length === 0) return setError("Tick the jobs to merge");
    setError(null);
    setBusy(true);
    const exit = await merge({
      payload: { woNo: job.woNo, otherWoNos: others.map((c) => c.woNo) },
      reactivityKeys: [productionKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Merged into job ${exit.value.woNo}`, {
        description: `It makes ${formatInteger(exit.value.quantity)}. The other jobs are cancelled.`,
      });
      onDone();
      // The line's own job is the one kept, which may not be the one on screen.
      if (exit.value.woNo !== job.woNo) {
        void navigate({ to: "/production/$woNo", params: { woNo: String(exit.value.woNo) } });
      }
    } else {
      setError(describeFailure(exit));
    }
  };

  return (
    <form noValidate onSubmit={(e) => void onSubmit(e)} className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Merge jobs with job {job.woNo}</DialogTitle>
        <DialogDescription>
          {job.customerName ?? "Stock job"} · {job.partNo} · {formatInteger(job.quantity)} to make
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-2.5">
        {candidates.map((c) => (
          <div key={c.woNo} className="flex items-center gap-2">
            <Checkbox
              id={`${id}-${c.woNo}`}
              checked={chosen.has(c.woNo)}
              onCheckedChange={(on) => {
                const next = new Set(chosen);
                if (on === true) next.add(c.woNo);
                else next.delete(c.woNo);
                setChosen(next);
              }}
            />
            <Label htmlFor={`${id}-${c.woNo}`} className="font-normal">
              Job {c.woNo} · {formatInteger(c.quantity)} · due {formatDate(c.dueOn)}
            </Label>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-sm">
        One job makes {formatInteger(total)}, due on the earliest of their dates, and the others are
        cancelled.
        {job.orderNo !== null && " The order line keeps its first job."}
      </p>
      <ServerError message={error} />
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy && <Loader2Icon className="animate-spin" />}
          Merge jobs
        </Button>
      </DialogFooter>
    </form>
  );
}
