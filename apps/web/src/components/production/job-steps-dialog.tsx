import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { itemNumber, type JobOperation, type Machine, type WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AlertCircleIcon, RouteIcon, XIcon } from "lucide-react";
import { useId, useState } from "react";
import { toast } from "sonner";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { styleAtom } from "@/rpc/estimating";
import { machinesAtom, productionKey, setJobStepsAtom } from "@/rpc/production";
import { jobsWithoutRouteAtom } from "@/rpc/queues";
import { setSpecRouteMutation, specQuery, specsKey } from "@/rpc/specs";
import { describeFailure } from "./status";

/**
 * Giving a job with no steps its whole route in one save: press the machines in the order the
 * work goes through them. The same steps can go on the item, so its next orders have them, and
 * on the item's other jobs that have none.
 */

interface JobRef {
  readonly woNo: number;
  readonly specNo: string | null;
  readonly versionNo: number | null;
}

/** A step as the item or the style has it, with its own times; a machine pressed has only its code. */
interface Step {
  readonly machineCode: string;
  readonly operationCode?: string | null;
  readonly setupMinutes?: number;
  readonly runSpeed?: number;
  readonly operators?: number;
  readonly outsideProcessCode?: string | null;
  readonly piece?: "outer" | "inner";
}

export function JobStepsDialog({
  job,
  onClose,
}: {
  /** The job to give steps; null closes the dialog. */
  readonly job: JobRef | null;
  readonly onClose: () => void;
}) {
  return (
    <Dialog open={job !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        {job && <JobStepsForm job={job} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  );
}

function JobStepsForm({ job, onDone }: { readonly job: JobRef; readonly onDone: () => void }) {
  const { canCall } = useAccess();
  const save = useAtomSet(setJobStepsAtom, { mode: "promiseExit" });
  const machinesResult = useAtomValue(machinesAtom);
  const { specNo, versionNo } = job;
  const itemResult = useAtomValue(
    queryIf(specNo !== null && canCall("getSpec"), () =>
      specQuery(specNo ?? "", versionNo ?? undefined),
    ),
  );
  const item = AsyncResult.isSuccess(itemResult) ? itemResult.value : null;
  const styleId = item?.styleId ?? null;
  const styleResult = useAtomValue(
    queryIf(styleId !== null && canCall("getStyle"), () => styleAtom(styleId ?? 0)),
  );
  const style = AsyncResult.isSuccess(styleResult) ? styleResult.value : null;
  const waitingResult = useAtomValue(
    queryIf(canCall("listJobsWithoutRoute"), () => jobsWithoutRouteAtom),
  );
  const others = (AsyncResult.isSuccess(waitingResult) ? (waitingResult.value ?? []) : [])
    .filter((j) => j.woNo !== job.woNo && specNo !== null)
    .filter((j) => j.specNo === specNo && j.versionNo === versionNo)
    .map((j) => j.woNo);

  const [steps, setSteps] = useState<ReadonlyArray<Step & { readonly key: number }>>([]);
  const [nextKey, setNextKey] = useState(1);
  const [find, setFind] = useState("");
  const [toItem, setToItem] = useState(true);
  // Other jobs change only when asked to.
  const [toOthers, setToOthers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ids = useId();

  const add = (added: ReadonlyArray<Step>) => {
    setSteps((now) => [...now, ...added.map((step, i) => ({ ...step, key: nextKey + i }))]);
    setNextKey((n) => n + added.length);
  };
  const machines = AsyncResult.isSuccess(machinesResult)
    ? [...machinesResult.value].sort((a, b) => a.code.localeCompare(b.code))
    : [];
  const shown = machines.filter((m) => matches(m, find));
  const canSaveToItem = specNo !== null && item !== null && !item.archived;
  const itemHas = item !== null && item.route.length > 0;

  const submit = async () => {
    const [first, ...rest] = steps.map(({ key: _, ...step }, i) => ({
      ...step,
      seq: (i + 1) * 10,
    }));
    if (!first) return setError("Press the machines the job goes through, in order.");
    setError(null);
    setBusy(true);
    const also = toOthers ? others : [];
    const saveToItem = canSaveToItem && !itemHas && toItem;
    const exit = await save({
      payload: { woNos: [job.woNo, ...also], steps: [first, ...rest], saveToItem },
      reactivityKeys: [productionKey, specsKey],
    });
    setBusy(false);
    if (Exit.isFailure(exit)) return setError(describeFailure(exit));
    toast.success(
      `Steps added to job ${[job.woNo, ...also].join(", ")}${saveToItem ? " and to the item" : ""}`,
      { description: "Planned on their suggested days, back from the due date." },
    );
    onDone();
  };

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Set the steps of job {job.woNo}</DialogTitle>
        <DialogDescription>
          Press the machines in the order the work goes through them. Each step takes its machine's
          standard setup, speed and crew, and goes on its suggested day.
        </DialogDescription>
      </DialogHeader>

      <div className="flex min-h-9 flex-wrap items-center gap-1.5" data-testid="chosen-steps">
        {steps.length === 0 ? (
          <span className="text-muted-foreground text-sm">No steps chosen yet.</span>
        ) : (
          steps.map((step, i) => (
            <span
              key={step.key}
              className="bg-muted inline-flex items-center gap-1 rounded-md py-1 pr-1 pl-2 text-sm"
            >
              <span className="text-muted-foreground tabular">{i + 1}</span>
              <span className="font-mono font-medium">{step.machineCode}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-5"
                aria-label={`Take out step ${i + 1}, ${step.machineCode}`}
                onClick={() => setSteps((now) => now.filter((s) => s.key !== step.key))}
              >
                <XIcon className="size-3" />
              </Button>
            </span>
          ))
        )}
      </div>

      {steps.length === 0 && (itemHas || (style?.route.length ?? 0) > 0) && (
        <div className="flex flex-wrap gap-2">
          {itemHas && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => add(item.route.map(stepOf))}
            >
              Use the item's: {item.route.map((op) => op.machineCode).join(", ")}
            </Button>
          )}
          {style && style.route.length > 0 && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => add(style.route.map(stepOf))}
            >
              Use style {style.styleNo}'s: {style.route.map((op) => op.machineCode).join(", ")}
            </Button>
          )}
        </div>
      )}

      <Input
        value={find}
        onChange={(e) => setFind(e.target.value)}
        placeholder="Find a machine"
        aria-label="Find a machine"
      />
      <div className="grid max-h-64 grid-cols-2 gap-1.5 overflow-y-auto sm:grid-cols-3">
        {shown.map((m) => (
          <Button
            key={m.code}
            type="button"
            variant="outline"
            className="h-auto min-w-0 justify-start gap-2 px-2 py-1.5 text-left"
            aria-label={`Add ${m.code} ${m.description}`}
            onClick={() => add([{ machineCode: m.code }])}
          >
            <span className="font-mono text-xs font-semibold">{m.code}</span>
            <span className="text-muted-foreground min-w-0 truncate text-xs font-normal">
              {m.description}
            </span>
          </Button>
        ))}
        {AsyncResult.isSuccess(machinesResult) && shown.length === 0 && (
          <p className="text-muted-foreground col-span-full py-4 text-center text-sm">
            No machine matches “{find}”.
          </p>
        )}
      </div>

      {canSaveToItem && !itemHas && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-item`}
            checked={toItem}
            onCheckedChange={(on) => setToItem(on === true)}
          />
          <Label htmlFor={`${ids}-item`} className="leading-snug font-normal">
            Save these steps to item {itemNumber(item.specNo, item.versionNo)} too: it has none, so
            its next order would come with none either
          </Label>
        </div>
      )}
      {others.length > 0 && (
        <div className="flex items-start gap-2">
          <Checkbox
            id={`${ids}-others`}
            checked={toOthers}
            onCheckedChange={(on) => setToOthers(on === true)}
          />
          <Label htmlFor={`${ids}-others`} className="leading-snug font-normal">
            Also the item's other {others.length === 1 ? "job" : "jobs"} with no steps:{" "}
            {others.join(", ")}
          </Label>
        </div>
      )}

      {error !== null && (
        <div
          role="alert"
          className="bg-critical-soft text-critical-ink flex items-start gap-2 rounded-lg px-3 py-2 text-sm"
        >
          <AlertCircleIcon className="mt-0.5 size-4 shrink-0" />
          {error}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
        <Button type="button" onClick={() => void submit()} disabled={busy || steps.length === 0}>
          Save steps
        </Button>
      </DialogFooter>
    </div>
  );
}

const matches = (m: Machine, find: string) =>
  `${m.code} ${m.description}`.toLowerCase().includes(find.trim().toLowerCase());

const stepOf = (op: Omit<Step, "key">): Step => ({
  machineCode: op.machineCode,
  ...(op.operationCode === undefined ? {} : { operationCode: op.operationCode }),
  ...(op.setupMinutes === undefined ? {} : { setupMinutes: op.setupMinutes }),
  ...(op.runSpeed === undefined ? {} : { runSpeed: op.runSpeed }),
  ...(op.operators === undefined ? {} : { operators: op.operators }),
  ...(op.outsideProcessCode === undefined ? {} : { outsideProcessCode: op.outsideProcessCode }),
  ...(op.piece === undefined ? {} : { piece: op.piece }),
});

/** What makes two routes the same: the machines in order, the work on each and who does it. */
export const routeKey = (
  ops: ReadonlyArray<
    Pick<JobOperation, "seq" | "machineCode" | "operationCode" | "outsideProcessCode">
  >,
) =>
  [...ops]
    .sort((a, b) => a.seq - b.seq)
    .map((op) => `${op.machineCode}/${op.operationCode ?? ""}/${op.outsideProcessCode ?? ""}`)
    .join(" ");

type RouteStep = Pick<JobOperation, "seq" | "machineCode" | "operationCode" | "outsideProcessCode">;

/**
 * How a job's steps differ from its item's when the machines are the same, which the list of
 * machines can't show: "JLP does PRT on this job and PLN on the item." Null when the machines
 * differ, and the two lists say it.
 */
export const stepsDiffer = (
  item: ReadonlyArray<RouteStep>,
  job: ReadonlyArray<RouteStep>,
): string | null => {
  const inOrder = (ops: ReadonlyArray<RouteStep>) => [...ops].sort((a, b) => a.seq - b.seq);
  const ours = inOrder(job);
  const theirs = inOrder(item);
  if (
    ours.length !== theirs.length ||
    ours.some((op, i) => op.machineCode !== theirs[i]?.machineCode)
  ) {
    return null;
  }
  const work = (op: RouteStep) =>
    [
      op.operationCode ?? "no operation",
      op.outsideProcessCode && `${op.outsideProcessCode} outside`,
    ]
      .filter(Boolean)
      .join(", ");
  return ours
    .flatMap((op, i) => {
      const other = theirs[i]!;
      return work(op) === work(other)
        ? []
        : [`${op.machineCode} does ${work(op)} on this job and ${work(other)} on the item.`];
    })
    .join(" ");
};

/**
 * Says when the job's steps are not the item's, so the next order would come with the item's old
 * ones, and saves the job's to the item. Nothing for a job whose steps are the item's.
 */
export function StepsToItem({ job }: { readonly job: WorksOrder }) {
  const { can, canCall } = useAccess();
  const { specNo, versionNo } = job;
  const wanted =
    specNo !== null &&
    versionNo !== null &&
    job.operations.length > 0 &&
    job.status !== "cancelled" &&
    can("production.edit") &&
    canCall("setSpecRoute");
  const result = useAtomValue(queryIf(wanted, () => specQuery(specNo ?? "", versionNo ?? 1)));
  const save = useAtomSet(setSpecRouteMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const item = AsyncResult.isSuccess(result) ? result.value : null;
  // An earlier version is not what repeats are made to.
  if (!wanted || !item || item.archived || item.versionNo !== item.latestVersion) return null;
  if (routeKey(job.operations) === routeKey(item.route)) return null;
  const machines = (ops: ReadonlyArray<{ readonly seq: number; readonly machineCode: string }>) =>
    [...ops]
      .sort((a, b) => a.seq - b.seq)
      .map((op) => op.machineCode)
      .join(", ");
  const words = stepsDiffer(item.route, job.operations);

  const onSave = async () => {
    setBusy(true);
    const exit = await save({
      payload: {
        specNo: item.specNo,
        versionNo: item.versionNo,
        seen: item.revisions.route,
        route: job.operations.map((op) => ({ ...stepOf(op), seq: op.seq })),
      },
      reactivityKeys: [specsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Item ${itemNumber(item.specNo, item.versionNo)} has this job's steps`, {
        description: "Its next jobs copy them. Jobs already raised keep theirs.",
      });
    } else {
      toast.error("Couldn't change the item's steps", { description: describeFailure(exit) });
    }
  };

  return (
    <div
      role="note"
      aria-label="Steps differ from the item"
      className="bg-info-soft text-info-ink mt-3 flex flex-wrap items-center gap-3 rounded-xl px-4 py-3 text-sm"
    >
      <RouteIcon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-60 flex-1">
        {item.route.length === 0
          ? "The item has no steps, so its next order would come with none. "
          : words !== null
            ? `${words} The item's next order copies its own steps.`
            : `The item's steps are different (${machines(item.route)}), and its next order copies those. `}
        {(item.route.length === 0 || words === null) && <>This job: {machines(job.operations)}.</>}
      </span>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void onSave()}>
        Save these steps to the item too
      </Button>
    </div>
  );
}
