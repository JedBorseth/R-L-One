import { useAtomSet } from "@effect/atom-react";
import {
  attachmentUrl,
  businessDate,
  FLOOR_PROBLEM_QUICK_REPLIES,
  FLOOR_PROBLEM_REPLY_MAX,
  FLOOR_PROBLEM_STATUS_LABELS,
  type FloorProblem,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { CameraIcon } from "lucide-react";
import { useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { agoText, timeText, useNow } from "@/components/forklift/model";
import { JobLink } from "@/components/links";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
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
import { dateTime, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { answerFloorProblemAtom, floorProblemKeys } from "@/rpc/floor-problems";
import { PROBLEM_STATUS_TONES, problemFacts, problemTitle } from "./model";

/** "10:42 a.m." today; "12/27/26 10:42 a.m." before. */
const whenText = (at: Date, now: number) =>
  businessDate(new Date(now)) === businessDate(at)
    ? timeText(at)
    : `${formatDate(at)} ${timeText(at)}`;

const columns = (
  now: number,
  onAnswer: ((p: FloorProblem) => void) | undefined,
): ReadonlyArray<Column<FloorProblem>> => [
  {
    header: "Status",
    cell: (p) => (
      <span className="flex flex-col items-start gap-1">
        <StatusBadge tone={PROBLEM_STATUS_TONES[p.status]}>
          {FLOOR_PROBLEM_STATUS_LABELS[p.status]}
        </StatusBadge>
        {p.stopped && p.status !== "fixed" && (
          <StatusBadge tone="critical">Machine stopped</StatusBadge>
        )}
      </span>
    ),
  },
  {
    header: "Waiting",
    cell: (p) =>
      p.status === "fixed" && p.fixedAt ? (
        <span title={dateTime(p.fixedAt)}>Fixed {whenText(p.fixedAt, now)}</span>
      ) : (
        <span title={dateTime(p.reportedAt)} className="font-medium tabular-nums">
          {agoText(p.reportedAt, now)}
        </span>
      ),
  },
  { header: "Problem", cell: (p) => problemTitle(p), wrap: true },
  {
    header: "Job",
    cell: (p) => (p.woNo !== null ? <JobLink woNo={p.woNo} /> : "—"),
  },
  { header: "Machine", cell: (p) => p.stepMachineCode ?? p.machineCode },
  { header: "Operator", priority: 2, cell: (p) => p.operatorName ?? p.reportedByName },
  {
    header: "Item",
    priority: 3,
    wrap: true,
    cell: (p) => [p.partNo, p.customerName].filter(Boolean).join(" · ") || "—",
  },
  { header: "Board, die or plate", priority: 2, wrap: true, cell: (p) => problemFacts(p) || "—" },
  {
    header: "Note",
    wrap: true,
    cell: (p) => (
      <span className="space-y-1">
        {p.note && <span className="block">{p.note}</span>}
        {p.attachmentId !== null && (
          <a
            href={attachmentUrl(p.attachmentId)}
            target="_blank"
            rel="noreferrer"
            className="text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline"
          >
            <CameraIcon className="size-4" />
            Photo
          </a>
        )}
        {!p.note && p.attachmentId === null && "—"}
      </span>
    ),
  },
  {
    header: "Reply",
    wrap: true,
    cell: (p) => (
      <span className="flex flex-col items-start gap-1">
        {p.reply && (
          <span>
            “{p.reply}”{p.repliedByName && <> · {p.repliedByName}</>}
          </span>
        )}
        {p.status === "seen" && p.seenByName && (
          <span className="text-muted-foreground text-xs">Seen by {p.seenByName}</span>
        )}
        {p.status === "sent" && p.alerted.length > 0 && (
          <span className="text-muted-foreground text-xs">Alerted {p.alerted.join(", ")}</span>
        )}
        {onAnswer && p.status !== "fixed" && (
          <Button size="sm" variant="outline" onClick={() => onAnswer(p)}>
            Answer
          </Button>
        )}
      </span>
    ),
  },
];

/**
 * Problems reported from the shop floor tablets (docs/floor-problems.md), as a table: how long
 * each has waited, the kind and whether the machine is stopped, the job, machine and operator,
 * the board's supplier and PO or the die's or plate's number, the note and photo, and the reply.
 * Answer opens Seen or Fixed with a short reply, which the operator sees on the tablet.
 */
export function FloorProblemsTable({
  rows,
  empty,
  opened = null,
  onOpened,
}: {
  readonly rows: ReadonlyArray<FloorProblem>;
  readonly empty: string;
  /** A problem to open the answer for at once: the bell's link. */
  readonly opened?: number | null;
  readonly onOpened?: () => void;
}) {
  const { canCall } = useAccess();
  const now = useNow(30_000);
  const [answering, setAnswering] = useState<FloorProblem | null>(null);
  const canAnswer = canCall("answerFloorProblem");
  const linked = opened === null ? undefined : rows.find((p) => p.id === opened);
  const current = answering ?? (canAnswer && linked && linked.status !== "fixed" ? linked : null);
  const close = () => {
    setAnswering(null);
    onOpened?.();
  };
  return (
    <>
      <DataTable
        rows={rows}
        columns={columns(now, canAnswer ? setAnswering : undefined)}
        rowKey={(p) => p.id}
        empty={empty}
        rowProps={(p) => ({
          className: cn(
            p.stopped && p.status !== "fixed" && "bg-critical-soft/40",
            p.id === opened && "ring-primary ring-2 ring-inset",
          ),
        })}
      />
      <Dialog open={current !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent className="sm:max-w-lg">
          {current && <AnswerForm key={current.id} problem={current} onDone={close} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function AnswerForm({
  problem: p,
  onDone,
}: {
  readonly problem: FloorProblem;
  readonly onDone: () => void;
}) {
  const answer = useAtomSet(answerFloorProblemAtom, { mode: "promiseExit" });
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (status: "seen" | "fixed") => {
    setBusy(true);
    setError(null);
    const exit = await answer({
      payload: { problemId: p.id, status, ...(reply.trim() ? { reply: reply.trim() } : {}) },
      reactivityKeys: floorProblemKeys,
    });
    setBusy(false);
    if (Exit.isSuccess(exit)) onDone();
    else setError(describeFailure(exit));
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{problemTitle(p)}</DialogTitle>
        <DialogDescription>
          {p.woNo !== null && <>Job {p.woNo} · </>}
          {p.stepMachineCode ?? p.machineCode}
          {p.operatorName && <> · {p.operatorName}</>} · reported {timeText(p.reportedAt)}
        </DialogDescription>
      </DialogHeader>
      {error && (
        <p role="alert" className="text-critical-ink text-sm">
          {error}
        </p>
      )}
      {(p.note || problemFacts(p)) && (
        <div className="space-y-1 text-sm">
          {problemFacts(p) && <p className="text-muted-foreground">{problemFacts(p)}</p>}
          {p.note && <p className="whitespace-pre-wrap">{p.note}</p>}
        </div>
      )}
      {p.attachmentId !== null && (
        <a href={attachmentUrl(p.attachmentId)} target="_blank" rel="noreferrer">
          <img
            src={attachmentUrl(p.attachmentId)}
            alt="What the operator saw"
            className="max-h-64 w-full rounded-lg border object-contain"
          />
        </a>
      )}
      <div className="grid gap-2">
        <Label htmlFor="problem-reply">Reply to the operator</Label>
        <div className="flex flex-wrap gap-2">
          {FLOOR_PROBLEM_QUICK_REPLIES.map((quick) => (
            <Button
              key={quick}
              size="sm"
              variant={reply === quick ? "default" : "outline"}
              onClick={() => setReply(reply === quick ? "" : quick)}
            >
              {quick}
            </Button>
          ))}
        </div>
        <Input
          id="problem-reply"
          value={reply}
          maxLength={FLOOR_PROBLEM_REPLY_MAX}
          placeholder="Or type a short reply"
          onChange={(e) => setReply(e.target.value)}
        />
        <p className="text-muted-foreground text-xs">Shown on the machine's tablet.</p>
      </div>
      <DialogFooter>
        <Button variant="outline" disabled={busy} onClick={() => send("seen")}>
          {p.status === "seen" ? "Send reply" : "Seen"}
        </Button>
        <Button disabled={busy} onClick={() => send("fixed")}>
          Fixed
        </Button>
      </DialogFooter>
    </>
  );
}
