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
  MoreHorizontalIcon,
  PackageCheckIcon,
  PackageOpenIcon,
  PencilIcon,
  Trash2Icon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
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
import { PlannedDateCell } from "./planned-date-picker";
import { firstMovable, isOperationEditable, isRouteEditable, useStepOrder } from "./route-editor";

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

/** The table's columns, for rows that span them. */
const COLUMNS = 11;

const qty = (v: number) => (v === 0 ? "—" : formatInteger(v));

/**
 * The job as the old system's Job Status table (PCKt024): material in, one row per operation,
 * then book to stock, each with its planned, loaded and booked quantities and whether it is
 * done. Material and stock are not routing steps (they are `issueMaterial` and `bookToStock`),
 * so the first and last rows are drawn from the job's totals. A step a supplier does shows its
 * process and purchase order in place of its machine and plan.
 */
export function JobStatusTable({
  job,
  onBook,
  onIssue,
  onBookToStock,
  canBook,
  canBookToStock,
  stockLabel,
  onChangeMachine,
  onEditStep,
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
  /** Opens the step's operation, setup, speed and crew for editing. */
  readonly onEditStep: (op: JobOperation) => void;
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
  /** Staff who can plan pick each step's day from its Planned cell. */
  const canPlanDates = open && canCall("planOperation");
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
    <div className="flex flex-col gap-3" aria-busy={saving}>
      {suggestions.length > 0 && <SuggestionsBar suggestions={suggestions} />}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <Table aria-label="Job status" className="text-[13px]">
          <TableHeader>
            <TableRow className="bg-muted/40 hover:bg-muted/40 text-muted-foreground text-xs">
              <TableHead className="text-muted-foreground w-14">Seq</TableHead>
              <TableHead className="text-muted-foreground">Machine</TableHead>
              <TableHead className="text-muted-foreground">Step</TableHead>
              <TableHead className="text-muted-foreground">Planned</TableHead>
              <TableHead className="text-muted-foreground text-right">Planned qty</TableHead>
              <TableHead className="text-muted-foreground text-right">Issued / loaded</TableHead>
              <TableHead className="text-muted-foreground text-right">Good booked</TableHead>
              <TableHead className="text-muted-foreground text-right">Scrap</TableHead>
              <TableHead className="text-muted-foreground">Status</TableHead>
              <TableHead className="text-muted-foreground text-center">Done</TableHead>
              <TableHead>
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            <MaterialRow job={job} canIssue={canIssue} onIssue={onIssue} />
            {ops.map((op, index) => {
              const state = opState(op);
              const done = state === "done";
              const latePlan = op.plannedOn !== null && op.plannedOn > job.dueOn && !done;
              const behind = op.plannedOn !== null && op.plannedOn < today && !done;
              const { label, tone } = stateLabel[state];
              const machine = machines.find((m) => m.code === op.machineCode);
              const check =
                !done && op.outsideProcessCode === null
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
              const menu = canEdit && isOperationEditable(op) && !onOrder;
              return (
                <StepRows
                  key={op.id}
                  op={op}
                  index={index}
                  movable={movable && !saving}
                  target={index >= movableFrom}
                  alert={
                    misfits.length > 0 && (
                      <div
                        role="alert"
                        className="bg-critical-soft text-critical-ink flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md px-2.5 py-1.5 text-xs whitespace-normal"
                      >
                        <TriangleAlertIcon className="size-3.5 shrink-0" />
                        <span>
                          Step {op.seq}: {misfitSentence(op.machineCode, fit, misfits, machine)}{" "}
                          {fitsOn.length > 0
                            ? `It fits ${fitsOn.join(", ")}.`
                            : "No other machine for this work takes it."}
                        </span>
                        {menu && fitsOn.length > 0 && (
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
                    )
                  }
                >
                  <TableCell>
                    <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
                      {outside ? op.outsideProcessCode : op.machineCode}
                    </span>
                  </TableCell>
                  <TableCell className="min-w-48 whitespace-normal">
                    <div className="font-medium">
                      {outside
                        ? op.outsideProcess
                        : (machineNames.get(op.machineCode) ??
                          op.operationCode ??
                          "Machine operation")}
                    </div>
                    {outside ? (
                      <OutsideStepFacts op={op} order={order} />
                    ) : (
                      <div className="text-muted-foreground text-xs tabular">
                        {/* The heading is the operation's code when the machine has no name. */}
                        {op.operationCode !== null &&
                          machineNames.has(op.machineCode) &&
                          `${op.operationCode} · `}
                        {formatInteger(op.runSpeed)}/h · {op.setupMinutes} min setup ·{" "}
                        {op.operators} crew
                        {!done &&
                          ` · ~${formatNumber(Math.round(op.estimatedHours * 10) / 10)}h to go`}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>
                    {outside ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <PlannedDateCell
                        job={job}
                        op={op}
                        ops={ops}
                        canPlan={canPlanDates && !done}
                      />
                    )}
                    {suggestion && (
                      <div
                        className={cn(
                          "text-muted-foreground text-xs",
                          suggestion.late && "text-critical-ink font-medium",
                        )}
                      >
                        Suggested {formatDate(suggestion.suggestedOn)}
                        {suggestion.late && (
                          <span className="block">
                            should have started {formatDate(suggestion.latestStart)}
                          </span>
                        )}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {formatInteger(op.plannedQty)}
                  </TableCell>
                  <TableCell className="text-right tabular">
                    {/* OrderlineBOX's loading: printing the sheet loads the first step, each
                      booking the next. Shown, not enforced (docs/departures.md). */}
                    {outside ? (
                      <span className="text-muted-foreground">—</span>
                    ) : (
                      <>
                        {formatInteger(op.loadedQty)}
                        {!done && (
                          <div
                            className={cn(
                              "text-xs",
                              op.bookable ? "text-muted-foreground" : "text-warning-ink",
                            )}
                          >
                            {op.bookable ? "Bookable" : "Not bookable"}
                          </div>
                        )}
                      </>
                    )}
                  </TableCell>
                  <TableCell className="text-right font-medium tabular">
                    {qty(op.bookedQty)}
                  </TableCell>
                  <TableCell
                    className={cn("text-right tabular", op.scrappedQty > 0 && "text-serious-ink")}
                  >
                    {qty(op.scrappedQty)}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <StatusBadge tone={tone}>{label}</StatusBadge>
                      {(latePlan || behind) && (
                        <StatusBadge tone="critical">
                          {behind ? "Behind plan" : "After due date"}
                        </StatusBadge>
                      )}
                    </div>
                    {open && !done && (
                      <StepLine
                        step={op.step}
                        title={stepSentence(op.step)}
                        className="mt-1 text-[11px]"
                      />
                    )}
                    {op.completedAt && (
                      <div className="text-muted-foreground mt-0.5 text-xs">
                        {formatDate(op.completedAt)}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className="text-center">
                    {onToggleComplete && !outside ? (
                      <DoneToggle
                        done={done}
                        onClick={() => onToggleComplete(op)}
                        label={`${done ? "Reopen" : "Complete"} step ${op.seq} (${op.machineCode})`}
                      />
                    ) : (
                      <DoneMark done={done} />
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <span className="inline-flex items-center justify-end gap-1">
                      {canBook && isBookable(op) && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7"
                          onClick={() => onBook(op)}
                        >
                          Book
                        </Button>
                      )}
                      {canRaisePo && open && outside && !done && !onOrder && (
                        <Button
                          variant="outline"
                          size="sm"
                          className="h-7"
                          onClick={() => onSendOutside(op)}
                        >
                          Raise PO
                        </Button>
                      )}
                      {menu && (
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
                              <DropdownMenuItem onSelect={() => onEditStep(op)}>
                                <PencilIcon />
                                Edit step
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
                  </TableCell>
                </StepRows>
              );
            })}
            {/* A sample's boxes never go into stock. */}
            {job.sample === null && (
              <StockRow
                job={job}
                canBook={canBookToStock}
                label={stockLabel}
                onBookToStock={onBookToStock}
              />
            )}
          </TableBody>
        </Table>
      </DndContext>
    </div>
  );
}

/**
 * One step's row (its seq, then the cells given), dragged by its grip onto the place it should take, and under it a row for a
 * warning when it has one. The grip is for the mouse and touch; the step's menu moves it with
 * the keyboard.
 */
function StepRows({
  op,
  index,
  movable,
  target,
  alert,
  children,
}: {
  readonly op: JobOperation;
  readonly index: number;
  /** It can be picked up now. */
  readonly movable: boolean;
  /** Another step can be dropped in its place. */
  readonly target: boolean;
  readonly alert: ReactNode;
  readonly children: ReactNode;
}) {
  const drag = useDraggable({ id: op.id, data: { index }, disabled: !movable });
  const drop = useDroppable({ id: op.id, disabled: !target });
  const over = drop.isOver && drop.active?.id !== op.id;
  const down = Number(drop.active?.data.current?.index) < index;
  return (
    <>
      <TableRow
        ref={(node) => {
          drag.setNodeRef(node);
          drop.setNodeRef(node);
        }}
        data-row="step"
        className={cn(
          "relative align-top [&>td]:py-2",
          op.completedAt !== null && "bg-success-soft/30",
          drag.isDragging && "bg-card relative z-20 opacity-80 shadow-md",
          over &&
            (down
              ? "shadow-[inset_0_-2px_0_var(--color-brand)]"
              : "shadow-[inset_0_2px_0_var(--color-brand)]"),
        )}
        style={
          drag.transform ? { transform: `translate3d(0, ${drag.transform.y}px, 0)` } : undefined
        }
      >
        <TableCell>
          <span className="inline-flex items-center gap-1">
            {movable && (
              <span
                aria-hidden
                data-slot="step-grip"
                title="Drag to change the order"
                className="text-muted-foreground hover:text-foreground -ml-1 cursor-grab touch-none"
                {...drag.listeners}
              >
                <GripVerticalIcon className="size-4" />
              </span>
            )}
            <span className="font-mono tabular">{op.seq}</span>
          </span>
        </TableCell>
        {children}
      </TableRow>
      {alert && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={COLUMNS} className="pt-0">
            {alert}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** The tick in the Done column, for staff who may tick a step done or back. */
function DoneToggle({
  done,
  label,
  onClick,
}: {
  readonly done: boolean;
  readonly label: string;
  readonly onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-pressed={done}
      title={done ? "Done: press to reopen the step" : "Press to tick the step done"}
      className={cn(
        "focus-visible:ring-ring inline-flex size-5 items-center justify-center rounded border transition-colors focus-visible:ring-2 focus-visible:outline-none",
        done
          ? "border-success bg-success text-white"
          : "border-input bg-background hover:border-foreground/50",
      )}
    >
      {done && <CheckIcon className="size-3.5" strokeWidth={3} />}
    </button>
  );
}

function DoneMark({ done }: { readonly done: boolean }) {
  return done ? (
    <CheckIcon className="text-success-ink mx-auto size-4" strokeWidth={2.5} aria-label="Done" />
  ) : (
    <span className="text-muted-foreground">—</span>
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
    <div className="text-muted-foreground flex flex-wrap gap-x-3 text-xs">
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
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-dashed px-3 py-2 text-sm",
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
    </div>
  );
}

/** Board and other material issued to the job (`issueMaterial`): the old system's ISM step. */
function MaterialRow({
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
  const allIssued =
    issued && (job.boardRequiredQty === null || job.boardIssuedQty >= job.boardRequiredQty);
  return (
    <TableRow data-row="material" className="align-top [&>td]:py-2">
      <TableCell>
        <PackageOpenIcon className="text-muted-foreground size-4" aria-hidden />
      </TableCell>
      <TableCell>
        <span className="text-muted-foreground font-mono text-[11px]">Material</span>
      </TableCell>
      <TableCell className="min-w-48 whitespace-normal">
        <div className="font-medium">Material in</div>
        <BoardRequirement job={job} className="text-muted-foreground text-xs" />
        {job.boardRequiredQty === null && (
          <div className="text-muted-foreground text-xs">
            {job.materialIssues.length > 0
              ? `${job.materialIssues.length} material movement${job.materialIssues.length === 1 ? "" : "s"}`
              : "Board is issued before the first machine runs."}
          </div>
        )}
      </TableCell>
      <TableCell>
        <span className="text-muted-foreground">—</span>
      </TableCell>
      <TableCell className="text-right tabular">
        {job.boardTargetQty === null ? (
          <span className="text-muted-foreground">—</span>
        ) : (
          <>
            {formatInteger(job.boardTargetQty)}
            <div className="text-muted-foreground text-xs">sheets</div>
          </>
        )}
      </TableCell>
      <TableCell className="text-right font-medium tabular">{qty(job.issuedQty)}</TableCell>
      <TableCell className="text-muted-foreground text-right">—</TableCell>
      <TableCell className="text-muted-foreground text-right">—</TableCell>
      <TableCell>
        <StatusBadge tone={issued ? "success" : waiting && canIssue ? "warning" : "neutral"}>
          {issued ? "Issued" : "Nothing yet"}
        </StatusBadge>
      </TableCell>
      <TableCell className="text-center">
        <DoneMark done={allIssued} />
      </TableCell>
      <TableCell className="text-right">
        {canIssue && (
          <Button variant="outline" size="sm" className="h-7" onClick={onIssue}>
            Issue
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/** Finished goods received into stock (`bookToStock`): the old system's BTS step. */
function StockRow({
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
  const done = received >= job.quantity && job.quantity > 0;
  return (
    <TableRow data-row="stock" className="align-top [&>td]:py-2">
      <TableCell>
        <PackageCheckIcon className="text-muted-foreground size-4" aria-hidden />
      </TableCell>
      <TableCell>
        <span className="text-muted-foreground font-mono text-[11px]">Stock</span>
      </TableCell>
      <TableCell className="min-w-48 whitespace-normal">
        <div className="font-medium">{label}</div>
        <div className="text-muted-foreground text-xs">
          {job.receipts.length > 0
            ? `${job.receipts.length} receipt${job.receipts.length === 1 ? "" : "s"} on ${job.pallets.length} pallet${job.pallets.length === 1 ? "" : "s"}`
            : "Finished goods go to stock on pallets"}
        </div>
      </TableCell>
      <TableCell>
        <span className="text-muted-foreground">—</span>
      </TableCell>
      <TableCell className="text-right tabular">{formatInteger(job.quantity)}</TableCell>
      <TableCell className="text-muted-foreground text-right">—</TableCell>
      <TableCell className="text-right font-medium tabular">{qty(received)}</TableCell>
      <TableCell className="text-muted-foreground text-right">—</TableCell>
      <TableCell>
        <StatusBadge tone={done ? "success" : received > 0 ? "info" : "neutral"}>
          {done ? "Received" : received > 0 ? "Part received" : "Not yet"}
        </StatusBadge>
      </TableCell>
      <TableCell className="text-center">
        <DoneMark done={done} />
      </TableCell>
      <TableCell className="text-right">
        {canBook && (
          <Button variant="outline" size="sm" className="h-7" onClick={onBookToStock}>
            {label}
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}
