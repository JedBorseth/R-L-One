import { useDraggable, useDroppable } from "@dnd-kit/core";
import type { PlanSuggestion, ReferenceCode } from "@rl-one/domain";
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
import { Choice } from "@/components/choice";
import { ConfirmButton } from "@/components/confirm";
import { sampleText } from "@/components/production/job-sample";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { addDays, formatDate, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { focusRing, useCardButton } from "./board";
import { useBoard, useDragged } from "./board-context";
import { machinesByOperator, operatorName } from "./crew";
import type { DragData, DropData } from "./dnd";
import { type PlanItem, resourceOf } from "./model";
import { DrawerCard } from "./op-card";
import { grabCard } from "./sensors";

const ALL = "all";

interface DrawerJobs {
  /** Operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
  /** How many more are left out. */
  readonly hiddenCount: number;
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  /** Null when the user can't plan on suggestions (`acceptPlanSuggestions`). */
  readonly onAccept: ((operationIds: ReadonlyArray<number>) => Promise<void>) | null;
  readonly accepting: boolean;
}

interface DrawerCrew {
  readonly weekOf: string;
  /** Null when the user can't copy a week's crew (`copyWeekCrew`). */
  readonly onCopyCrew: (() => Promise<void>) | null;
}

/**
 * The side drawer: operations nobody has planned (drag one onto a day; drop a card here to
 * unschedule it) and the week's crew (drag an operator onto a machine).
 */
export function PlanningDrawer({ weekOf, onCopyCrew, ...jobs }: DrawerJobs & DrawerCrew) {
  const { today } = useBoard();
  const { unplanned } = jobs;
  const [tab, setTab] = useState<"unscheduled" | "crew">("unscheduled");
  const lateCount = unplanned.filter((i) => i.jobDueOn < today).length;

  return (
    <aside
      aria-label="Planning drawer"
      className="bg-card shadow-card flex max-h-[calc(100svh-5.5rem)] min-h-0 w-full flex-col rounded-xl lg:sticky lg:top-[4.5rem] lg:w-72 lg:shrink-0"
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
                {unplanned.length}
              </span>
            </TabsTrigger>
            <TabsTrigger value="crew" className="text-xs">
              <UsersIcon />
              Crew
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="unscheduled" className="flex min-h-0 flex-1 flex-col">
          <Unscheduled {...jobs} />
        </TabsContent>
        <TabsContent value="crew" className="flex min-h-0 flex-1 flex-col">
          <CrewList weekOf={weekOf} onCopyCrew={onCopyCrew} />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function Unscheduled({ unplanned, hiddenCount, suggestions, onAccept, accepting }: DrawerJobs) {
  const { byCode, hiddenWhy } = useBoard();
  const suggested = useMemo(
    () => new Map(suggestions.map((s) => [s.operationId, s])),
    [suggestions],
  );
  const [search, setSearch] = useState("");
  const [machine, setMachine] = useState(ALL);
  const drop = useDroppable({ id: "drawer", data: { kind: "drawer" } satisfies DropData });
  const dragged = useDragged();
  const unplanning = dragged?.kind === "op" && dragged.item.plannedOn !== null;

  const resources = useMemo(
    () => [...new Set(unplanned.map((i) => resourceOf(i.machineCode, byCode)))].sort(),
    [unplanned, byCode],
  );
  const items = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return unplanned.filter((item) => {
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
        item.customerPo,
        sampleText(item.sample) ?? "",
      ].some((v) => v.toLowerCase().includes(needle));
    });
  }, [unplanned, byCode, machine, search]);
  const visibleSuggestions = items.flatMap((i) => suggested.get(i.operationId) ?? []);
  const behind = new Set(visibleSuggestions.filter((s) => s.late).map((s) => s.woNo)).size;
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
        <Choice
          value={machine}
          onChange={setMachine}
          options={[[ALL, "All"], ...resources]}
          aria-label="Machine"
          size="sm"
          className="h-8 w-24 text-xs"
        />
      </div>
      {visibleSuggestions.length > 0 && !unplanning && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-2 rounded-lg border border-dashed px-3 py-2 text-xs">
          <span className="text-muted-foreground">
            {visibleSuggestions.length} with suggested days
            {behind > 0 && (
              <span className="text-critical-ink font-medium"> · {behind} behind</span>
            )}
          </span>
          {onAccept && (
            <ConfirmButton
              size="sm"
              variant="outline"
              className="h-7 text-xs"
              disabled={accepting}
              destructive={false}
              title={`Plan ${visibleSuggestions.length} operation${visibleSuggestions.length === 1 ? "" : "s"} on their suggested days?`}
              confirmLabel="Plan all"
              onConfirm={() => onAccept(visibleSuggestions.map((s) => s.operationId))}
            >
              <CalendarCheckIcon />
              Plan all suggested
            </ConfirmButton>
          )}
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
      {hiddenCount > 0 && (
        <p className="text-muted-foreground px-4 pb-2 text-xs">
          {hiddenCount} more hidden: {hiddenWhy}
        </p>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-4 pb-4">
        {items.length === 0 ? (
          <p className="text-muted-foreground py-10 text-center text-xs">
            {unplanned.length > 0
              ? "Nothing matches the search."
              : hiddenCount > 0
                ? "Every other job is on the board."
                : "Every job is on the board."}
          </p>
        ) : (
          items.map((item) => (
            <DraggableDrawerCard
              key={item.operationId}
              item={item}
              suggestion={suggested.get(item.operationId)}
              onAccept={onAccept && (() => onAccept(jobSuggestions(item.woNo)))}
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
  suggestion,
  onAccept,
  accepting,
}: {
  readonly item: PlanItem;
  readonly suggestion: PlanSuggestion | undefined;
  readonly onAccept: (() => void) | null;
  readonly accepting: boolean;
}) {
  const { button } = useCardButton(
    item,
    `Unscheduled job ${item.woNo} on ${item.machineCode}, due ${formatDate(item.jobDueOn)}`,
    "drawer",
  );
  const highlighted = useBoard().focus?.woNo === item.woNo;
  return (
    <div
      data-operation={item.operationId}
      data-highlighted={highlighted ? "" : undefined}
      className={cn(highlighted && focusRing, highlighted && "rounded-lg")}
    >
      <div className="group/drawer relative">
        <button type="button" {...button}>
          <DrawerCard item={item} className="hover:border-foreground/25 hover:shadow-sm" />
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

/**
 * The suggested day under a drawer card, with a button to plan the job on its suggestions
 * (left out when `onAccept` is null: the user can't plan).
 */
function SuggestionBar({
  suggestion,
  onAccept,
  accepting,
}: {
  readonly suggestion: PlanSuggestion;
  readonly onAccept: (() => void) | null;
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
        <span className="font-medium">{formatDate(suggestion.suggestedOn)}</span>
        {suggestion.days > 1 && (
          <span className="text-muted-foreground"> · {suggestion.days} days</span>
        )}
        {suggestion.late && (
          <span
            className="text-critical-ink font-semibold"
            title={`It should have started by ${formatDate(suggestion.latestStart)}`}
          >
            {" "}
            · Behind
          </span>
        )}
        {suggestion.finishesAfterDue && !suggestion.late && (
          <span className="text-critical-ink font-semibold"> · After due</span>
        )}
      </span>
      {onAccept && (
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
      )}
    </div>
  );
}

function CrewList({ weekOf, onCopyCrew }: DrawerCrew) {
  const { crew, operators, crewBusy, onCrewChange } = useBoard();
  const machinesOf = machinesByOperator(crew);
  const free = operators.filter((o) => !machinesOf.has(o.code));
  const placed = operators.filter((o) => machinesOf.has(o.code));

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="text-muted-foreground flex items-center justify-between gap-2 px-4 pt-3 pb-2 text-xs">
        <span>
          Week of {formatDate(weekOf)}
          {onCrewChange ? " · drag a name onto a machine" : ""}
        </span>
        {onCopyCrew && (
          <ConfirmButton
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={crewBusy}
            skip={crew.length === 0}
            title={`Replace this week's crew with the week of ${formatDate(addDays(weekOf, -7))}?`}
            confirmLabel="Replace crew"
            onConfirm={onCopyCrew}
          >
            <CopyIcon />
            Copy last week
          </ConfirmButton>
        )}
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
            <OperatorGroup title="Not on a machine" operators={free} machinesOf={machinesOf} />
            <OperatorGroup title="On a machine" operators={placed} machinesOf={machinesOf} />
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
        {title} ({operators.length})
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
  const canCrew = useBoard().onCrewChange !== null;
  const name = operatorName(operator);
  const drag = useDraggable({
    id: `operator:${operator.code}`,
    data: { kind: "operator", code: operator.code, name } satisfies DragData,
    disabled: !canCrew,
  });
  return (
    <button
      type="button"
      ref={drag.setNodeRef}
      {...drag.listeners}
      {...drag.attributes}
      aria-label={`Operator ${name}`}
      className={cn(
        "bg-card focus-visible:ring-ring/50 flex w-full text-left items-center gap-2 rounded-md border px-2 py-1.5 text-xs outline-none focus-visible:ring-[3px]",
        canCrew && cn("hover:border-foreground/25", grabCard),
        drag.isDragging && "opacity-35",
        machines.length > 1 && "border-warning/50",
      )}
    >
      {canCrew && <GripVerticalIcon className="text-muted-foreground size-3.5" />}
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
