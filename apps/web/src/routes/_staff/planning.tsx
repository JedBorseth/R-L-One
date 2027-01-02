import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type {
  CrewAssignment,
  IsoDate,
  PlanMove,
  PlanSuggestion,
  PlanWhatIf,
  ReferenceCode,
} from "@rl-one/domain";
import { ClientOnly, createFileRoute, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import { isTagged } from "effect/Predicate";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  CalendarDaysIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  ClockIcon,
  DownloadIcon,
  FlaskConicalIcon,
  KanbanIcon,
  PrinterIcon,
  SunriseIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { type ReactNode, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { ConfirmDialog } from "@/components/confirm";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
import { ArrearsButton } from "@/components/planning/arrears";
import type { IsHidden } from "@/components/planning/board-context";
import { boardCsv } from "@/components/planning/export";
import { FloorNoticesButton } from "@/components/planning/floor-notices";
import { JobsWithoutRoute } from "@/components/planning/jobs-without-route";
import {
  fromScheduled,
  fromUnplanned,
  isMonday,
  mondayOf,
  noSpeedWork,
  readyToRun,
} from "@/components/planning/model";
import { type MoveStart, MoveStepsButton } from "@/components/planning/move-steps";
import { OnOrderCount, OnOrderView } from "@/components/planning/on-order";
import { refusedToast, useBulkPlanSaved } from "@/components/planning/plan-shifts";
import { useTogether } from "@/components/planning/together";
import {
  type HiddenWork,
  type PlanningLayout,
  PlanningWorkspace,
} from "@/components/planning/workspace";
import { AtRiskPanel } from "@/components/production/at-risk";
import { BoardStatusProvider, useBoardStatuses } from "@/components/production/board-status";
import { NoSpeedNotice } from "@/components/production/no-speed";
import { RunningTimers } from "@/components/production/running-timers";
import { ShippedJobsNotice } from "@/components/production/shipped-jobs";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccess } from "@/lib/access";
import { downloadCsv } from "@/lib/csv";
import { describeCause, describeExit } from "@/lib/errors";
import { addDays, formatDate } from "@/lib/format";
import { given } from "@/lib/given";
import { boolean, code, day, literal, number, searchParams } from "@/lib/search-params";
import { useToday } from "@/lib/today";
import { cn } from "@/lib/utils";
import { queryIf } from "@/rpc/allowed";
import {
  applyPlanMovesAtom,
  machineScheduleQuery,
  machinesAtom,
  operatorsAtom,
  planSuggestionsQuery,
  planWhatIfQuery,
  productionKey,
  unplannedOperationsAtom,
  weekCrewQuery,
} from "@/rpc/production";
import { stockOnOrderQuery } from "@/rpc/queues";

const planningSearch = searchParams({
  /** The Monday of the week shown; omitted = this week. */
  week: day,
  /** Every active machine gets a row. */
  all: boolean,
  /** Two weeks from `week`: ten working days on one screen (OrderlineBOX's Machine View). */
  ten: boolean,
  /** `on-order`: stock on order in place of the board. */
  view: literal(["on-order"]),
  /** Jobs waiting for stock on order are left off the board. */
  hideWaiting: boolean,
  /** Only jobs ready to run: not held, board in stock, die, plates and ink in. */
  ready: boolean,
  /** `calendar`: machines by days, a week at a time; `hours`: that week planned against booked; omitted = the lanes (a column per machine). */
  layout: literal(["calendar", "hours"]),
  /** A job to pick out on the board and in the drawer (Open in Planning on the job page). */
  job: number,
  /** With `day`: the machine and day of the step opened from the job page, scrolled to. */
  machine: code,
  day: day,
  /** The overdue steps, open over the board (the dashboard's tile). */
  overdue: boolean,
});

export const Route = createFileRoute("/_staff/planning")({
  validateSearch: planningSearch,
  component: PlanningPage,
});

/** Changes some of the filters kept in the address, in place. */
const useSetSearch = () => {
  const navigate = Route.useNavigate();
  return (patch: ReturnType<typeof planningSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true });
};

const loaded = <A, B>(result: AsyncResult.AsyncResult<A, unknown>, otherwise: B) =>
  AsyncResult.isSuccess(result) ? result.value : otherwise;

/** How far back the current week looks for operations still not done ("Behind"). */
const LOOKBACK_DAYS = 28;
/** How far the lanes look: back as far as the calendar, ahead to the most one fetch covers (92 days). */
const LANES_AHEAD_DAYS = 92 - LOOKBACK_DAYS;

const noCrew: ReadonlyArray<CrewAssignment> = [];
const noOperators: ReadonlyArray<ReferenceCode> = [];
const noSuggestions: ReadonlyArray<PlanSuggestion> = [];
const allSuggestions = planSuggestionsQuery();
const noWhatIf: Atom.Atom<AsyncResult.AsyncResult<PlanWhatIf, unknown>> = Atom.make(
  AsyncResult.initial<PlanWhatIf, unknown>(),
);

function PlanningPage() {
  return (
    <Page width="full">
      <PageHeader
        title="Planning"
        description="Plan jobs onto machines and days, set the run order, and crew each machine for the week."
        actions={
          <>
            <AreaHistoryButton area="crew" title="Week crew" label="Crew history" />
            <FloorNoticesButton />
          </>
        }
      />
      <ClientOnly fallback={<PlanningSkeleton />}>
        <PlanningTabs />
      </ClientOnly>
    </Page>
  );
}

/** The board, or what is on order, kept in the URL beside the week. */
function PlanningTabs() {
  const view = Route.useSearch().view ?? "board";
  const setSearch = useSetSearch();
  const canSeeOnOrder = useAccess().canCall("stockOnOrder");
  // Once opened the board stays mounted behind the other tab, so a what-if isn't thrown away.
  const [boardOpened, setBoardOpened] = useState(view === "board");
  if (view === "board" && !boardOpened) setBoardOpened(true);
  return (
    <Tabs
      value={view}
      onValueChange={(v) => setSearch({ view: v === "on-order" ? v : undefined })}
      className="gap-6"
    >
      {canSeeOnOrder && (
        <TabsList aria-label="Planning view">
          <TabsTrigger value="board">Board</TabsTrigger>
          <TabsTrigger value="on-order">
            On order
            <OnOrderCount />
          </TabsTrigger>
        </TabsList>
      )}
      <TabsContent
        value="board"
        forceMount
        className="flex flex-col gap-6 data-[state=inactive]:hidden"
      >
        {boardOpened && (
          <>
            <BoardStatusProvider>
              <PlanningView />
            </BoardStatusProvider>
            <RunningTimers />
            <AtRiskPanel quiet />
            <JobsWithoutRoute />
            <OutworkPanel
              filter={{ openOnly: true }}
              description="Work with suppliers, or still to order: to order first, then by the day due back"
              showJob
            />
          </>
        )}
      </TabsContent>
      <TabsContent value="on-order">{canSeeOnOrder && <OnOrderView />}</TabsContent>
    </Tabs>
  );
}

function PlanningView() {
  const search = Route.useSearch();
  const setSearch = useSetSearch();
  const today = useToday();
  const thisWeek = mondayOf(today);
  const layout: PlanningLayout = search.layout ?? "lanes";
  const lanes = layout === "lanes";
  // The lanes aren't a week: they show this week's crew and totals.
  const weekOf = !lanes && search.week && isMonday(search.week) ? search.week : thisWeek;
  const showAll = search.all === true;
  const weeks = !lanes && search.ten === true ? 2 : 1;

  // Back from today on every layout of this week, so each finds the same jobs still to do.
  const from = (
    weekOf > today ? weekOf : addDays(weekOf === thisWeek ? today : weekOf, -LOOKBACK_DAYS)
  ) as IsoDate;
  const to = (lanes ? addDays(today, LANES_AHEAD_DAYS) : addDays(weekOf, 7 * weeks - 1)) as IsoDate;
  // What is finished stays on the week it was planned in. The lanes ask for the same week, though
  // they show only today's, so the line of figures says the same on every layout.
  const doneFrom = weekOf as IsoDate;
  const planLoaded = useAtomValue(machineScheduleQuery(from, to, doneFrom));
  const machinesResult = useAtomValue(machinesAtom);
  const drawerLoaded = useAtomValue(unplannedOperationsAtom);
  const [scheduleResult, unplannedResult] = useTogether(
    `${from}|${to}|${doneFrom}`,
    planLoaded,
    drawerLoaded,
  );
  const crewResult = useAtomValue(weekCrewQuery(weekOf as IsoDate));
  const operatorsResult = useAtomValue(operatorsAtom);
  const suggestionsResult = useAtomValue(allSuggestions);
  const { canCall } = useAccess();
  const hideWaiting = search.hideWaiting === true;
  const onOrderResult = useAtomValue(
    queryIf(hideWaiting && canCall("stockOnOrder"), () => stockOnOrderQuery(today)),
  );
  const waitingJobs = loaded(onOrderResult, null)?.waitingJobs;
  const boardStatuses = useBoardStatuses();
  const readyOnly = search.ready === true && boardStatuses.state !== "off";
  const items = useMemo(
    () => [
      ...(loaded(scheduleResult, null)?.operations ?? [])
        .filter((o) => o.completedAt === null)
        .map(fromScheduled),
      ...loaded(unplannedResult, []).map(fromUnplanned),
    ],
    [scheduleResult, unplannedResult],
  );
  const isHidden = useMemo((): IsHidden => {
    const waiting = new Set(waitingJobs ?? []);
    const byReadiness = readyOnly && boardStatuses.state === "ready";
    return (item) =>
      waiting.has(item.woNo) ||
      (byReadiness && !readyToRun(item, boardStatuses.byJob.get(item.woNo)));
  }, [waitingJobs, readyOnly, boardStatuses]);
  const noSpeed = useMemo(() => noSpeedWork(items), [items]);
  const applyMoves = useAtomSet(applyPlanMovesAtom, { mode: "promiseExit" });
  // What-if (OrderlineBOX's What If): moves are kept here and the board shows the plan they
  // would make, worked out by the server without saving, until they are saved or thrown away.
  const [whatIf, setWhatIf] = useState<ReadonlyArray<PlanMove> | null>(null);
  const [saving, setSaving] = useState(false);
  const bulkSaved = useBulkPlanSaved();
  /** Move steps, open on a machine and day. */
  const [moveStart, setMoveStart] = useState<MoveStart | null>(null);
  /** Refused because somebody else moved a job meanwhile: the reason, and the next Save insists. */
  const [movedMeanwhile, setMovedMeanwhile] = useState<string | null>(null);
  const [askDiscard, setAskDiscard] = useState(false);
  const whatIfResult = useAtomValue(
    whatIf === null ? noWhatIf : planWhatIfQuery({ from, to, doneFrom, moves: whatIf }),
  );
  // The last plan worked out stays on the board while the next is fetched.
  const lastWhatIf = useRef<PlanWhatIf | null>(null);
  if (whatIf === null) lastWhatIf.current = null;
  else if (AsyncResult.isSuccess(whatIfResult)) lastWhatIf.current = whatIfResult.value;
  const whatIfPlan = whatIf === null ? null : lastWhatIf.current;
  // A move the server refuses is dropped again, so the what-if stays one it can work out.
  if (whatIf !== null && whatIf.length > 0 && AsyncResult.isFailure(whatIfResult)) {
    const refused = whatIf;
    queueMicrotask(() =>
      setWhatIf((current) => (current === refused ? refused.slice(0, -1) : current)),
    );
    toast.error("Can't plan it there", {
      id: "what-if-refused",
      description: describeExit(Exit.failCause(whatIfResult.cause)) ?? undefined,
    });
  }

  const saveWhatIf = async () => {
    const [first, ...rest] = whatIf ?? [];
    if (first === undefined) {
      setWhatIf(null);
      return;
    }
    // Saved over whatever the plan has now, once the planner has seen that it changed.
    const sent = ({ was, ...move }: PlanMove): PlanMove =>
      movedMeanwhile === null ? { ...move, ...given({ was }) } : move;
    setSaving(true);
    const exit = await applyMoves({
      payload: { moves: [sent(first), ...rest.map(sent)] },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const { moved, undo } = exit.value;
      bulkSaved(`Saved ${moved} move${moved === 1 ? "" : "s"} to the plan`, undo);
      discardWhatIf();
    } else if (movedMeanwhile === null && isTagged(Cause.squash(exit.cause), "InvalidState")) {
      setMovedMeanwhile(describeExit(exit));
    } else {
      refusedToast("Couldn't save the what-if", exit);
    }
  };

  const discardWhatIf = () => {
    setMovedMeanwhile(null);
    setWhatIf(null);
  };

  const why = [
    AsyncResult.cause(scheduleResult),
    AsyncResult.cause(machinesResult),
    AsyncResult.cause(unplannedResult),
  ].find(Option.isSome);
  if (why) {
    return (
      <Panel>
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load the plan"
          description={describeCause(why.value)}
        />
      </Panel>
    );
  }
  if (
    !AsyncResult.isSuccess(scheduleResult) ||
    !AsyncResult.isSuccess(machinesResult) ||
    !AsyncResult.isSuccess(unplannedResult)
  ) {
    return <PlanningSkeleton />;
  }

  const schedule = scheduleResult.value;
  const machines = machinesResult.value;
  const unplanned = unplannedResult.value;
  const focus =
    search.job === undefined
      ? null
      : { woNo: search.job, machineCode: search.machine ?? null, day: search.day ?? null };

  const goTo = (week: string) => setSearch({ week: week === thisWeek ? undefined : week });

  const tryMove = (move: PlanMove) => {
    setMovedMeanwhile(null);
    setWhatIf((moves) => moves && [...moves, { ...move, ...wasPlanned(move, moves) }]);
  };

  /** Where the saved plan had a step when its first move was tried, for the save to check. */
  const wasPlanned = (move: PlanMove, moves: ReadonlyArray<PlanMove>): Pick<PlanMove, "was"> => {
    const isIt = (o: { readonly operationId: number }) => o.operationId === move.operationId;
    const earlier = moves.find(isIt);
    if (earlier) return given({ was: earlier.was });
    const step = [...schedule.operations, ...unplanned].find(isIt);
    if (!step) return {};
    const plannedOn = "plannedOn" in step ? step.plannedOn : null;
    return { was: { plannedOn, machineCode: step.machineCode } };
  };

  const toolbar = (
    <div className="contents">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label="Layout"
        value={layout}
        onValueChange={(next) =>
          next && setSearch({ layout: next === "calendar" || next === "hours" ? next : undefined })
        }
      >
        {LAYOUTS.map(([value, Icon, label]) => (
          <ToggleGroupItem key={value} value={value} className="h-8 px-2.5 text-xs">
            <Icon />
            {label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToolbarTick
        id="planning-all-machines"
        checked={showAll}
        onTick={(all) => setSearch({ all: all || undefined })}
      >
        All machines
      </ToolbarTick>
      <ToolbarTick
        id="planning-ten-days"
        className={lanes ? "sm:hidden" : undefined}
        checked={weeks === 2}
        onTick={(ten) => setSearch({ ten: ten || undefined })}
      >
        Ten days
      </ToolbarTick>
      {canCall("stockOnOrder") && (
        <ToolbarTick
          id="planning-hide-waiting"
          checked={hideWaiting}
          onTick={(hide) => setSearch({ hideWaiting: hide || undefined })}
        >
          Hide jobs waiting for stock
        </ToolbarTick>
      )}
      {boardStatuses.state !== "off" && (
        <ToolbarTick
          id="planning-ready"
          title="The job's next step, not on hold, board in stock or issued, and no die, plates or ink still to come. CAD ready is shown on the cards and hides nothing"
          checked={readyOnly}
          onTick={(ready) => setSearch({ ready: ready || undefined })}
        >
          Ready to run only
        </ToolbarTick>
      )}
      <ArrearsButton
        today={today}
        days={loaded(planLoaded, null)?.days ?? []}
        machines={machines}
        open={search.overdue === true}
        onOpenChange={(open) => setSearch({ overdue: open || undefined })}
      />
      <MoveStepsButton
        today={today}
        machines={machines}
        disabled={whatIf !== null}
        start={moveStart}
        onStart={setMoveStart}
      />
      <Button
        variant={whatIf === null ? "outline" : "secondary"}
        size="sm"
        className="h-8"
        aria-pressed={whatIf !== null}
        disabled={whatIf === null && !canCall("planWhatIf")}
        onClick={() => {
          if (whatIf !== null && whatIf.length > 0) setAskDiscard(true);
          else setWhatIf(whatIf === null ? [] : null);
        }}
      >
        <FlaskConicalIcon />
        What if
      </Button>
      <Button variant="outline" size="sm" className="h-8" asChild>
        <Link to="/planning/work-to" search={{ day: today }}>
          <PrinterIcon />
          Work-to
        </Link>
      </Button>
      <Button variant="outline" size="sm" className="h-8" asChild>
        <Link to="/planning/morning">
          <SunriseIcon />
          Daily tasks
        </Link>
      </Button>
      <Button
        variant="outline"
        size="sm"
        className="h-8"
        onClick={() => {
          const first = lanes ? from : weekOf;
          downloadCsv(`planning-${first}-to-${to}.csv`, boardCsv(schedule, machines, first, to));
        }}
      >
        <DownloadIcon />
        CSV
      </Button>
      <div className={cn("flex items-center gap-1", lanes && "hidden")}>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          aria-label="Previous week"
          onClick={() => goTo(addDays(weekOf, -7))}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="h-8"
          disabled={weekOf === thisWeek}
          onClick={() => goTo(thisWeek)}
        >
          This week
        </Button>
        <Button
          variant="outline"
          size="icon"
          className="size-8"
          aria-label="Next week"
          onClick={() => goTo(addDays(weekOf, 7))}
        >
          <ChevronRightIcon />
        </Button>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      <LeaveGuard
        withinPage
        shouldBlock={() => whatIf !== null && whatIf.length > 0}
        description="The what-if's moves are not saved to the plan. Leaving now throws them away."
      />
      <ConfirmDialog
        open={askDiscard}
        onOpenChange={setAskDiscard}
        title="Discard the what-if?"
        description={`Its ${whatIf?.length === 1 ? "move is" : `${whatIf?.length ?? 0} moves are`} not saved to the plan.`}
        confirmLabel="Discard"
        onConfirm={discardWhatIf}
      />
      <NoSpeedNotice work={noSpeed} />
      <ShippedJobsNotice />
      {focus !== null && (
        <div
          role="status"
          aria-label="Job picked out"
          className="bg-brand-soft/60 flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-sm"
        >
          <span>
            <span className="font-semibold">Job {focus.woNo}</span> is picked out
            {focus.machineCode !== null && focus.day !== null
              ? ` on ${focus.machineCode}, ${formatDate(focus.day)}.`
              : focus.machineCode !== null
                ? ` (${focus.machineCode}).`
                : "."}
          </span>
          <span className="flex items-center gap-3 font-medium">
            <Link
              to="/production/$woNo"
              params={{ woNo: String(focus.woNo) }}
              className="underline-offset-4 hover:underline"
            >
              Back to job {focus.woNo}
            </Link>
            <button
              type="button"
              className="underline-offset-4 hover:underline"
              onClick={() => setSearch({ job: undefined, machine: undefined, day: undefined })}
            >
              Clear
            </button>
          </span>
        </div>
      )}
      {whatIf !== null && (
        <div
          role="status"
          aria-label="What-if"
          className="bg-info-soft text-info-ink flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-3 text-sm"
        >
          <span>
            <span className="font-semibold">What-if.</span>{" "}
            {whatIf.length === 0
              ? "Drag jobs to see the hours and flags they would give; nothing is saved."
              : `${whatIf.length} move${whatIf.length === 1 ? "" : "s"} shown, not saved.`}
            {movedMeanwhile !== null && (
              <span role="alert" className="text-critical-ink mt-1 block font-medium">
                {movedMeanwhile}. Save anyway puts the jobs where they are here.
              </span>
            )}
          </span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" onClick={discardWhatIf}>
              Discard
            </Button>
            <Button
              size="sm"
              disabled={saving || whatIf.length === 0 || !canCall("applyPlanMoves")}
              onClick={() => void saveWhatIf()}
            >
              {movedMeanwhile === null ? "Save moves" : "Save anyway"}
            </Button>
          </span>
        </div>
      )}
      <PlanningWorkspace
        key={weekOf}
        weekOf={weekOf}
        today={today}
        machines={machines}
        schedule={whatIfPlan?.schedule ?? schedule}
        unplanned={whatIfPlan?.unplanned ?? unplanned}
        whatIf={whatIf && { onMove: tryMove }}
        suggestions={loaded(suggestionsResult, noSuggestions)}
        crew={loaded(crewResult, null)?.assignments ?? noCrew}
        operators={loaded(operatorsResult, noOperators)}
        showAllMachines={showAll}
        weeks={weeks}
        layout={layout}
        isHidden={isHidden}
        hiddenWhy={
          !readyOnly
            ? "waiting for stock on order"
            : hideWaiting
              ? "waiting for stock on order, or not ready to run"
              : "not ready to run"
        }
        focus={focus}
        onMoveDay={
          whatIf === null && canCall("applyPlanMoves")
            ? (line, day) => setMoveStart({ line, day })
            : null
        }
        notice={
          readyOnly
            ? (hidden) => (
                <HiddenNotice hidden={hidden} state={boardStatuses.state} says={READY_ONLY}>
                  <button
                    type="button"
                    onClick={() => setSearch({ ready: undefined, hideWaiting: undefined })}
                    className="font-medium underline-offset-4 hover:underline"
                  >
                    Show every job
                  </button>
                </HiddenNotice>
              )
            : hideWaiting
              ? (hidden) => (
                  <HiddenNotice
                    hidden={hidden}
                    state={
                      waitingJobs
                        ? "ready"
                        : AsyncResult.isFailure(onOrderResult)
                          ? "failed"
                          : "loading"
                    }
                    says={WAITING_HIDDEN}
                  >
                    <span className="flex items-center gap-3 font-medium">
                      <Link
                        from="/planning"
                        to="/planning"
                        search={(prev) => ({ ...prev, view: "on-order" as const })}
                        className="underline-offset-4 hover:underline"
                      >
                        See what is on order
                      </Link>
                      <button
                        type="button"
                        onClick={() => setSearch({ hideWaiting: undefined })}
                        className="underline-offset-4 hover:underline"
                      >
                        Show them
                      </button>
                    </span>
                  </HiddenNotice>
                )
              : undefined
        }
        refreshing={
          planLoaded.waiting ||
          drawerLoaded.waiting ||
          (whatIf !== null && !AsyncResult.isSuccess(whatIfResult))
        }
        toolbar={
          <div className="flex flex-wrap items-center gap-3">
            {!lanes && (
              <span className="text-muted-foreground hidden text-xs xl:inline">
                {formatDate(weekOf)} – {formatDate(to)}
              </span>
            )}
            {toolbar}
          </div>
        }
      />
    </div>
  );
}

const LAYOUTS = [
  ["lanes", KanbanIcon, "Lanes"],
  ["calendar", CalendarDaysIcon, "Calendar"],
  ["hours", ClockIcon, "Hours"],
] as const;

function ToolbarTick({
  id,
  checked,
  onTick,
  title,
  className,
  children,
}: {
  readonly id: string;
  readonly checked: boolean;
  readonly onTick: (on: boolean) => void;
  readonly title?: string;
  readonly className?: string | undefined;
  readonly children: string;
}) {
  return (
    <label
      htmlFor={id}
      title={title}
      className={cn(
        "text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex",
        className,
      )}
    >
      <Checkbox id={id} checked={checked} onCheckedChange={(v) => onTick(v === true)} />
      {children}
    </label>
  );
}

const READY_ONLY = {
  finding: "Finding the jobs ready to run…",
  failed: "Couldn't work out which jobs are ready to run, so every job shows.",
  none: "Every job here is ready to run, so nothing is hidden.",
  why: "not ready to run:",
  more: "an earlier step to run first, on hold, short of board, or waiting for a die, plates or ink. Their hours still count in every total.",
};

const WAITING_HIDDEN = {
  finding: "Finding the jobs waiting for stock…",
  failed: "Couldn't work out which jobs are waiting for stock, so every job shows.",
  none: "No job here is waiting for stock on order, so nothing is hidden.",
  why: "waiting for stock on order.",
  more: "Their hours still count in every total. Jobs already started always show.",
};

/** What a filter leaves off the board, that its hours still count, and (children) how to see it. */
function HiddenNotice({
  hidden,
  state,
  says,
  children,
}: {
  readonly hidden: HiddenWork;
  readonly state: "off" | "loading" | "failed" | "ready";
  readonly says: typeof READY_ONLY;
  readonly children: ReactNode;
}) {
  const plain =
    state === "failed"
      ? says.failed
      : state !== "ready"
        ? says.finding
        : hidden.jobs === 0
          ? says.none
          : null;
  return (
    <div
      role="status"
      aria-label="Jobs hidden"
      className="bg-info-soft text-info-ink mx-5 mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg px-3 py-2 text-xs"
    >
      <span>
        {plain ?? (
          <>
            <span className="font-semibold">
              {hidden.jobs} job{hidden.jobs === 1 ? "" : "s"} hidden ({hidden.steps} step
              {hidden.steps === 1 ? "" : "s"}), {says.why}
            </span>{" "}
            {says.more}
          </>
        )}
      </span>
      {children}
    </div>
  );
}

function PlanningSkeleton() {
  return (
    <div className="flex flex-col gap-6" role="status" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[108px] rounded-xl" />
        ))}
      </div>
      <div className="flex gap-6">
        <Skeleton className="h-[560px] flex-1 rounded-xl" />
        <Skeleton className="hidden h-[560px] w-[22rem] rounded-xl lg:block" />
      </div>
    </div>
  );
}
