import { useDndContext, useDroppable } from "@dnd-kit/core";
import { AlertTriangleIcon, InboxIcon } from "lucide-react";
import { Fragment } from "react";
import { formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  DraggableCard,
  HiddenSteps,
  LineCode,
  LineNeeds,
  LoadBar,
  MoveDayButton,
  NoMachines,
  weekdayOf,
} from "./board";
import { hours, useBoard, useRefused } from "./board-context";
import type { DropData } from "./dnd";
import type { Lane, LaneDay, Lanes } from "./model";
import { DoneCard } from "./op-card";

/**
 * The lanes board: one column per machine (its planning line, so the Jumbo's three sizes are one
 * lane), its jobs earliest day first and in each day's run order. Dropping a card in a lane asks
 * which day it goes on, since where it lands in the list doesn't say.
 */
export function LanesBoard({ lanes }: { readonly lanes: Lanes }) {
  if (lanes.lanes.length === 0) return <NoMachines />;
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
  const { today, isHidden } = useBoard();
  const refused = useRefused(lane);
  const drop = useDroppable({
    id: `lane:${lane.code}`,
    data: { kind: "lane", row: lane.code } satisfies DropData,
  });
  const { over } = useDndContext();
  const overData = over?.data.current as DropData | undefined;
  const overHere =
    (overData?.kind === "lane" || overData?.kind === "lane-before") && overData.row === lane.code;
  const shown = lane.items.filter((i) => !isHidden(i));
  const behind = shown.filter((i) => (i.plannedOn ?? "") < today).length;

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
          <LineCode line={lane} title="Planned on this line too" />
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
        <LineNeeds line={lane} items={lane.items} />
      </header>
      <div className="flex min-h-16 flex-1 flex-col gap-2 px-2 pb-2">
        {lane.items.length === 0 && lane.done.length === 0 && (
          <span className="text-muted-foreground rounded-lg border border-dashed px-3 py-4 text-center text-xs">
            Nothing planned. Drop a job here.
          </span>
        )}
        {shown.map((item, i) => {
          const day = item.plannedOn ?? "";
          const newDay = i === 0 || shown[i - 1]?.plannedOn !== item.plannedOn;
          return (
            <Fragment key={item.operationId}>
              {newDay && <DayDivider line={lane.code} day={day} load={lane.days.get(day)} />}
              <DraggableCard item={item} line={lane} />
            </Fragment>
          );
        })}
        <HiddenSteps items={lane.items} className="px-2 py-1 text-[11px]" />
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
  load,
}: {
  readonly line: string;
  readonly day: string;
  readonly load: LaneDay | undefined;
}) {
  const { today, onMoveDay } = useBoard();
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
            <MoveDayButton line={line} day={day} />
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
