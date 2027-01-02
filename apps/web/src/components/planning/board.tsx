import { useDraggable, useDroppable } from "@dnd-kit/core";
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
  type LucideIcon,
  MoreHorizontalIcon,
  PrinterIcon,
} from "lucide-react";
import { type ReactElement, useState } from "react";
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
import { hours, useBoard, useDragged, useRefused } from "./board-context";
import { CrewSummary } from "./crew";
import type { DragData, DropData } from "./dnd";
import {
  type Board,
  type BoardCell,
  type BoardRow,
  type Lane,
  machinesWithoutSpeed,
  type PlanItem,
  sumOf,
} from "./model";
import { BoardCard, CardDetails, DoneCard, LaneCard } from "./op-card";
import { grabCard } from "./sensors";

/** Marks a card of the job picked out: a ring, and `data-highlighted` to scroll to it. */
export const focusRing = "ring-brand ring-offset-background rounded-md ring-2 ring-offset-1";

const weekday = new Intl.DateTimeFormat("en-CA", { weekday: "short", timeZone: "UTC" });
export const weekdayOf = (iso: string) => weekday.format(new Date(`${iso}T00:00:00Z`));

export function NoMachines() {
  return (
    <EmptyMessage
      icon={CalendarClockIcon}
      title="No machines on the board"
      description="Machines marked as planning resources show here, and any machine with work. Turn on “All machines” to see the rest."
    />
  );
}

/** A planning line's code, and those of the machines planned on it too. */
export function LineCode({
  line,
  title,
}: {
  readonly line: BoardRow | Lane;
  readonly title?: string;
}) {
  return (
    <>
      <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
        {line.code}
      </span>
      {line.machines.length > 1 && (
        <span className="text-muted-foreground truncate font-mono text-[10px]" title={title}>
          +{" "}
          {line.machines
            .slice(1)
            .map((m) => m.code)
            .join(" ")}
        </span>
      )}
    </>
  );
}

/** What a line lacks: a machine's speed, its crew. `items` is every step it holds. */
export function LineNeeds({
  line,
  items,
}: {
  readonly line: BoardRow | Lane;
  readonly items: ReadonlyArray<PlanItem>;
}) {
  return (
    <>
      <NoSpeedFlag machines={machinesWithoutSpeed(line.machines, items)} />
      <CrewSummary machineCode={line.code} crewNeeded={line.crewNeeded} />
    </>
  );
}

/** Narrow enough that Monday to Friday, and Behind, fit a 1440 screen beside the drawer. */
const MACHINE_REM = 10.5;
const DAY_REM = 6.25;

export function PlanningBoard({ board }: { readonly board: Board }) {
  const { today } = useBoard();
  if (board.rows.length === 0) return <NoMachines />;
  const behindCount = sumOf(board.rows, (r) => r.behind.length);
  const showBehind = board.showBehind && behindCount > 0;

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
  const cells = board.rows.flatMap((row) => row.cells.filter((c) => c.day === day));
  const planned = sumOf(cells, (c) => c.plannedHours);
  const capacity = sumOf(cells, (c) => c.capacityHours);
  const count = sumOf(cells, (c) => c.items.length);
  const catchUp = cells.some((c) => c.catchUp && c.capacityHours > 0);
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
  const refused = useRefused(row);
  const util = row.capacityHours > 0 ? row.plannedHours / row.capacityHours : 0;
  const crewDrop = useDroppable({
    id: `crew:${row.code}`,
    data: { kind: "crew", row: row.code } satisfies DropData,
  });
  const draggingOperator = useDragged()?.kind === "operator";

  return (
    <tr className="group/machine" data-machine={row.code}>
      <th
        scope="row"
        ref={crewDrop.setNodeRef}
        className={cn(
          "bg-card sticky left-0 z-10 border-b py-2.5 pr-3 text-left align-top font-normal shadow-[-1.25rem_0_0_0_var(--color-card)] transition-colors",
          refused && "opacity-60",
          draggingOperator && crewDrop.isOver && "bg-brand-soft",
        )}
      >
        <div className="flex h-full flex-col gap-1.5">
          <div className="flex items-center gap-2">
            <LineCode line={row} />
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
          <LineNeeds line={row} items={[...row.behind, ...row.cells.flatMap((c) => c.items)]} />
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
        <DayCell key={cell.day} row={row} cell={cell} lineRefused={refused} />
      ))}
    </tr>
  );
}

function DayCell({
  row,
  cell,
  lineRefused,
}: {
  readonly row: BoardRow;
  readonly cell: BoardCell;
  /** The step being dragged can't be planned on the row. */
  readonly lineRefused: boolean;
}) {
  const { today, focus } = useBoard();
  const closed = cell.capacityHours <= 0;
  const focused =
    focus?.day === cell.day && [row, ...row.machines].some((m) => m.code === focus.machineCode);
  const { setNodeRef, over, active } = useDroppable({
    id: `cell:${row.code}|${cell.day}`,
    data: { kind: "cell", row: row.code, day: cell.day } satisfies DropData,
  });
  const overData = over?.data.current as DropData | undefined;
  const overHere =
    (overData?.kind === "cell" || overData?.kind === "before") &&
    overData.row === row.code &&
    overData.day === cell.day;
  const refused =
    lineRefused || (closed && (active?.data.current as DragData | undefined)?.kind === "op");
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
          <CellLoad line={row.code} cell={cell} />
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
export function MoveDayButton({ line, day }: { readonly line: string; readonly day: string }) {
  const { onMoveDay } = useBoard();
  if (!onMoveDay) return null;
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
  const { isHidden } = useBoard();
  return (
    <>
      {items
        .filter((i) => !isHidden(i))
        .map((item) => (
          <DraggableCard key={item.operationId} item={item} line={row} day={day} />
        ))}
      <HiddenSteps items={items} className="px-1.5 py-0.5 text-[10.5px]" />
    </>
  );
}

/** Says how many of the steps are left off the board, which jobs', and why. */
export function HiddenSteps({
  items,
  className,
}: {
  readonly items: ReadonlyArray<PlanItem>;
  readonly className: string;
}) {
  const { isHidden, hiddenWhy } = useBoard();
  const hidden = items.filter(isHidden);
  if (hidden.length === 0) return null;
  return (
    <span
      data-hidden-steps={hidden.length}
      title={`${hiddenWhy.charAt(0).toUpperCase()}${hiddenWhy.slice(1)}: job ${[...new Set(hidden.map((i) => i.woNo))].join(", ")}`}
      className={cn("text-muted-foreground rounded-md border border-dashed", className, "tabular")}
    >
      {hidden.length} hidden · {hours(sumOf(hidden, (i) => i.estimatedHours))}h
    </span>
  );
}

/** A button that is a step's card, to pick up and drag: `name` and the step's marks say which. */
export const useCardButton = (item: PlanItem, name: string, place: "board" | "lane" | "drawer") => {
  const { canMove } = useBoard();
  const drag = useDraggable({
    id: `op:${item.operationId}`,
    data: { kind: "op", item } satisfies DragData,
    disabled: !canMove,
  });
  const said = [
    name,
    stepSentence(item.step),
    item.rush && "Rush",
    place === "lane" && item.redo && "Redo",
    item.hold && holdText(item.hold),
  ];
  return {
    drag,
    button: {
      ref: drag.setNodeRef,
      ...drag.listeners,
      ...drag.attributes,
      "aria-label": said.filter(Boolean).join(". "),
      className: cn(
        "focus-visible:ring-ring/50 block w-full",
        place === "board" ? "rounded-md" : "rounded-lg",
        "text-left outline-none focus-visible:ring-[3px]",
        canMove && grabCard,
        drag.isDragging && "opacity-35",
      ),
    },
  };
};

/**
 * A card on the board, or in a lane (which asks for the day): drag it anywhere, drop another card
 * on it to run first, hover for details, and its menu opens the job, locks the date or sends it
 * back to the drawer.
 */
export function DraggableCard({
  item,
  line,
  day,
}: {
  readonly item: PlanItem;
  readonly line: BoardRow | Lane;
  /** Null in the Behind column, which is not a drop target; undefined in a lane. */
  readonly day?: string | null;
}) {
  const board = useBoard();
  const inLane = day === undefined;
  const { operationId } = item;
  const on = `Job ${item.woNo} on ${item.machineCode}${item.plannedOn ? ` ${formatDate(item.plannedOn)}` : ""}`;
  const { drag, button } = useCardButton(item, on, inLane ? "lane" : "board");
  const before = useDroppable({
    id: `${inLane ? "lane-before" : "before"}:${operationId}`,
    data: (inLane
      ? { kind: "lane-before", row: line.code, operationId }
      : { kind: "before", row: line.code, day: day ?? "", operationId }) satisfies DropData,
    disabled: day === null || !board.canMove,
  });
  const highlighted = board.focus?.woNo === item.woNo;
  const Card = inLane ? LaneCard : BoardCard;

  return (
    <div
      ref={before.setNodeRef}
      className={cn(
        "group/card relative",
        highlighted && focusRing,
        highlighted && inLane && "rounded-lg",
      )}
      data-operation={operationId}
      data-highlighted={highlighted ? "" : undefined}
    >
      {before.isOver && !drag.isDragging && (
        <span
          aria-hidden
          className={cn(
            "bg-brand absolute",
            inLane ? "inset-x-1 -top-[5px] h-[3px]" : "inset-x-0 -top-[3px] h-[2px]",
            "rounded-full",
          )}
        />
      )}
      <CardHover item={item} dragging={drag.active !== null}>
        <button type="button" {...button}>
          <Card
            item={item}
            showMachine={line.machines.length > 1 || item.machineCode !== line.code}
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
function CardHover({
  item,
  dragging,
  children,
}: {
  readonly item: PlanItem;
  /** Any card is being dragged. */
  readonly dragging: boolean;
  readonly children: ReactElement;
}) {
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
          <CardDetails item={item} />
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
  const choice = (act: ((item: PlanItem) => void) | null, Icon: LucideIcon, label: string) =>
    act && (
      <DropdownMenuItem onSelect={() => act(item)}>
        <Icon />
        {label}
      </DropdownMenuItem>
    );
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
        {choice(
          onPickDate,
          CalendarDaysIcon,
          item.plannedOn === null ? "Plan on a day…" : "Change day…",
        )}
        {item.plannedOn !== null && (
          <>
            {choice(
              onRunFirst,
              ArrowUpToLineIcon,
              item.plannedOn < today ? "Run first today" : "Run first",
            )}
            {item.dateLocked
              ? choice(onToggleLock, LockOpenIcon, "Unlock date")
              : choice(onToggleLock, LockIcon, "Lock date")}
          </>
        )}
        {item.hold
          ? choice(onHold, CirclePlayIcon, "Release job")
          : choice(onHold, CirclePauseIcon, "Put job on hold…")}
        {choice(
          onCadReady,
          DraftingCompassIcon,
          item.cadReady ? "CAD not ready any more" : "Mark CAD ready",
        )}
        {onUnplan && <DropdownMenuSeparator />}
        {choice(onUnplan, InboxIcon, "Unschedule")}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Planned against available hours for one machine-day: a hairline bar plus the numbers. */
function CellLoad({ line, cell }: { readonly line: string; readonly cell: BoardCell }) {
  const { plannedHours: planned, capacityHours: capacity } = cell;
  const move = cell.items.length > 0 && <MoveDayButton line={line} day={cell.day} />;
  if (planned <= 0) {
    return (
      <div className="text-muted-foreground/70 flex items-center justify-end gap-1 px-0.5 text-right text-[10.5px] tabular">
        {formatNumber(capacity)}h free
        {move}
      </div>
    );
  }
  const ratio = planned / capacity;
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
      {move}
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
  return (
    <div className={cn("bg-muted h-1 rounded-full", className)} aria-hidden>
      <div
        className={cn(
          "h-full rounded-full",
          ratio > 1 ? "bg-critical" : ratio > 0.9 ? "bg-warning" : "bg-foreground/45",
        )}
        style={{ width: `${Math.min(1, ratio) * 100}%` }}
      />
    </div>
  );
}
