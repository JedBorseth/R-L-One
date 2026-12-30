import { useAtomSet } from "@effect/atom-react";
import {
  attachmentUrl,
  businessDate,
  FLOOR_PROBLEM_QUICK_REPLIES,
  FLOOR_PROBLEM_REPLY_MAX,
  FLOOR_PROBLEM_STATUS_LABELS,
  FLOOR_PROBLEM_TYPE_LABELS,
  type FloorProblem,
} from "@rl-one/domain";
import * as Exit from "effect/Exit";
import { CameraIcon } from "lucide-react";
import { useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { agoText, timeText, useNow } from "@/components/forklift/model";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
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
import { dateTime, dateTimeForCsv, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { answerFloorProblemAtom, floorProblemKeys } from "@/rpc/floor-problems";
import { PROBLEM_STATUS_TONES, problemFacts, problemTitle } from "./model";

/** "10:42 a.m." today; "12/27/26 10:42 a.m." before. */
const whenText = (at: Date, now: number) =>
  businessDate(new Date(now)) === businessDate(at)
    ? timeText(at)
    : `${formatDate(at)} ${timeText(at)}`;

const dash = "—";

const columns = (
  now: number,
  canOpenPo: boolean,
  onAnswer: ((p: FloorProblem) => void) | undefined,
): ReadonlyArray<Column<FloorProblem>> => [
  {
    header: "Status",
    sort: (p) => ["sent", "seen", "fixed"].indexOf(p.status),
    csv: (p) => FLOOR_PROBLEM_STATUS_LABELS[p.status],
    cell: (p) => (
      <StatusBadge tone={PROBLEM_STATUS_TONES[p.status]}>
        {FLOOR_PROBLEM_STATUS_LABELS[p.status]}
      </StatusBadge>
    ),
  },
  {
    header: "Waiting",
    sort: (p) => (p.status === "fixed" && p.fixedAt ? p.fixedAt : p.reportedAt).getTime(),
    csv: [
      { header: "Reported", value: (p) => dateTimeForCsv(p.reportedAt) },
      { header: "Fixed", value: (p) => p.fixedAt && dateTimeForCsv(p.fixedAt) },
    ],
    cell: (p) =>
      p.status === "fixed" && p.fixedAt ? (
        <span data-whole="" title={dateTime(p.fixedAt)}>
          Fixed {whenText(p.fixedAt, now)}
        </span>
      ) : (
        <span data-whole="" title={dateTime(p.reportedAt)} className="font-medium tabular-nums">
          {agoText(p.reportedAt, now)}
        </span>
      ),
  },
  {
    header: "Problem",
    sort: (p) => FLOOR_PROBLEM_TYPE_LABELS[p.type],
    cell: (p) => FLOOR_PROBLEM_TYPE_LABELS[p.type],
  },
  {
    header: "Running",
    sort: (p) => (p.stopped ? 0 : 1),
    csv: (p) => (p.stopped ? "Machine stopped" : "Still running"),
    cell: (p) =>
      p.stopped && p.status !== "fixed" ? (
        <StatusBadge tone="critical">Machine stopped</StatusBadge>
      ) : (
        <span data-whole="">{p.stopped ? "Machine stopped" : "Still running"}</span>
      ),
  },
  {
    header: "Job",
    sort: (p) => p.woNo,
    cell: (p) => (p.woNo !== null ? <JobLink woNo={p.woNo} /> : dash),
  },
  {
    header: "Machine",
    sort: (p) => p.stepMachineCode ?? p.machineCode,
    cell: (p) => p.stepMachineCode ?? p.machineCode,
  },
  {
    header: "Operator",
    priority: 2,
    sort: (p) => p.operatorName ?? p.reportedByName,
    cell: (p) => <OneLine>{p.operatorName ?? p.reportedByName}</OneLine>,
  },
  {
    header: "Item",
    priority: 3,
    sort: (p) => p.partNo,
    cell: (p) => <OneLine>{p.partNo}</OneLine>,
  },
  {
    header: "Customer",
    priority: 3,
    sort: (p) => p.customerName,
    cell: (p) => <OneLine>{p.customerName}</OneLine>,
  },
  {
    header: "Supplier",
    priority: 3,
    sort: (p) => p.supplierName ?? p.supplierCode,
    cell: (p) => <OneLine>{p.supplierName ?? p.supplierCode}</OneLine>,
  },
  {
    header: "PO",
    priority: 2,
    sort: (p) => p.poNo,
    cell: (p) =>
      p.poNo === null ? dash : canOpenPo ? <PurchaseOrderLink poNo={p.poNo} /> : p.poNo,
  },
  {
    header: "Die or plate",
    priority: 2,
    sort: (p) => p.toolingNumber,
    cell: (p) =>
      p.toolingNumber !== null ? `${p.type === "die" ? "Die" : "Plate"} ${p.toolingNumber}` : dash,
  },
  {
    header: "Note",
    className: "w-1/2",
    cell: (p) => <OneLine fill>{p.note}</OneLine>,
    csv: (p) => p.note,
  },
  {
    header: "Photo",
    priority: 1,
    cell: (p) =>
      p.attachmentId !== null ? (
        <a
          href={attachmentUrl(p.attachmentId)}
          target="_blank"
          rel="noreferrer"
          className="text-primary inline-flex items-center gap-1 underline-offset-4 hover:underline"
        >
          <CameraIcon className="size-4" />
          Photo
        </a>
      ) : (
        dash
      ),
  },
  {
    header: "Reply",
    priority: 1,
    className: "w-1/2",
    cell: (p) => <OneLine fill>{p.reply && `“${p.reply}”`}</OneLine>,
    csv: (p) => p.reply,
  },
  {
    header: "Replied by",
    priority: 3,
    cell: (p) => <OneLine>{p.repliedByName}</OneLine>,
    csv: (p) => p.repliedByName,
  },
  {
    header: "Seen by",
    priority: 3,
    cell: (p) => <OneLine>{p.seenByName}</OneLine>,
    csv: (p) => p.seenByName,
  },
  {
    header: "Alerted",
    priority: 3,
    cell: (p) => <OneLine>{p.alerted.join(", ")}</OneLine>,
    csv: (p) => p.alerted.join(", "),
  },
  ...(onAnswer
    ? [
        {
          header: <span className="sr-only">Actions</span>,
          cell: (p: FloorProblem) =>
            p.status !== "fixed" && (
              <Button size="sm" variant="outline" onClick={() => onAnswer(p)}>
                Answer
              </Button>
            ),
        },
      ]
    : []),
];

/**
 * Problems reported from the shop floor tablets (docs/floor-problems.md), as a table: how long
 * each has waited, the kind and whether the machine is stopped, the job, machine and operator,
 * the board's supplier and PO or the die's or plate's number, the note and photo, and the reply,
 * a fact a column so each problem is one line.
 * Answer opens Seen or Fixed with a short reply, which the operator sees on the tablet.
 */
export function FloorProblemsTable({
  rows,
  empty,
  opened = null,
  onOpened,
  exportAs,
}: {
  readonly rows: ReadonlyArray<FloorProblem>;
  readonly empty: string;
  /** A problem to open the answer for at once: the bell's link. */
  readonly opened?: number | null;
  readonly onOpened?: () => void;
  /** Export CSV above the table, under this file name (`DataTable`). */
  readonly exportAs?: string | undefined;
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
        exportAs={exportAs}
        columns={columns(now, canCall("getPurchaseOrder"), canAnswer ? setAnswering : undefined)}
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
