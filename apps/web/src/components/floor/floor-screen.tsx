import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  businessFormat,
  type FloorJob,
  type FloorMachine,
  type ProductionTimer,
  type TimerKind,
} from "@rl-one/domain";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { CalendarDaysIcon, SearchIcon, UserIcon, UserPenIcon, WifiOffIcon } from "lucide-react";
import { type RefObject, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { EmptyMessage } from "@/components/app/page";
import { BoardStatusProvider } from "@/components/production/board-status";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeError } from "@/lib/errors";
import { parseJobNumber } from "@/lib/scan";
import { useScanQueue, useTakesScans } from "@/lib/scans";
import { useTouchScreen } from "@/lib/touch-screen";
import { cn } from "@/lib/utils";
import {
  findFloorJobAtom,
  floorKey,
  floorMachineQuery,
  floorOperatorAtom,
  reorderFloorJobsAtom,
  startTimerAtom,
  timerKeys,
} from "@/rpc/floor";
import { operatorsAtom, productionKey } from "@/rpc/production";
import { rememberedMachine, rememberedOperator, rememberMachine, rememberOperator } from "./device";
import { FinishedJob } from "./finished-job";
import { FloorCalendar } from "./floor-calendar";
import { FloorMenu } from "./floor-menu";
import { FloorSearch } from "./floor-search";
import { IdleRail } from "./idle-rail";
import { TagDialog } from "./job-print";
import { JobQueue, lineSize } from "./job-queue";
import { JobView } from "./job-view";
import { lastKnown, useCatchUp, useScreenAwake } from "./live";
import { MachinePicker } from "./machine-picker";
import { NoticeAlert } from "./notice-alert";
import { OperatorDialog } from "./operator-dialog";
import { type RailRequest, RunningRail } from "./running-rail";
import { SaidNotice, useSaid } from "./said";
import { DowntimeDialog } from "./timer-dialogs";
import { ComingUpCard, TodayCard } from "./today-card";
import { Alert, bigButton } from "./touch";

/**
 * The whole shop-floor screen of one device. It fills the tablet and never scrolls as a page:
 * the jobs, or the open job, scroll in their own pane, and the clock and its buttons stay put.
 */
export function FloorScreen({
  account,
  machineParam,
  onMachineTaken,
}: {
  readonly account: string;
  /** `?machine=`, which wins over what the device remembers. */
  readonly machineParam: string | undefined;
  readonly onMachineTaken: () => void;
}) {
  const [machine, setMachine] = useState(() => machineParam?.toUpperCase() ?? rememberedMachine());
  const [picking, setPicking] = useState(machine === null);
  // Takes the link's machine once, when the screen opens.
  useEffect(() => {
    if (machineParam === undefined) return;
    rememberMachine(machineParam.toUpperCase());
    onMachineTaken();
  }, []);
  useScreenAwake();
  useTouchScreen();
  return picking || machine === null ? (
    <MachinePicker
      current={machine}
      onPick={(code) => {
        rememberMachine(code);
        setMachine(code);
        setPicking(false);
      }}
    />
  ) : (
    <MachineScreen
      key={machine}
      machineCode={machine}
      account={account}
      onChangeMachine={() => setPicking(true)}
    />
  );
}

function MachineScreen({
  machineCode,
  account,
  onChangeMachine,
}: {
  readonly machineCode: string;
  readonly account: string;
  readonly onChangeMachine: () => void;
}) {
  const atom = useMemo(() => floorMachineQuery(machineCode), [machineCode]);
  useCatchUp(atom, { tellOffline: true });
  const result = useAtomValue(atom);
  const known = lastKnown(result);
  const line = known?.value ?? null;
  const operator = useOperator(account);
  const { canCall } = useAccess();
  const [searching, setSearching] = useState(false);
  const [calendar, setCalendar] = useState(false);
  const [railRequest, setRailRequest] = useState<RailRequest | null>(null);
  // Heard from the start: a job sheet scanned while the machine is still loading opens once it is.
  const openScan = useRef<((text: string) => Promise<void>) | null>(null);
  const scans = useScanQueue({ take: (text) => openScan.current?.(text), busy: line === null });
  useTakesScans((code, into) =>
    into !== "none" && parseJobNumber(code) === null ? null : () => scans.add(code),
  );
  const timers = line?.timers ?? [];
  // Shift change: nobody hands over to themselves.
  const canHandOver =
    canCall("stopTimer") &&
    operator.ready &&
    timers.some((t) => !operator.linked || t.operatorCode !== operator.code);
  // Ctrl+K (⌘K) searches as on the office screens, for what the floor looks up.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Autofill fires key presses that have no key.
      if (event.key?.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setSearching((open) => !open);
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);
  // A machine carried by another (the Jumbo's medium) opens its line: remember the line.
  const lineCode = line?.machineCode;
  useEffect(() => {
    if (lineCode !== undefined && lineCode !== machineCode) rememberMachine(lineCode);
  }, [lineCode, machineCode]);

  return (
    <main
      data-floor
      className="flex h-dvh touch-manipulation flex-col overflow-hidden overscroll-none select-none"
    >
      {/* On a phone the buttons go under the machine rather than off the side. */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="font-mono text-3xl font-semibold">{line?.machineCode ?? machineCode}</h1>
          <div className="min-w-0 leading-tight">
            <p className="text-muted-foreground truncate text-lg">{line?.machineDescription}</p>
            {/* The other machines on the line, whose jobs are listed here too. */}
            {line && line.machines.length > 1 && (
              <p className="text-muted-foreground truncate text-base">
                With{" "}
                {line.machines.slice(1).map((m, i) => (
                  <span key={m.code}>
                    {i > 0 && ", "}
                    <span className="text-foreground font-mono font-medium">{m.code}</span>
                    {m.description && ` ${m.description}`}
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
          <WallClock onOpen={line ? () => setCalendar(true) : undefined} />
          <Button
            variant="outline"
            className={cn(bigButton, "bg-card h-14 px-4")}
            aria-label="Search"
            title="Search (Ctrl+K)"
            disabled={line === null}
            onClick={() => setSearching(true)}
          >
            <SearchIcon />
            <span className="max-lg:hidden">Search</span>
          </Button>
          {/* While a timer runs, another operator takes it over: picking a name alone would not
              change whose it is. */}
          {canHandOver && (
            <Button
              variant="outline"
              className={cn(bigButton, "bg-card h-14 px-5")}
              onClick={() => setRailRequest("handover")}
            >
              <UserPenIcon />
              {operator.linked ? "Take over" : "Hand over"}
            </Button>
          )}
          {operator.linked ? (
            <span className="flex h-14 items-center gap-2 px-3 text-lg font-medium">
              <UserIcon className="size-6" />
              {operator.name}
            </span>
          ) : known?.value.timer || !canCall("startTimer") ? null : (
            <Button
              variant="outline"
              className={cn(bigButton, "bg-card h-14 px-5")}
              disabled={!operator.ready}
              onClick={() => operator.ask(null)}
            >
              <UserIcon />
              {operator.name ?? "Who is running it?"}
            </Button>
          )}
          <FloorMenu onChangeMachine={onChangeMachine} />
        </div>
      </header>

      {AsyncResult.isFailure(result) && known !== null && (
        <p
          role="status"
          className="bg-warning-soft text-warning-ink mx-4 mb-3 flex shrink-0 items-center gap-3 rounded-xl px-4 py-3 text-lg font-medium"
        >
          <WifiOffIcon className="size-6 shrink-0" />
          Can't reach the server. The timer is safe and keeps counting; this screen catches up by
          itself.
        </p>
      )}
      {known !== null ? (
        <MachineBody
          machine={known.value}
          fetchedAt={known.fetchedAt}
          operator={operator}
          searching={searching}
          onSearched={() => setSearching(false)}
          railRequest={railRequest}
          onRailRequest={setRailRequest}
          openScan={openScan}
        />
      ) : AsyncResult.isFailure(result) ? (
        <EmptyMessage
          title="Couldn't open this machine"
          description={describeError(Cause.squash(result.cause))}
          action={
            <Button className={bigButton} onClick={onChangeMachine}>
              Choose a machine
            </Button>
          }
        />
      ) : (
        <div className={bodyGrid}>
          <Skeleton className="m-4 mt-0 rounded-2xl" />
          <Skeleton className="m-4 mt-0 rounded-2xl" />
        </div>
      )}

      {calendar && line && (
        <FloorCalendar
          machineCode={line.machineCode}
          today={line.today}
          jobsByDay={jobsByDay(line)}
          onClose={() => setCalendar(false)}
        />
      )}
      {line && (
        <NoticeAlert
          notices={line.notices}
          machineCode={line.machineCode}
          operatorCode={operator.code}
        />
      )}

      <OperatorDialog
        key={operator.asked}
        open={operator.asking}
        onOpenChange={(open) => !open && operator.close()}
        onPicked={operator.picked}
      />
    </main>
  );
}

const clockFormat = businessFormat("en-CA", {
  hour: "numeric",
  minute: "2-digit",
});
const dateFormat = businessFormat("en-CA", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

/** Jobs the tablet lists on each day, for the calendar. */
const jobsByDay = (machine: FloorMachine) => {
  const days = new Map<string, number>();
  for (const job of [...machine.jobs, ...machine.upcoming]) {
    // Behind from an earlier day: it is today's work now.
    let day = job.plannedOn!;
    if (day < machine.today) day = machine.today;
    days.set(day, (days.get(day) ?? 0) + 1);
  }
  return days;
};

/** The time and day, for a tablet that is the nearest clock. The day opens the calendar. */
function WallClock({ onOpen }: { readonly onOpen: (() => void) | undefined }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(id);
  }, []);
  return (
    <button
      type="button"
      disabled={onOpen === undefined}
      onClick={onOpen}
      aria-label={`${dateFormat.format(now)}: open the calendar`}
      className="max-md:hidden active:bg-accent flex h-14 flex-col justify-center rounded-xl px-3 text-right leading-tight"
    >
      <span className="block text-xl font-semibold tabular">{clockFormat.format(now)}</span>
      <span className="text-muted-foreground flex items-center justify-end gap-1 text-base underline decoration-dotted underline-offset-4">
        <CalendarDaysIcon className="size-4" />
        {dateFormat.format(now)}
      </span>
    </button>
  );
}

/** The work at the left and the controls at the right; upright, the controls go underneath. */
const bodyGrid =
  "grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] wide:grid-cols-[minmax(0,1fr)_clamp(22rem,32vw,34rem)] wide:grid-rows-[minmax(0,1fr)] wide:pr-3";

/**
 * Who the timers are booked to: the operator the account is linked to, or the one picked on
 * this device. `ask` opens the picker and carries on with `then` once there is an answer.
 */
const useOperator = (account: string) => {
  const mine = useAtomValue(floorOperatorAtom);
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const [picked, setPicked] = useState(() => rememberedOperator(account));
  const [asking, setAsking] = useState<{ then: ((code: string) => void) | null } | null>(null);
  const [asked, setAsked] = useState(0);
  const link = lastKnown(mine)?.value ?? null;
  const linked = link !== null && link.operatorCode !== null;
  // A remembered operator who has since been retired has to be picked again.
  const choice = operators.find((o) => o.code === picked);
  return {
    ready: link !== null,
    linked,
    name: linked ? link.operatorName : choice ? choice.description || choice.code : null,
    /** Null when nobody has said yet. */
    code: linked ? link.operatorCode : (choice?.code ?? null),
    /** Who a running timer can be handed to: an account of somebody's own takes over itself. */
    takers: linked ? operators.filter((o) => o.code === link.operatorCode) : operators,
    /** Everybody who can be put on a run beside its operator. */
    everyone: operators,
    asking: asking !== null,
    asked,
    ask: (then: ((code: string) => void) | null) => {
      setAsked((n) => n + 1);
      setAsking({ then });
    },
    close: () => setAsking(null),
    picked: (operator: { readonly code: string }) => {
      rememberOperator(account, operator.code);
      setPicked(operator.code);
      setAsking(null);
      asking?.then?.(operator.code);
    },
  };
};

/** A job opened for its board and stock: just finished here, or scanned and refused. */
interface NothingToRun {
  readonly nothingToRun: number;
  /** The server's reason it can't run here; null when it was just finished. */
  readonly reason: string | null;
  /** The good quantity just booked, for its tags. */
  readonly booked?: number;
}

const isTagged = (failure: unknown, tag: string) =>
  typeof failure === "object" && failure !== null && "_tag" in failure && failure._tag === tag;

function MachineBody({
  machine,
  fetchedAt,
  operator,
  searching,
  onSearched,
  railRequest,
  onRailRequest,
  openScan,
}: {
  readonly machine: FloorMachine;
  readonly fetchedAt: number;
  readonly operator: ReturnType<typeof useOperator>;
  /** The search is open over the screen. */
  readonly searching: boolean;
  readonly onSearched: () => void;
  /** A dialog the clock's controls are asked to open. */
  readonly railRequest: RailRequest | null;
  readonly onRailRequest: (request: RailRequest | null) => void;
  /** Given what opens the job sheet that was scanned. */
  readonly openScan: RefObject<((text: string) => Promise<void>) | null>;
}) {
  const find = useAtomSet(findFloorJobAtom, { mode: "promiseExit" });
  const start = useAtomSet(startTimerAtom, { mode: "promiseExit" });
  const reorder = useAtomSet(reorderFloorJobsAtom, { mode: "promiseExit" });
  // What the left pane shows: the jobs, whichever job is on the clock, or one that was opened.
  const [pane, setPane] = useState<"queue" | "running" | FloorJob | NothingToRun>(() =>
    machine.timer ? "running" : "queue",
  );
  // Which running timer the controls show when multi-op steps are timed together.
  const [focusId, setFocusId] = useState<number | null>(null);
  const [starting, setStarting] = useState<TimerKind | null>(null);
  const [downtime, setDowntime] = useState<FloorJob | null>(null);
  // Production tags offered after a count was booked (Trello card 103).
  const [tagOffer, setTagOffer] = useState<{ job: FloorJob; quantity: number } | null>(null);
  const { said, say, clear } = useSaid();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After an action the screen still shows the old state until it has been fetched again.
  const [changedAt, setChangedAt] = useState(0);
  const locked = fetchedAt < changedAt;
  // The clock just started, until the machine is fetched with it: the screen goes from the job
  // to its clock and never back through the list.
  const [begun, setBegun] = useState<{
    readonly timer: ProductionTimer;
    readonly job: FloorJob;
    readonly at: number;
  } | null>(null);
  const pending =
    begun !== null && locked && !machine.timers.some((t) => t.id === begun.timer.id) ? begun : null;
  const timers = pending ? [...machine.timers, pending.timer] : machine.timers;
  const timedJobs = pending ? [...machine.timedJobs, pending.job] : machine.timedJobs;
  const timer = timers.find((t) => t.id === focusId) ?? timers[0] ?? null;
  const timedJob =
    timer === null ? null : (timedJobs.find((j) => j.operationId === timer.operationId) ?? null);
  // A dialog open on the rail keeps its timer, so a count being typed is not lost when another
  // screen changes the timer meanwhile.
  const [asking, setAsking] = useState<{
    readonly timer: ProductionTimer;
    readonly job: FloorJob | null;
  } | null>(null);
  const railTimer = asking ? (timers.find((t) => t.id === asking.timer.id) ?? asking.timer) : timer;
  const railJob = asking
    ? (timedJobs.find((j) => j.operationId === asking.timer.operationId) ?? asking.job)
    : timedJob;
  // The list is fresher than the job as it was opened; a job nobody planned is not in it.
  const done = typeof pane === "object" && "nothingToRun" in pane ? pane : null;
  const job =
    pane === "queue" || (typeof pane === "object" && "nothingToRun" in pane)
      ? null
      : pane === "running"
        ? timedJob
        : ([...timedJobs, ...machine.jobs, ...machine.upcoming].find(
            (j) => j.operationId === pane.operationId,
          ) ?? pane);
  // A multi-op step can be timed beside the multi-op steps already running (WIPm003).
  const startsBeside =
    job !== null &&
    timers.length > 0 &&
    job.multiOp &&
    timers.every((t) => t.multiOp && t.operationId !== job.operationId);
  /** The controls are a running timer's, and not those to start the job open beside them. */
  const clockShown =
    railTimer !== null && (asking !== null || !startsBeside || railRequest !== null);
  // Issue board, opened from the job or from the controls, which say that it has none.
  const [issuing, setIssuing] = useState<number | null>(null);
  if (issuing !== null && issuing !== job?.woNo) setIssuing(null);
  const openJob = (next: FloorJob) => {
    setError(null);
    const running = timers.find((t) => t.operationId === next.operationId);
    if (running) {
      setFocusId(running.id);
      setPane("running");
    } else setPane(next);
  };
  // Another job starts from its top.
  const scroller = useRef<HTMLDivElement>(null);
  const shown = job?.operationId ?? done?.nothingToRun ?? null;
  useEffect(() => {
    if (shown !== null || scroller.current) scroller.current?.scrollTo({ top: 0 });
  }, [shown]);

  /** Opens a job by its number, running or not. The reason when it can't. */
  const openNumber = async (woNo: number): Promise<string | null> => {
    const running = timers.find((t) => t.woNo === woNo);
    if (running) {
      setFocusId(running.id);
      setPane("running");
      return null;
    }
    const exit = await find({ payload: { machineCode: machine.machineCode, woNo } });
    if (Exit.isSuccess(exit)) {
      openJob(exit.value);
      return null;
    }
    const failure = Cause.squash(exit.cause);
    if (isTagged(failure, "InvalidState")) {
      setPane({ nothingToRun: woNo, reason: describeFailure(exit) });
      return null;
    }
    return isTagged(failure, "NotFound") ? `Job ${woNo} was not found.` : describeFailure(exit);
  };

  // A job opened from the lists that is no longer in them was cancelled, held or finished on
  // another screen: look it up again, and say so when there is nothing to run.
  const recheck = async (opened: FloorJob) => {
    const exit = await find({
      payload: { machineCode: machine.machineCode, woNo: opened.woNo },
    });
    if (Exit.isSuccess(exit)) return;
    if (!isTagged(Cause.squash(exit.cause), "InvalidState")) return;
    const reason = describeFailure(exit);
    setPane((now) =>
      typeof now === "object" && "operationId" in now && now.operationId === opened.operationId
        ? { nothingToRun: opened.woNo, reason }
        : now,
    );
  };
  const wasListed = useRef<number | null>(null);
  const openedJob = typeof pane === "object" && "operationId" in pane ? pane : null;
  const listed =
    openedJob !== null &&
    [...timedJobs, ...machine.jobs, ...machine.upcoming].some(
      (j) => j.operationId === openedJob.operationId,
    );
  useEffect(() => {
    if (openedJob === null) wasListed.current = null;
    else if (listed) wasListed.current = openedJob.operationId;
    else if (wasListed.current === openedJob.operationId) {
      wasListed.current = null;
      void recheck(openedJob);
    }
  });

  /** After the last of a job was booked here: its next step on this machine, or its stock. */
  const afterFinishing = async (woNo: number, booked: number) => {
    setPane("queue");
    const exit = await find({ payload: { machineCode: machine.machineCode, woNo } });
    if (Exit.isSuccess(exit)) setPane(exit.value);
    else if (isTagged(Cause.squash(exit.cause), "InvalidState")) {
      setPane({ nothingToRun: woNo, reason: null, booked });
    }
  };

  const onScan = async (text: string) => {
    setError(null);
    const woNo = parseJobNumber(text);
    setError(
      woNo === null ? `"${text.trim().slice(0, 30)}" is not a job number.` : await openNumber(woNo),
    );
  };
  useLayoutEffect(() => {
    openScan.current = onScan;
  });

  const begin = async (target: FloorJob, kind: TimerKind, reason: string | null, code: string) => {
    setBusy(true);
    setStarting(kind);
    setError(null);
    const exit = await start({
      payload: {
        machineCode: machine.machineCode,
        operationId: target.operationId,
        kind,
        operatorCode: code,
        ...(reason ? { downtimeReasonCode: reason } : {}),
      },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      void recheck(target);
      return;
    }
    setDowntime(null);
    setFocusId(exit.value.id);
    setPane("running");
    const at = Date.now();
    setBegun({ timer: exit.value, job: target, at });
    setChangedAt(at);
  };

  /**
   * Saves the operator's run order for today (Trello card 102): the planning board shows it
   * too. True once saved.
   */
  const saveOrder = async (operationIds: ReadonlyArray<number>): Promise<boolean> => {
    if (operationIds.length === 0) return true;
    setError(null);
    const exit = await reorder({
      payload: { machineCode: machine.machineCode, operationIds: [...operationIds] },
      reactivityKeys: [floorKey, productionKey],
    });
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return false;
    }
    return true;
  };
  // Today's list without the job on the clock: what the operator puts in order.
  const timedIds = new Set(timers.map((t) => t.operationId));
  const todays = machine.jobs.filter((j) => !timedIds.has(j.operationId));
  // A job whose order has shipped in full is nobody's next job.
  const ahead = [...todays, ...machine.upcoming.filter((j) => !timedIds.has(j.operationId))].filter(
    (j) => !j.shippedInFull,
  );
  /** Sends a job of today's to the end of the list: sheets not in, a blade to change. */
  const skip = (target: FloorJob) => async () => {
    const order = [
      ...todays.filter((j) => j.operationId !== target.operationId).map((j) => j.operationId),
      target.operationId,
    ];
    if (await saveOrder(order)) {
      setPane("queue");
      say({ message: `Job ${target.woNo} moved to the end of today's list` });
    }
  };
  const upNextOf = (target: FloorJob) => {
    const at = ahead.findIndex((j) => j.operationId === target.operationId);
    return at >= 0 ? ahead.slice(at + 1, at + 4) : ahead.slice(0, 3);
  };

  /**
   * A problem was reported with the machine stopped: while the job's setup or run is on the
   * clock, asks why it is down, so the breakdown is not booked as run time.
   */
  const onStopped = (target: FloorJob) => {
    const running = timers.find((t) => t.operationId === target.operationId);
    if (!running || running.kind === "down" || running.pausedAt !== null) return;
    setFocusId(running.id);
    onRailRequest("stopped");
  };

  const onStart = (target: FloorJob, kind: TimerKind, code = operator.code) => {
    setError(null);
    if (code === null) operator.ask((picked) => onStart(target, kind, picked));
    else if (kind === "down") setDowntime(target);
    else void begin(target, kind, null, code);
  };

  return (
    <BoardStatusProvider>
      <div className={bodyGrid}>
        <div className="flex min-h-0 flex-col">
          <div
            ref={scroller}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 pt-1 pb-6 wide:pr-3"
          >
            {error && downtime === null && (
              <Alert className="sticky top-0 z-10 shadow-lg" onDismiss={() => setError(null)}>
                {error}
              </Alert>
            )}
            {(timers.length > 1 || startsBeside) && (
              <TimedTogether
                timers={timers}
                focusedId={timer?.id ?? null}
                onShow={(id) => {
                  setFocusId(id);
                  setPane("running");
                }}
              />
            )}
            {job ? (
              <JobView
                key={job.operationId}
                job={job}
                today={machine.today}
                size={lineSize(machine)(job)}
                runningWoNo={
                  timer && timer.operationId !== job.operationId && !startsBeside
                    ? timer.woNo
                    : null
                }
                upNext={upNextOf(job)}
                operatorCode={operator.code}
                onBack={() => setPane("queue")}
                onShowRunning={() => setPane("running")}
                onOpen={openJob}
                onStopped={() => onStopped(job)}
                issue={{
                  open: issuing === job.woNo,
                  onOpenChange: (open) => setIssuing(open ? job.woNo : null),
                  startShown: !clockShown,
                }}
                onSkip={
                  todays.length > 1 && todays.some((j) => j.operationId === job.operationId)
                    ? skip(job)
                    : undefined
                }
              />
            ) : done ? (
              <FinishedJob
                key={done.nothingToRun}
                woNo={done.nothingToRun}
                reason={done.reason}
                machines={machine.machines.map((m) => m.code)}
                booked={done.booked}
                onBack={() => setPane("queue")}
              />
            ) : (
              <JobQueue machine={machine} onOpen={openJob} onSaveOrder={saveOrder} />
            )}
          </div>
          <SaidNotice said={said} onDismiss={clear} />
        </div>
        {railTimer && clockShown ? (
          <RunningRail
            key={railTimer.id}
            timer={railTimer}
            current={
              timers.find((t) => t.id === railTimer.id) ??
              timers.find((t) => t.operationId === railTimer.operationId) ??
              null
            }
            job={railJob}
            onAsking={(open) => setAsking(open ? { timer: railTimer, job: railJob } : null)}
            fetchedAt={pending?.timer.id === railTimer.id ? pending.at : fetchedAt}
            locked={locked}
            request={railRequest}
            onRequestTaken={() => onRailRequest(null)}
            takers={operator.takers}
            everyone={operator.everyone}
            onHandedOver={(next) => {
              if (!operator.linked) operator.picked(next);
            }}
            onChanged={(left, booked) => {
              setChangedAt(Date.now());
              setStarting(null);
              setError(null);
              setFocusId(null);
              // Stay on the job while there is more of it to do here.
              if (left) void afterFinishing(railTimer.woNo, booked);
              else setPane(railJob ?? "queue");
            }}
            onPaused={() => {
              setChangedAt(Date.now());
              setError(null);
            }}
            onSaid={say}
            onOfferTag={railJob ? (quantity) => setTagOffer({ job: railJob, quantity }) : undefined}
          />
        ) : (
          <IdleRail
            job={job}
            nextJob={ahead[0] ?? null}
            summary={
              <>
                <TodayCard machine={machine} />
                <ComingUpCard machine={machine} />
              </>
            }
            disabled={busy || locked || !operator.ready}
            starting={busy || locked ? starting : null}
            onOpen={openJob}
            onStart={(target, kind) => onStart(target, kind)}
            onIssue={() => setIssuing(job?.woNo ?? null)}
          />
        )}
        {searching && <FloorSearch onClose={onSearched} onOpenJob={openNumber} />}
        {tagOffer && (
          <TagDialog
            job={tagOffer.job}
            quantity={tagOffer.quantity}
            onClose={() => setTagOffer(null)}
          />
        )}
        {downtime && (
          <DowntimeDialog
            timer={null}
            job={downtime}
            busy={busy}
            error={error}
            onClose={() => setDowntime(null)}
            onStart={(reason) =>
              operator.code !== null && begin(downtime, "down", reason, operator.code)
            }
          />
        )}
      </div>
    </BoardStatusProvider>
  );
}

/**
 * The multi-op steps timed together on the machine (WIPm003): one button each, to show its
 * clock and controls.
 */
function TimedTogether({
  timers,
  focusedId,
  onShow,
}: {
  readonly timers: ReadonlyArray<FloorMachine["timers"][number]>;
  readonly focusedId: number | null;
  readonly onShow: (id: number) => void;
}) {
  return (
    <section
      aria-label="Timed together"
      className="bg-info-soft text-info-ink flex flex-wrap items-center gap-3 rounded-2xl px-4 py-2 text-lg font-medium"
    >
      <span>Timed on this machine (multi-op):</span>
      {timers.map((t) => (
        <Button
          key={t.id}
          variant={t.id === focusedId ? "default" : "outline"}
          className={cn(bigButton, "h-14 px-5")}
          aria-pressed={t.id === focusedId}
          onClick={() => onShow(t.id)}
        >
          Job <span className="font-mono">{t.woNo}</span>
          <span className="text-base font-normal opacity-80">
            {t.kind}
            {t.pausedAt !== null && ", paused"}
          </span>
        </Button>
      ))}
    </section>
  );
}
