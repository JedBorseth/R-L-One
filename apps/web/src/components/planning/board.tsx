import { useDndContext, useDraggable, useDroppable } from "@dnd-kit/core";
import type { CrewAssignment, Machine, ReferenceCode } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import {
  AlertTriangleIcon,
  ArrowUpToLineIcon,
  CalendarClockIcon,
  CalendarDaysIcon,
  CirclePauseIcon,
  CirclePlayIcon,
  DraftingCompassIcon,
  ExternalLinkIcon,
  InboxIcon,
  ListChecksIcon,
  LockIcon,
  LockOpenIcon,
  MoreHorizontalIcon,
  PrinterIcon,
} from "lucide-react";
import { createContext, type ReactElement, type ReactNode, useContext, useState } from "react";
import { EmptyMessage } from "@/components/app/page";
import { holdText } from "@/components/production/job-hold-text";
import { stepSentence } from "@/components/production/job-step-text";
import { NoSpeedFlag } from "@/components/production/no-speed";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate, formatNumber, formatPercent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CrewSummary } from "./crew";
import type { DragData, DropData } from "./dnd";
import {
  type Board,
  type BoardCell,
  type BoardRow,
  checkDrop,
  type DropCheck,
  machinesWithoutSpeed,
  type PlanItem,
} from "./model";
import { BoardCard, CardDetails, DoneCard } from "./op-card";
import { grabCard } from "./sensors";

/** A job picked out from its page (Open in Planning), and the step's machine and day. */
export interface PlanningFocus {
  readonly woNo: number;
  readonly machineCode: string | null;
  readonly day: string | null;
}

/** Marks a card of the job picked out: a ring, and `data-highlighted` to scroll to it. */
export const focusRing = "ring-brand ring-offset-background rounded-md ring-2 ring-offset-1";

/** What every cell and card on the board needs, without threading props through each. */
export interface BoardContextValue {
  /** The job picked out, if any. */
  readonly focus?: PlanningFocus | null;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  /** Null when the user can't take an operation off the plan (`unplanOperation`). */
  readonly onUnplan: ((item: PlanItem) => void) | null;
  /** Null when the user can't lock a planned date (`planOperation`). */
  readonly onToggleLock: ((item: PlanItem) => void) | null;
  /** Asks for a day to plan the operation on; null when the user can't move it. */
  readonly onPickDate: ((item: PlanItem) => void) | null;
  /** Puts a planned step first on its machine's day; null when the user can't move it. */
  readonly onRunFirst: ((item: PlanItem) => void) | null;
  /** Opens Move steps on a machine's day; null when the user can't move many, or in a what-if. */
  readonly onMoveDay: ((line: string, day: string) => void) | null;
  /** The user can drag operations to plan them (`moveOperation`). */
  readonly canMove: boolean;
  /** This week's crew. */
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly crewBusy: boolean;
  /**
   * Whether a step's card is left off the board (its job waits for stock on order, or the step
   * is not ready to run). It stays in the plan's hours and run order; each cell says how many
   * it leaves out.
   */
  readonly isHidden: IsHidden;
  /** Why they are left off: "waiting for stock on order". */
  readonly hiddenWhy: string;
  /** Asks why a job is held, or releases one that is; null when the user may not. */
  readonly onHold: ((item: PlanItem) => void) | null;
  /** Marks the job's CAD ready, or not. */
  readonly onCadReady: ((item: PlanItem) => void) | null;
  /** Resolves true once saved. Null when the user can't change a crew (`setMachineCrew`). */
  readonly onCrewChange:
    | ((
        machineCode: string,
        operatorCodes: ReadonlyArray<string>,
        was: ReadonlyArray<string>,
      ) => Promise<boolean>)
    | null;
}

/** Whether a step is left off the board and out of the drawer. */
export type IsHidden = (item: PlanItem) => boolean;

/** A reason as the start of a tooltip: "Waiting for stock on order". */
export const hiddenTitle = (why: string) => why.charAt(0).toUpperCase() + why.slice(1);

export const BoardContext = createContext<BoardContextValue | null>(null);

export const useBoard = () => {
  const value = useContext(BoardContext);
  if (!value) throw new Error("BoardContext is missing");
  return value;
};

/** The operation being dragged, if any. */
export const useDraggedItem = (): PlanItem | null => {
  const { active } = useDndContext();
  const data = active?.data.current as DragData | undefined;
  return data?.kind === "op" ? data.item : null;
};

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
export const weekdayOf = (iso: string) => weekday.format(new Date(`${iso}T00:00:00Z`));
export const hours = (value: number) => formatNumber(Math.round(value * 10) / 10);

/** Narrow enough that Monday to Friday, and Behind, fit a 1440 screen beside the drawer. */
const MACHINE_REM = 10.5;
const DAY_REM = 6.25;

export function PlanningBoard({ board }: { readonly board: Board }) {
  const { today } = useBoard();
  if (board.rows.length === 0) {
    return (
      <EmptyMessage
        icon={CalendarClockIcon}
        title="No machines on the board"
        description="Machines marked as planning resources show here, and any machine with work. Turn on “All machines” to see the rest."
      />
    );
  }
  const showBehind = board.showBehind && board.rows.some((r) => r.behind.length > 0);
  const behindCount = board.rows.reduce((s, r) => s + r.behind.length, 0);

  return (
    // The board scrolls in its own box, sideways past a laptop's width and down past its height,
    // so the day headings and the machines stay in view, also while a card is dragged.
    <div
      data-scroll-x="planning-board"
      className="relative -mx-5 max-h-[max(26rem,calc(100svh-9rem))] overflow-auto px-5 pb-1"
    >
      <table
        className="w-full table-fixed border-separate border-spacing-0 text-sm"
        style={{
          minWidth: `${MACHINE_REM + DAY_REM * (board.days.length + (showBehind ? 1 : 0))}rem`,
        }}
      >
        <caption className="sr-only">
          Planning board: operations by machine and day. Drag a card to another day or machine, onto
          another card to run before it, or into the drawer to unschedule it.
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="bg-card text-muted-foreground sticky top-0 left-0 z-30 w-42 border-b pr-3 pb-2 2xl:w-52 text-left align-bottom text-xs font-medium shadow-[-1.25rem_0_0_0_var(--color-card)]"
            >
              Machine and crew
            </th>
            {showBehind && (
              <th
                scope="col"
                className="bg-serious-soft sticky top-0 z-20 rounded-tl-md border-b px-2 pt-1 pb-2 text-left align-bottom text-xs font-normal"
              >
                <div className="text-serious-ink flex items-center gap-1 font-medium">
                  <AlertTriangleIcon className="size-3.5" />
                  Behind
                </div>
                <div className="text-serious-ink/80 tabular">{behindCount} from earlier weeks</div>
              </th>
            )}
            {board.days.map((day) => (
              <DayHeader key={day} board={board} day={day} isToday={day === today} />
            ))}
          </tr>
        </thead>
        <tbody>
          {board.rows.map((row) => (
            <BoardRowView key={row.code} row={row} showBehind={showBehind} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function DayHeader({
  board,
  day,
  isToday,
}: {
  readonly board: Board;
  readonly day: string;
  readonly isToday: boolean;
}) {
  let planned = 0;
  let capacity = 0;
  let count = 0;
  let catchUp = false;
  for (const row of board.rows) {
    const cell = row.cells.find((c) => c.day === day);
    if (!cell) continue;
    planned += cell.plannedHours;
    capacity += cell.capacityHours;
    count += cell.items.length;
    if (cell.catchUp && cell.capacityHours > 0) catchUp = true;
  }
  return (
    <th
      scope="col"
      className={cn(
        "sticky top-0 z-20 border-b px-2 pt-1 pb-2 text-left align-bottom text-xs font-normal",
        isToday ? "bg-brand-soft rounded-t-md" : "bg-card",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className={cn("font-medium", isToday ? "text-foreground" : "text-muted-foreground")}>
          {weekdayOf(day)}
        </span>
        {isToday ? (
          <span className="bg-brand text-brand-foreground rounded px-1 text-[10px] font-semibold tracking-wide uppercase">
            Today
          </span>
        ) : (
          catchUp && (
            <span
              className="bg-muted text-muted-foreground rounded px-1 text-[10px] font-semibold tracking-wide uppercase"
              title="Catch-up day: plan onto it by hand; suggested dates skip it"
            >
              Catch-up
            </span>
          )
        )}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="flex items-center gap-1">
          <span className="text-foreground text-[13px] font-semibold tracking-[-0.01em]">
            {formatDate(day)}
          </span>
          {count > 0 && (
            <Link
              to="/planning/work-to"
              search={{ day }}
              aria-label={`Print the work-to list for ${formatDate(day)}`}
              title="Print the work-to list"
              className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 inline-flex size-5 items-center justify-center rounded outline-none focus-visible:ring-[3px] print:hidden"
            >
              <PrinterIcon className="size-3.5" />
            </Link>
          )}
        </span>
        <span className="text-muted-foreground tabular">
          {capacity > 0
            ? `${hours(planned)}/${hours(capacity)}h`
            : count > 0
              ? `${count} ops`
              : "Closed"}
        </span>
      </div>
    </th>
  );
}

function BoardRowView({
  row,
  showBehind,
}: {
  readonly row: BoardRow;
  readonly showBehind: boolean;
}) {
  const board = useBoard();
  const dragged = useDraggedItem();
  const check = dragged ? checkDrop(dragged, row, board.byCode) : null;
  const util = row.capacityHours > 0 ? row.plannedHours / row.capacityHours : 0;
  const crew = board.crew.filter((c) => c.machineCode === row.code);
  const onCrewChange = board.onCrewChange;
  const crewDrop = useDroppable({
    id: `crew:${row.code}`,
    data: { kind: "crew", row: row.code } satisfies DropData,
  });
  const { active } = useDndContext();
  const draggingOperator = (active?.data.current as DragData | undefined)?.kind === "operator";

  return (
    <tr className="group/machine" data-machine={row.code}>
      <th
        scope="row"
        ref={crewDrop.setNodeRef}
        className={cn(
          "bg-card sticky left-0 z-10 border-b py-2.5 pr-3 text-left align-top font-normal shadow-[-1.25rem_0_0_0_var(--color-card)] transition-colors",
          check && !check.ok && "opacity-60",
          draggingOperator && crewDrop.isOver && "bg-brand-soft",
        )}
      >
        <div className="flex h-full flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
              {row.code}
            </span>
            {row.machines.length > 1 && (
              <span className="text-muted-foreground truncate font-mono text-[10px]">
                +{" "}
                {row.machines
                  .slice(1)
                  .map((m) => m.code)
                  .join(" ")}
              </span>
            )}
            <span className="text-muted-foreground ml-auto text-[11px] tabular">
              {hours(row.plannedHours)}h · {formatPercent(util)}
            </span>
          </div>
          <span className="text-muted-foreground line-clamp-1 text-xs leading-snug">
            {row.description || "—"}
            {row.unplannedCount > 0 && (
              <span className="text-foreground/70">
                {" "}
                · <InboxIcon className="inline size-3 align-[-2px]" /> {row.unplannedCount}
              </span>
            )}
          </span>
          <LoadBar ratio={util} />
          <NoSpeedFlag machines={machinesWithoutSpeed(row.machines, rowItems(row))} />
          <CrewSummary
            machineCode={row.code}
            crew={crew}
            crewNeeded={row.crewNeeded}
            week={board.crew}
            operators={board.operators}
            busy={board.crewBusy}
            onChange={onCrewChange && ((codes, was) => onCrewChange(row.code, codes, was))}
          />
        </div>
      </th>
      {showBehind && (
        <td className="bg-serious-soft/25 border-b p-1.5 align-top">
          <div className="flex flex-col gap-1">
            <CellCards items={row.behind} row={row} day={null} />
          </div>
        </td>
      )}
      {row.cells.map((cell) => (
        <DayCell key={cell.day} row={row} cell={cell} check={check} />
      ))}
    </tr>
  );
}

/** Every step a row holds, behind and in the days shown. */
const rowItems = (row: BoardRow) => [...row.behind, ...row.cells.flatMap((c) => c.items)];

function DayCell({
  row,
  cell,
  check,
}: {
  readonly row: BoardRow;
  readonly cell: BoardCell;
  readonly check: DropCheck | null;
}) {
  const { today, focus, onMoveDay } = useBoard();
  const closed = cell.capacityHours <= 0;
  const focused =
    focus != null &&
    focus.day === cell.day &&
    focus.machineCode !== null &&
    (row.code === focus.machineCode || row.machines.some((m) => m.code === focus.machineCode));
  const { setNodeRef, over, active } = useDroppableCell(row.code, cell.day);
  const overData = over?.data.current as DropData | undefined;
  const overHere =
    overData !== undefined &&
    (overData.kind === "cell" || overData.kind === "before") &&
    overData.row === row.code &&
    overData.day === cell.day;
  const draggingOp = (active?.data.current as DragData | undefined)?.kind === "op";
  const refused = draggingOp && (closed || (check !== null && !check.ok));
  const isToday = cell.day === today;

  return (
    <td
      ref={setNodeRef}
      data-day={cell.day}
      data-catch-up={cell.catchUp ? "" : undefined}
      data-focused={focused ? "" : undefined}
      className={cn(
        "h-20 border-b p-1.5 align-top transition-colors",
        isToday && "bg-brand-soft/25",
        focused && "bg-brand-soft/40 ring-brand/60 ring-2 ring-inset",
        cell.catchUp && !closed && !isToday && "bg-muted/40",
        closed &&
          "bg-[repeating-linear-gradient(135deg,var(--color-muted)_0_1px,transparent_1px_7px)]",
        overHere && !refused && "bg-brand-soft/70 ring-brand/50 ring-2 ring-inset",
        overHere && refused && "bg-critical-soft/50",
        refused && "cursor-not-allowed",
      )}
    >
      <div className="flex flex-col gap-1">
        {closed ? (
          cell.items.length === 0 &&
          cell.done.length === 0 && (
            <span className="text-muted-foreground pt-6 text-center text-[11px]">Closed</span>
          )
        ) : (
          <CellLoad planned={cell.plannedHours} capacity={cell.capacityHours}>
            {onMoveDay && cell.items.length > 0 && (
              <MoveDayButton line={row.code} day={cell.day} onMoveDay={onMoveDay} />
            )}
          </CellLoad>
        )}
        <CellCards items={cell.items} row={row} day={cell.day} />
        {cell.done.map((item) => (
          <DoneCard key={item.operationId} item={item} />
        ))}
      </div>
    </td>
  );
}

/** Opens Move steps on a machine's day: for when it is down, or the day has to be cleared. */
export function MoveDayButton({
  line,
  day,
  onMoveDay,
}: {
  readonly line: string;
  readonly day: string;
  readonly onMoveDay: (line: string, day: string) => void;
}) {
  return (
    <button
      type="button"
      aria-label={`Move ${line}'s steps on ${formatDate(day)}`}
      title={`Move ${line}'s steps on ${formatDate(day)} (machine down, or to make room)`}
      onClick={() => onMoveDay(line, day)}
      className="text-muted-foreground hover:text-foreground hover:bg-muted focus-visible:ring-ring/50 inline-flex size-5 shrink-0 items-center justify-center rounded outline-none focus-visible:ring-[3px]"
    >
      <ListChecksIcon className="size-3.5" />
    </button>
  );
}

/** A cell's cards in run order, less the jobs left out, with a note of those. */
function CellCards({
  items,
  row,
  day,
}: {
  readonly items: ReadonlyArray<PlanItem>;
  readonly row: BoardRow;
  readonly day: string | null;
}) {
  const { isHidden, hiddenWhy } = useBoard();
  const hidden = items.filter(isHidden);
  return (
    <>
      {items
        .filter((i) => !isHidden(i))
        .map((item) => (
          <DraggableCard key={item.operationId} item={item} row={row} day={day} />
        ))}
      {hidden.length > 0 && (
        <span
          data-hidden-steps={hidden.length}
          title={`${hiddenTitle(hiddenWhy)}: job ${[...new Set(hidden.map((i) => i.woNo))].join(", ")}`}
          className="text-muted-foreground rounded-md border border-dashed px-1.5 py-0.5 text-[10.5px] tabular"
        >
          {hidden.length} hidden · {hours(hidden.reduce((sum, i) => sum + i.estimatedHours, 0))}h
        </span>
      )}
    </>
  );
}

const useDroppableCell = (row: string, day: string) => {
  const drop = useDroppable({
    id: `cell:${row}|${day}`,
    data: { kind: "cell", row, day } satisfies DropData,
  });
  return { setNodeRef: drop.setNodeRef, over: drop.over, active: drop.active };
};

/**
 * A card on the board: drag it anywhere, drop another card on it to run first, hover for
 * details, and its menu opens the job, locks the date or sends it back to the drawer.
 */
function DraggableCard({
  item,
  row,
  day,
}: {
  readonly item: PlanItem;
  readonly row: BoardRow;
  /** Null in the Behind column, which is not a drop target. */
  readonly day: string | null;
}) {
  const board = useBoard();
  const drag = useDraggable({
    id: `op:${item.operationId}`,
    data: { kind: "op", item } satisfies DragData,
    disabled: !board.canMove,
  });
  const before = useDroppable({
    id: `before:${item.operationId}`,
    data: {
      kind: "before",
      row: row.code,
      day: day ?? "",
      operationId: item.operationId,
    } satisfies DropData,
    disabled: day === null || !board.canMove,
  });
  const dragging = drag.active !== null;
  const showLine = before.isOver && !drag.isDragging;
  const highlighted = board.focus?.woNo === item.woNo;

  return (
    <div
      ref={before.setNodeRef}
      className={cn("group/card relative", highlighted && focusRing)}
      data-operation={item.operationId}
      data-highlighted={highlighted ? "" : undefined}
    >
      {showLine && (
        <span aria-hidden className="bg-brand absolute inset-x-0 -top-[3px] h-[2px] rounded-full" />
      )}
      <CardHover item={item} dragging={dragging}>
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          aria-label={[
            `Job ${item.woNo} on ${item.machineCode}${item.plannedOn ? ` ${formatDate(item.plannedOn)}` : ""}`,
            stepSentence(item.step),
            item.rush ? "Rush" : "",
            item.hold ? holdText(item.hold) : "",
          ]
            .filter(Boolean)
            .join(". ")}
          className={cn(
            "focus-visible:ring-ring/50 block w-full rounded-md text-left outline-none focus-visible:ring-[3px]",
            board.canMove && grabCard,
            drag.isDragging && "opacity-35",
          )}
        >
          <BoardCard
            item={item}
            today={board.today}
            showMachine={row.machines.length > 1 || item.machineCode !== row.code}
            className="hover:border-foreground/25 transition-[border-color,box-shadow] hover:shadow-sm"
          />
        </button>
      </CardHover>
    </div>
  );
}

/**
 * A planning card (`children`, its button) with its details on hover and its menu. The details lie
 * over the next card, so they go as soon as the pointer leaves the card, its menu opens or a card
 * is dragged, and a press goes through them (`styles.css`): left up, they swallowed the press that
 * should have picked the next card up.
 */
export function CardHover({
  item,
  dragging,
  children,
}: {
  readonly item: PlanItem;
  /** Any card is being dragged. */
  readonly dragging: boolean;
  readonly children: ReactElement;
}) {
  const { today } = useBoard();
  const [hovered, setHovered] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <>
      <Tooltip
        open={hovered && !menuOpen && !dragging}
        onOpenChange={setHovered}
        disableHoverableContent
      >
        <TooltipTrigger asChild>{children}</TooltipTrigger>
        <TooltipContent side="right" data-press-through="" className="max-w-64">
          <CardDetails item={item} today={today} />
        </TooltipContent>
      </Tooltip>
      <CardMenu
        item={item}
        onOpenChange={(open) => {
          setMenuOpen(open);
          setHovered(false);
        }}
      />
    </>
  );
}

function CardMenu({
  item,
  onOpenChange,
}: {
  readonly item: PlanItem;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const { today, onToggleLock, onUnplan, onPickDate, onRunFirst, onHold, onCadReady } = useBoard();
  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          aria-label={`Actions: job ${item.woNo}`}
          className="bg-card text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 data-[state=open]:opacity-100 absolute top-0.5 right-0.5 inline-flex size-5 items-center justify-center rounded opacity-0 shadow-sm outline-none group-hover/card:opacity-100 focus-visible:opacity-100 focus-visible:ring-[3px]"
        >
          <MoreHorizontalIcon className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem asChild>
          <Link to="/production/$woNo" params={{ woNo: String(item.woNo) }}>
            <ExternalLinkIcon />
            Open job {item.woNo}
          </Link>
        </DropdownMenuItem>
        {onPickDate && (
          <DropdownMenuItem onSelect={() => onPickDate(item)}>
            <CalendarDaysIcon />
            {item.plannedOn === null ? "Plan on a day…" : "Change day…"}
          </DropdownMenuItem>
        )}
        {onRunFirst && item.plannedOn !== null && (
          <DropdownMenuItem onSelect={() => onRunFirst(item)}>
            <ArrowUpToLineIcon />
            {item.plannedOn < today ? "Run first today" : "Run first"}
          </DropdownMenuItem>
        )}
        {onToggleLock && item.plannedOn !== null && (
          <DropdownMenuItem onSelect={() => onToggleLock(item)}>
            {item.dateLocked ? <LockOpenIcon /> : <LockIcon />}
            {item.dateLocked ? "Unlock date" : "Lock date"}
          </DropdownMenuItem>
        )}
        {onHold && (
          <DropdownMenuItem onSelect={() => onHold(item)}>
            {item.hold ? <CirclePlayIcon /> : <CirclePauseIcon />}
            {item.hold ? "Release job" : "Put job on hold…"}
          </DropdownMenuItem>
        )}
        {onCadReady && (
          <DropdownMenuItem onSelect={() => onCadReady(item)}>
            <DraftingCompassIcon />
            {item.cadReady ? "CAD not ready any more" : "Mark CAD ready"}
          </DropdownMenuItem>
        )}
        {onUnplan && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onUnplan(item)}>
              <InboxIcon />
              Unschedule
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Planned against available hours for one machine-day: a hairline bar plus the numbers. */
function CellLoad({
  planned,
  capacity,
  children,
}: {
  readonly planned: number;
  readonly capacity: number;
  /** What can be done with the day, at the end of the line. */
  readonly children?: ReactNode;
}) {
  const ratio = capacity > 0 ? planned / capacity : 0;
  if (planned <= 0) {
    return (
      <div className="text-muted-foreground/70 flex items-center justify-end gap-1 px-0.5 text-right text-[10.5px] tabular">
        {formatNumber(capacity)}h free
        {children}
      </div>
    );
  }
  return (
    <div className="flex items-center gap-1.5 px-0.5">
      <LoadBar ratio={ratio} className="flex-1" />
      <span
        className={cn(
          "text-[10.5px] tabular",
          ratio > 1 ? "text-critical-ink font-semibold" : "text-muted-foreground",
        )}
      >
        {hours(planned)}/{formatNumber(capacity)}h
      </span>
      {children}
    </div>
  );
}

export function LoadBar({
  ratio,
  className,
}: {
  readonly ratio: number;
  readonly className?: string;
}) {
  const pct = Math.min(1, ratio) * 100;
  return (
    <div className={cn("bg-muted h-1 rounded-full", className)} aria-hidden>
      <div
        className={cn(
          "h-full rounded-full",
          ratio > 1 ? "bg-critical" : ratio > 0.9 ? "bg-warning" : "bg-foreground/45",
        )}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}
