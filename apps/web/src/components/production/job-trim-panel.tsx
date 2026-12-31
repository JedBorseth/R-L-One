import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { normalisePoRef, poRefText, type WorksOrder } from "@rl-one/domain";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ScissorsIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Panel } from "@/components/app/page";
import { FormAlert } from "@/components/stock/form-alert";
import {
  type JobTrimBoard,
  MoveToTrimDialog,
  type TrimFrom,
} from "@/components/stock/move-to-trim-dialog";
import { mutationErrorMessage } from "@/components/stock/rpc-errors";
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
import { useAccess } from "@/lib/access";
import { formatDate, formatNumber } from "@/lib/format";
import { describeSheets, parseBoardPartNo } from "@/lib/units";
import { queryIf } from "@/rpc/allowed";
import { productionKey } from "@/rpc/production";
import { jobTrimAtom, markRackTrimAtom, stockKey, unmarkRackTrimAtom } from "@/rpc/stock";

/** The POs a job's board came from, oldest issue first (null = PO unknown). */
export const jobBoardPos = (job: WorksOrder): ReadonlyArray<string | null> => {
  const seen = new Map<string, string | null>();
  for (const issue of [...job.materialIssues].sort((a, b) => a.id - b.id)) {
    if (!issue.isBoard || issue.trim || issue.quantity <= 0) continue;
    seen.set(issue.poRef ?? "", issue.poRef);
  }
  return [...seen.values()];
};

/** The sheet a job ran on: the last board issued to it, else the one its item names. */
const jobTrimBoard = (job: WorksOrder): JobTrimBoard => {
  const issued = job.materialIssues
    .filter((i) => i.isBoard && !i.trim && i.quantity > 0)
    .reduce<WorksOrder["materialIssues"][number] | null>(
      (last, i) => (last === null || i.id > last.id ? i : last),
      null,
    );
  const sheet = parseBoardPartNo(issued?.partNo);
  return {
    partId: issued?.partId ?? job.boardPartId,
    partNo: issued?.partNo ?? null,
    width16ths: sheet?.deckle16ths ?? job.sheetWidth16ths,
    length16ths: sheet?.chop16ths ?? job.sheetLength16ths,
  };
};

/**
 * A job's trim (docs/departures.md, "Trim is reused at $0"): the board POs its sheets came
 * from, rack trim it used (uncounted, with the PO on the load tag) and leftovers moved to trim
 * from it. Used rack trim counts as the job having its board.
 */
export function JobTrimPanel({ job }: { readonly job: WorksOrder }) {
  const { canCall } = useAccess();
  const trim = AsyncResult.getOrElse(
    useAtomValue(queryIf(canCall("getJobTrim"), () => jobTrimAtom(job.woNo))),
    () => null,
  );
  const unmark = useAtomSet(unmarkRackTrimAtom, { mode: "promiseExit" });
  const [marking, setMarking] = useState(false);
  const [moving, setMoving] = useState<TrimFrom | null>(null);
  const pos = jobBoardPos(job);
  const trimPos = [
    ...new Map(
      job.materialIssues.filter((i) => i.trim && i.quantity > 0).map((i) => [i.poRef, i.poRef]),
    ).values(),
  ];
  const open = job.status !== "cancelled";
  const canMark = canCall("markRackTrim") && open;
  const canMove = canCall("moveToTrim") && job.boardRequiredQty !== null;

  if (trim === null && pos.length === 0) return null;
  return (
    <Panel
      title="Board POs and trim"
      description="Where the job's sheets came from, for recall tracing."
      action={
        <div className="flex flex-wrap gap-1.5">
          {canMark && (
            <Button variant="outline" size="sm" onClick={() => setMarking(true)}>
              Used rack trim
            </Button>
          )}
          {canMove && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                setMoving({
                  kind: "job",
                  woNo: job.woNo,
                  board: jobTrimBoard(job),
                  poRefs: pos,
                })
              }
            >
              <ScissorsIcon />
              Move leftovers to trim
            </Button>
          )}
        </div>
      }
    >
      <dl className="grid gap-2 text-sm">
        <div className="flex flex-wrap gap-x-2">
          <dt className="text-muted-foreground">Sheets from</dt>
          <dd>{pos.length === 0 ? "No board issued yet" : pos.map(poRefText).join(", ")}</dd>
        </div>
        {trimPos.length > 0 && (
          <div className="flex flex-wrap gap-x-2">
            <dt className="text-muted-foreground">Trim ($0) from</dt>
            <dd>{trimPos.map(poRefText).join(", ")}</dd>
          </div>
        )}
        {trim !== null && trim.rackTrim.length > 0 && (
          <div className="grid gap-1">
            <dt className="text-muted-foreground">Used rack trim (not counted)</dt>
            {trim.rackTrim.map((r) => (
              <dd key={r.id} className="flex flex-wrap items-center gap-2">
                {poRefText(r.poRef)}
                <span className="text-muted-foreground text-xs">
                  {formatDate(r.createdAt)}
                  {r.createdByName ? ` · ${r.createdByName}` : ""}
                  {r.note ? ` · ${r.note}` : ""}
                </span>
                {canMark && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-6 px-1.5"
                    aria-label={`Take off rack trim ${poRefText(r.poRef)}`}
                    onClick={async () => {
                      const exit = await unmark({
                        payload: { id: r.id },
                        reactivityKeys: [stockKey, productionKey],
                      });
                      if (Exit.isFailure(exit)) toast.error(mutationErrorMessage(exit.cause));
                    }}
                  >
                    <XIcon />
                  </Button>
                )}
              </dd>
            ))}
          </div>
        )}
        {trim !== null && trim.movedToTrim.length > 0 && (
          <div className="grid gap-1">
            <dt className="text-muted-foreground">Leftovers moved to trim</dt>
            {trim.movedToTrim.map((m) => (
              <dd key={m.id}>
                {formatNumber(m.quantity)} × {describeSheets(m)} · {poRefText(m.poRef)}
                <span className="text-muted-foreground text-xs"> · {formatDate(m.createdAt)}</span>
              </dd>
            ))}
          </div>
        )}
      </dl>
      <RackTrimDialog woNo={job.woNo} pos={pos} open={marking} onOpenChange={setMarking} />
      <MoveToTrimDialog from={moving} onOpenChange={(o) => !o && setMoving(null)} />
    </Panel>
  );
}

function RackTrimDialog({
  woNo,
  pos,
  open,
  onOpenChange,
}: {
  readonly woNo: number;
  readonly pos: ReadonlyArray<string | null>;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="gap-0 p-0 sm:max-w-[440px]">
        {open && <RackTrimBody woNo={woNo} pos={pos} onDone={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function RackTrimBody({
  woNo,
  pos,
  onDone,
}: {
  readonly woNo: number;
  readonly pos: ReadonlyArray<string | null>;
  readonly onDone: () => void;
}) {
  const mark = useAtomSet(markRackTrimAtom, { mode: "promiseExit" });
  const [poRef, setPoRef] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setError(null);
    if (!unknown && poRef.trim() === "") {
      return setError("Enter the PO from the load tag, or tick PO unknown.");
    }
    setSaving(true);
    const exit = await mark({
      payload: {
        woNo,
        poRef: unknown ? null : normalisePoRef(poRef),
        ...(note.trim() ? { note: note.trim() } : {}),
      },
      reactivityKeys: [stockKey, productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Job ${woNo} marked as using rack trim`, {
        description: "No stock count changes.",
      });
      onDone();
    } else {
      setError(mutationErrorMessage(exit.cause));
    }
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <DialogHeader className="border-b px-6 pt-6 pb-4">
        <DialogTitle>Used rack trim</DialogTitle>
        <DialogDescription>
          The job ran (all or partly) on trim from the rack. Rack trim is never counted: no stock
          moves and nothing is costed. The PO keeps recall tracing whole, and the job no longer
          shows as waiting for board.
        </DialogDescription>
      </DialogHeader>
      <div className="grid gap-5 px-6 py-5">
        <Field>
          <FieldLabel htmlFor="rack-po">PO on the load tag</FieldLabel>
          <Input
            id="rack-po"
            placeholder={pos[0] ? `e.g. ${pos[0]}` : "e.g. 70012"}
            disabled={unknown}
            value={poRef}
            onChange={(e) => setPoRef(e.target.value)}
          />
          <div className="flex items-center gap-2 text-sm">
            <Checkbox
              id="rack-unknown"
              checked={unknown}
              onCheckedChange={(v) => setUnknown(v === true)}
            />
            <label htmlFor="rack-unknown">PO unknown</label>
          </div>
          <FieldDescription>
            Mark each PO separately if the trim came from more than one.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor="rack-note">Note (optional)</FieldLabel>
          <Input id="rack-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <FormAlert message={error} />
      </div>
      <DialogFooter className="bg-muted/30 border-t px-6 py-4">
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          Mark used rack trim
        </Button>
      </DialogFooter>
    </form>
  );
}
