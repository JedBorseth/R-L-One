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
import {
  type ComponentProps,
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useRef,
  useState,
} from "react";
import { toast } from "sonner";
import { StatusBadge, type Tone } from "@/components/app/page";
import { condensedTable } from "@/components/data-table/condensed";
import { useFitColumns, useFitToWidth } from "@/components/data-table/fit";
import { TableFrame } from "@/components/data-table/frozen";
import { lastKnown } from "@/components/floor/live";
import { PurchaseOrderLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { describeExit } from "@/lib/errors";
import { formatDate, formatInteger, formatNumber } from "@/lib/format";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { runningTimersAtom } from "@/rpc/floor";
import {
  acceptPlanSuggestionsAtom,
  machinesAtom,
  planSuggestionsQuery,
  productionKey,
} from "@/rpc/production";
import { isBookable } from "./book-production-dialog";
import { bookingWarning, bookingWarningShort } from "./booking-warning";
import { BoardRequirement, boardRequirement } from "./issue-material-dialog";
import { StepLine } from "./job-step";
import { shownStep, stepSentence } from "./job-step-text";
import { jobFitOf, machineCheck, misfitSentence } from "./machine-fit";
import { PlannedDateCell } from "./planned-date-picker";
import { firstMovable, isOperationEditable, isRouteEditable, useStepOrder } from "./route-editor";
import { type OpState, opState } from "./step-state";

const stateLabel: Record<OpState, { label: string; tone: Tone }> = {
  done: { label: "Complete", tone: "success" },
  running: { label: "Running", tone: "info" },
  started: { label: "Started", tone: "info" },
  planned: { label: "Planned", tone: "neutral" },
  unplanned: { label: "Not planned", tone: "warning" },
  outside: { label: "Outwork", tone: "info" },
};

/** Why the old system would not take a booking on the step yet; RL One warns and takes it. */
const notBookable = (job: WorksOrder, op: JobOperation) => {
  const warning = bookingWarning(job.jobSheetPrintedAt !== null, op.loadedQty);
  return warning === null ? "Job not open" : bookingWarningShort(warning);
};

interface StatusColumn {
  readonly id: string;
  readonly label: string;
  /** How readily it is left out when the table is too wide, 3 first (`useFitToWidth`). */
  readonly priority?: 1 | 2 | 3;
  readonly align?: "right" | "center";
}

/** What the table has to say about this job: a column nothing would fill in is left out. */
interface StatusFacts {
  /** A supplier does one of the steps. */
  readonly outside: boolean;
  readonly suggested: boolean;
  /** A step should have started before today to be done in time. */
  readonly startLate: boolean;
  readonly late: boolean;
  /** Which step is the one to run. */
  readonly turns: boolean;
  readonly completed: boolean;
}

/** One fact a column, in order, so each step is one line. */
const statusColumns = (facts: StatusFacts): ReadonlyArray<StatusColumn> => [
  { id: "seq", label: "Seq" },
  { id: "machine", label: "Machine" },
  { id: "step", label: "Step" },
  ...(facts.outside
    ? ([
        { id: "supplier", label: "Supplier", priority: 2 },
        { id: "po", label: "PO", priority: 2 },
        { id: "dueBack", label: "Due back", priority: 1 },
        { id: "sent", label: "Sent", priority: 3, align: "right" },
      ] as const)
    : []),
  { id: "operation", label: "Op", priority: 3 },
  { id: "speed", label: "Speed", priority: 3, align: "right" },
  { id: "setup", label: "Setup", priority: 3, align: "right" },
  { id: "crew", label: "Crew", priority: 3, align: "right" },
  { id: "toGo", label: "To go", priority: 3, align: "right" },
  { id: "planned", label: "Planned" },
  ...(facts.suggested ? ([{ id: "suggested", label: "Suggested", priority: 2 }] as const) : []),
  ...(facts.startLate ? ([{ id: "startBy", label: "Start by", priority: 2 }] as const) : []),
  { id: "plannedQty", label: "Planned qty", align: "right" },
  { id: "loaded", label: "Issued / loaded", align: "right" },
  { id: "bookable", label: "Bookable", priority: 2 },
  { id: "good", label: "Good booked", align: "right" },
  { id: "scrap", label: "Scrap", align: "right" },
  { id: "status", label: "Status" },
  ...(facts.late ? ([{ id: "late", label: "Late", priority: 1 }] as const) : []),
  // Never left out, as Late is: which step is next is said nowhere else, while a late step's
  // planned date is red and the page says that the job is late.
  ...(facts.turns ? ([{ id: "turn", label: "Turn" }] as const) : []),
  ...(facts.completed ? ([{ id: "completed", label: "Completed", priority: 3 }] as const) : []),
  { id: "done", label: "Done", align: "center" },
  { id: "actions", label: "Actions", align: "right" },
];

/** The job's columns, those left out to fit the screen too. */
const Columns = createContext<ReadonlyArray<string>>([]);

const alignClass = { right: "text-right", center: "text-center" } as const;

/** A cell of column `col`; nothing where the job has no such column. */
function Cell({ col, ...props }: { readonly col: string } & ComponentProps<"td">) {
  if (!useContext(Columns).includes(col)) return null;
  return <TableCell data-col={col} {...props} />;
}

/** A button that keeps its row to one line's height. */
const rowButton = "h-7 compact:h-6 compact:px-2 compact:text-xs";

const dash = <span className="text-muted-foreground">—</span>;

/**
 * What a row is, and a note on it, cut short to the room the other columns leave (its own width
 * doesn't count: `contain`) with the whole of it in the tooltip.
 */
function StepName({
  name,
  note,
  title,
}: {
  readonly name: ReactNode;
  readonly note?: ReactNode;
  readonly title: string;
}) {
  return (
    <div
      data-whole=""
      className="flex min-w-24 items-baseline gap-2 [contain:inline-size]"
      title={title}
    >
      <span className={cn("truncate font-medium", note ? "shrink-0" : "min-w-0")}>{name}</span>
      {note && (
        <span data-words="" className="text-muted-foreground min-w-0 truncate text-xs">
          {note}
        </span>
      )}
    </div>
  );
}

/** Material in and Book to stock have no operation or day: their name takes those columns too. */
const NAME_COLUMNS: ReadonlyArray<string> = [
  "step",
  "supplier",
  "po",
  "dueBack",
  "sent",
  "operation",
  "speed",
  "setup",
  "crew",
  "toGo",
  "planned",
  "suggested",
  "startBy",
];

function NameCell(props: ComponentProps<typeof StepName>) {
  const over = useContext(Columns).filter((id) => NAME_COLUMNS.includes(id));
  return (
    // As the table is fitted, over as many as it still shows (`data-over`, `data-table/fit.ts`).
    <TableCell colSpan={over.length} data-over={over.join(" ")}>
      <StepName {...props} />
    </TableCell>
  );
}

const qty = (v: number) => (v === 0 ? "—" : formatInteger(v));

/**
 * The job as the old system's Job Status table (PCKt024): material in, one row per operation,
 * then book to stock, each with its planned, loaded and booked quantities and whether it is
 * done. Material and stock are not routing steps (they are `issueMaterial` and `bookToStock`),
 * so the first and last rows are drawn from the job's totals. A step a supplier does shows its
 * process in place of its machine, with its supplier, purchase order and when it is due back.
 * Each row is one line: what doesn't fit the screen is left out by column, and shown on request.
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
  const timers = lastKnown(useAtomValue(runningTimersAtom))?.value ?? [];
  const today = useToday();
  const { canCall } = useAccess();
  const open = job.status === "open" || job.status === "in_progress";
  const canIssue = open && canCall("issueMaterial");
  const canChangeMachine = canCall("updateJobOperation");
  const canRemove = canCall("deleteJobOperation");
  const canRaisePo = canCall("raiseOutworkOrder");
  const canOpenPo = canCall("getPurchaseOrder");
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
  /** Planned for a day already gone, or after the job is due. */
  const lateOf = (op: JobOperation) =>
    op.plannedOn === null || op.completedAt !== null
      ? null
      : op.plannedOn < today
        ? "Behind plan"
        : op.plannedOn > job.dueOn
          ? "After due date"
          : null;
  const columns = statusColumns({
    outside: ops.some((op) => op.outsideProcessCode !== null),
    suggested: suggestions.length > 0,
    startLate: suggestions.some((s) => s.late),
    late: ops.some((op) => lateOf(op) !== null),
    turns: open && ops.some((op) => op.completedAt === null && shownStep(op.step) !== null),
    completed: ops.some((op) => op.completedAt !== null),
  });
  const instance = useRef({});
  const scroller = useRef<HTMLDivElement>(null);
  const fitted = useFitColumns(instance.current);
  useFitToWidth(
    instance.current,
    scroller,
    columns.map((c) => ({ id: c.id, priority: c.priority, numeric: c.align === "right" })),
  );
  const leftOut = columns.filter((c) => fitted.hidden.has(c.id));
  return (
    <div className="flex flex-col gap-3" aria-busy={saving}>
      {suggestions.length > 0 && <SuggestionsBar suggestions={suggestions} />}
      <DndContext sensors={sensors} onDragEnd={onDragEnd}>
        <TableFrame
          scrollerRef={scroller}
          footer={
            leftOut.length > 0 && (
              <p className="text-muted-foreground mt-2 flex flex-wrap items-center gap-x-2 text-xs print:hidden">
                <span>Left out to fit the screen: {leftOut.map((c) => c.label).join(", ")}</span>
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto p-0 text-xs"
                  onClick={fitted.keepAll}
                >
                  Show them
                </Button>
              </p>
            )
          }
        >
          <Columns.Provider value={columns.map((c) => c.id)}>
            <table
              data-own-order=""
              aria-label="Job status"
              className={cn("w-full caption-bottom text-[13px]", condensedTable)}
            >
              <TableHeader>
                <TableRow className="bg-muted/40 hover:bg-muted/40 text-muted-foreground text-xs">
                  {columns.map((c) => (
                    <TableHead
                      key={c.id}
                      data-col={c.id}
                      className={cn("text-muted-foreground", c.align && alignClass[c.align])}
                    >
                      {c.id === "actions" ? <span className="sr-only">{c.label}</span> : c.label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                <MaterialRow job={job} canIssue={canIssue} onIssue={onIssue} />
                {ops.map((op, index) => {
                  const state = opState(
                    op,
                    timers.some((t) => t.operationId === op.id),
                  );
                  const done = state === "done";
                  const late = lateOf(op);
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
                  const backLate =
                    !done && onOrder && order.dueBackOn !== null && order.dueBackOn < today;
                  const called =
                    machineNames.get(op.machineCode) ?? op.operationCode ?? "Machine operation";
                  // Two steps on one machine: only what each does tells them apart.
                  const twice = ops.some(
                    (o) =>
                      o !== op &&
                      o.machineCode === op.machineCode &&
                      o.operationCode !== op.operationCode,
                  );
                  const name = outside
                    ? op.outsideProcess
                    : twice && op.operationCode !== null && op.operationCode !== called
                      ? `${called} · ${op.operationCode}`
                      : called;
                  const inHouse = (text: ReactNode) => (outside ? dash : text);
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
                      <Cell col="machine">
                        <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
                          {outside ? op.outsideProcessCode : op.machineCode}
                        </span>
                      </Cell>
                      <Cell col="step" className="w-full">
                        <StepName name={name} title={name ?? ""} />
                      </Cell>
                      <Cell col="supplier">
                        {!outside ? (
                          dash
                        ) : order === undefined ? (
                          done ? (
                            dash
                          ) : (
                            <span data-whole="" className="text-muted-foreground">
                              No purchase order yet
                            </span>
                          )
                        ) : (
                          <OneLine className="max-w-40">{order.supplierName}</OneLine>
                        )}
                      </Cell>
                      <Cell col="po">
                        {order === undefined || order.poNo === null ? (
                          dash
                        ) : canOpenPo ? (
                          <PurchaseOrderLink poNo={order.poNo} />
                        ) : (
                          <span className="font-mono">{order.poNo}</span>
                        )}
                      </Cell>
                      <Cell
                        col="dueBack"
                        className={cn("tabular", backLate && "text-critical-ink font-medium")}
                      >
                        {done || !order?.dueBackOn ? dash : formatDate(order.dueBackOn)}
                      </Cell>
                      <Cell col="sent" className="text-right tabular">
                        {order !== undefined && order.sentQty > 0
                          ? formatNumber(order.sentQty)
                          : dash}
                      </Cell>
                      <Cell col="operation" className="font-mono text-xs">
                        {inHouse(op.operationCode ?? dash)}
                      </Cell>
                      <Cell col="speed" className="text-right tabular">
                        {inHouse(
                          op.runSpeed > 0 || done ? (
                            `${formatInteger(op.runSpeed)}/h`
                          ) : (
                            <span className="text-warning-ink font-medium">No speed set</span>
                          ),
                        )}
                      </Cell>
                      <Cell col="setup" className="text-right tabular">
                        {inHouse(`${op.setupMinutes} min`)}
                      </Cell>
                      <Cell col="crew" className="text-right tabular">
                        {inHouse(op.operators)}
                      </Cell>
                      <Cell col="toGo" className="text-right tabular">
                        {inHouse(
                          done
                            ? dash
                            : `~${formatNumber(Math.round(op.estimatedHours * 10) / 10)}h`,
                        )}
                      </Cell>
                      <Cell
                        col="planned"
                        className={cn(late && "text-critical-ink font-medium")}
                        title={late ?? undefined}
                      >
                        {inHouse(
                          <PlannedDateCell
                            job={job}
                            op={op}
                            ops={ops}
                            canPlan={canPlanDates && !done}
                          />,
                        )}
                      </Cell>
                      <Cell
                        col="suggested"
                        className={cn(
                          "text-muted-foreground tabular",
                          suggestion?.late && "text-critical-ink font-medium",
                        )}
                      >
                        {suggestion ? formatDate(suggestion.suggestedOn) : "—"}
                      </Cell>
                      <Cell
                        col="startBy"
                        className={cn(
                          "text-muted-foreground tabular",
                          suggestion?.late && "text-critical-ink font-medium",
                        )}
                      >
                        {suggestion?.late ? (
                          <span title={`Should have started ${formatDate(suggestion.latestStart)}`}>
                            {formatDate(suggestion.latestStart)}
                          </span>
                        ) : (
                          "—"
                        )}
                      </Cell>
                      <Cell col="plannedQty" className="text-right tabular">
                        {formatInteger(op.plannedQty)}
                      </Cell>
                      {/* OrderlineBOX's loading: printing the sheet loads the first step, each
                      booking the next. Shown, not enforced (docs/departures.md). */}
                      <Cell
                        col="loaded"
                        className={cn(
                          "text-right tabular",
                          !outside && !done && !op.bookable && "text-warning-ink",
                        )}
                        title={!outside && !done && !op.bookable ? notBookable(job, op) : undefined}
                      >
                        {inHouse(formatInteger(op.loadedQty))}
                      </Cell>
                      <Cell
                        col="bookable"
                        data-many-lines=""
                        className="min-w-32 whitespace-normal compact:min-w-28"
                      >
                        {inHouse(
                          done ? (
                            dash
                          ) : op.bookable ? (
                            <span className="text-muted-foreground">Yes</span>
                          ) : (
                            <span className="text-warning-ink">
                              No: {notBookable(job, op).toLowerCase()}
                            </span>
                          ),
                        )}
                      </Cell>
                      <Cell col="good" className="text-right font-medium tabular">
                        {qty(op.bookedQty)}
                      </Cell>
                      <Cell
                        col="scrap"
                        className={cn(
                          "text-right tabular",
                          op.scrappedQty > 0 && "text-serious-ink",
                        )}
                      >
                        {qty(op.scrappedQty)}
                      </Cell>
                      <Cell col="status">
                        <StatusBadge tone={tone}>{label}</StatusBadge>
                      </Cell>
                      <Cell col="late">
                        {late ? <StatusBadge tone="critical">{late}</StatusBadge> : dash}
                      </Cell>
                      <Cell col="turn">
                        {done || shownStep(op.step) === null ? (
                          dash
                        ) : (
                          <div data-whole="" className="w-max">
                            <StepLine
                              step={op.step}
                              short
                              title={stepSentence(op.step)}
                              className="text-[11px]"
                            />
                          </div>
                        )}
                      </Cell>
                      <Cell col="completed" className="tabular">
                        {op.completedAt ? formatDate(op.completedAt) : dash}
                      </Cell>
                      <Cell col="done" className="text-center">
                        {onToggleComplete && !outside ? (
                          <DoneToggle
                            done={done}
                            onClick={() => onToggleComplete(op)}
                            label={`${done ? "Reopen" : "Complete"} step ${op.seq} (${op.machineCode})`}
                          />
                        ) : (
                          <DoneMark done={done} />
                        )}
                      </Cell>
                      <Cell col="actions" className="text-right">
                        <span className="inline-flex items-center justify-end gap-1">
                          {canBook && isBookable(op) && (
                            <Button
                              variant="outline"
                              size="sm"
                              className={rowButton}
                              onClick={() => onBook(op)}
                            >
                              Book
                            </Button>
                          )}
                          {canRaisePo && open && outside && !done && !onOrder && (
                            <Button
                              variant="outline"
                              size="sm"
                              className={rowButton}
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
                                  className="size-7 compact:size-6"
                                  aria-label={`Change step ${op.seq} (${op.outsideProcess ?? op.machineCode})`}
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
                                  <DropdownMenuItem
                                    variant="destructive"
                                    onSelect={() => onRemove(op)}
                                  >
                                    <Trash2Icon />
                                    Remove step
                                  </DropdownMenuItem>
                                )}
                              </DropdownMenuContent>
                            </DropdownMenu>
                          )}
                        </span>
                      </Cell>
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
            </table>
          </Columns.Provider>
        </TableFrame>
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
  const columns = useContext(Columns).length;
  return (
    <>
      <TableRow
        ref={(node) => {
          drag.setNodeRef(node);
          drop.setNodeRef(node);
        }}
        data-row="step"
        className={cn(
          "relative",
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
        <Cell col="seq">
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
        </Cell>
        {children}
      </TableRow>
      {alert && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={columns}>{alert}</TableCell>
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
  const need = boardRequirement(job);
  const movements =
    job.materialIssues.length > 0
      ? `${job.materialIssues.length} material movement${job.materialIssues.length === 1 ? "" : "s"}`
      : "Board is issued before the first machine runs.";
  return (
    <TableRow data-row="material">
      <Cell col="seq">
        <PackageOpenIcon className="text-muted-foreground size-4" aria-hidden />
      </Cell>
      <Cell col="machine">
        <span className="text-muted-foreground font-mono text-[11px]">Material</span>
      </Cell>
      <NameCell
        name="Material in"
        note={job.boardRequiredQty === null ? movements : <BoardRequirement job={job} inline />}
        title={
          need === null
            ? `Material in: ${movements}`
            : `Material in: ${formatInteger(need.required)} sheets needed, ${formatInteger(need.issued)} issued${need.toIssue > 0 ? `, ${formatInteger(need.toIssue)} to issue` : need.over > 0 ? `, ${formatInteger(need.over)} over` : ""}`
        }
      />
      <Cell col="plannedQty" className="text-right tabular">
        {job.boardTargetQty === null ? (
          dash
        ) : (
          <span title={`${formatInteger(job.boardTargetQty)} sheets`}>
            {formatInteger(job.boardTargetQty)}
          </span>
        )}
      </Cell>
      <Cell col="loaded" className="text-right font-medium tabular">
        {qty(job.issuedQty)}
      </Cell>
      <Cell col="bookable">{dash}</Cell>
      <Cell col="good" className="text-right">
        {dash}
      </Cell>
      <Cell col="scrap" className="text-right">
        {dash}
      </Cell>
      <Cell col="status">
        <StatusBadge tone={issued ? "success" : waiting && canIssue ? "warning" : "neutral"}>
          {issued ? "Issued" : "Nothing yet"}
        </StatusBadge>
      </Cell>
      <Cell col="late">{dash}</Cell>
      <Cell col="turn">{dash}</Cell>
      <Cell col="completed">{dash}</Cell>
      <Cell col="done" className="text-center">
        <DoneMark done={allIssued} />
      </Cell>
      <Cell col="actions" className="text-right">
        {canIssue && (
          <Button variant="outline" size="sm" className={rowButton} onClick={onIssue}>
            Issue
          </Button>
        )}
      </Cell>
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
  const receipts =
    job.receipts.length > 0
      ? `${job.receipts.length} receipt${job.receipts.length === 1 ? "" : "s"} on ${job.pallets.length} pallet${job.pallets.length === 1 ? "" : "s"}`
      : "Finished goods go to stock on pallets";
  return (
    <TableRow data-row="stock">
      <Cell col="seq">
        <PackageCheckIcon className="text-muted-foreground size-4" aria-hidden />
      </Cell>
      <Cell col="machine">
        <span className="text-muted-foreground font-mono text-[11px]">Stock</span>
      </Cell>
      <NameCell name={label} note={receipts} title={`${label}: ${receipts}`} />
      <Cell col="plannedQty" className="text-right tabular">
        {formatInteger(job.quantity)}
      </Cell>
      <Cell col="loaded" className="text-right">
        {dash}
      </Cell>
      <Cell col="bookable">{dash}</Cell>
      <Cell col="good" className="text-right font-medium tabular">
        {qty(received)}
      </Cell>
      <Cell col="scrap" className="text-right">
        {dash}
      </Cell>
      <Cell col="status">
        <StatusBadge tone={done ? "success" : received > 0 ? "info" : "neutral"}>
          {done ? "Received" : received > 0 ? "Part received" : "Not yet"}
        </StatusBadge>
      </Cell>
      <Cell col="late">{dash}</Cell>
      <Cell col="turn">{dash}</Cell>
      <Cell col="completed">{dash}</Cell>
      <Cell col="done" className="text-center">
        <DoneMark done={done} />
      </Cell>
      <Cell col="actions" className="text-right">
        {canBook && (
          <Button variant="outline" size="sm" className={rowButton} onClick={onBookToStock}>
            {label}
          </Button>
        )}
      </Cell>
    </TableRow>
  );
}
