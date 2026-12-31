import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { LeftoverDisposition, WorksOrderSummary } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Loader2Icon, TruckIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { condensedTable } from "@/components/data-table/condensed";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { queryIf } from "@/rpc/allowed";
import { completeWorksOrderAtom, productionKey, worksOrdersQuery } from "@/rpc/production";
import { describeFailure } from "./status";

/** The most listed, and completed, at once. */
const LIMIT = 200;

const jobsText = (n: number) => `${formatInteger(n)} job${n === 1 ? "" : "s"}`;

/**
 * Open jobs whose orders have shipped in full. They are off the plan and last on the tablets, so
 * this says so and completes the ones ticked together. Nothing while there are none.
 */
export function ShippedJobsNotice() {
  const { canCall } = useAccess();
  const result = useAtomValue(
    queryIf(canCall("listWorksOrders"), () =>
      worksOrdersQuery({ shippedInFull: true, limit: LIMIT }),
    ),
  );
  const [open, setOpen] = useState(false);
  const jobs = AsyncResult.isSuccess(result) ? (result.value ?? []) : [];
  if (jobs.length === 0) return null;
  const count = jobs.length === LIMIT ? `${LIMIT} jobs or more` : jobsText(jobs.length);
  return (
    <div
      role="status"
      aria-label="Shipped jobs"
      className="bg-info-soft text-info-ink flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm"
    >
      <span className="flex items-center gap-2">
        <TruckIcon className="size-4 shrink-0" />
        <span>
          <span className="font-semibold">
            {count} {jobs.length === 1 ? "has" : "have"} shipped in full
          </span>{" "}
          and {jobs.length === 1 ? "is" : "are"} still open.{" "}
          {jobs.length === 1 ? "It is" : "They are"} off the plan, and last on the tablets.
        </span>
      </span>
      {canCall("completeWorksOrder") && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Complete {jobs.length === 1 ? "it" : "them"}…
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-3xl">
          {open && <CompleteShippedForm jobs={jobs} onDone={() => setOpen(false)} />}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function CompleteShippedForm({
  jobs,
  onDone,
}: {
  readonly jobs: ReadonlyArray<WorksOrderSummary>;
  readonly onDone: () => void;
}) {
  const complete = useAtomSet(completeWorksOrderAtom, { mode: "promiseExit" });
  // The jobs there as it opened: one that ships meanwhile comes in unticked.
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => new Set(jobs.map((j) => j.woNo)));
  const [leftover, setLeftover] = useState<LeftoverDisposition>("stock");
  const [reason, setReason] = useState("The order shipped in full");
  const [refused, setRefused] = useState<ReadonlyMap<number, string>>(new Map());
  const [progress, setProgress] = useState<number | null>(null);
  const chosen = jobs.filter((j) => picked.has(j.woNo));

  const submit = async () => {
    const failures = new Map<number, string>();
    let done = 0;
    setRefused(failures);
    for (const [i, job] of chosen.entries()) {
      setProgress(i + 1);
      // One at a time: each settles its own stock, and one refused does not hold back the rest.
      const exit = await complete({
        payload: { woNo: job.woNo, leftover, reason: reason.trim() },
        reactivityKeys: i === chosen.length - 1 ? [productionKey] : [],
      });
      if (Exit.isSuccess(exit)) done += 1;
      else failures.set(job.woNo, describeFailure(exit));
    }
    setProgress(null);
    if (done > 0) toast.success(`${jobsText(done)} complete`);
    if (failures.size === 0) onDone();
    else setRefused(failures);
  };

  return (
    <div className="grid gap-5">
      <DialogHeader>
        <DialogTitle>Complete shipped jobs</DialogTitle>
        <DialogDescription>
          Their orders have nothing left to ship. A complete job takes no more board or production
          until it is reopened.
        </DialogDescription>
      </DialogHeader>
      <div className="max-h-[45vh] overflow-y-auto">
        <Table aria-label="Shipped jobs" className={condensedTable}>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Checkbox
                  aria-label="Tick every job"
                  checked={
                    chosen.length === 0 ? false : chosen.length === jobs.length || "indeterminate"
                  }
                  onCheckedChange={(v) =>
                    setPicked(v === true ? new Set(jobs.map((j) => j.woNo)) : new Set())
                  }
                />
              </TableHead>
              <TableHead>Job</TableHead>
              <TableHead>Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Quantity</TableHead>
              <TableHead className="text-right">Made</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {jobs.map((job) => (
              <TableRow key={job.woNo}>
                <TableCell>
                  <Checkbox
                    aria-label={`Tick job ${job.woNo}`}
                    checked={picked.has(job.woNo)}
                    onCheckedChange={(v) => {
                      const next = new Set(picked);
                      if (v === true) next.add(job.woNo);
                      else next.delete(job.woNo);
                      setPicked(next);
                    }}
                  />
                </TableCell>
                <TableCell>
                  <JobLink woNo={job.woNo} />
                </TableCell>
                <TableCell>
                  {job.orderNo !== null ? orderText({ ...job, orderNo: job.orderNo }) : "Kit part"}
                </TableCell>
                <TableCell>
                  <OneLine>{job.customerName ?? "Stock job"}</OneLine>
                  {refused.has(job.woNo) && (
                    <span role="alert" className="text-critical-ink block text-xs">
                      {refused.get(job.woNo)}
                    </span>
                  )}
                </TableCell>
                <TableCell className="text-right tabular">{formatInteger(job.quantity)}</TableCell>
                <TableCell className="text-right tabular">{formatInteger(job.madeQty)}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field>
          <FieldLabel id="shipped-leftover">Stock left on their pallets</FieldLabel>
          <ToggleGroup
            type="single"
            variant="outline"
            aria-labelledby="shipped-leftover"
            value={leftover}
            onValueChange={(v) => v && setLeftover(v as LeftoverDisposition)}
            className="w-full"
          >
            <ToggleGroupItem value="stock" className="flex-1">
              Put to stock
            </ToggleGroupItem>
            <ToggleGroupItem value="waste" className="flex-1">
              Write off to waste
            </ToggleGroupItem>
          </ToggleGroup>
        </Field>
        <Field>
          <FieldLabel htmlFor="shipped-reason">
            Why, for a job with nothing booked or no board issued
          </FieldLabel>
          <Input
            id="shipped-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={300}
          />
        </Field>
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone}>
          Cancel
        </Button>
        <Button
          disabled={progress !== null || chosen.length === 0 || reason.trim() === ""}
          onClick={() => void submit()}
        >
          {progress !== null && <Loader2Icon className="animate-spin" />}
          {progress === null
            ? `Complete ${jobsText(chosen.length)}`
            : `Completing ${progress} of ${chosen.length}`}
        </Button>
      </DialogFooter>
    </div>
  );
}
