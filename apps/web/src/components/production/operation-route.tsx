import { useAtomValue } from "@effect/atom-react";
import type { JobOperation, WorksOrder } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowRightLeftIcon,
  CheckIcon,
  LockIcon,
  MoreHorizontalIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PlayIcon,
  Trash2Icon,
} from "lucide-react";
import { useMemo } from "react";
import { StatusBadge, type Tone } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDate, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { machinesAtom } from "@/rpc/production";
import { isBookable } from "./book-production-dialog";
import { isOperationEditable, isRouteEditable } from "./route-editor";
import { Meter } from "./status";

type OpState = "done" | "running" | "planned" | "unplanned";

const opState = (op: JobOperation): OpState =>
  op.completedAt !== null
    ? "done"
    : op.bookedQty > 0 || op.bookingCount > 0
      ? "running"
      : op.plannedOn !== null
        ? "planned"
        : "unplanned";

const stateLabel: Record<OpState, { label: string; tone: Tone }> = {
  done: { label: "Complete", tone: "success" },
  running: { label: "Running", tone: "info" },
  planned: { label: "Planned", tone: "neutral" },
  unplanned: { label: "Not planned", tone: "warning" },
};

/**
 * The job as a vertical timeline: board issued, then the machine operations, then finished
 * stock received. Material and stock are not routing steps (they are `issueMaterial` and
 * `bookToStock`), so the first and last rows are drawn from the job's totals.
 */
export function OperationRoute({
  job,
  onBook,
  onIssue,
  onBookToStock,
  onChangeMachine,
  onRemove,
}: {
  readonly job: WorksOrder;
  readonly onBook: (op: JobOperation) => void;
  readonly onIssue: () => void;
  readonly onBookToStock: () => void;
  readonly onChangeMachine: (op: JobOperation) => void;
  readonly onRemove: (op: JobOperation) => void;
}) {
  const ops = [...job.operations].sort((a, b) => a.seq - b.seq);
  const today = todayIso();
  const canBook = job.status === "open" || job.status === "in_progress";
  const canEdit = isRouteEditable(job);
  const machinesResult = useAtomValue(machinesAtom);
  const machineNames = useMemo(
    () =>
      new Map(
        AsyncResult.isSuccess(machinesResult)
          ? machinesResult.value.map((m) => [m.code, m.description] as const)
          : [],
      ),
    [machinesResult],
  );
  return (
    <ol className="relative">
      <MaterialStep job={job} canIssue={canBook} onIssue={onIssue} />
      {ops.map((op) => {
        const state = opState(op);
        const progress = op.plannedQty > 0 ? op.bookedQty / op.plannedQty : 0;
        const latePlan = op.plannedOn !== null && op.plannedOn > job.dueOn && state !== "done";
        const behind = op.plannedOn !== null && op.plannedOn < today && state !== "done";
        const { label, tone } = stateLabel[state];
        return (
          <li key={op.id} className="relative flex gap-4 pb-6 last:pb-0">
            <Connector done={state === "done"} />
            <StepMarker state={state} op={op} />
            <div className="min-w-0 flex-1 pt-0.5">
              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                <span className="text-muted-foreground font-mono text-xs tabular">{op.seq}</span>
                <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
                  {op.machineCode}
                </span>
                <span className="text-sm font-medium">
                  {machineNames.get(op.machineCode) ?? op.operationCode ?? "Machine operation"}
                </span>
                <StatusBadge tone={tone}>{label}</StatusBadge>
                {(latePlan || behind) && (
                  <StatusBadge tone="critical">
                    {behind ? "Behind plan" : "After due date"}
                  </StatusBadge>
                )}
                <span className="ml-auto flex items-center gap-1">
                  {canBook && isBookable(op) && (
                    <Button variant="ghost" size="sm" className="h-7" onClick={() => onBook(op)}>
                      Book
                    </Button>
                  )}
                  {canEdit && isOperationEditable(op) && (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          aria-label={`Change step ${op.seq} (${op.machineCode})`}
                        >
                          <MoreHorizontalIcon />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onChangeMachine(op)}>
                          <ArrowRightLeftIcon />
                          Change machine
                        </DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onSelect={() => onRemove(op)}>
                          <Trash2Icon />
                          Remove step
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  )}
                </span>
              </div>
              <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
                <span className="inline-flex items-center gap-1">
                  {op.plannedOn ? `Planned ${formatDate(op.plannedOn)}` : "No date yet"}
                  {op.dateLocked && <LockIcon className="size-3" aria-label="Date locked" />}
                </span>
                <span className="tabular">
                  {formatInteger(op.runSpeed)}/h · {op.setupMinutes} min setup · {op.operators} crew
                </span>
                {state !== "done" && (
                  <span className="tabular">
                    ~{formatNumber(Math.round(op.estimatedHours * 10) / 10)}h to go
                  </span>
                )}
                {op.completedAt && <span>Done {formatDate(op.completedAt)}</span>}
              </div>
              <div className="mt-2.5 flex max-w-md items-center gap-3">
                <Meter
                  value={progress}
                  tone={state === "done" ? "success" : "info"}
                  className="h-2"
                  label={`${op.machineCode} booked`}
                />
                <span className="shrink-0 text-xs tabular">
                  <span className="font-medium">{formatInteger(op.bookedQty)}</span>
                  <span className="text-muted-foreground"> / {formatInteger(op.plannedQty)}</span>
                  {op.scrappedQty > 0 && (
                    <span className="text-serious-ink ml-2">
                      {formatInteger(op.scrappedQty)} scrap
                    </span>
                  )}
                </span>
              </div>
            </div>
          </li>
        );
      })}
      <StockStep job={job} canBook={job.status !== "cancelled"} onBookToStock={onBookToStock} />
    </ol>
  );
}

function Connector({ done }: { readonly done: boolean }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute top-8 bottom-0 left-[15px] w-px",
        done ? "bg-success/50" : "bg-border",
      )}
    />
  );
}

/** Board and other material issued to the job (`issueMaterial`). */
function MaterialStep({
  job,
  canIssue,
  onIssue,
}: {
  readonly job: WorksOrder;
  readonly canIssue: boolean;
  readonly onIssue: () => void;
}) {
  const issued = job.issuedQty > 0;
  const waiting = job.needsBoard && job.boardIssuedQty <= 0;
  return (
    <li className="relative flex gap-4 pb-6">
      <Connector done={issued} />
      <PseudoMarker done={issued} icon={PackageOpenIcon} />
      <div className="min-w-0 flex-1 pt-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-sm font-medium">Material issued</span>
          <StatusBadge tone={issued ? "success" : waiting && canIssue ? "warning" : "neutral"}>
            {issued ? `${formatInteger(job.issuedQty)} issued` : "Nothing yet"}
          </StatusBadge>
          {canIssue && (
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={onIssue}>
              Issue
            </Button>
          )}
        </div>
        <p className="text-muted-foreground mt-1 text-xs">
          {job.materialIssues.length > 0
            ? `${job.materialIssues.length} material movement${job.materialIssues.length === 1 ? "" : "s"} on this job`
            : waiting
              ? "Issue the board before the first machine books production."
              : "Board is issued to the job before the first machine runs."}
        </p>
      </div>
    </li>
  );
}

/** Finished goods received into stock (`bookToStock`). */
function StockStep({
  job,
  canBook,
  onBookToStock,
}: {
  readonly job: WorksOrder;
  readonly canBook: boolean;
  readonly onBookToStock: () => void;
}) {
  const received = job.bookedToStockQty;
  const progress = job.quantity > 0 ? received / job.quantity : 0;
  const done = received >= job.quantity && job.quantity > 0;
  return (
    <li className="relative flex gap-4">
      <PseudoMarker done={done} icon={PackageCheckIcon} />
      <div className="min-w-0 flex-1 pt-1.5">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="text-sm font-medium">In stock</span>
          <StatusBadge tone={done ? "success" : received > 0 ? "info" : "neutral"}>
            {done ? "Received" : received > 0 ? "Part received" : "Not yet"}
          </StatusBadge>
          {canBook && (
            <Button variant="ghost" size="sm" className="ml-auto h-7" onClick={onBookToStock}>
              Book to stock
            </Button>
          )}
        </div>
        <p className="text-muted-foreground mt-1 text-xs">
          {job.receipts.length > 0
            ? `${job.receipts.length} receipt${job.receipts.length === 1 ? "" : "s"} on ${job.pallets.length} pallet${job.pallets.length === 1 ? "" : "s"}`
            : "Finished goods go to stock on pallets allocated to the job."}
        </p>
        <div className="mt-2.5 flex max-w-md items-center gap-3">
          <Meter
            value={progress}
            tone={done ? "success" : "info"}
            className="h-2"
            label="Received to stock"
          />
          <span className="shrink-0 text-xs tabular">
            <span className="font-medium">{formatInteger(received)}</span>
            <span className="text-muted-foreground"> / {formatInteger(job.quantity)}</span>
          </span>
        </div>
      </div>
    </li>
  );
}

function PseudoMarker({
  done,
  icon: Icon,
}: {
  readonly done: boolean;
  readonly icon: React.ComponentType<{ className?: string }>;
}) {
  return (
    <span
      className={cn(
        "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full",
        done ? "bg-success text-white" : "bg-muted text-muted-foreground ring-border ring-1",
      )}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

function StepMarker({ state, op }: { readonly state: OpState; readonly op: JobOperation }) {
  const Icon = state === "running" ? PlayIcon : null;
  return (
    <span
      className={cn(
        "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        state === "done" && "bg-success text-white",
        state === "running" && "bg-info-soft text-info-ink ring-info/50 ring-2",
        state === "planned" && "bg-card text-foreground ring-border ring-1",
        state === "unplanned" && "bg-muted text-muted-foreground ring-border ring-1",
      )}
    >
      {state === "done" ? (
        <CheckIcon className="size-4" strokeWidth={2.5} />
      ) : Icon ? (
        <Icon className="size-3.5" />
      ) : (
        <span className="font-mono tabular">{op.seq}</span>
      )}
    </span>
  );
}
