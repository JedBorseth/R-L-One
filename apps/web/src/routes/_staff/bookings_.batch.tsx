import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { BookProductionInput, IsoDate, MachineJob, ReferenceCode } from "@rl-one/domain";
import { MAX_BATCH_BOOKINGS } from "@rl-one/domain";
import { createFileRoute, Link } from "@tanstack/react-router";
import * as Exit from "effect/Exit";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { ArrowLeftIcon, ListPlusIcon, PlusIcon, XIcon } from "lucide-react";
import { type ComponentProps, type KeyboardEvent, useRef, useState } from "react";
import { toast } from "sonner";
import { Page, PageHeader, Panel } from "@/components/app/page";
import { Choice } from "@/components/choice";
import { condensedTable } from "@/components/data-table/condensed";
import { submits } from "@/components/dialog-parts";
import { Labelled } from "@/components/field-box";
import { countDoubt } from "@/components/floor/count-check";
import { JobLink } from "@/components/links";
import { OneLine } from "@/components/one-line";
import { refusedToast } from "@/components/planning/plan-shifts";
import {
  type BookingWarning,
  bookingWarning,
  bookingWarningText,
} from "@/components/production/booking-warning";
import {
  bookingDoubt,
  madeOnPayload,
  madeOnProblem,
  madeOnText,
} from "@/components/production/made-on";
import {
  type ChosenComplete,
  completePayload,
  isComplete,
  shortOfPlan,
} from "@/components/production/operation-complete";
import { LeaveGuard } from "@/components/quotes/editor/leave-guard";
import { useSure } from "@/components/sure";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Table, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useAccess } from "@/lib/access";
import { qty, todayIso } from "@/lib/format";
import { given } from "@/lib/given";
import { useLongForm } from "@/lib/long-form";
import { parseJobNumber } from "@/lib/scan";
import { useScanQueue, useTakesScans } from "@/lib/scans";
import { scanTarget } from "@/lib/touch-screen";
import { useSave } from "@/lib/use-save";
import { cn } from "@/lib/utils";
import {
  bookProductionBatchAtom,
  fetchMachineJobsAtom,
  fetchWorksOrderAtom,
  operatorsAtom,
  productionKey,
} from "@/rpc/production";

const HEADINGS = [
  "Job",
  "Step",
  "Machine",
  "Item",
  "Left",
  "Good",
  "Complete",
  "Scrap",
  "Operator",
  "Setup h",
  "Run h",
  "Down h",
];

/**
 * Batch production bookings (OrderlineBOX PCKt033): many bookings on one screen, any job and
 * machine. Lines are added from a machine's outstanding jobs or by job number; each line that
 * has a quantity or hours is booked on its own with every rule a single booking has, so a
 * refused line stays on the screen with the reason and the rest are booked.
 */
export const Route = createFileRoute("/_staff/bookings_/batch")({
  component: BatchBookingsPage,
});

/** What a line says of its operation, by a machine's list or the job's own page. */
interface Step
  extends Pick<
    MachineJob,
    "operationId" | "woNo" | "seq" | "machineCode" | "remainingQty" | "plannedQty" | "bookedQty"
  > {
  /** The day its job was raised: work made before it is asked about. */
  readonly raisedOn: string | undefined;
  readonly item: string;
  /** The job's last step: completing it completes the job. */
  readonly last: boolean;
  /** Why the old system would refuse it (PCKt003): warned on the line, booked anyway. */
  readonly warning: BookingWarning | null;
}

/** One line of the batch: an operation and what to book on it. Numbers are as typed. */
interface Line extends Step {
  /** One per line: booking it again after a dropped connection returns the first booking. */
  readonly idempotencyKey: string;
  readonly good: string;
  readonly scrap: string;
  readonly setup: string;
  readonly run: string;
  readonly down: string;
  /** Empty: the batch's operator. */
  readonly operatorCode: string;
  /** Null until the box is set by hand: it follows the line's good quantity. */
  readonly complete: ChosenComplete;
  /** Why the server refused it last time. */
  readonly error: string | null;
}

const blankLine = {
  good: "",
  scrap: "",
  setup: "",
  run: "",
  down: "",
  operatorCode: "",
  complete: null,
  error: null,
};

const itemOf = (job: { readonly partNo: string; readonly customerName: string | null }) =>
  [job.partNo, job.customerName].filter(Boolean).join(" · ");

/** A typed number ("1,000" too), or undefined when blank; NaN when it is not a number. */
const numberOf = (text: string) => {
  const typed = text.trim();
  if (typed === "") return undefined;
  return Number(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(typed) ? typed.replaceAll(",", "") : typed);
};
const isBad = (text: string, whole: boolean) => {
  const n = numberOf(text);
  return n !== undefined && (!Number.isFinite(n) || n < 0 || (whole && !Number.isInteger(n)));
};
const isFilled = (l: Line) => [l.good, l.scrap, l.setup, l.run, l.down].some((t) => t.trim());
const badNumber = (l: Line) =>
  [l.good, l.scrap].some((t) => isBad(t, true)) ||
  [l.setup, l.run, l.down].some((t) => isBad(t, false));

const DEFAULT = "__batch";

/** Enter on its own, pressed once, runs `run`; with Ctrl or Cmd it saves the page. */
const onEnter = (run: () => unknown) => (e: KeyboardEvent) => {
  if (e.key !== "Enter" || e.ctrlKey || e.metaKey) return;
  e.preventDefault();
  if (!e.repeat) run();
};

/** A box of the first panel, with its name above. */
function Box({
  label,
  boxClass,
  onValue,
  ...input
}: {
  readonly label: string;
  readonly id: string;
  readonly boxClass?: string;
  readonly onValue: (value: string) => void;
} & Omit<ComponentProps<typeof Input>, "id" | "onChange">) {
  return (
    <Labelled tight id={input.id} label={label} className={boxClass}>
      <Input onChange={(e) => onValue(e.target.value)} {...input} />
    </Labelled>
  );
}

function BatchBookingsPage() {
  const { canCall } = useAccess();
  const operators = AsyncResult.getOrElse(
    useAtomValue(operatorsAtom),
    (): ReadonlyArray<ReferenceCode> => [],
  );
  const fetchMachine = useAtomSet(fetchMachineJobsAtom, { mode: "promiseExit" });
  const fetchJob = useAtomSet(fetchWorksOrderAtom, { mode: "promiseExit" });
  const save = useSave(bookProductionBatchAtom, [productionKey], (exit) => {
    refusedToast("Couldn't book the batch", exit);
    return null;
  });
  const [lines, setShown] = useState<ReadonlyArray<Line>>([]);
  // Jobs are added after a fetch: from the lines as they are then, not as they were at the press.
  const latest = useRef(lines);
  const setLines = (next: (rows: ReadonlyArray<Line>) => ReadonlyArray<Line>) => {
    latest.current = next(latest.current);
    setShown(latest.current);
  };
  const [machine, setMachine] = useState("");
  const [through, setThrough] = useState(todayIso());
  const [operator, setOperator] = useState("");
  const [madeOn, setMadeOn] = useState(todayIso());
  const { busy } = save;
  const longForm = useLongForm<HTMLDivElement>(busy);
  const canBook = canCall("bookProductionBatch");

  /** Adds lines for operations not already in the batch. */
  const addLines = (next: ReadonlyArray<Step>) => {
    const have = new Set(latest.current.map((l) => l.operationId));
    const fresh = next.filter((l) => !have.has(l.operationId));
    setLines((rows) => [
      ...rows,
      ...fresh.map((l) => ({ ...l, ...blankLine, idempotencyKey: crypto.randomUUID() })),
    ]);
    return fresh.length;
  };

  const addMachine = async () => {
    const code = machine.trim().toUpperCase();
    if (!/^[A-Z0-9]{1,6}$/.test(code)) return void toast.error("Enter a machine code");
    const exit = await fetchMachine({
      payload: { machineCode: code, through: through as IsoDate },
    });
    if (Exit.isFailure(exit)) return void refusedToast(`Couldn't read ${code}'s jobs`, exit);
    // Every outstanding job, those the old system would refuse too: they are warned on the line.
    const added = addLines(
      exit.value.map((j) => ({
        operationId: j.operationId,
        woNo: j.woNo,
        seq: j.seq,
        machineCode: j.machineCode,
        item: itemOf(j),
        remainingQty: j.remainingQty,
        plannedQty: j.plannedQty,
        bookedQty: j.bookedQty,
        raisedOn: j.raisedOn,
        last: j.step !== undefined && j.step.no === j.step.of,
        warning: bookingWarning(j.jobSheetPrinted, j.loadedQty),
      })),
    );
    toast.success(
      added === 0
        ? `Nothing more to add from ${code}`
        : `Added ${added} line${added === 1 ? "" : "s"} from ${code}`,
    );
  };

  const addJob = async (code: string) => {
    const woNo = parseJobNumber(code);
    if (woNo === null) {
      toast.error(code === "" ? "Enter a job number" : `"${code}" is not a job number`);
      return;
    }
    const exit = await fetchJob({ payload: { woNo } });
    if (Exit.isFailure(exit)) return void refusedToast(`Couldn't open job ${woNo}`, exit);
    const job = exit.value;
    const lastSeq = Math.max(...job.operations.map((o) => o.seq));
    const open = job.operations.filter(
      (o) => o.completedAt === null && o.outsideProcessCode === null,
    );
    addLines(
      open.map((o) => ({
        operationId: o.id,
        woNo: job.woNo,
        seq: o.seq,
        machineCode: o.machineCode,
        item: itemOf(job),
        remainingQty: Math.max(0, o.plannedQty - o.bookedQty),
        plannedQty: o.plannedQty,
        bookedQty: o.bookedQty,
        raisedOn: job.raisedOn,
        last: o.seq === lastSeq,
        warning: bookingWarning(job.jobSheetPrintedAt !== null, o.loadedQty),
      })),
    );
    // Scanned twice, it is in the batch already, which is all that was asked.
    if (open.length === 0) toast.info(`Job ${woNo} has no open steps to add`);
  };
  // A job scanned while the batch saves is added to what is left of it.
  const jobs = useScanQueue({ take: addJob, busy });
  useTakesScans((code, into) => {
    if (into === "words") return null;
    return () => {
      jobs.add(code);
      const woNo = parseJobNumber(code);
      return woNo === null ? undefined : `Adding job ${woNo}`;
    };
  });
  const [jobNo, setJobNo] = useState("");
  const addTyped = () => {
    setJobNo("");
    jobs.add(jobNo.trim());
  };

  const sure = useSure();
  const change = (operationId: number, patch: Partial<Line>) => {
    sure.drop();
    setLines((rows) =>
      rows.map((l) => (l.operationId === operationId ? { ...l, ...patch, error: null } : l)),
    );
  };

  // Booked in step order: a job's last step completes the job, and its other lines would then be
  // refused.
  const filled = lines.filter(isFilled).sort((a, b) => a.seq - b.seq);
  const missingOperator = filled.some((l) => !l.operatorCode && !operator);
  const invalid = filled.some(badNumber);
  const wrongDay = madeOnProblem(madeOn);

  const submit = async () => {
    const bookings: Array<BookProductionInput> = filled.map((l) => ({
      operationId: l.operationId,
      idempotencyKey: l.idempotencyKey,
      goodQty: numberOf(l.good) ?? 0,
      operatorCode: l.operatorCode || operator,
      ...madeOnPayload(madeOn),
      ...given({
        scrapQty: numberOf(l.scrap),
        setupHours: numberOf(l.setup),
        runHours: numberOf(l.run),
        downHours: numberOf(l.down),
      }),
      ...completePayload(l.complete, numberOf(l.good) ?? 0, l),
    }));
    const [first, ...rest] = bookings;
    if (first === undefined) return;
    const typed = filled.map((l) => ({
      ...l,
      hours: [l.setup, l.run, l.down].map(numberOf),
    }));
    if (!sure.ask(bookingDoubt(madeOn, typed))) return;
    const done = await save.run({ bookings: [first, ...rest] });
    if (!done) return;
    const results = done.value;
    const byOperation = new Map(results.map((r) => [filled[r.index]!.operationId, r] as const));
    // Booked lines leave the batch; refused ones stay with the reason.
    setLines((rows) =>
      rows.flatMap((l) => {
        const result = byOperation.get(l.operationId);
        if (!result) return [l];
        return result.booking ? [] : [{ ...l, error: result.error }];
      }),
    );
    // Booked by an earlier press whose answer was lost, then changed on the screen.
    for (const { index, booking } of results) {
      const sent = bookings[index]!;
      if (
        booking === null ||
        (booking.goodQty === sent.goodQty && booking.scrapQty === (sent.scrapQty ?? 0))
      ) {
        continue;
      }
      toast.warning(
        `Job ${filled[index]!.woNo} was already booked, as ${qty(booking.goodQty)} good`,
        {
          description:
            "Its first press went through. Correct it on the job if the count has changed.",
          duration: 20_000,
        },
      );
    }
    const booked = results.filter((r) => r.booking).length;
    const refused = results.length - booked;
    if (refused === 0) {
      toast.success(`Booked ${booked} line${booked === 1 ? "" : "s"}${madeOnText(madeOn)}`);
    } else
      toast.warning(`Booked ${booked}, ${refused} refused`, {
        description: "The refused lines are still on the screen with the reason.",
      });
  };

  const operatorOptions = operators.map((o) => [o.code, o.description || o.code] as const);

  return (
    <Page width="full" {...longForm}>
      <PageHeader
        title="Batch bookings"
        description="Book good, scrap and time on many jobs at once. Each line is booked on its own with the same rules as a single booking."
        actions={
          <Button variant="outline" size="sm" asChild>
            <Link to="/bookings">
              <ArrowLeftIcon />
              Bookings
            </Link>
          </Button>
        }
      />
      <LeaveGuard
        shouldBlock={() => latest.current.some(isFilled)}
        description="Some lines are filled in but not booked. Leaving now throws them away."
      />
      <Panel title="Add lines">
        <div className="flex flex-wrap items-end gap-4">
          <Box
            id="batch-machine"
            label="Machine"
            className="w-28"
            autoComplete="off"
            value={machine}
            onValue={(value) => setMachine(value.toUpperCase())}
            onKeyDown={onEnter(addMachine)}
          />
          <Box
            id="batch-through"
            label="Planned through"
            type="date"
            className="w-40"
            value={through}
            onValue={(value) => setThrough(value || todayIso())}
          />
          <Button variant="outline" onClick={() => void addMachine()}>
            <ListPlusIcon />
            Add its jobs
          </Button>
          <Box
            id="batch-job"
            label="Job no."
            {...scanTarget}
            reads="text"
            className="w-32"
            inputMode="numeric"
            autoComplete="off"
            value={jobNo}
            onValue={setJobNo}
            onKeyDown={onEnter(addTyped)}
          />
          <Button variant="outline" onClick={addTyped}>
            <PlusIcon />
            Add job
          </Button>
          {jobs.waiting.length > 0 && (
            <span role="status" className="text-muted-foreground self-center text-sm">
              Next: {jobs.waiting.join(", ")}
            </span>
          )}
          <Box
            id="batch-made-on"
            label="Made on"
            boxClass="ml-auto"
            type="date"
            className="w-40"
            max={todayIso()}
            value={madeOn}
            // Each key, as `onValue` tells only of a date that can be read.
            onInput={sure.drop}
            onValue={setMadeOn}
          />
          <Labelled tight id="batch-operator" label="Operator">
            <Choice
              id="batch-operator"
              className="w-48"
              value={operator}
              onChange={setOperator}
              options={operatorOptions}
              placeholder="Who ran it"
              {...(missingOperator && { "data-why-not": "Pick who ran it" })}
            />
          </Labelled>
        </div>
      </Panel>
      <Panel
        title="Lines"
        description={
          lines.length === 0
            ? "Add a machine's jobs or a job by number."
            : `${filled.length} of ${lines.length} line${lines.length === 1 ? "" : "s"} to book; lines left blank are skipped. Complete ticks itself when you enter a good quantity: untick it for a partial run.`
        }
        action={
          <Button
            data-save=""
            disabled={
              !canBook ||
              busy ||
              filled.length === 0 ||
              filled.length > MAX_BATCH_BOOKINGS ||
              missingOperator ||
              invalid ||
              wrongDay !== null
            }
            onClick={() => void submit()}
          >
            {busy
              ? "Booking…"
              : `Book ${filled.length || ""} line${filled.length === 1 ? "" : "s"}`}
          </Button>
        }
      >
        {wrongDay !== null && (
          <p role="alert" className="text-critical-ink mb-3 text-sm">
            {wrongDay}
          </p>
        )}
        {/* A form of its own, for the question's button to send. */}
        <form className="mb-3 empty:hidden" onSubmit={submits(submit)}>
          {sure.notice}
        </form>
        {(missingOperator || invalid) && (
          <p role="alert" className="text-critical-ink mb-3 text-sm">
            {missingOperator
              ? "Choose the operator for the batch, or on each line."
              : "Good and scrap are whole numbers and hours are numbers, 0 or more: see the boxes marked."}
          </p>
        )}
        {filled.some((l) => l.warning) && (
          <p role="status" className="text-warning-ink mb-3 text-sm">
            Some lines are on a job whose sheet has not been printed, or a step nothing has reached
            yet. They are booked with the rest when you press Book.
          </p>
        )}
        {lines.length > 0 && (
          <Table aria-label="Batch lines" className={condensedTable}>
            <TableHeader>
              <TableRow>
                {HEADINGS.map((h) => (
                  <TableHead key={h} className={cn((h === "Step" || h === "Left") && "text-right")}>
                    {h}
                  </TableHead>
                ))}
                <TableHead>
                  <span className="sr-only">Remove</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            {lines.map((l) => {
              const name = `job ${l.woNo} step ${l.seq}`;
              const good = numberOf(l.good) ?? 0;
              const complete = isComplete(l.complete, good);
              const short = isFilled(l) && !badNumber(l) && complete ? shortOfPlan(l, good) : null;
              const doubt = badNumber(l)
                ? null
                : countDoubt({ ...l, goodQty: good, scrapQty: numberOf(l.scrap) ?? 0 });
              const cell = (field: "good" | "scrap" | "setup" | "run" | "down", what: string) => (
                <TableCell>
                  <Input
                    aria-label={`${what}, ${name}`}
                    className="h-8 w-18 compact:w-14"
                    aria-invalid={
                      isBad(l[field], field === "good" || field === "scrap") || undefined
                    }
                    inputMode="decimal"
                    autoComplete="off"
                    value={l[field]}
                    onChange={(e) => change(l.operationId, { [field]: e.target.value })}
                  />
                </TableCell>
              );
              const warning = { role: "status", className: "text-warning-ink" } as const;
              const messages = [
                l.error && {
                  kind: "error",
                  role: "alert",
                  className: "text-critical-ink",
                  children: l.error,
                },
                l.warning && {
                  ...warning,
                  kind: "warning",
                  "data-testid": "booking-warning",
                  className: "text-warning-ink font-medium",
                  children: bookingWarningText(l.warning),
                },
                short && { ...warning, kind: "short", children: short },
                doubt && {
                  ...warning,
                  kind: "doubt",
                  children: `${doubt} Check it before you book.`,
                },
              ].filter((message) => !!message);
              return (
                // A body a line: what there is to say about it goes on a row of its own under it.
                <tbody key={l.operationId} data-slot="table-body" data-line={l.operationId}>
                  <TableRow className={cn(messages.length > 0 && "border-b-0")}>
                    <TableCell>
                      <JobLink woNo={l.woNo} />
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{l.seq}</TableCell>
                    <TableCell>{l.machineCode}</TableCell>
                    <TableCell>
                      <OneLine className="max-w-28 2xl:max-w-64">{l.item}</OneLine>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{qty(l.remainingQty)}</TableCell>
                    {cell("good", "Good")}
                    <TableCell>
                      <Checkbox
                        aria-label={`Complete, ${name}`}
                        checked={complete}
                        onCheckedChange={(v) => change(l.operationId, { complete: v === true })}
                      />
                    </TableCell>
                    {cell("scrap", "Scrap")}
                    <TableCell>
                      <Choice
                        aria-label={`Operator, ${name}`}
                        className="h-8 w-32 compact:h-6 compact:w-28"
                        value={l.operatorCode || DEFAULT}
                        onChange={(v) =>
                          change(l.operationId, { operatorCode: v === DEFAULT ? "" : v })
                        }
                        options={[[DEFAULT, "Batch's operator"], ...operatorOptions]}
                      />
                    </TableCell>
                    {cell("setup", "Setup hours")}
                    {cell("run", "Run hours")}
                    {cell("down", "Down hours")}
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove ${name}`}
                        onClick={() => {
                          sure.drop();
                          setLines((rows) => rows.filter((r) => r.operationId !== l.operationId));
                        }}
                      >
                        <XIcon />
                      </Button>
                    </TableCell>
                  </TableRow>
                  {messages.length > 0 && (
                    <TableRow>
                      <TableCell colSpan={HEADINGS.length + 1} className="whitespace-normal">
                        <span className="flex flex-wrap gap-x-4 text-xs">
                          {messages.map(({ kind, ...message }) => (
                            <span key={kind} {...message} />
                          ))}
                        </span>
                      </TableCell>
                    </TableRow>
                  )}
                </tbody>
              );
            })}
          </Table>
        )}
      </Panel>
    </Page>
  );
}
