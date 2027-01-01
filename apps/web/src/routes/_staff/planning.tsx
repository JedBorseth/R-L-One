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
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { ConfirmDialog } from "@/components/confirm";
import { AreaHistoryButton } from "@/components/history/history-sheet";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
import { ArrearsButton } from "@/components/planning/arrears";
import type { IsHidden } from "@/components/planning/board";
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
import { useBulkPlanSaved } from "@/components/planning/plan-shifts";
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

/** Saved over whatever the plan has now, once the planner has seen that it changed. */
const withoutWas = ({ was: _, ...move }: PlanMove): PlanMove => move;

const isInvalidState = (exit: Exit.Failure<unknown, unknown>) => {
  const failure = Cause.squash(exit.cause);
  return (
    typeof failure === "object" &&
    failure !== null &&
    "_tag" in failure &&
    failure._tag === "InvalidState"
  );
};

export const Route = createFileRoute("/_staff/planning")({
  validateSearch: planningSearch,
  component: PlanningPage,
});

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

type View = "board" | "on-order";

/** The board, or what is on order, kept in the URL beside the week. */
function PlanningTabs() {
  const view: View = Route.useSearch().view ?? "board";
  const navigate = Route.useNavigate();
  const canSeeOnOrder = useAccess().canCall("stockOnOrder");
  // Once opened the board stays mounted behind the other tab, so a what-if isn't thrown away.
  const [boardOpened, setBoardOpened] = useState(view === "board");
  if (view === "board" && !boardOpened) setBoardOpened(true);
  return (
    <Tabs
      value={view}
      onValueChange={(v) =>
        void navigate({
          search: (prev) => ({ ...prev, view: v === "on-order" ? "on-order" : undefined }),
          replace: true,
        })
      }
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
  const navigate = Route.useNavigate();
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
  const waitingJobs =
    hideWaiting && AsyncResult.isSuccess(onOrderResult) ? onOrderResult.value?.waitingJobs : null;
  const boardStatuses = useBoardStatuses();
  const readyOnly = search.ready === true && boardStatuses.state !== "off";
  const items = useMemo(
    () => [
      ...(AsyncResult.isSuccess(scheduleResult)
        ? scheduleResult.value.operations.filter((o) => o.completedAt === null).map(fromScheduled)
        : []),
      ...(AsyncResult.isSuccess(unplannedResult) ? unplannedResult.value.map(fromUnplanned) : []),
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
    setSaving(true);
    const exit = await applyMoves({
      payload: {
        moves:
          movedMeanwhile === null
            ? [first, ...rest]
            : [withoutWas(first), ...rest.map((m) => withoutWas(m))],
      },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      const { moved, undo } = exit.value;
      bulkSaved(`Saved ${moved} move${moved === 1 ? "" : "s"} to the plan`, undo);
      setMovedMeanwhile(null);
      setWhatIf(null);
    } else if (movedMeanwhile === null && isInvalidState(exit)) {
      setMovedMeanwhile(describeExit(exit));
    } else {
      toast.error("Couldn't save the what-if", { description: describeExit(exit) ?? undefined });
    }
  };

  const discardWhatIf = () => {
    setMovedMeanwhile(null);
    setWhatIf(null);
  };

  /** Where the saved plan had a step when its first move was tried, for the save to check. */
  const wasPlanned = (move: PlanMove, moves: ReadonlyArray<PlanMove>): Pick<PlanMove, "was"> => {
    const earlier = moves.find((m) => m.operationId === move.operationId);
    if (earlier) return earlier.was === undefined ? {} : { was: earlier.was };
    const isIt = (o: { readonly operationId: number }) => o.operationId === move.operationId;
    const planned = AsyncResult.isSuccess(scheduleResult)
      ? scheduleResult.value.operations.find(isIt)
      : undefined;
    if (planned) return { was: { plannedOn: planned.plannedOn, machineCode: planned.machineCode } };
    const waiting = AsyncResult.isSuccess(unplannedResult)
      ? unplannedResult.value.find(isIt)
      : undefined;
    return waiting ? { was: { plannedOn: null, machineCode: waiting.machineCode } } : {};
  };

  const goTo = (week: string) =>
    navigate({
      search: (prev) => ({ ...prev, week: week === thisWeek ? undefined : week }),
      replace: true,
    });

  const setHideWaiting = (hide: boolean) =>
    navigate({
      search: (prev) => ({ ...prev, hideWaiting: hide ? true : undefined }),
      replace: true,
    });

  const setReadyOnly = (ready: boolean) =>
    navigate({
      search: (prev) => ({ ...prev, ready: ready ? true : undefined }),
      replace: true,
    });

  const toolbar = (
    <div className="contents">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label="Layout"
        value={layout}
        onValueChange={(next) =>
          next &&
          void navigate({
            search: (prev) => ({
              ...prev,
              layout: next === "calendar" || next === "hours" ? next : undefined,
            }),
            replace: true,
          })
        }
      >
        <ToggleGroupItem value="lanes" className="h-8 px-2.5 text-xs">
          <KanbanIcon />
          Lanes
        </ToggleGroupItem>
        <ToggleGroupItem value="calendar" className="h-8 px-2.5 text-xs">
          <CalendarDaysIcon />
          Calendar
        </ToggleGroupItem>
        <ToggleGroupItem value="hours" className="h-8 px-2.5 text-xs">
          <ClockIcon />
          Hours
        </ToggleGroupItem>
      </ToggleGroup>
      <label
        htmlFor="planning-all-machines"
        className="text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex"
      >
        <Checkbox
          id="planning-all-machines"
          checked={showAll}
          onCheckedChange={(v) =>
            navigate({
              search: (prev) => ({ ...prev, all: v === true ? true : undefined }),
              replace: true,
            })
          }
        />
        All machines
      </label>
      <label
        htmlFor="planning-ten-days"
        className={cn(
          "text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex",
          lanes && "sm:hidden",
        )}
      >
        <Checkbox
          id="planning-ten-days"
          checked={weeks === 2}
          onCheckedChange={(v) =>
            navigate({
              search: (prev) => ({ ...prev, ten: v === true ? true : undefined }),
              replace: true,
            })
          }
        />
        Ten days
      </label>
      {canCall("stockOnOrder") && (
        <label
          htmlFor="planning-hide-waiting"
          className="text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex"
        >
          <Checkbox
            id="planning-hide-waiting"
            checked={hideWaiting}
            onCheckedChange={(v) => setHideWaiting(v === true)}
          />
          Hide jobs waiting for stock
        </label>
      )}
      {boardStatuses.state !== "off" && (
        <label
          htmlFor="planning-ready"
          title="The job's next step, not on hold, board in stock or issued, and no die, plates or ink still to come. CAD ready is shown on the cards and hides nothing"
          className="text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex"
        >
          <Checkbox
            id="planning-ready"
            checked={readyOnly}
            onCheckedChange={(v) => setReadyOnly(v === true)}
          />
          Ready to run only
        </label>
      )}
      <ArrearsButton
        today={today}
        days={AsyncResult.isSuccess(planLoaded) ? planLoaded.value.days : []}
        machines={AsyncResult.isSuccess(machinesResult) ? machinesResult.value : []}
        open={search.overdue === true}
        onOpenChange={(open) =>
          void navigate({
            search: (prev) => ({ ...prev, overdue: open || undefined }),
            replace: true,
          })
        }
      />
      {AsyncResult.isSuccess(machinesResult) && (
        <MoveStepsButton
          today={today}
          machines={machinesResult.value}
          disabled={whatIf !== null}
          start={moveStart}
          onStart={setMoveStart}
        />
      )}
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
        disabled={!AsyncResult.isSuccess(scheduleResult) || !AsyncResult.isSuccess(machinesResult)}
        onClick={() => {
          if (!AsyncResult.isSuccess(scheduleResult) || !AsyncResult.isSuccess(machinesResult)) {
            return;
          }
          const first = lanes ? from : weekOf;
          downloadCsv(
            `planning-${first}-to-${to}.csv`,
            boardCsv(scheduleResult.value, machinesResult.value, first, to),
          );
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

  const focus =
    search.job === undefined
      ? null
      : { woNo: search.job, machineCode: search.machine ?? null, day: search.day ?? null };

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
              onClick={() =>
                void navigate({
                  search: (prev) => ({
                    ...prev,
                    job: undefined,
                    machine: undefined,
                    day: undefined,
                  }),
                  replace: true,
                })
              }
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
        machines={machinesResult.value}
        schedule={whatIfPlan?.schedule ?? scheduleResult.value}
        unplanned={whatIfPlan?.unplanned ?? unplannedResult.value}
        whatIf={
          whatIf === null
            ? null
            : {
                onMove: (move) => {
                  setMovedMeanwhile(null);
                  setWhatIf((moves) =>
                    moves === null ? moves : [...moves, { ...move, ...wasPlanned(move, moves) }],
                  );
                },
              }
        }
        suggestions={
          AsyncResult.isSuccess(suggestionsResult) ? suggestionsResult.value : noSuggestions
        }
        crew={AsyncResult.isSuccess(crewResult) ? crewResult.value.assignments : noCrew}
        operators={AsyncResult.isSuccess(operatorsResult) ? operatorsResult.value : noOperators}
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
                <ReadyNotice
                  hidden={hidden}
                  state={
                    boardStatuses.state === "ready"
                      ? "ready"
                      : boardStatuses.state === "failed"
                        ? "failed"
                        : "loading"
                  }
                  onShow={() =>
                    void navigate({
                      search: (prev) => ({ ...prev, ready: undefined, hideWaiting: undefined }),
                      replace: true,
                    })
                  }
                />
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
                    onShow={() => void setHideWaiting(false)}
                  />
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

/** What "Ready to run only" leaves off the board, and what ready means. */
function ReadyNotice({
  hidden,
  state,
  onShow,
}: {
  readonly hidden: HiddenWork;
  readonly state: "loading" | "failed" | "ready";
  readonly onShow: () => void;
}) {
  return (
    <div
      role="status"
      aria-label="Jobs hidden"
      className="bg-info-soft text-info-ink mx-5 mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg px-3 py-2 text-xs"
    >
      <span>
        {state === "loading" ? (
          "Finding the jobs ready to run…"
        ) : state === "failed" ? (
          "Couldn't work out which jobs are ready to run, so every job shows."
        ) : hidden.jobs === 0 ? (
          "Every job here is ready to run, so nothing is hidden."
        ) : (
          <>
            <span className="font-semibold">
              {hidden.jobs} job{hidden.jobs === 1 ? "" : "s"} hidden ({hidden.steps} step
              {hidden.steps === 1 ? "" : "s"}), not ready to run:
            </span>{" "}
            an earlier step to run first, on hold, short of board, or waiting for a die, plates or
            ink. Their hours still count in every total.
          </>
        )}
      </span>
      <button
        type="button"
        onClick={onShow}
        className="font-medium underline-offset-4 hover:underline"
      >
        Show every job
      </button>
    </div>
  );
}

/** What "Hide jobs waiting for stock" leaves off the board, and that its hours still count. */
function HiddenNotice({
  hidden,
  state,
  onShow,
}: {
  readonly hidden: HiddenWork;
  readonly state: "loading" | "failed" | "ready";
  readonly onShow: () => void;
}) {
  return (
    <div
      role="status"
      aria-label="Jobs hidden"
      className="bg-info-soft text-info-ink mx-5 mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg px-3 py-2 text-xs"
    >
      <span>
        {state === "loading" ? (
          "Finding the jobs waiting for stock…"
        ) : state === "failed" ? (
          "Couldn't work out which jobs are waiting for stock, so every job shows."
        ) : hidden.jobs === 0 ? (
          "No job here is waiting for stock on order, so nothing is hidden."
        ) : (
          <>
            <span className="font-semibold">
              {hidden.jobs} job{hidden.jobs === 1 ? "" : "s"} hidden ({hidden.steps} step
              {hidden.steps === 1 ? "" : "s"}), waiting for stock on order.
            </span>{" "}
            Their hours still count in every total. Jobs already started always show.
          </>
        )}
      </span>
      <span className="flex items-center gap-3 font-medium">
        <Link
          from="/planning"
          to="/planning"
          search={(prev) => ({ ...prev, view: "on-order" as const })}
          className="underline-offset-4 hover:underline"
        >
          See what is on order
        </Link>
        <button type="button" onClick={onShow} className="underline-offset-4 hover:underline">
          Show them
        </button>
      </span>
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
