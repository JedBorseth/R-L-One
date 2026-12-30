import { useAtomSet } from "@effect/atom-react";
import { listChanges, type SpecChanges, type SpecDetail } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { TriangleAlertIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { markSpecCheckedMutation, specsKey } from "@/rpc/specs";
import { isSpecEditable } from "./spec-readiness";

/*
 * An item changed in place once it is approved, live or superseded (docs/departures.md, "An
 * item is edited in place"): who may, what the change reaches, and what it leaves to check.
 */

/** Whether this person may change a version's design: any version, with `prices.edit`. */
export function useCanEditDesign(): (spec: SpecDetail) => boolean {
  const { can, canCall } = useAccess();
  return (spec) =>
    !spec.archived && canCall("updateSpecVersion") && (isSpecEditable(spec) || can("prices.edit"));
}

const jobsText = (jobs: ReadonlyArray<number>) =>
  `Job${jobs.length === 1 ? "" : "s"} ${listChanges(jobs.map(String))}`;

/** What saving a change to what is made, or to the price unit, does to work already in hand. */
export const changeReaches = (spec: SpecDetail, changes: SpecChanges): string => {
  const { jobsToStart, jobsStarted, boardPoNos } = spec.inUse;
  const said: Array<string> = [];
  if (changes.made.length > 0) {
    if (jobsToStart.length > 0) {
      const one = jobsToStart.length === 1;
      said.push(
        `${jobsText(jobsToStart)}, not started, ${one ? "follows" : "follow"} the change and ${one ? "its printed job sheet is" : "their printed job sheets are"} void`,
      );
    }
    said.push(
      jobsStarted.length > 0
        ? `${jobsText(jobsStarted)}, already started, and papers already sent stay as they were`
        : "finished jobs and papers already sent stay as they were",
    );
  }
  if (changes.asks.includes("price unit")) {
    said.push("new orders are priced by the new unit, and orders already entered keep theirs");
  }
  const sentence = said.join("; ");
  const board =
    changes.board.length > 0 && boardPoNos.length > 0
      ? ` Board is on order for them on PO ${listChanges(boardPoNos.map(String))}: check it is still right.`
      : "";
  return sentence === ""
    ? board.trim()
    : `${sentence[0]?.toUpperCase()}${sentence.slice(1)}.${board}`;
};

/**
 * Above the edit window's buttons when an ordered version's design changes: what it affects,
 * the reason, and a new version as the other way to do it.
 */
export function InPlaceNotice({
  spec,
  changes,
  reason,
  onReason,
  onNewVersion,
}: {
  readonly spec: SpecDetail;
  readonly changes: SpecChanges;
  readonly reason: string;
  readonly onReason: (reason: string) => void;
  /** Null when this version can't be the start of a new one. */
  readonly onNewVersion: (() => void) | null;
}) {
  return (
    <section
      aria-label="Changing an ordered item"
      className="bg-warning-soft text-warning-ink grid items-end gap-x-6 gap-y-2.5 border-t px-5 py-3 text-sm lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]"
    >
      <div>
        <p className="font-medium">
          This item has been ordered: you are changing its {listChanges(changes.asks)}.
        </p>
        <p className="mt-0.5">{changeReaches(spec, changes)}</p>
      </div>
      <div className="flex items-end gap-2">
        <div className="grid min-w-0 flex-1 gap-1.5">
          <Label htmlFor="change-reason">Reason</Label>
          <Input
            id="change-reason"
            className="bg-background text-foreground"
            value={reason}
            maxLength={500}
            onChange={(e) => onReason(e.target.value)}
            placeholder="Customer asked for a deeper box"
          />
        </div>
        {onNewVersion && (
          <Button
            type="button"
            variant="outline"
            className="text-foreground"
            onClick={onNewVersion}
          >
            Save as a new version
          </Button>
        )}
      </div>
    </section>
  );
}

const SINCE = {
  costing: {
    text: "since the costing and prices were worked out",
    fix: "Cost it again, or mark it still right.",
    done: "Costing marked still right",
  },
  route: {
    text: "since the route was set",
    fix: "Change the route, or mark it still right. Jobs already raised keep their own steps.",
    done: "Route marked still right",
  },
} as const;

/** On the item when its design changed after its costing or route was worked out. */
export function OutdatedNotice({
  spec,
  part,
}: {
  readonly spec: SpecDetail;
  readonly part: "costing" | "route";
}) {
  const { canCall } = useAccess();
  const mark = useAtomSet(markSpecCheckedMutation, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const canEdit = useCanEditDesign()(spec) && canCall("markSpecChecked");
  const changed = spec.outdated[part];
  if (changed.length === 0) return null;
  const words = SINCE[part];
  const check = async () => {
    setBusy(true);
    const exit = await mark({
      payload: { specNo: spec.specNo, versionNo: spec.versionNo, part },
      reactivityKeys: [specsKey],
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) toast.success(words.done);
    else toast.error("Couldn't mark it", { description: describeExit(exit) });
  };
  return (
    <div
      role="status"
      aria-label={part === "costing" ? "Costing out of date" : "Route out of date"}
      className="bg-warning-soft text-warning-ink flex items-start gap-2 rounded-lg px-3 py-2.5 text-sm"
    >
      <TriangleAlertIcon className="mt-0.5 size-4 shrink-0" />
      <div>
        <p>
          The {listChanges(changed)} changed {words.text}. {words.fix}
        </p>
        {canEdit && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-foreground mt-2"
            disabled={busy}
            onClick={() => void check()}
          >
            Still right
          </Button>
        )}
      </div>
    </div>
  );
}
