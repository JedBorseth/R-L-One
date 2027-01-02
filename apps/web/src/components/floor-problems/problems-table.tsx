import {
  attachmentUrl,
  businessDate,
  FLOOR_PROBLEM_QUICK_REPLIES,
  FLOOR_PROBLEM_REPLY_MAX,
  FLOOR_PROBLEM_STATUS_LABELS,
  FLOOR_PROBLEM_TYPE_LABELS,
  type FloorProblem,
} from "@rl-one/domain";
import { CameraIcon } from "lucide-react";
import { useState } from "react";
import { StatusBadge } from "@/components/app/page";
import { type Column, DataTable } from "@/components/data-table";
import { DialogButtons, DialogHead } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { agoText, timeText, useNow } from "@/components/forklift/model";
import { JobLink, PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { describeFailure } from "@/components/production/status";
import { Refusal } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useAccess } from "@/lib/access";
import { dateTime, dateTimeForCsv, formatDate } from "@/lib/format";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import { answerFloorProblemAtom, floorProblemKeys } from "@/rpc/floor-problems";
import { PROBLEM_STATUS_TONES, problemFacts, problemTitle } from "./model";

/** "10:42 a.m." today; "12/27/26 10:42 a.m." before. */
const whenText = (at: Date, now: number) =>
  businessDate(new Date(now)) === businessDate(at)
    ? timeText(at)
    : `${formatDate(at)} ${timeText(at)}`;

const dash = "—";

const words = (
  header: string,
  priority: 2 | 3,
  value: (p: FloorProblem) => string | null,
): Column<FloorProblem> => ({
  header,
  priority,
  cell: (p) => <OneLine>{value(p)}</OneLine>,
});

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
    ...words("Operator", 2, (p) => p.operatorName ?? p.reportedByName),
    sort: (p) => p.operatorName ?? p.reportedByName,
  },
  { ...words("Item", 3, (p) => p.partNo), sort: (p) => p.partNo },
  { ...words("Customer", 3, (p) => p.customerName), sort: (p) => p.customerName },
  {
    ...words("Supplier", 3, (p) => p.supplierName ?? p.supplierCode),
    sort: (p) => p.supplierName ?? p.supplierCode,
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
  { ...words("Replied by", 3, (p) => p.repliedByName), csv: (p) => p.repliedByName },
  { ...words("Seen by", 3, (p) => p.seenByName), csv: (p) => p.seenByName },
  { ...words("Alerted", 3, (p) => p.alerted.join(", ")), csv: (p) => p.alerted.join(", ") },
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
 * Problems reported from the shop floor tablets (docs/floor-problems.md), a fact a column so each
 * is one line.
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
  const { run, busy, error } = useSave(answerFloorProblemAtom, floorProblemKeys, describeFailure);
  const [reply, setReply] = useState("");
  const send = async (status: "seen" | "fixed") => {
    const note = reply.trim();
    if (await run({ problemId: p.id, status, ...(note && { reply: note }) })) onDone();
  };

  return (
    <>
      <DialogHead title={problemTitle(p)}>
        {p.woNo !== null && <>Job {p.woNo} · </>}
        {p.stepMachineCode ?? p.machineCode}
        {p.operatorName && <> · {p.operatorName}</>} · reported {timeText(p.reportedAt)}
      </DialogHead>
      <Refusal message={error} plain />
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
      <Labelled id="problem-reply" label="Reply to the operator">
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
      </Labelled>
      <DialogButtons
        onCancel={() => send("seen")}
        locked={busy}
        cancel={p.status === "seen" ? "Send reply" : "Seen"}
        save="Fixed"
        disabled={busy}
        onSave={() => send("fixed")}
      />
    </>
  );
}
