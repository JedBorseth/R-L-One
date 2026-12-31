import { useDndContext, useDraggable, useDroppable } from "@dnd-kit/core";
import {
  AlertTriangleIcon,
  CalendarClockIcon,
  CalendarIcon,
  InboxIcon,
  LockIcon,
  PackageIcon,
} from "lucide-react";
import { Fragment } from "react";
import { EmptyMessage } from "@/components/app/page";
import { BoardStatusLine, useBoardStatus } from "@/components/production/board-status";
import { CadReadyLine } from "@/components/production/cad-ready";
import { BoardStockFlag, boardGradeText } from "@/components/production/job-board";
import { HoldLine } from "@/components/production/job-hold";
import { holdText } from "@/components/production/job-hold-text";
import { sampleText } from "@/components/production/job-sample";
import { StepLine } from "@/components/production/job-step";
import { shownStep, stepSentence } from "@/components/production/job-step-text";
import { NoSpeedFlag } from "@/components/production/no-speed";
import { RedoTag } from "@/components/production/redo";
import { OrderShippedTag } from "@/components/production/status";
import { RushTag } from "@/components/rush";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { formatDate, formatInteger } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  CardMenu,
  focusRing,
  hiddenTitle,
  hours,
  LoadBar,
  MoveDayButton,
  useBoard,
  useDraggedItem,
  weekdayOf,
} from "./board";
import { CrewSummary } from "./crew";
import type { DragData, DropData } from "./dnd";
import {
  checkDrop,
  dueIn,
  flagLabel,
  flagsOf,
  type Lane,
  type LaneDay,
  type Lanes,
  machinesWithoutSpeed,
  type PlanItem,
  sheetText,
} from "./model";
import { CardDetails, DoneCard, NoSpeedLine } from "./op-card";
import { grabCard } from "./sensors";

/**
 * The lanes board: one column per machine (its planning line, so the Jumbo's three sizes are one
 * lane), its jobs earliest day first and in each day's run order. Dropping a card in a lane asks
 * which day it goes on, since where it lands in the list doesn't say.
 */
export function LanesBoard({ lanes }: { readonly lanes: Lanes }) {
  if (lanes.lanes.length === 0) {
    return (
      <EmptyMessage
        icon={CalendarClockIcon}
        title="No machines on the board"
        description="Machines marked as planning resources show here, and any machine with work. Turn on “All machines” to see the rest."
      />
    );
  }
  return (
    // A lane per machine runs on past the screen, like the week board's days: the board's own
    // sideways scroll (apps/e2e/tests/sideways.ts, "planning-board"). A lane grows as tall as its
    // cards, with no scroll of its own: the page scrolls down instead.
    <div data-scroll-x="planning-board" className="-mx-5 overflow-x-auto px-5 pb-2">
      <div className="flex min-w-max items-start gap-3">
        {lanes.lanes.map((lane) => (
          <LaneView key={lane.code} lane={lane} />
        ))}
      </div>
    </div>
  );
}

function LaneView({ lane }: { readonly lane: Lane }) {
  const board = useBoard();
  const dragged = useDraggedItem();
  const check = dragged ? checkDrop(dragged, lane, board.byCode) : null;
  const drop = useDroppable({
    id: `lane:${lane.code}`,
    data: { kind: "lane", row: lane.code } satisfies DropData,
  });
  const { over, active } = useDndContext();
  const overData = over?.data.current as DropData | undefined;
  const overHere =
    (overData?.kind === "lane" || overData?.kind === "lane-before") && overData.row === lane.code;
  const dragKind = (active?.data.current as DragData | undefined)?.kind;
  const refused = dragKind === "op" && check !== null && !check.ok;
  const crew = board.crew.filter((c) => c.machineCode === lane.code);
  const onCrewChange = board.onCrewChange;
  const shown = lane.items.filter((i) => !board.isHidden(i));
  const hidden = lane.items.filter((i) => board.isHidden(i));
  const behind = shown.filter((i) => (i.plannedOn ?? "") < board.today).length;

  return (
    <section
      ref={drop.setNodeRef}
      aria-label={`${lane.code} lane`}
      data-lane={lane.code}
      className={cn(
        "bg-muted/60 flex w-72 shrink-0 flex-col rounded-xl border transition-colors",
        overHere && !refused && "bg-brand-soft/60 ring-brand/50 ring-2",
        overHere && refused && "bg-critical-soft/50",
        refused && "cursor-not-allowed opacity-70",
      )}
    >
      <header className="flex flex-col gap-1.5 px-3 pt-3 pb-2">
        <div className="flex items-center gap-2">
          <span className="bg-foreground text-background inline-flex h-5 items-center rounded px-1.5 font-mono text-[11px] font-semibold">
            {lane.code}
          </span>
          {lane.machines.length > 1 && (
            <span
              className="text-muted-foreground truncate font-mono text-[10px]"
              title="Planned on this line too"
            >
              +{" "}
              {lane.machines
                .slice(1)
                .map((m) => m.code)
                .join(" ")}
            </span>
          )}
          <span
            className="text-muted-foreground ml-auto text-xs font-medium tabular"
            title="Jobs planned"
          >
            {shown.length}
          </span>
        </div>
        <span className="line-clamp-1 text-[13px] leading-snug font-semibold">
          {lane.description || lane.code}
        </span>
        <span className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[11px] tabular">
          <span>{hours(lane.plannedHours)}h planned</span>
          {behind > 0 && (
            <span className="text-serious-ink flex items-center gap-0.5 font-medium">
              <AlertTriangleIcon className="size-3" />
              {behind} behind
            </span>
          )}
          {lane.unplannedCount > 0 && (
            <span className="flex items-center gap-0.5" title="Waiting in the drawer">
              <InboxIcon className="size-3" /> {lane.unplannedCount}
            </span>
          )}
        </span>
        <NoSpeedFlag machines={machinesWithoutSpeed(lane.machines, lane.items)} />
        <CrewSummary
          machineCode={lane.code}
          crew={crew}
          crewNeeded={lane.crewNeeded}
          week={board.crew}
          operators={board.operators}
          busy={board.crewBusy}
          onChange={onCrewChange && ((codes, was) => onCrewChange(lane.code, codes, was))}
        />
      </header>
      <div className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2">
        {shown.length === 0 && hidden.length === 0 && lane.done.length === 0 && (
          <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
            Nothing planned. Drop a job here.
          </span>
        )}
        {shown.map((item, i) => {
          const day = item.plannedOn ?? "";
          const newDay = i === 0 || shown[i - 1]?.plannedOn !== item.plannedOn;
          return (
            <Fragment key={item.operationId}>
              {newDay && (
                <DayDivider
                  line={lane.code}
                  day={day}
                  today={board.today}
                  load={lane.days.get(day)}
                />
              )}
              <LaneCard item={item} lane={lane} />
            </Fragment>
          );
        })}
        {hidden.length > 0 && (
          <span
            data-hidden-steps={hidden.length}
            title={`${hiddenTitle(board.hiddenWhy)}: job ${[...new Set(hidden.map((i) => i.woNo))].join(", ")}`}
            className="text-muted-foreground rounded-md border border-dashed px-2 py-1 text-[11px] tabular"
          >
            {hidden.length} hidden · {hours(hidden.reduce((sum, i) => sum + i.estimatedHours, 0))}h
          </span>
        )}
        {lane.done.length > 0 && (
          <div className="flex flex-col gap-1 pt-1" data-lane-done={lane.done.length}>
            <span className="text-muted-foreground px-1 text-[11px] font-semibold">Done</span>
            {lane.done.map((item) => (
              <DoneCard key={item.operationId} item={item} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/** Where a new day starts in a lane: the day and its load on the line. */
function DayDivider({
  line,
  day,
  today,
  load,
}: {
  readonly line: string;
  readonly day: string;
  readonly today: string;
  readonly load: LaneDay | undefined;
}) {
  const { onMoveDay } = useBoard();
  const past = day < today;
  const capacity = load?.capacityHours;
  const ratio = capacity !== undefined && capacity > 0 ? (load?.plannedHours ?? 0) / capacity : 0;
  return (
    <div className="mt-1 flex flex-col gap-0.5 px-1 first:mt-0" data-lane-day={day}>
      <div className="flex items-baseline justify-between gap-2 text-[11px]">
        <span
          className={cn(
            "font-semibold",
            past ? "text-serious-ink" : day === today ? "text-brand-ink" : "text-foreground",
          )}
        >
          {weekdayOf(day)} {formatDate(day)}
          {day === today ? " · Today" : past ? " · Behind" : ""}
        </span>
        {onMoveDay && (
          <span className="ml-auto self-center">
            <MoveDayButton line={line} day={day} onMoveDay={onMoveDay} />
          </span>
        )}
        {capacity !== undefined && (
          <span
            className={cn(
              "tabular",
              ratio > 1 ? "text-critical-ink font-semibold" : "text-muted-foreground",
            )}
          >
            {capacity > 0 ? `${hours(load?.plannedHours ?? 0)}/${hours(capacity)}h` : "Closed"}
          </span>
        )}
      </div>
      {capacity !== undefined && capacity > 0 && <LoadBar ratio={ratio} />}
    </div>
  );
}

/** A card in a lane: drag it to another lane or place (a day is asked for), hover for details. */
function LaneCard({ item, lane }: { readonly item: PlanItem; readonly lane: Lane }) {
  const board = useBoard();
  const drag = useDraggable({
    id: `op:${item.operationId}`,
    data: { kind: "op", item } satisfies DragData,
    disabled: !board.canMove,
  });
  const before = useDroppable({
    id: `lane-before:${item.operationId}`,
    data: { kind: "lane-before", row: lane.code, operationId: item.operationId } satisfies DropData,
    disabled: !board.canMove,
  });
  const dragging = drag.active !== null;
  const showLine = before.isOver && !drag.isDragging;
  const highlighted = board.focus?.woNo === item.woNo;

  return (
    <div
      ref={before.setNodeRef}
      className={cn("group/card relative", highlighted && focusRing, highlighted && "rounded-lg")}
      data-operation={item.operationId}
      data-highlighted={highlighted ? "" : undefined}
    >
      {showLine && (
        <span aria-hidden className="bg-brand absolute inset-x-1 -top-[5px] h-[3px] rounded-full" />
      )}
      <Tooltip open={dragging ? false : undefined}>
        <TooltipTrigger asChild>
          <button
            type="button"
            ref={drag.setNodeRef}
            {...drag.listeners}
            {...drag.attributes}
            aria-label={[
              `Job ${item.woNo} on ${item.machineCode}${item.plannedOn ? ` ${formatDate(item.plannedOn)}` : ""}`,
              stepSentence(item.step),
              item.rush ? "Rush" : "",
              item.redo ? "Redo" : "",
              item.hold ? holdText(item.hold) : "",
            ]
              .filter(Boolean)
              .join(". ")}
            className={cn(
              "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
              board.canMove && grabCard,
              drag.isDragging && "opacity-35",
            )}
          >
            <LaneCardBody
              item={item}
              today={board.today}
              showMachine={lane.machines.length > 1 || item.machineCode !== lane.code}
              className="hover:border-foreground/25 transition-[border-color,box-shadow] hover:shadow-sm"
            />
          </button>
        </TooltipTrigger>
        <TooltipContent side="right" className="max-w-64">
          <CardDetails item={item} today={board.today} />
        </TooltipContent>
      </Tooltip>
      <CardMenu item={item} />
    </div>
  );
}

/**
 * What a lane card shows: customer and PO, the job and part, its day and due date, quantity
 * and hours, board grade and sheet size, its step, and what is wrong with where it sits.
 */
export function LaneCardBody({
  item,
  today,
  showMachine,
  className,
}: {
  readonly item: PlanItem;
  readonly today: string;
  readonly showMachine: boolean;
  readonly className?: string;
}) {
  const flags = flagsOf(item, today);
  const boardStatus = useBoardStatus(item.woNo);
  const progress = item.plannedQty > 0 ? item.bookedQty / item.plannedQty : 0;
  const later = shownStep(item.step)?.state === "later";
  const lateDay = flags.includes("behind") || flags.includes("after-due");
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-lg border px-2.5 pt-2 pb-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.04)]",
        item.jobStatus === "in_progress" && "border-info/40",
        later && "bg-muted/50 border-dashed shadow-none",
        className,
      )}
    >
      {/* Labels along the top, as on a Trello card. */}
      <span className="mb-1.5 flex flex-wrap gap-1" aria-hidden>
        <span
          className={cn(
            "h-1.5 w-8 rounded-full",
            flags.length > 0 ? "bg-critical" : item.bookedQty > 0 ? "bg-info" : "bg-brand/70",
          )}
        />
        {item.sample && <span className="bg-info/60 h-1.5 w-6 rounded-full" />}
        {item.dateLocked && <span className="bg-foreground/40 h-1.5 w-6 rounded-full" />}
      </span>
      <span className="block text-[13px] leading-snug font-semibold">
        {item.sample && <span className="text-info-ink">{sampleText(item.sample)} · </span>}
        {item.customerName ?? "Stock job"}
      </span>
      {item.customerPo && (
        <span className="text-muted-foreground block truncate text-[12px] leading-snug">
          PO: {item.customerPo}
        </span>
      )}
      <span className="mt-1 flex items-center gap-1.5">
        <span className="font-mono text-[11.5px] font-semibold">Job {item.woNo}</span>
        <RushTag rush={item.rush} />
        <RedoTag redo={item.redo} />
        <OrderShippedTag shipped={item.orderShipped} />
        {showMachine && (
          <span className="bg-muted text-muted-foreground rounded px-1 font-mono text-[10px] font-medium">
            {item.machineCode}
          </span>
        )}
        {item.dateLocked && (
          <LockIcon className="text-muted-foreground size-3 shrink-0" aria-label="Date locked" />
        )}
        {item.board && item.board.state !== "not_needed" && (
          <BoardStockFlag board={item.board} className="size-3.5" />
        )}
      </span>
      {(item.partNo || item.description) && (
        <span className="text-muted-foreground block truncate text-[11.5px]">
          {item.partNo}
          {item.description ? ` · ${item.description}` : ""}
        </span>
      )}
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular">
        {item.plannedOn && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium",
              lateDay ? "bg-critical-soft text-critical-ink" : "bg-muted text-foreground/80",
            )}
          >
            <CalendarIcon className="size-3" />
            Runs {formatDate(item.plannedOn)}, due {formatDate(item.jobDueOn)}
          </span>
        )}
        <span
          className={cn(
            item.jobDueOn < today ? "text-critical-ink font-medium" : "text-muted-foreground",
          )}
        >
          {dueIn(item.jobDueOn, today)}
        </span>
      </span>
      <span className="text-muted-foreground mt-1 block text-[11px] leading-relaxed tabular">
        Qty {formatInteger(item.remainingQty > 0 ? item.remainingQty : item.plannedQty)} ·{" "}
        {hours(item.estimatedHours)}h
        {item.board && (
          <>
            {" · "}
            <PackageIcon className="inline size-3 align-[-2px]" /> {boardGradeText(item.board)}
          </>
        )}
        {item.sheet && <span className="block">Sheet {sheetText(item.sheet)}</span>}
      </span>
      <StepLine step={item.step} className="mt-1 text-[11px]" />
      <HoldLine hold={item.hold} className="mt-0.5 text-[11px]" />
      <CadReadyLine cad={item.cadReady} className="mt-0.5 text-[11px]" />
      <NoSpeedLine item={item} className="mt-0.5 text-[11px]" />
      {boardStatus && (
        <BoardStatusLine
          status={boardStatus}
          board={item.board}
          late={flags.includes("board-late")}
          className="mt-0.5 text-[11px]"
        />
      )}
      {flags[0] && (
        <span className="text-critical-ink mt-1 block text-[10px] font-semibold tracking-wide uppercase">
          {flags.map((f) => flagLabel[f]).join(" · ")}
        </span>
      )}
      {progress > 0 && (
        <span aria-hidden className="bg-muted absolute inset-x-0 bottom-0 h-[3px]">
          <span
            className="bg-info block h-full"
            style={{ width: `${Math.min(1, progress) * 100}%` }}
          />
        </span>
      )}
    </span>
  );
}
