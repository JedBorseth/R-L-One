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
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  DownloadIcon,
  FlaskConicalIcon,
  PrinterIcon,
  SunriseIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyMessage, Page, PageHeader, Panel } from "@/components/app/page";
import { OutworkPanel } from "@/components/outwork/outwork-panel";
import { ArrearsButton } from "@/components/planning/arrears";
import { boardCsv } from "@/components/planning/export";
import { JobsWithoutRoute } from "@/components/planning/jobs-without-route";
import { isMonday, mondayOf } from "@/components/planning/model";
import { PlanningWorkspace } from "@/components/planning/workspace";
import { BoardStatusProvider } from "@/components/production/board-status";
import { RunningTimers } from "@/components/production/running-timers";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { downloadCsv } from "@/lib/csv";
import { describeExit } from "@/lib/errors";
import { addDays, formatDayMonth, todayIso } from "@/lib/format";
import { boolean, searchParams, string } from "@/lib/search-params";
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

const planningSearch = searchParams({
  /** The Monday of the week shown; omitted = this week. */
  week: string,
  /** Every active machine gets a row. */
  all: boolean,
  /** Two weeks from `week`: ten working days on one screen (OrderlineBOX's Machine View). */
  ten: boolean,
});

export const Route = createFileRoute("/_staff/planning")({
  validateSearch: planningSearch,
  component: PlanningPage,
});

/** How far back the current week looks for operations still not done ("Behind"). */
const LOOKBACK_DAYS = 28;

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
      />
      <RunningTimers />
      <ClientOnly fallback={<PlanningSkeleton />}>
        <BoardStatusProvider>
          <PlanningView />
        </BoardStatusProvider>
        <JobsWithoutRoute />
        <OutworkPanel
          filter={{ openOnly: true }}
          description="Work with suppliers, or still to order: to order first, then by the day due back"
          showJob
        />
      </ClientOnly>
    </Page>
  );
}

function PlanningView() {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const today = todayIso();
  const thisWeek = mondayOf(today);
  const weekOf = search.week && isMonday(search.week) ? search.week : thisWeek;
  const showAll = search.all === true;
  const weeks = search.ten === true ? 2 : 1;

  const from = (weekOf <= today ? addDays(weekOf, -LOOKBACK_DAYS) : weekOf) as IsoDate;
  const to = addDays(weekOf, 7 * weeks - 1) as IsoDate;
  const scheduleResult = useAtomValue(machineScheduleQuery(from, to));
  const machinesResult = useAtomValue(machinesAtom);
  const unplannedResult = useAtomValue(unplannedOperationsAtom);
  const crewResult = useAtomValue(weekCrewQuery(weekOf as IsoDate));
  const operatorsResult = useAtomValue(operatorsAtom);
  const suggestionsResult = useAtomValue(allSuggestions);
  const { canCall } = useAccess();
  const applyMoves = useAtomSet(applyPlanMovesAtom, { mode: "promiseExit" });
  // What-if (OrderlineBOX's What If): moves are kept here and the board shows the plan they
  // would make, worked out by the server without saving, until they are saved or thrown away.
  const [whatIf, setWhatIf] = useState<ReadonlyArray<PlanMove> | null>(null);
  const [saving, setSaving] = useState(false);
  const whatIfResult = useAtomValue(
    whatIf === null ? noWhatIf : planWhatIfQuery({ from, to, moves: whatIf }),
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
      payload: { moves: [first, ...rest] },
      reactivityKeys: [productionKey],
    });
    setSaving(false);
    if (Exit.isSuccess(exit)) {
      toast.success(`Saved ${exit.value} move${exit.value === 1 ? "" : "s"} to the plan`);
      setWhatIf(null);
    } else {
      toast.error("Couldn't save the what-if", { description: describeExit(exit) ?? undefined });
    }
  };

  const goTo = (week: string) =>
    navigate({
      search: (prev) => ({ ...prev, week: week === thisWeek ? undefined : week }),
      replace: true,
    });

  const toolbar = (
    <div className="flex items-center gap-3">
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
        className="text-muted-foreground hidden items-center gap-2 text-xs font-medium sm:flex"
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
      <ArrearsButton today={today} />
      <Button
        variant={whatIf === null ? "outline" : "secondary"}
        size="sm"
        className="h-8"
        aria-pressed={whatIf !== null}
        disabled={whatIf === null && !canCall("planWhatIf")}
        onClick={() => setWhatIf(whatIf === null ? [] : null)}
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
          Plan morning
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
          downloadCsv(
            `planning-${weekOf}-to-${to}.csv`,
            boardCsv(scheduleResult.value, machinesResult.value, weekOf, to),
          );
        }}
      >
        <DownloadIcon />
        CSV
      </Button>
      <div className="flex items-center gap-1">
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

  if (
    AsyncResult.isFailure(scheduleResult) ||
    AsyncResult.isFailure(machinesResult) ||
    AsyncResult.isFailure(unplannedResult)
  ) {
    return (
      <Panel>
        <EmptyMessage
          icon={TriangleAlertIcon}
          title="Couldn't load the plan"
          description="The server didn't answer. Reload the page to try again."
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

  return (
    <div className="flex flex-col gap-4">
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
          </span>
          <span className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setWhatIf(null)}>
              Discard
            </Button>
            <Button
              size="sm"
              disabled={saving || whatIf.length === 0 || !canCall("applyPlanMoves")}
              onClick={() => void saveWhatIf()}
            >
              Save moves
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
                onMove: (move) => setWhatIf((moves) => (moves === null ? moves : [...moves, move])),
              }
        }
        suggestions={
          AsyncResult.isSuccess(suggestionsResult) ? suggestionsResult.value : noSuggestions
        }
        crew={AsyncResult.isSuccess(crewResult) ? crewResult.value.assignments : noCrew}
        operators={AsyncResult.isSuccess(operatorsResult) ? operatorsResult.value : noOperators}
        showAllMachines={showAll}
        weeks={weeks}
        refreshing={
          scheduleResult.waiting ||
          unplannedResult.waiting ||
          (whatIf !== null && !AsyncResult.isSuccess(whatIfResult))
        }
        toolbar={
          <div className="flex items-center gap-3">
            <span className="text-muted-foreground hidden text-xs xl:inline">
              {formatDayMonth(weekOf)} – {formatDayMonth(to)}
            </span>
            {toolbar}
          </div>
        }
      />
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
