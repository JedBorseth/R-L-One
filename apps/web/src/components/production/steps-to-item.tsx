import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { itemNumber, type JobOperation, type WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { RouteIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/lib/access";
import { queryIf } from "@/rpc/allowed";
import { setSpecRouteMutation, specQuery, specsKey } from "@/rpc/specs";
import type { Step } from "./job-steps-dialog";
import { describeFailure } from "./status";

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

export const stepOf = (op: Omit<Step, "key">): Step => ({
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
