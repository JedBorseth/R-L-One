import { useDndContext, useDraggable, useDroppable } from "@dnd-kit/core";
import type { CrewAssignment, Machine, PlanSuggestion, ReferenceCode } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import {
  CalendarCheckIcon,
  CopyIcon,
  GripVerticalIcon,
  InboxIcon,
  SearchIcon,
  UsersIcon,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatDayMonth, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { operatorName } from "./crew";
import type { DragData, DropData } from "./dnd";
import { type Board, type PlanItem, resourceOf } from "./model";
import { DrawerCard } from "./op-card";

const ALL = "all";

/**
 * The side drawer: operations nobody has planned (drag one onto a day; drop a card here to
 * unschedule it) and the week's crew (drag an operator onto a machine).
 */
export function PlanningDrawer({
  board,
  today,
  byCode,
  crew,
  operators,
  weekOf,
  onCopyCrew,
  crewBusy,
  suggestions,
  onAcceptSuggestions,
  accepting,
}: {
  readonly board: Board;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly weekOf: string;
  readonly onCopyCrew: () => void;
  readonly crewBusy: boolean;
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  readonly onAcceptSuggestions: (operationIds: ReadonlyArray<number>) => void;
  readonly accepting: boolean;
}) {
  const [tab, setTab] = useState<"unscheduled" | "crew">("unscheduled");
  const lateCount = board.unplanned.filter((i) => i.jobDueOn < today).length;

  return (
    <aside
      aria-label="Planning drawer"
      className="bg-card shadow-card flex max-h-[calc(100svh-5.5rem)] min-h-0 w-full flex-col rounded-xl lg:sticky lg:top-[4.5rem] lg:w-72 lg:shrink-0 xl:w-[22rem]"
    >
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v === "crew" ? "crew" : "unscheduled")}
        className="flex min-h-0 flex-1 flex-col gap-0"
      >
        <div className="border-b px-4 pt-4 pb-3">
          <TabsList className="h-8 w-full">
            <TabsTrigger value="unscheduled" className="text-xs">
              <InboxIcon />
              Unscheduled
              <span
                className={cn(
                  "rounded px-1 text-[10.5px] tabular",
                  lateCount > 0 ? "bg-critical-soft text-critical-ink" : "bg-muted",
                )}
              >
                {board.unplanned.length}
              </span>
            </TabsTrigger>
            <TabsTrigger value="crew" className="text-xs">
              <UsersIcon />
              Crew
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="unscheduled" className="flex min-h-0 flex-1 flex-col">
          <Unscheduled
            board={board}
            today={today}
            byCode={byCode}
            suggestions={suggestions}
            onAccept={onAcceptSuggestions}
            accepting={accepting}
          />
        </TabsContent>
        <TabsContent value="crew" className="flex min-h-0 flex-1 flex-col">
          <CrewList
            crew={crew}
            operators={operators}
            weekOf={weekOf}
            onCopyCrew={onCopyCrew}
            busy={crewBusy}
          />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function Unscheduled({
  board,
  today,
  byCode,
  suggestions,
  onAccept,
  accepting,
}: {
  readonly board: Board;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  readonly onAccept: (operationIds: ReadonlyArray<number>) => void;
  readonly accepting: boolean;
}) {
  const suggested = useMemo(
    () => new Map(suggestions.map((s) => [s.operationId, s])),
    [suggestions],
  );
  const [search, setSearch] = useState("");
  const [machine, setMachine] = useState(ALL);
  const drop = useDroppable({ id: "drawer", data: { kind: "drawer" } satisfies DropData });
  const { active } = useDndContext();
  const dragged = active?.data.current as DragData | undefined;
  const unplanning = dragged?.kind === "op" && dragged.item.plannedOn !== null;

  const resources = useMemo(
    () => [...new Set(board.unplanned.map((i) => resourceOf(i.machineCode, byCode)))].sort(),
    [board.unplanned, byCode],
  );
  const items = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return board.unplanned.filter((item) => {
      if (machine !== ALL && resourceOf(item.machineCode, byCode) !== machine) return false;
      if (!needle) return true;
      return [
        String(item.woNo),
        item.customerName ?? "stock",
        item.customerCode ?? "",
        item.partNo,
        item.description,
        item.machineCode,
        item.orderNo === null ? "" : String(item.orderNo),
      ].some((v) => v.toLowerCase().includes(needle));
    });
  }, [board.unplanned, byCode, machine, search]);
  const visibleSuggestions = items.flatMap((i) => {
    const s = suggested.get(i.operationId);
    return s ? [s] : [];
  });
  /** Every suggested operation of a job, so a job is planned in one go. */
  const jobSuggestions = (woNo: number) =>
    suggestions.filter((s) => s.woNo === woNo).map((s) => s.operationId);

  return (
    <div
      ref={drop.setNodeRef}
      className={cn(
        "relative flex min-h-0 flex-1 flex-col transition-colors",
        unplanning && "bg-muted/40",
        unplanning && drop.isOver && "bg-brand-soft/60",
      )}
    >
      <div className="flex gap-2 px-4 pt-3 pb-2">
        <div className="relative flex-1">
          <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2" />
          <Input
            aria-label="Search unscheduled"
            placeholder="Job, customer, part…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-8 pl-8 text-xs"
          />
        </div>
        <Select value={machine} onValueChange={setMachine}>
          <SelectTrigger aria-label="Machine" size="sm" className="h-8 w-24 text-xs">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>All</SelectItem>
            {resources.map((code) => (
              <SelectItem key={code} value={code}>
                {code}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {visibleSuggestions.length > 0 && !unplanning && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {visibleSuggestions.length} with suggested days
            {visibleSuggestions.some((s) => s.late) && (
              <span className="text-critical-ink font-medium">
                {" "}
                · {new Set(visibleSuggestions.filter((s) => s.late).map((s) => s.woNo)).size} behind
              </span>
            )}
          </span>
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            disabled={accepting}
            onClick={() => {
              const n = visibleSuggestions.length;
              if (
                window.confirm(`Plan ${n} operation${n === 1 ? "" : "s"} on their suggested days?`)
              ) {
                onAccept(visibleSuggestions.map((s) => s.operationId));
              }
            }}
          >
            <CalendarCheckIcon />
            Plan all suggested
          </Button>
        </div>
      )}
      {unplanning && (
        <div
          className={cn(
            "mx-4 mb-2 rounded-lg border-2 border-dashed px-3 py-4 text-center text-xs font-medium",
            drop.isOver ? "border-brand text-foreground" : "text-muted-foreground",
          )}
        >
          Drop here to unschedule
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-4">
        {items.length === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-xs">
            {board.unplanned.length === 0
              ? "Every job is on the board."
              : "Nothing matches the search."}
          </p>
        ) : (
          items.map((item) => (
            <DraggableDrawerCard
              key={item.operationId}
              item={item}
              today={today}
              suggestion={suggested.get(item.operationId)}
              onAccept={() => onAccept(jobSuggestions(item.woNo))}
              accepting={accepting}
            />
          ))
        )}
      </div>
    </div>
  );
}

function DraggableDrawerCard({
  item,
  today,
  suggestion,
  onAccept,
  accepting,
}: {
  readonly item: PlanItem;
  readonly today: string;
  readonly suggestion: PlanSuggestion | undefined;
  readonly onAccept: () => void;
  readonly accepting: boolean;
}) {
  const drag = useDraggable({
    id: `op:${item.operationId}`,
    data: { kind: "op", item } satisfies DragData,
  });
  return (
    <div data-operation={item.operationId}>
      <div className="group/drawer relative">
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          aria-label={`Unscheduled job ${item.woNo} on ${item.machineCode}, due ${item.jobDueOn}`}
          className={cn(
            "focus-visible:ring-ring/50 block w-full cursor-grab touch-none rounded-lg text-left outline-none focus-visible:ring-[3px] active:cursor-grabbing",
            drag.isDragging && "opacity-35",
          )}
        >
          <DrawerCard
            item={item}
            today={today}
            className="hover:border-foreground/25 hover:shadow-sm"
          />
        </button>
        <Link
          to="/production/$woNo"
          params={{ woNo: String(item.woNo) }}
          className="text-muted-foreground hover:text-foreground bg-card absolute right-2 bottom-1.5 rounded px-1 text-[11px] opacity-0 group-hover/drawer:opacity-100 focus-visible:opacity-100"
        >
          Open
        </Link>
      </div>
      {suggestion && (
        <SuggestionBar suggestion={suggestion} onAccept={onAccept} accepting={accepting} />
      )}
    </div>
  );
}

/** The suggested day under a drawer card, with a button to plan the job on its suggestions. */
export function SuggestionBar({
  suggestion,
  onAccept,
  accepting,
}: {
  readonly suggestion: PlanSuggestion;
  readonly onAccept: () => void;
  readonly accepting: boolean;
}) {
  return (
    <div
      className={cn(
        "-mt-1.5 flex items-center justify-between gap-2 rounded-b-lg border border-t-0 px-3 pt-2.5 pb-1.5 text-[11px]",
        suggestion.late ? "bg-critical-soft/50" : "bg-muted/40",
      )}
      data-suggestion={suggestion.operationId}
    >
      <span className="min-w-0 truncate">
        <span className="text-muted-foreground">Suggested </span>
        <span className="font-medium">{formatDayMonth(suggestion.suggestedOn)}</span>
        {suggestion.days > 1 && (
          <span className="text-muted-foreground"> · {suggestion.days} days</span>
        )}
        {suggestion.late && (
          <span
            className="text-critical-ink font-semibold"
            title={`It should have started by ${formatDayMonth(suggestion.latestStart)}`}
          >
            {" "}
            · Behind
          </span>
        )}
        {suggestion.finishesAfterDue && !suggestion.late && (
          <span className="text-critical-ink font-semibold"> · After due</span>
        )}
      </span>
      <Button
        size="sm"
        variant="ghost"
        className="h-6 px-2 text-[11px]"
        disabled={accepting}
        onClick={onAccept}
        aria-label={`Plan job ${suggestion.woNo} on its suggested days`}
      >
        Plan
      </Button>
    </div>
  );
}

function CrewList({
  crew,
  operators,
  weekOf,
  onCopyCrew,
  busy,
}: {
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly weekOf: string;
  readonly onCopyCrew: () => void;
  readonly busy: boolean;
}) {
  const machinesOf = new Map<string, Array<string>>();
  for (const a of crew) {
    const list = machinesOf.get(a.operatorCode) ?? [];
    list.push(a.machineCode);
    machinesOf.set(a.operatorCode, list);
  }
  const free = operators.filter((o) => !machinesOf.has(o.code));
  const placed = operators.filter((o) => machinesOf.has(o.code));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="text-muted-foreground flex items-center justify-between gap-2 px-4 pt-3 pb-2 text-xs">
        <span>Week of {formatDayMonth(weekOf)} · drag a name onto a machine</span>
        <Button
          variant="outline"
          size="sm"
          className="h-7 text-xs"
          disabled={busy}
          onClick={onCopyCrew}
        >
          <CopyIcon />
          Copy last week
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 pb-4">
        {operators.length === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-xs">
            No operators yet. Add them under{" "}
            <Link to="/setup/codes" search={{ kind: "operator" }} className="underline">
              Setup → Codes
            </Link>{" "}
            (operator).
          </p>
        ) : (
          <>
            <OperatorGroup
              title={`Not on a machine (${free.length})`}
              operators={free}
              machinesOf={machinesOf}
            />
            <OperatorGroup
              title={`On a machine (${placed.length})`}
              operators={placed}
              machinesOf={machinesOf}
            />
          </>
        )}
      </div>
    </div>
  );
}

function OperatorGroup({
  title,
  operators,
  machinesOf,
}: {
  readonly title: string;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly machinesOf: ReadonlyMap<string, ReadonlyArray<string>>;
}) {
  if (operators.length === 0) return null;
  return (
    <section>
      <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wide uppercase">
        {title}
      </h3>
      <div className="flex flex-col gap-1">
        {operators.map((op) => (
          <DraggableOperator key={op.code} operator={op} machines={machinesOf.get(op.code) ?? []} />
        ))}
      </div>
    </section>
  );
}

function DraggableOperator({
  operator,
  machines,
}: {
  readonly operator: ReferenceCode;
  readonly machines: ReadonlyArray<string>;
}) {
  const name = operatorName(operator);
  const drag = useDraggable({
    id: `operator:${operator.code}`,
    data: { kind: "operator", code: operator.code, name } satisfies DragData,
  });
  return (
    <button
      type="button"
      ref={drag.setNodeRef}
      {...drag.listeners}
      {...drag.attributes}
      aria-label={`Operator ${name}`}
      className={cn(
        "bg-card hover:border-foreground/25 focus-visible:ring-ring/50 flex w-full cursor-grab text-left touch-none items-center gap-2 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-[3px] active:cursor-grabbing",
        drag.isDragging && "opacity-35",
        machines.length > 1 && "border-warning/50",
      )}
    >
      <GripVerticalIcon className="text-muted-foreground size-3.5" />
      <OperatorBadge name={name} />
      <span className="flex-1 truncate font-medium">{name}</span>
      {machines.map((m) => (
        <span key={m} className="bg-muted rounded px-1 font-mono text-[10px]">
          {m}
        </span>
      ))}
    </button>
  );
}

export function OperatorBadge({ name }: { readonly name: string }) {
  return (
    <span className="bg-foreground/80 text-background inline-flex size-5 items-center justify-center rounded-full text-[9px] font-semibold">
      {initials(name)}
    </span>
  );
}
