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
import { useContext, useMemo, useState } from "react";
import { ConfirmButton } from "@/components/confirm";
import { WhenOpen } from "@/components/links";
import { holdText } from "@/components/production/job-hold-text";
import { sampleText } from "@/components/production/job-sample";
import { stepSentence } from "@/components/production/job-step-text";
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
import { addDays, formatDate, initials } from "@/lib/format";
import { cn } from "@/lib/utils";
import { BoardContext, focusRing } from "./board";
import { operatorName } from "./crew";
import type { DragData, DropData } from "./dnd";
import { type PlanItem, resourceOf } from "./model";
import { DrawerCard } from "./op-card";
import { grabCard } from "./sensors";

const ALL = "all";

/**
 * The side drawer: operations nobody has planned (drag one onto a day; drop a card here to
 * unschedule it) and the week's crew (drag an operator onto a machine).
 */
export function PlanningDrawer({
  unplanned,
  hiddenCount,
  hiddenWhy,
  today,
  byCode,
  crew,
  operators,
  weekOf,
  canMove,
  canCrew,
  onCopyCrew,
  crewBusy,
  suggestions,
  onAcceptSuggestions,
  accepting,
}: {
  /** Operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
  /** How many more are left out, and why ("waiting for stock on order"). */
  readonly hiddenCount: number;
  readonly hiddenWhy: string;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly weekOf: string;
  /** The user can drag operations onto the board (`moveOperation`). */
  readonly canMove: boolean;
  /** The user can drag operators onto machines (`setMachineCrew`). */
  readonly canCrew: boolean;
  /** Null when the user can't copy a week's crew (`copyWeekCrew`). */
  readonly onCopyCrew: (() => Promise<void>) | null;
  readonly crewBusy: boolean;
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  /** Null when the user can't plan on suggestions (`acceptPlanSuggestions`). */
  readonly onAcceptSuggestions: ((operationIds: ReadonlyArray<number>) => Promise<void>) | null;
  readonly accepting: boolean;
}) {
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
          <Unscheduled
            unplanned={unplanned}
            hiddenCount={hiddenCount}
            hiddenWhy={hiddenWhy}
            today={today}
            byCode={byCode}
            canMove={canMove}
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
            canCrew={canCrew}
            onCopyCrew={onCopyCrew}
            busy={crewBusy}
          />
        </TabsContent>
      </Tabs>
    </aside>
  );
}

function Unscheduled({
  unplanned,
  hiddenCount,
  hiddenWhy,
  today,
  byCode,
  canMove,
  suggestions,
  onAccept,
  accepting,
}: {
  /** Operations with no planned day, earliest due first. */
  readonly unplanned: ReadonlyArray<PlanItem>;
  /** How many more are left out: their jobs wait for stock on order. */
  readonly hiddenCount: number;
  readonly hiddenWhy: string;
  readonly today: string;
  readonly byCode: ReadonlyMap<string, Machine>;
  readonly canMove: boolean;
  readonly suggestions: ReadonlyArray<PlanSuggestion>;
  readonly onAccept: ((operationIds: ReadonlyArray<number>) => Promise<void>) | null;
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
              today={today}
              canMove={canMove}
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
  today,
  canMove,
  suggestion,
  onAccept,
  accepting,
}: {
  readonly item: PlanItem;
  readonly today: string;
  readonly canMove: boolean;
  readonly suggestion: PlanSuggestion | undefined;
  readonly onAccept: (() => void) | null;
  readonly accepting: boolean;
}) {
  const drag = useDraggable({
    id: `op:${item.operationId}`,
    data: { kind: "op", item } satisfies DragData,
    disabled: !canMove,
  });
  const highlighted = useContext(BoardContext)?.focus?.woNo === item.woNo;
  return (
    <div
      data-operation={item.operationId}
      data-highlighted={highlighted ? "" : undefined}
      className={cn(highlighted && focusRing, highlighted && "rounded-lg")}
    >
      <div className="group/drawer relative">
        <button
          type="button"
          ref={drag.setNodeRef}
          {...drag.listeners}
          {...drag.attributes}
          aria-label={[
            `Unscheduled job ${item.woNo} on ${item.machineCode}, due ${formatDate(item.jobDueOn)}`,
            stepSentence(item.step),
            item.rush ? "Rush" : "",
            item.hold ? holdText(item.hold) : "",
          ]
            .filter(Boolean)
            .join(". ")}
          className={cn(
            "focus-visible:ring-ring/50 block w-full rounded-lg text-left outline-none focus-visible:ring-[3px]",
            canMove && grabCard,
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

/**
 * The suggested day under a drawer card, with a button to plan the job on its suggestions
 * (left out when `onAccept` is null: the user can't plan).
 */
export function SuggestionBar({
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

function CrewList({
  crew,
  operators,
  weekOf,
  canCrew,
  onCopyCrew,
  busy,
}: {
  readonly crew: ReadonlyArray<CrewAssignment>;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly weekOf: string;
  readonly canCrew: boolean;
  readonly onCopyCrew: (() => Promise<void>) | null;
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
        <span>
          Week of {formatDate(weekOf)}
          {canCrew ? " · drag a name onto a machine" : ""}
        </span>
        {onCopyCrew && (
          <ConfirmButton
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={busy}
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
            <WhenOpen to="/setup/codes" otherwise="Setup → Codes">
              <Link to="/setup/codes" search={{ kind: "operator" }} className="underline">
                Setup → Codes
              </Link>
            </WhenOpen>{" "}
            (operator).
          </p>
        ) : (
          <>
            <OperatorGroup
              title={`Not on a machine (${free.length})`}
              operators={free}
              machinesOf={machinesOf}
              canCrew={canCrew}
            />
            <OperatorGroup
              title={`On a machine (${placed.length})`}
              operators={placed}
              machinesOf={machinesOf}
              canCrew={canCrew}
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
  canCrew,
}: {
  readonly title: string;
  readonly operators: ReadonlyArray<ReferenceCode>;
  readonly machinesOf: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly canCrew: boolean;
}) {
  if (operators.length === 0) return null;
  return (
    <section>
      <h3 className="text-muted-foreground mb-1.5 text-[11px] font-medium tracking-wide uppercase">
        {title}
      </h3>
      <div className="flex flex-col gap-1">
        {operators.map((op) => (
          <DraggableOperator
            key={op.code}
            operator={op}
            machines={machinesOf.get(op.code) ?? []}
            canCrew={canCrew}
          />
        ))}
      </div>
    </section>
  );
}

function DraggableOperator({
  operator,
  machines,
  canCrew,
}: {
  readonly operator: ReferenceCode;
  readonly machines: ReadonlyArray<string>;
  readonly canCrew: boolean;
}) {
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
