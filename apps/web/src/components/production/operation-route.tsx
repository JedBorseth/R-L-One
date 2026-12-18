import {
  DndContext,
  type DragEndEvent,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  JobOperation,
  Machine,
  OutworkItem,
  PlanSuggestion,
  WorksOrder,
} from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowDownIcon,
  ArrowRightLeftIcon,
  ArrowUpIcon,
  CalendarCheckIcon,
  CheckIcon,
  FactoryIcon,
  GripVerticalIcon,
  LockIcon,
  MoreHorizontalIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PlayIcon,
  Trash2Icon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { mondayOf } from "@/components/planning/model";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatNumber, todayIso } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  acceptPlanSuggestionsAtom,
  machinesAtom,
  planSuggestionsQuery,
  productionKey,
} from "@/rpc/production";
import { isBookable } from "./book-production-dialog";
import { BoardRequirement } from "./issue-material-dialog";
import { StepLine } from "./job-step";
import { stepSentence } from "./job-step-text";
import { jobFitOf, machineCheck, misfitSentence } from "./machine-fit";
import { firstMovable, isOperationEditable, isRouteEditable, useStepOrder } from "./route-editor";
import { Meter } from "./status";

type OpState = "done" | "running" | "planned" | "unplanned" | "outside";

const opState = (op: JobOperation): OpState =>
  op.completedAt !== null
    ? "done"
    : op.outsideProcessCode !== null
      ? "outside"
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
  outside: { label: "Outwork", tone: "info" },
};

/**
 * The job as a vertical timeline: board issued, then the machine operations, then finished
 * stock received. Material and stock are not routing steps (they are `issueMaterial` and
 * `bookToStock`), so the first and last rows are drawn from the job's totals. A step a supplier
 * does shows its process and purchase order in place of its machine and plan.
 */
export function OperationRoute({
  job,
  onBook,
  onIssue,
  onBookToStock,
  canBook,
  canBookToStock,
  stockLabel,
  onChangeMachine,
  onRemove,
  onSendOutside,
  onBringInHouse,
  onToggleComplete,
  outwork,
}: {
  readonly job: WorksOrder;
  /** The job's outwork, one item per purchase order or step still to order. */
  readonly outwork: ReadonlyArray<OutworkItem>;
  readonly onBook: (op: JobOperation) => void;
  readonly onIssue: () => void;
  readonly onBookToStock: () => void;
  readonly canBook: boolean;
  readonly canBookToStock: boolean;
  /** How the job's stock is booked: "Book to stock", or "Assemble kits" on a kit job. */
  readonly stockLabel: string;
  readonly onChangeMachine: (op: JobOperation) => void;
  readonly onRemove: (op: JobOperation) => void;
  readonly onSendOutside: (op: JobOperation) => void;
  readonly onBringInHouse: (op: JobOperation) => void;
  /** Ticks an in-house step complete, or back; omitted when the office may not. */
  readonly onToggleComplete?: ((op: JobOperation) => void) | undefined;
}) {
  const { ops, move, saving } = useStepOrder(job);
  const today = todayIso();
  const { canCall } = useAccess();
  const open = job.status === "open" || job.status === "in_progress";
  const canIssue = open && canCall("issueMaterial");
  const canChangeMachine = canCall("updateJobOperation");
  const canRemove = canCall("deleteJobOperation");
  const canRaisePo = canCall("raiseOutworkOrder");
  /** Suggested days are only offered to staff who can plan on them. */
  const canPlan = open && canCall("acceptPlanSuggestions");
  const canReorder = isRouteEditable(job) && canCall("reorderJobOperations");
  const movableFrom = canReorder ? firstMovable(ops, outwork) : ops.length;
  const canEdit =
    isRouteEditable(job) && (canChangeMachine || canRemove || canRaisePo || canReorder);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (over === null) return;
    const at = ops.findIndex((op) => op.id === active.id);
    const to = ops.findIndex((op) => op.id === over.id);
    if (at >= 0 && to >= 0) void move(at, to);
  };
  const machinesResult = useAtomValue(machinesAtom);
  const machines: ReadonlyArray<Machine> = AsyncResult.isSuccess(machinesResult)
    ? machinesResult.value
    : [];
  const machineNames = useMemo(
    () => new Map(machines.map((m) => [m.code, m.description] as const)),
    [machines],
  );
  const fit = jobFitOf(job);
  const suggestionsResult = useAtomValue(planSuggestionsQuery(job.woNo));
  const suggestions: ReadonlyArray<PlanSuggestion> =
    canPlan && AsyncResult.isSuccess(suggestionsResult) ? suggestionsResult.value : [];
  const suggestionOf = new Map(suggestions.map((s) => [s.operationId, s]));
  return (
    <DndContext sensors={sensors} onDragEnd={onDragEnd}>
      <ol className="relative" aria-busy={saving}>
        {suggestions.length > 0 && <SuggestionsBar suggestions={suggestions} />}
        <MaterialStep job={job} canIssue={canIssue} onIssue={onIssue} />
        {ops.map((op, index) => {
          const state = opState(op);
          const progress = op.plannedQty > 0 ? op.bookedQty / op.plannedQty : 0;
          const latePlan = op.plannedOn !== null && op.plannedOn > job.dueOn && state !== "done";
          const behind = op.plannedOn !== null && op.plannedOn < today && state !== "done";
          const { label, tone } = stateLabel[state];
          const machine = machines.find((m) => m.code === op.machineCode);
          const check =
            state !== "done" && op.outsideProcessCode === null
              ? machineCheck(machine, op.operationCode, fit, machines)
              : { misfits: [], fitsOn: [] };
          const misfits = check.misfits;
          const fitsOn = check.fitsOn.map((m) => m.code);
          const suggestion = suggestionOf.get(op.id);
          const outside = op.outsideProcessCode !== null;
          const items = outwork.filter((i) => i.operationId === op.id);
          // The purchase order the step is on now, else the last one it was on.
          const order =
            items.find((i) => i.poNo !== null && i.status !== "back") ??
            items.findLast((i) => i.poNo !== null);
          const onOrder = order !== undefined && order.status !== "back";
          // A step on order stays put; the others can be moved past it.
          const movable = index >= movableFrom && !onOrder && ops.length - movableFrom > 1;
          return (
            <StepRow
              key={op.id}
              op={op}
              index={index}
              movable={movable && !saving}
              target={index >= movableFrom}
            >
              <Connector done={state === "done"} />
              <StepMarker state={state} op={op} />
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  <span className="text-muted-foreground font-mono text-xs tabular">{op.seq}</span>
                  <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
                    {outside ? op.outsideProcessCode : op.machineCode}
                  </span>
                  <span className="text-sm font-medium">
                    {outside
                      ? op.outsideProcess
                      : (machineNames.get(op.machineCode) ??
                        op.operationCode ??
                        "Machine operation")}
                  </span>
                  <StatusBadge tone={tone}>{label}</StatusBadge>
                  {open && state !== "done" && (
                    <StepLine
                      step={op.step}
                      title={stepSentence(op.step)}
                      className="text-[11px]"
                    />
                  )}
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
                    {onToggleComplete && !outside && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7"
                        onClick={() => onToggleComplete(op)}
                        aria-label={`${state === "done" ? "Reopen" : "Complete"} step ${op.seq} (${op.machineCode})`}
                      >
                        {state === "done" ? "Reopen step" : "Complete step"}
                      </Button>
                    )}
                    {canRaisePo && open && outside && state !== "done" && !onOrder && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7"
                        onClick={() => onSendOutside(op)}
                      >
                        Raise PO
                      </Button>
                    )}
                    {canEdit && isOperationEditable(op) && !onOrder && (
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
                          {canRaisePo && !outside && (
                            <DropdownMenuItem onSelect={() => onSendOutside(op)}>
                              <TruckIcon />
                              Send to a supplier
                            </DropdownMenuItem>
                          )}
                          {canChangeMachine && outside && (
                            <DropdownMenuItem onSelect={() => onBringInHouse(op)}>
                              <FactoryIcon />
                              Do it in-house on {op.machineCode}
                            </DropdownMenuItem>
                          )}
                          {canChangeMachine && !outside && (
                            <DropdownMenuItem onSelect={() => onChangeMachine(op)}>
                              <ArrowRightLeftIcon />
                              Change machine
                            </DropdownMenuItem>
                          )}
                          {movable && (
                            <>
                              <DropdownMenuItem
                                disabled={saving || index === movableFrom}
                                onSelect={() => void move(index, index - 1)}
                              >
                                <ArrowUpIcon />
                                Move up
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                disabled={saving || index === ops.length - 1}
                                onSelect={() => void move(index, index + 1)}
                              >
                                <ArrowDownIcon />
                                Move down
                              </DropdownMenuItem>
                            </>
                          )}
                          {canRemove && (
                            <DropdownMenuItem variant="destructive" onSelect={() => onRemove(op)}>
                              <Trash2Icon />
                              Remove step
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </span>
                </div>
                {outside ? (
                  <OutsideStepFacts op={op} order={order} />
                ) : (
                  <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
                    <span className="inline-flex items-center gap-1">
                      {op.plannedOn ? (
                        <Link
                          to="/planning"
                          search={{ week: mondayOf(op.plannedOn), layout: "calendar" }}
                          className="hover:text-foreground underline-offset-4 hover:underline"
                          aria-label={`Step ${op.seq} on the planning board`}
                        >
                          Planned {formatDate(op.plannedOn)}
                        </Link>
                      ) : (
                        "No date yet"
                      )}
                      {op.dateLocked && <LockIcon className="size-3" aria-label="Date locked" />}
                    </span>
                    <span className="tabular">
                      {formatInteger(op.runSpeed)}/h · {op.setupMinutes} min setup · {op.operators}{" "}
                      crew
                    </span>
                    {state !== "done" && (
                      <span className="tabular">
                        ~{formatNumber(Math.round(op.estimatedHours * 10) / 10)}h to go
                      </span>
                    )}
                    {op.completedAt && <span>Done {formatDate(op.completedAt)}</span>}
                    {suggestion && (
                      <span className={cn(suggestion.late && "text-critical-ink font-medium")}>
                        Suggested {formatDate(suggestion.suggestedOn)}
                        {suggestion.late
                          ? ` · behind: should have started ${formatDate(suggestion.latestStart)}`
                          : ""}
                      </span>
                    )}
                  </div>
                )}
                {misfits.length > 0 && (
                  <div
                    role="alert"
                    className="bg-critical-soft text-critical-ink mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2.5 py-1.5 text-xs"
                  >
                    <TriangleAlertIcon className="size-3.5 shrink-0" />
                    <span>
                      {misfitSentence(op.machineCode, fit, misfits, machine)}{" "}
                      {fitsOn.length > 0
                        ? `It fits ${fitsOn.join(", ")}.`
                        : "No other machine for this work takes it."}
                    </span>
                    {canEdit && isOperationEditable(op) && fitsOn.length > 0 && (
                      <Button
                        variant="outline"
                        size="sm"
                        className="ml-auto h-6 text-xs"
                        onClick={() => onChangeMachine(op)}
                      >
                        Change machine
                      </Button>
                    )}
                  </div>
                )}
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
                    {/* OrderlineBOX's loading: printing the sheet loads the first step, each
                      booking the next. Shown, not enforced (docs/departures.md). */}
                    {op.completedAt === null && op.outsideProcessCode === null && (
                      <span
                        className={cn(
                          "ml-2",
                          op.bookable ? "text-muted-foreground" : "text-warning-ink",
                        )}
                      >
                        {formatInteger(op.loadedQty)} loaded ·{" "}
                        {op.bookable ? "bookable" : "not bookable"}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            </StepRow>
          );
        })}
        {/* A sample's boxes never go into stock. */}
        {job.sample === null && (
          <StockStep
            job={job}
            canBook={canBookToStock}
            label={stockLabel}
            onBookToStock={onBookToStock}
          />
        )}
      </ol>
    </DndContext>
  );
}

/**
 * One step, dragged by its grip onto the place it should take. The grip is for the mouse and
 * touch; the step's menu moves it with the keyboard.
 */
function StepRow({
  op,
  index,
  movable,
  target,
  children,
}: {
  readonly op: JobOperation;
  readonly index: number;
  /** It can be picked up now. */
  readonly movable: boolean;
  /** Another step can be dropped in its place. */
  readonly target: boolean;
  readonly children: ReactNode;
}) {
  const drag = useDraggable({ id: op.id, data: { index }, disabled: !movable });
  const drop = useDroppable({ id: op.id, disabled: !target });
  const over = drop.isOver && drop.active?.id !== op.id;
  const down = Number(drop.active?.data.current?.index) < index;
  return (
    <li
      ref={(node) => {
        drag.setNodeRef(node);
        drop.setNodeRef(node);
      }}
      className={cn(
        "relative flex gap-4 pb-6 last:pb-0",
        drag.isDragging && "bg-card z-20 rounded-lg opacity-80",
      )}
      style={drag.transform ? { transform: `translate3d(0, ${drag.transform.y}px, 0)` } : undefined}
    >
      {over && (
        <span
          aria-hidden
          className={cn(
            "bg-brand absolute right-0 left-0 z-10 h-0.5 rounded",
            down ? "bottom-2.5" : "-top-2.5",
          )}
        />
      )}
      {movable && (
        <span
          aria-hidden
          data-slot="step-grip"
          title="Drag to change the order"
          className="text-muted-foreground hover:text-foreground absolute top-10 left-2 z-10 cursor-grab touch-none bg-inherit"
          {...drag.listeners}
        >
          <GripVerticalIcon className="bg-card size-4" />
        </span>
      )}
      {children}
    </li>
  );
}

/** Where a step done by a supplier stands: its purchase order and when it is due back. */
function OutsideStepFacts({
  op,
  order,
}: {
  readonly op: JobOperation;
  readonly order: OutworkItem | undefined;
}) {
  const late =
    op.completedAt === null &&
    order !== undefined &&
    order.status !== "back" &&
    order.dueBackOn !== null &&
    order.dueBackOn < todayIso();
  return (
    <div className="text-muted-foreground mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
      {order === undefined ? (
        op.completedAt === null && <span>No purchase order yet</span>
      ) : (
        <>
          <span>
            {order.supplierName} · PO <span className="font-mono">{order.poNo}</span>
          </span>
          {op.completedAt === null && order.dueBackOn !== null && (
            <span className={cn(late && "text-critical-ink font-medium")}>
              Due back {formatDate(order.dueBackOn)}
            </span>
          )}
          {order.sentQty > 0 && <span className="tabular">{formatNumber(order.sentQty)} sent</span>}
        </>
      )}
      {op.completedAt && <span>Done {formatDate(op.completedAt)}</span>}
    </div>
  );
}

/** The job's unplanned steps have suggested days: plan them all in one go. */
function SuggestionsBar({ suggestions }: { readonly suggestions: ReadonlyArray<PlanSuggestion> }) {
  const accept = useAtomSet(acceptPlanSuggestionsAtom, { mode: "promiseExit" });
  const [pending, setPending] = useState(false);
  const late = suggestions.some((s) => s.late);
  const afterDue = suggestions.some((s) => s.finishesAfterDue);
  const onClick = async () => {
    const [first, ...rest] = suggestions.map((s) => s.operationId);
    if (first === undefined) return;
    setPending(true);
    const exit = await accept({
      payload: { operationIds: [first, ...rest] },
      reactivityKeys: [productionKey],
    });
    setPending(false);
    if (Exit.isSuccess(exit)) {
      toast.success(
        `Planned ${exit.value.length} step${exit.value.length === 1 ? "" : "s"} on suggested days`,
      );
    } else {
      toast.error("Couldn't plan the suggestions", {
        description: describeExit(exit) ?? undefined,
      });
    }
  };
  return (
    <li
      className={cn(
        "mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2 text-sm",
        late && "border-critical/40 bg-critical-soft/40",
      )}
    >
      <CalendarCheckIcon className="text-muted-foreground size-4" />
      <span className="min-w-0 flex-1">
        {suggestions.length} step{suggestions.length === 1 ? "" : "s"} not planned. Suggested days
        work back from the due date.
        {late && <span className="text-critical-ink font-medium"> The job is behind.</span>}
        {afterDue && (
          <span className="text-critical-ink font-medium"> It will finish after the due date.</span>
        )}
      </span>
      <Button size="sm" variant="outline" disabled={pending} onClick={onClick}>
        Plan on suggested days
      </Button>
    </li>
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
        <BoardRequirement job={job} className="text-muted-foreground mt-1 text-xs" />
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
  label,
  onBookToStock,
}: {
  readonly job: WorksOrder;
  readonly canBook: boolean;
  readonly label: string;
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
              {label}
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
  const Icon = state === "running" ? PlayIcon : state === "outside" ? TruckIcon : null;
  return (
    <span
      className={cn(
        "relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold",
        state === "done" && "bg-success text-white",
        state === "running" && "bg-info-soft text-info-ink ring-info/50 ring-2",
        state === "planned" && "bg-card text-foreground ring-border ring-1",
        state === "outside" && "bg-info-soft text-info-ink ring-info/50 ring-1",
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
