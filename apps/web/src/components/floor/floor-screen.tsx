import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { FloorJob, FloorMachine, TimerKind } from "@rl-one/domain";
import { Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ListChecksIcon,
  LogOutIcon,
  MousePointerClickIcon,
  UserIcon,
  WifiOffIcon,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyMessage } from "@/components/app/page";
import { describeFailure } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { describeError } from "@/lib/errors";
import { formatInteger } from "@/lib/format";
import { parseJobNumber } from "@/lib/scan";
import { useSignOut } from "@/lib/use-sign-out";
import {
  findFloorJobAtom,
  floorMachineQuery,
  floorOperatorAtom,
  startTimerAtom,
  timerKeys,
} from "@/rpc/floor";
import { operatorsAtom } from "@/rpc/production";
import { rememberedMachine, rememberedOperator, rememberMachine, rememberOperator } from "./device";
import { JobDetail, JobList, JobNumberField } from "./idle-view";
import { FloorJobActions } from "./job-actions";
import { lastKnown, usePolling, useScanner } from "./live";
import { MachinePicker } from "./machine-picker";
import { OperatorDialog } from "./operator-dialog";
import { RunningView } from "./running-view";
import { DowntimeDialog } from "./timer-dialogs";
import { Alert } from "./touch";

/** How often a tablet asks for its plan and timer: the office changes both. */
const POLL_MS = 15_000;

/** The whole shop-floor screen of one device. */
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
  // Takes the link's machine once, when the screen opens.
  useEffect(() => {
    if (machineParam === undefined) return;
    rememberMachine(machineParam.toUpperCase());
    onMachineTaken();
  }, []);
  const choose = (code: string | null) => {
    rememberMachine(code);
    setMachine(code);
  };
  return machine === null ? (
    <MachinePicker onPick={choose} />
  ) : (
    <MachineScreen
      key={machine}
      machineCode={machine}
      account={account}
      onChangeMachine={() => choose(null)}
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
  usePolling(atom, POLL_MS);
  const result = useAtomValue(atom);
  const known = lastKnown(result);
  const signOut = useSignOut("/floor");
  const operator = useOperator(account);
  const { canCall } = useAccess();

  return (
    <main className="flex min-h-dvh flex-col gap-4 p-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-baseline gap-3">
          <h1 className="font-mono text-3xl font-semibold">{machineCode}</h1>
          <span className="text-muted-foreground text-lg">{known?.value.machineDescription}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* A running timer says whose it is, and picking somebody else would not change it. */}
          {operator.linked ? (
            <span className="flex h-12 items-center gap-2 px-3 text-lg font-medium">
              <UserIcon className="size-5" />
              {operator.name}
            </span>
          ) : known?.value.timer || !canCall("startTimer") ? null : (
            <Button
              variant="outline"
              className="h-12 rounded-xl text-base"
              disabled={!operator.ready}
              onClick={() => operator.ask(null)}
            >
              <UserIcon />
              {operator.name ?? "Who is running it?"}
            </Button>
          )}
          <Button variant="outline" className="h-12 rounded-xl text-base" onClick={onChangeMachine}>
            Change machine
          </Button>
          <Button variant="outline" className="h-12 rounded-xl text-base" asChild>
            <Link to="/production">
              <ArrowLeftIcon />
              Office
            </Link>
          </Button>
          <Button
            variant="outline"
            className="size-12 rounded-xl"
            aria-label="Sign out"
            onClick={signOut}
          >
            <LogOutIcon />
          </Button>
        </div>
      </header>

      {AsyncResult.isFailure(result) && known !== null && (
        <p
          role="status"
          className="bg-warning-soft text-warning-ink flex items-center gap-3 rounded-xl px-4 py-3 text-base font-medium"
        >
          <WifiOffIcon className="size-5" />
          Can't reach the server. The timer is safe and keeps counting; this screen catches up by
          itself.
        </p>
      )}
      {known !== null ? (
        <MachineBody machine={known.value} fetchedAt={known.fetchedAt} operator={operator} />
      ) : AsyncResult.isFailure(result) ? (
        <EmptyMessage
          title="Couldn't open this machine"
          description={describeError(Cause.squash(result.cause))}
          action={
            <Button className="h-12 rounded-xl text-base" onClick={onChangeMachine}>
              Choose a machine
            </Button>
          }
        />
      ) : (
        <Skeleton className="h-[70dvh] rounded-2xl" />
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

function MachineBody({
  machine,
  fetchedAt,
  operator,
}: {
  readonly machine: FloorMachine;
  readonly fetchedAt: number;
  readonly operator: ReturnType<typeof useOperator>;
}) {
  const find = useAtomSet(findFloorJobAtom, { mode: "promiseExit" });
  const start = useAtomSet(startTimerAtom, { mode: "promiseExit" });
  const [selected, setSelected] = useState<FloorJob | null>(null);
  // A job with nothing left to run here (just finished, or scanned once done): its stock.
  const [finished, setFinished] = useState<number | null>(null);
  const [downtime, setDowntime] = useState<FloorJob | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // After an action the screen still shows the old state until it has been fetched again.
  const [changedAt, setChangedAt] = useState(0);
  const locked = fetchedAt < changedAt;
  const { timer } = machine;
  // The list is fresher than the job as it was picked; a job nobody planned is not in it.
  const job = selected
    ? (machine.jobs.find((j) => j.operationId === selected.operationId) ?? selected)
    : null;

  const findJob = async (woNo: number) => {
    const exit = await find({ payload: { machineCode: machine.machineCode, woNo } });
    if (Exit.isSuccess(exit)) {
      setSelected(exit.value);
      setFinished(null);
    } else if (isTagged(Cause.squash(exit.cause), "InvalidState")) {
      // Finished here or complete: what is left is its board and stock.
      setSelected(null);
      setFinished(woNo);
    }
    return exit;
  };

  const onScan = async (text: string) => {
    setError(null);
    const woNo = parseJobNumber(text);
    if (woNo === null) {
      setError(`"${text.trim().slice(0, 30)}" is not a job number.`);
      return;
    }
    if (timer) {
      setError(
        timer.woNo === woNo
          ? `Job ${woNo} is already running.`
          : `Stop job ${timer.woNo} before you start job ${woNo}.`,
      );
      return;
    }
    const exit = await findJob(woNo);
    if (Exit.isFailure(exit)) {
      const missing = isTagged(Cause.squash(exit.cause), "NotFound");
      setError(missing ? `Job ${woNo} was not found.` : describeFailure(exit));
    }
  };
  // With a dialog open the scan is not for picking a job.
  useScanner((text) => {
    if (document.querySelector("[role=dialog]") === null) void onScan(text);
  });

  const begin = async (target: FloorJob, kind: TimerKind, reason: string | null, code: string) => {
    setBusy(true);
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
      return;
    }
    setDowntime(null);
    setChangedAt(Date.now());
  };

  const onStart = (target: FloorJob, kind: TimerKind, code = operator.code) => {
    setError(null);
    if (code === null) operator.ask((picked) => onStart(target, kind, picked));
    else if (kind === "down") setDowntime(target);
    else void begin(target, kind, null, code);
  };

  if (timer) {
    const upNext = machine.jobs.filter((j) => j.operationId !== timer.operationId).slice(0, 3);
    return (
      <>
        {error && <Alert onDismiss={() => setError(null)}>{error}</Alert>}
        <RunningView
          key={timer.id}
          timer={timer}
          job={machine.timedJob}
          fetchedAt={fetchedAt}
          locked={locked}
          onChanged={() => {
            setChangedAt(Date.now());
            setError(null);
            // Keep the job picked while there is more of it to do here.
            setSelected(null);
            void findJob(timer.woNo);
          }}
        >
          {upNext.length > 0 && (
            <section aria-label="Up next" className="flex flex-wrap items-center gap-3">
              <h2 className="text-muted-foreground flex items-center gap-2 text-base font-medium">
                <ListChecksIcon className="size-5" />
                Up next
              </h2>
              {upNext.map((j) => (
                <span key={j.operationId} className="bg-card shadow-card rounded-lg px-3 py-2">
                  <span className="font-mono font-semibold">{j.woNo}</span>{" "}
                  <span className="text-muted-foreground tabular">
                    {formatInteger(j.remainingQty)}
                  </span>
                </span>
              ))}
            </section>
          )}
          <FloorJobActions woNo={timer.woNo} kitJob={machine.timedJob?.kitJob ?? false} />
        </RunningView>
      </>
    );
  }

  return (
    <>
      {error && <Alert onDismiss={() => setError(null)}>{error}</Alert>}
      <div className="grid flex-1 content-start items-start gap-4 lg:content-stretch lg:grid-cols-[minmax(20rem,2fr)_3fr] lg:items-stretch">
        <div className="flex flex-col gap-4">
          <JobNumberField onFind={onScan} />
          <JobList
            jobs={machine.jobs}
            today={machine.today}
            selectedId={job?.operationId ?? null}
            onSelect={(picked) => {
              setError(null);
              setSelected(picked);
              setFinished(null);
              // Upright, the job and its buttons are above the list.
              if (window.innerWidth < 1024) window.scrollTo({ top: 0 });
            }}
          />
        </div>
        {job ? (
          <div className="order-first flex lg:sticky lg:order-none lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:self-start lg:overflow-y-auto">
            <JobDetail
              job={job}
              today={machine.today}
              disabled={busy || locked || !operator.ready}
              onStart={(kind) => onStart(job, kind)}
              actions={<FloorJobActions woNo={job.woNo} kitJob={job.kitJob} />}
            />
          </div>
        ) : finished !== null ? (
          <div className="order-first flex lg:order-none">
            <FinishedJob woNo={finished} onClose={() => setFinished(null)} />
          </div>
        ) : (
          <section className="bg-card shadow-card flex min-h-72 items-center justify-center rounded-2xl">
            <EmptyMessage
              icon={MousePointerClickIcon}
              title="No timer is running"
              description="Pick a job from the list or scan its job sheet to start."
            />
          </section>
        )}
      </div>
      {downtime && (
        <DowntimeDialog
          timer={null}
          busy={busy}
          error={error}
          onClose={() => setDowntime(null)}
          onStart={(reason) =>
            operator.code !== null && begin(downtime, "down", reason, operator.code)
          }
        />
      )}
    </>
  );
}

const isTagged = (failure: unknown, tag: string) =>
  typeof failure === "object" && failure !== null && "_tag" in failure && failure._tag === tag;

/** A job with nothing left to run on this machine: book its stock and print its labels. */
function FinishedJob({ woNo, onClose }: { readonly woNo: number; readonly onClose: () => void }) {
  return (
    <section
      aria-label={`Job ${woNo} finished`}
      className="bg-card shadow-card flex flex-1 flex-col gap-5 rounded-2xl p-5"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-3xl font-semibold tracking-[-0.02em]">
            Job <span className="font-mono">{woNo}</span>
          </h2>
          <p className="text-muted-foreground mt-1 text-lg">
            Nothing left to run on this machine. Book what came off to stock and label the pallets.
          </p>
        </div>
        <Button variant="outline" className="h-12 rounded-xl text-base" onClick={onClose}>
          Done
        </Button>
      </div>
      <FloorJobActions woNo={woNo} />
    </section>
  );
}
