import { useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  BOOKED_TIME,
  InvalidState,
  type ProductionTimer,
  plantInstant,
  plantMinute,
  type ReferenceCode,
  type TimerKind,
} from "@rl-one/domain";
import { ClientOnly, Link } from "@tanstack/react-router";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type FormEvent, type ReactNode, useId, useState } from "react";
import { toast } from "sonner";
import { Panel, StatusBadge } from "@/components/app/page";
import { kindLabel, kindTone, pauseLabel, timerLabel } from "@/components/floor/kinds";
import {
  formatClock,
  lastKnown,
  serverNow,
  useCatchUp,
  useTimerClock,
} from "@/components/floor/live";
import { FORGOTTEN_SECONDS } from "@/components/floor/long-clock";
import { useUnread } from "@/components/form";
import { Refusal } from "@/components/refusal";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAccess } from "@/lib/access";
import { formatInteger } from "@/lib/format";
import {
  discardTimerAtom,
  runningTimersAtom,
  stopTimerAtom,
  timerKeys,
  updateTimerAtom,
} from "@/rpc/floor";
import {
  downtimeReasonsAtom,
  operatorsAtom,
  wasteReasonsAtom,
  worksOrderQuery,
} from "@/rpc/production";
import { clockDoubt, clockText } from "./clock-hours";
import { formatDateTime } from "./job-detail-tables";
import { completePayload, isComplete, shortOfPlan } from "./operation-complete";
import { describeFailure } from "./status";

/** The select's value for "no reason" (a select item cannot have an empty value). */
const NONE = "none";

/**
 * The shop-floor timers running now, for the office: all of them, or one job's. Shows
 * nothing when there are none. Office staff stop a forgotten timer or put it right here.
 */
export function RunningTimers({ woNo }: { readonly woNo?: number }) {
  return (
    <ClientOnly>
      <RunningTimersPanel {...(woNo === undefined ? {} : { woNo })} />
    </ClientOnly>
  );
}

type Action = {
  readonly kind: "stop" | "correct" | "discard";
  readonly timer: ProductionTimer;
  /** When the timer was read, for its clock now. */
  readonly fetchedAt: number;
};

function RunningTimersPanel({ woNo }: { readonly woNo?: number }) {
  useCatchUp(runningTimersAtom);
  const known = lastKnown(useAtomValue(runningTimersAtom));
  const [action, setAction] = useState<Action | null>(null);
  const timers = (known?.value ?? []).filter((t) => woNo === undefined || t.woNo === woNo);
  const close = () => setAction(null);
  return (
    <>
      {known !== null && timers.length > 0 && (
        <Panel
          title="Running now"
          description="Timers on the shop-floor tablets, paused ones too. Each is booked when it stops; paused time is not."
          contentClassName="pt-1 pb-2"
        >
          <ul className="divide-y" aria-label="Running timers">
            {timers.map((timer) => (
              <TimerRow
                key={timer.id}
                timer={timer}
                fetchedAt={known.fetchedAt}
                showJob={woNo === undefined}
                onAction={(kind) => setAction({ kind, timer, fetchedAt: known.fetchedAt })}
              />
            ))}
          </ul>
        </Panel>
      )}
      <Dialog open={action !== null} onOpenChange={(open) => !open && close()}>
        <DialogContent>
          {action?.kind === "stop" && <StopForm {...action} onDone={close} />}
          {action?.kind === "correct" && <CorrectForm {...action} onDone={close} />}
          {action?.kind === "discard" && <DiscardForm timer={action.timer} onDone={close} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function TimerRow({
  timer,
  fetchedAt,
  showJob,
  onAction,
}: {
  readonly timer: ProductionTimer;
  readonly fetchedAt: number;
  readonly showJob: boolean;
  readonly onAction: (kind: Action["kind"]) => void;
}) {
  const { seconds, pausedFor } = useTimerClock(timer, fetchedAt);
  const { canCall } = useAccess();
  return (
    <li
      className="flex flex-wrap items-center gap-x-4 gap-y-2 py-2.5 text-sm"
      aria-label={`${timer.machineCode}, job ${timer.woNo}`}
    >
      <span className="w-16 font-mono font-semibold">{timer.machineCode}</span>
      <StatusBadge tone={kindTone[timer.kind]}>{timerLabel(timer)}</StatusBadge>
      <span role="timer" className="w-16 text-right font-semibold tabular">
        {formatClock(seconds)}
      </span>
      {timer.pausedAt !== null && (
        <StatusBadge tone="warning">
          {pauseLabel(timer)} · {formatClock(pausedFor)}
        </StatusBadge>
      )}
      <span className="min-w-40 flex-1">
        {showJob && (
          <>
            <Link
              to="/production/$woNo"
              params={{ woNo: String(timer.woNo) }}
              className="font-mono font-medium hover:underline"
            >
              {timer.woNo}
            </Link>{" "}
            <span className="text-muted-foreground">{timer.customerName ?? "Stock job"} · </span>
          </>
        )}
        {timer.operatorName}
        <span className="text-muted-foreground"> · since {formatDateTime(timer.startedAt)}</span>
        {seconds + pausedFor > FORGOTTEN_SECONDS && (
          <span className="text-warning-ink font-medium"> · left running?</span>
        )}
      </span>
      <span className="flex gap-2">
        {canCall("stopTimer") && (
          <Button size="sm" variant="outline" onClick={() => onAction("stop")}>
            Stop
          </Button>
        )}
        {canCall("updateTimer") && (
          <Button size="sm" variant="ghost" onClick={() => onAction("correct")}>
            Correct
          </Button>
        )}
        {canCall("discardTimer") && (
          <Button size="sm" variant="ghost" onClick={() => onAction("discard")}>
            Discard
          </Button>
        )}
      </span>
    </li>
  );
}

function FormShell({
  title,
  timer,
  error,
  notice,
  onSubmit,
  onCancel,
  children,
  submit,
  busy,
  destructive = false,
}: {
  readonly title: string;
  readonly timer: ProductionTimer;
  readonly error: string | null;
  /** The question a doubtful save is asked (`useSure`). */
  readonly notice?: ReactNode;
  readonly onSubmit: () => void;
  readonly onCancel: () => void;
  readonly children?: ReactNode;
  readonly submit: string;
  readonly busy: boolean;
  readonly destructive?: boolean;
}) {
  return (
    <form
      className="grid gap-5"
      onSubmit={(event: FormEvent) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          {timer.machineCode} · job {timer.woNo} · {timer.operatorName} · {timerLabel(timer)} since{" "}
          {formatDateTime(timer.startedAt)}
        </DialogDescription>
      </DialogHeader>
      {children}
      <Refusal message={error} />
      {notice}
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy} variant={destructive ? "destructive" : "default"}>
          {submit}
        </Button>
      </DialogFooter>
    </form>
  );
}

function TextField({
  label,
  hint,
  says,
  ...input
}: {
  readonly label: string;
  readonly hint?: string;
  /** What the value comes to. Left out, as the hint is, while the box can't be read. */
  readonly says?: string | null;
} & React.ComponentProps<"input">) {
  const id = useId();
  const [unread, onProblem] = useUnread();
  const wrong = unread?.say ? unread.problem : null;
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        {...input}
        onProblem={onProblem}
        aria-invalid={wrong !== null || undefined}
        aria-describedby={wrong === null ? undefined : `${id}-wrong`}
      />
      {wrong !== null && (
        <p id={`${id}-wrong`} role="alert" className="text-critical-ink text-sm">
          {wrong}
        </p>
      )}
      {unread === null && hint && <p className="text-muted-foreground text-xs">{hint}</p>}
      {unread === null && says && (
        <p role="status" aria-label="Time on the clock" className="text-sm font-medium">
          {says}
        </p>
      )}
    </div>
  );
}

function PickField({
  label,
  value,
  onChange,
  options,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
}) {
  const id = useId();
  return (
    <div className="grid content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

const codeOptions = (codes: ReadonlyArray<ReferenceCode>) =>
  codes.map((c) => ({ value: c.code, label: c.description || c.code }));
const reasonOptions = (codes: ReadonlyArray<ReferenceCode>) => [
  { value: NONE, label: "No reason given" },
  ...codeOptions(codes),
];

interface FormProps {
  readonly timer: ProductionTimer;
  readonly onDone: () => void;
}

interface ClockFormProps extends FormProps {
  readonly fetchedAt: number;
}

/** The job's step a timer is on, for what was planned. */
const useStep = (timer: ProductionTimer) => {
  const job = lastKnown(useAtomValue(worksOrderQuery(timer.woNo)))?.value;
  return { job, op: job?.operations.find((o) => o.id === timer.operationId) ?? null };
};

/** A stop further ahead than this is refused, so no hours are shown for it. */
const FUTURE_SLACK_MS = 5 * 60_000;

function StopForm({ timer, fetchedAt, onDone }: ClockFormProps) {
  const stop = useAtomSet(stopTimerAtom, { mode: "promiseExit" });
  const wasteReasons = AsyncResult.getOrElse(useAtomValue(wasteReasonsAtom), () => []);
  const isRun = timer.kind === "run";
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [good, setGood] = useState("");
  const [scrap, setScrap] = useState("");
  const [wasteReason, setWasteReason] = useState(NONE);
  const [openedAt] = useState(() => plantMinute(new Date()));
  const [stoppedAt, setStoppedAt] = useState(openedAt);
  // Null until somebody sets the box: it follows the good quantity.
  const [chosen, setChosen] = useState<boolean | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sure = useSure();
  const { job, op } = useStep(timer);
  const last = job?.operations.every((o) => o.seq <= timer.seq) ?? false;
  // A setup or downtime timer makes nothing, so it finishes nothing unless somebody says so.
  const goodQty = isRun ? Number(good || 0) : 0;
  // A run opens ticked; its good quantity has to be entered before it books.
  const counted = !isRun || good.trim() !== "";
  const complete = chosen ?? (!counted || isComplete(null, goodQty));
  const short = counted && complete ? shortOfPlan(timer, goodQty) : null;

  // Left alone it stops now: as the form opened, so the question stays the one that was answered.
  const [now] = useState(() => serverNow(timer, fetchedAt));
  const moved = stoppedAt !== openedAt;
  const until = moved ? plantInstant(stoppedAt) : now;
  const clock =
    until === null || until.getTime() > now.getTime() + FUTURE_SLACK_MS
      ? null
      : { timer, kind: timer.kind, startedAt: timer.startedAt, until };
  const books = clock && clockText(clock, moved);

  const submit = async () => {
    const scrapQty = Number(scrap || 0);
    if (isRun && good.trim() === "") {
      setError("Enter the good quantity (0 if there is none).");
      return;
    }
    // Left alone, it stops now, to the second.
    const at = moved ? until : undefined;
    if (at === null) {
      setError("Enter when it stopped.");
      return;
    }
    setError(null);
    if (!sure.ask(clock && clockDoubt(clock, moved, op))) return;
    setBusy(true);
    setError(null);
    const exit = await stop({
      payload: {
        timerId: timer.id,
        idempotencyKey,
        ...(at ? { stoppedAt: at } : {}),
        ...(isRun ? { goodQty } : {}),
        ...(isRun && scrapQty > 0 ? { scrapQty } : {}),
        ...(isRun && scrapQty > 0 && wasteReason !== NONE ? { wasteReasonCode: wasteReason } : {}),
        ...completePayload(chosen, goodQty, { ...timer, last }),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Stopped the timer on ${timer.machineCode}`, {
      description:
        exit.value.booking === null
          ? "It was too short to book anything."
          : `Booked to job ${timer.woNo}`,
    });
    onDone();
  };

  return (
    <FormShell
      title="Stop timer"
      timer={timer}
      error={error}
      notice={sure.notice}
      onSubmit={submit}
      onCancel={onDone}
      submit="Stop and book"
      busy={busy}
    >
      <div className="grid gap-4">
        {isRun && (
          <div className="grid grid-cols-2 gap-4">
            <TextField
              label="Good"
              type="number"
              min={0}
              autoFocus
              value={good}
              onChange={(e) => setGood(e.target.value)}
              hint={`${formatInteger(timer.bookedQty)} of ${formatInteger(timer.plannedQty)} booked before this run`}
            />
            <TextField
              label="Scrap"
              type="number"
              min={0}
              placeholder="0"
              value={scrap}
              onChange={(e) => setScrap(e.target.value)}
            />
          </div>
        )}
        {isRun && Number(scrap) > 0 && (
          <PickField
            label="Waste reason"
            value={wasteReason}
            onChange={setWasteReason}
            options={reasonOptions(wasteReasons)}
          />
        )}
        <TextField
          label="Stopped at"
          type="datetime-local"
          value={stoppedAt}
          min={plantMinute(timer.startedAt)}
          onChange={(e) => setStoppedAt(e.target.value)}
          hint="Change it when the machine stopped earlier than now."
          says={books === null ? null : `Books ${books}.`}
        />
        <label htmlFor="stop-complete" className="flex items-center gap-2 text-sm">
          <Checkbox
            id="stop-complete"
            checked={complete}
            onCheckedChange={(v) => setChosen(v === true)}
          />
          Operation complete
        </label>
        {last && complete && (
          <p className="text-muted-foreground -mt-2 text-xs">
            This is the last operation: completing it completes the job.
          </p>
        )}
        {short && (
          <p role="status" className="text-warning-ink -mt-2 text-sm">
            {short}
          </p>
        )}
        <TextField
          label="Notes"
          placeholder="Optional"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
        />
      </div>
    </FormShell>
  );
}

const kindOptions = (["setup", "run", "down"] as const).map((value) => ({
  value,
  label: kindLabel[value],
}));

function CorrectForm({ timer, fetchedAt, onDone }: ClockFormProps) {
  const update = useAtomSet(updateTimerAtom, { mode: "promiseExit" });
  const operators = AsyncResult.getOrElse(useAtomValue(operatorsAtom), () => []);
  const reasons = AsyncResult.getOrElse(useAtomValue(downtimeReasonsAtom), () => []);
  const [kind, setKind] = useState<TimerKind>(timer.kind);
  const [operator, setOperator] = useState(timer.operatorCode);
  const [reason, setReason] = useState(timer.downtimeReasonCode ?? NONE);
  const original = plantMinute(timer.startedAt);
  const [startedAt, setStartedAt] = useState(original);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sure = useSure();
  const { op } = useStep(timer);
  const [now] = useState(() => serverNow(timer, fetchedAt));
  /** The start the server said lies over time already counted, and what it said. */
  const [clash, setClash] = useState<{ readonly startedAt: string; readonly said: string } | null>(
    null,
  );
  const moved = startedAt !== original;
  const start = moved ? plantInstant(startedAt) : timer.startedAt;
  const clock = start === null ? null : { timer, kind, startedAt: start, until: now };
  const counts = clock && clockText(clock, moved);

  const submit = async () => {
    const at = moved ? start : undefined;
    if (at === null) {
      setError("Enter when it started.");
      return;
    }
    setError(null);
    const doubt = moved && clock ? clockDoubt(clock, moved, op) : null;
    const over = clash !== null && clash.startedAt === startedAt ? clash.said : null;
    const question = (said: string | null) => [doubt, said].filter(Boolean).join(" ") || null;
    if (!sure.ask(question(over))) return;
    setBusy(true);
    const exit = await update({
      payload: {
        timerId: timer.id,
        kind,
        operatorCode: operator,
        ...(kind === "down" ? { downtimeReasonCode: reason === NONE ? null : reason } : {}),
        ...(at ? { startedAt: at } : {}),
        ...(over !== null ? { overBooked: true } : {}),
      },
      reactivityKeys: timerKeys,
    });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      const failure = Cause.squash(exit.cause);
      if (failure instanceof InvalidState && failure.entity === BOOKED_TIME) {
        const said = describeFailure(exit);
        setClash({ startedAt, said });
        sure.ask(question(said));
        return;
      }
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Corrected the timer on ${timer.machineCode}`);
    onDone();
  };

  return (
    <FormShell
      title="Correct timer"
      timer={timer}
      error={error}
      notice={sure.notice}
      onSubmit={submit}
      onCancel={onDone}
      submit="Save"
      busy={busy}
    >
      <div className="grid gap-4">
        <PickField
          label="What it times"
          value={kind}
          onChange={(v) => setKind(v as TimerKind)}
          options={kindOptions}
        />
        {kind === "down" && (
          <PickField
            label="Downtime reason"
            value={reason}
            onChange={setReason}
            options={reasonOptions(reasons)}
          />
        )}
        <PickField
          label="Operator"
          value={operator}
          onChange={setOperator}
          options={codeOptions(operators)}
        />
        <TextField
          label="Started at"
          type="datetime-local"
          value={startedAt}
          onChange={(e) => setStartedAt(e.target.value)}
          says={counts === null ? null : `The clock then reads ${counts}.`}
        />
      </div>
    </FormShell>
  );
}

function DiscardForm({ timer, onDone }: FormProps) {
  const discard = useAtomSet(discardTimerAtom, { mode: "promiseExit" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    setBusy(true);
    setError(null);
    const exit = await discard({ payload: { timerId: timer.id }, reactivityKeys: timerKeys });
    setBusy(false);
    if (Exit.isFailure(exit)) {
      setError(describeFailure(exit));
      return;
    }
    toast.success(`Discarded the timer on ${timer.machineCode}`);
    onDone();
  };
  return (
    <FormShell
      title="Discard timer"
      timer={timer}
      error={error}
      onSubmit={submit}
      onCancel={onDone}
      submit="Discard"
      busy={busy}
      destructive
    >
      <p className="text-sm">The timer stops and nothing is booked to the job.</p>
    </FormShell>
  );
}
