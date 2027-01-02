import { useAtomRefresh, useAtomSet } from "@effect/atom-react";
import type { WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { productionKey, reorderJobOperationsAtom, worksOrderQuery } from "@/rpc/production";
import { movedTo, sorted } from "./job-rules";
import { describeFailure } from "./status";

/**
 * A job's steps in route order, and changing that order. The new order shows straight away and
 * goes back if the server refuses it.
 */
export function useStepOrder(job: WorksOrder) {
  const reorder = useAtomSet(reorderJobOperationsAtom, { mode: "promiseExit" });
  const refresh = useAtomRefresh(worksOrderQuery(job.woNo));
  const inOrder = useMemo(() => sorted(job.operations), [job.operations]);
  const [asked, setAsked] = useState<{ from: string; to: ReadonlyArray<number> } | null>(null);
  const [saving, setSaving] = useState(false);
  const ids = inOrder.map((op) => op.id);
  // What was asked for, until the job comes back changed.
  const shown = asked?.from === ids.join() ? asked.to : ids;
  const ops = shown.flatMap((id) => inOrder.find((op) => op.id === id) ?? []);

  const move = async (at: number, to: number) => {
    const op = ops[at];
    const next = movedTo(shown, at, to);
    const [from, first] = [ids[0], next[0]];
    if (saving || !op || from === undefined || first === undefined || at === to) return;
    setAsked({ from: ids.join(), to: next });
    setSaving(true);
    const exit = await reorder({
      payload: { woNo: job.woNo, from: [from, ...ids.slice(1)], to: [first, ...next.slice(1)] },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    const place = op.outsideProcessCode ?? op.machineCode;
    if (Exit.isSuccess(exit)) {
      const planned = new Map(inOrder.map((o) => [o.id, o.plannedOn]));
      const notes = [
        exit.value.some((o) => o.plannedOn !== planned.get(o.id))
          ? "Planned days follow the new order."
          : "",
        job.jobSheetPrintedAt === null
          ? ""
          : "The printed job sheet has the old order: reprint it.",
      ].filter(Boolean);
      toast.success(`${place} is now step ${to + 1} of ${ops.length}`, {
        description: notes.join(" ") || `Job ${job.woNo}`,
      });
    } else {
      setAsked(null);
      // Someone else may have changed the route: show it as it is.
      refresh();
      toast.error(`Couldn't move ${place}`, { description: describeFailure(exit) });
    }
  };
  return { ops, move, saving };
}
