import { useAtomValue } from "@effect/atom-react";
import type { FloorJob, FloorLineMachine, JobSheet, JobSheetOperation } from "@rl-one/domain";
import { itemNumber } from "@rl-one/domain/literals";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  CheckIcon,
  ChevronRightIcon,
  MapPinIcon,
  SkipForwardIcon,
  StickyNoteIcon,
  TruckIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { ItemFlags } from "@/components/item-flags";
import { useBoardStatus } from "@/components/production/board-status";
import { bookedBy } from "@/components/production/booked-by";
import { DocketDrawings } from "@/components/production/docket-drawings";
import { orderNote, restBoardText } from "@/components/production/docket-facts";
import { JobInksPanel } from "@/components/production/job-inks";
import { specFacts } from "@/components/production/spec-facts";
import { dueTone, Meter } from "@/components/production/status";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useAccess } from "@/lib/access";
import { dateTime, formatDate, formatDue, formatInteger } from "@/lib/format";
import { parseBoardPartNo, sizeInches } from "@/lib/units";
import { cn } from "@/lib/utils";
import {
  jobPalletsQuery,
  jobSheetQuery,
  operationBookingsQuery,
  operatorsAtom,
} from "@/rpc/production";
import { shortArrival } from "./arrived";
import { FloorJobActions } from "./job-actions";
import { JobFiles } from "./job-files";
import { JobFlags } from "./job-flags";
import { PrintJobSheetButton, PrintTagButton } from "./job-print";
import { JobFacts } from "./job-queue";
import { lastKnown } from "./live";
import { minutesText } from "./pace";
import { ProblemButton } from "./problem-button";
import { RequestSheetsButton } from "./request-sheets";
import { RunNotes } from "./run-notes";
import { startProblems } from "./start-checks";
import { bigButton, card, FloorDialog, pressCard } from "./touch";
import { ZoomPane } from "./zoom";

/**
 * Everything on the job sheet that the machine is set up from, most needed first (Trello card
 * 102): the job, item, PO, customer and due date; where the job came from and goes next; the
 * CAD; the die and plates and where they are kept; how many; the notes, this item's notes for
 * next time; the drawing and its sizes, the board, packing, the route, and what has been booked
 * here; then the next jobs, so their tooling and board can be got ready. What `floorMachine`
 * already knows shows at once; the rest follows.
 *
 * Buttons for the job go in its toolbar (`JobToolbar`): pass more as `actions`.
 */
export function JobView({
  job,
  today,
  size,
  runningWoNo,
  upNext = [],
  operatorCode = null,
  actions,
  onBack,
  onShowRunning,
  onOpen,
  onSkip,
  onStopped,
  issue,
}: {
  readonly job: FloorJob;
  readonly today: string;
  /** Which of the line's machines it runs on, on a line of several (the Jumbo's sizes). */
  readonly size: FloorLineMachine | null;
  /** Another job's timer is running, so this one is only being looked at. */
  readonly runningWoNo: number | null;
  /** The next jobs on the machine after this one, to get ready. */
  readonly upNext?: ReadonlyArray<FloorJob>;
  /** The operator picked on the tablet, for notes. */
  readonly operatorCode?: string | null;
  /** More buttons for the job's toolbar. */
  readonly actions?: ReactNode;
  readonly onBack: () => void;
  readonly onShowRunning: () => void;
  readonly onOpen?: (job: FloorJob) => void;
  /** Moves the job to the end of today's list; absent when it is not on it. */
  readonly onSkip?: (() => void) | undefined;
  /** A problem was reported with the machine stopped. */
  readonly onStopped?: (() => void) | undefined;
  /** Issue board, which the controls open too. */
  readonly issue: {
    readonly open: boolean;
    readonly onOpenChange: (open: boolean) => void;
    /** The controls are those to start the job, which say why it can't be. */
    readonly startShown: boolean;
  };
}) {
  const result = useAtomValue(jobSheetQuery(job.woNo));
  const sheet = lastKnown(result)?.value ?? null;
  const board = useBoardStatus(job.woNo);
  const canIssue = useAccess().canCall("issueMaterial");
  const tone = dueTone(job.jobDueOn, job.jobStatus, today);
  const came = shortArrival(job, sheet);
  const notes = [
    job.specialRequirements,
    job.jobNotes,
    sheet?.sampleNotes ?? "",
    sheet === null ? "" : orderNote(sheet),
  ]
    .map((note) => note.trim())
    .filter(Boolean);
  return (
    <article aria-label={`Job ${job.woNo}`} className="space-y-4">
      {runningWoNo !== null && (
        <div className="bg-info-soft text-info-ink flex items-center justify-between gap-4 rounded-2xl py-2 pr-2 pl-5 text-lg font-medium">
          <span>
            Looking ahead. Job <span className="font-mono">{runningWoNo}</span> is still on the
            machine.
          </span>
          <Button variant="outline" className={cn(bigButton, "h-14 px-5")} onClick={onShowRunning}>
            Back to it
          </Button>
        </div>
      )}

      <header className={cn(card, "space-y-5 p-5")}>
        <div className="flex items-start gap-4">
          <Button
            variant="outline"
            className="size-16 shrink-0 rounded-xl"
            aria-label="All jobs"
            onClick={onBack}
          >
            <ArrowLeftIcon className="size-7" />
          </Button>
          <div className="min-w-0 flex-1 space-y-1">
            <h2 className="flex flex-wrap items-center gap-x-3 text-3xl font-semibold tracking-[-0.02em]">
              <span>
                Job <span className="font-mono">{job.woNo}</span>
              </span>
              {size && (
                <span className="bg-info-soft text-info-ink rounded-lg px-2.5 py-0.5 text-lg font-medium tracking-normal">
                  On <span className="font-mono">{size.code}</span>
                  {size.description && <> · {size.description}</>}
                </span>
              )}
            </h2>
            {job.description && <p className="text-muted-foreground text-lg">{job.description}</p>}
            <ItemFlags ids={job.flagIds ?? sheet?.flagIds} variant="touch" />
          </div>
        </div>
        {/* Always the same five, in the same place (Trello card 102). */}
        <dl
          aria-label="Job details"
          className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3 xl:grid-cols-5"
        >
          <Detail label="Job">
            <span className="font-mono">{job.woNo}</span>
          </Detail>
          <Detail label="Item">
            <span className="font-mono">
              {sheet?.specNo ? itemNumber(sheet.specNo, sheet.versionNo) : job.partNo}
            </span>
          </Detail>
          <Detail label="Customer PO">
            {sheet ? sheet.customerPo || "—" : <Skeleton className="h-7 w-24" />}
          </Detail>
          <Detail label="Customer" wide>
            {job.customerName ?? "Stock job"}
          </Detail>
          <Detail label="Due">
            <span
              className={cn(
                tone === "critical" && "text-critical-ink",
                tone === "warning" && "text-warning-ink",
              )}
            >
              {formatDate(job.jobDueOn)}
            </span>
            <span className="text-muted-foreground block text-base font-normal">
              {formatDue(job.jobDueOn, today)}
            </span>
          </Detail>
        </dl>
        <JobFlags job={job} today={today} />
        <div className="flex flex-wrap items-end gap-x-6 gap-y-3">
          <p className="leading-none">
            <span className="text-5xl font-semibold tracking-[-0.03em] tabular">
              {formatInteger(job.remainingQty)}
            </span>{" "}
            <span className="text-muted-foreground text-xl">to run</span>
          </p>
          <div className="min-w-56 flex-1 space-y-2">
            <p className="text-lg tabular">
              {formatInteger(job.bookedQty)} of {formatInteger(job.plannedQty)} booked
              {job.scrappedQty > 0 && <> · {formatInteger(job.scrappedQty)} scrap</>}
            </p>
            {came && (
              <p className="text-warning-ink text-lg font-medium tabular">
                Only {formatInteger(came.qty)} came from {came.from}
                {came.left !== came.qty && <>, {formatInteger(came.left)} still to run</>}
              </p>
            )}
            <Meter
              value={job.plannedQty > 0 ? job.bookedQty / job.plannedQty : 0}
              tone="success"
              label="Quantity booked"
              className="h-3"
            />
          </div>
        </div>
      </header>

      <RouteStrip job={job} sheet={sheet} />

      <JobToolbar>
        <PrintJobSheetButton job={job} />
        <PrintTagButton job={job} />
        {onSkip && (
          <Button
            variant="outline"
            className={cn(bigButton, "bg-card h-auto min-h-16 flex-col items-start gap-0 py-2")}
            onClick={onSkip}
          >
            <span className="flex items-center gap-2">
              <SkipForwardIcon />
              Skip for now
            </span>
            <span className="text-muted-foreground text-sm font-normal">
              To the end of today's list
            </span>
          </Button>
        )}
        {actions}
      </JobToolbar>

      {/* The CAD comes before everything else the machine is set up from. */}
      {(sheet !== null || AsyncResult.isFailure(result)) && (
        <JobFiles
          woNo={job.woNo}
          specNo={sheet?.specNo ?? null}
          versionNo={sheet?.versionNo ?? null}
          versionCreatedAt={sheet?.versionCreatedAt ?? null}
          dieToolingId={sheet?.dieToolingId ?? null}
          plateToolingId={sheet?.plateToolingId ?? null}
        />
      )}
      {sheet && <ToolingCard sheet={sheet} />}

      <RequestSheetsButton job={job} />
      <ProblemButton job={job} operatorCode={operatorCode} onStopped={onStopped} />
      <FloorJobActions
        woNo={job.woNo}
        kitJob={job.kitJob}
        issue={{
          ...issue,
          buttonThere:
            issue.startShown &&
            startProblems(job, { board, canBook: true, canIssue }).some((p) => p.issues),
        }}
      />
      {/* Ink only for a job that prints (Trello card 102). */}
      {(job.printRef !== "" || job.colours.length > 0) && (
        <JobInksPanel woNo={job.woNo} status={job.jobStatus} floor />
      )}

      {notes.length > 0 && (
        <section
          aria-label="Notes"
          className="bg-warning-soft text-warning-ink flex gap-4 rounded-2xl p-5 text-xl font-medium"
        >
          <StickyNoteIcon className="mt-0.5 size-7 shrink-0" />
          <div className="space-y-2">
            {notes.map((note) => (
              <p key={note} className="whitespace-pre-wrap">
                {note}
              </p>
            ))}
          </div>
        </section>
      )}

      {(sheet?.specNo ?? job.specNo) && (
        <RunNotes
          specNo={(sheet?.specNo ?? job.specNo)!}
          machineCode={job.machineCode}
          woNo={job.woNo}
          operatorCode={operatorCode}
        />
      )}

      {sheet ? (
        <JobSheetCards job={job} sheet={sheet} />
      ) : AsyncResult.isFailure(result) ? (
        <p className={cn(card, "text-muted-foreground p-5 text-lg")}>
          The drawing, board and route could not be loaded. Use the printed job sheet; they come
          back by themselves when the job is opened again.
        </p>
      ) : (
        <>
          <Skeleton className="h-80 rounded-2xl" />
          <Skeleton className="h-40 rounded-2xl" />
        </>
      )}
      <Booked operationId={job.operationId} />
      {upNext.length > 0 && <UpNext jobs={upNext} onOpen={onOpen} />}
    </article>
  );
}

/**
 * The job's buttons, side by side, wrapping on a narrow screen: print, skip, and whatever else
 * a job needs (pass it to `JobView` as `actions`).
 */
export function JobToolbar({ children }: { readonly children: ReactNode }) {
  return (
    <div
      role="toolbar"
      aria-label="Job"
      className="grid grid-cols-1 gap-3 empty:hidden sm:grid-cols-2 xl:grid-cols-4 [&>*]:w-full"
    >
      {children}
    </div>
  );
}

function Detail({
  label,
  wide = false,
  children,
}: {
  readonly label: string;
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className={cn("min-w-0", wide && "col-span-2 sm:col-span-1")}>
      <dt className="text-muted-foreground text-base">{label}</dt>
      <dd className="text-2xl leading-tight font-semibold wrap-anywhere">{children}</dd>
    </div>
  );
}

/** A step of the route as the strip names it. */
const stepPlace = (op: JobSheetOperation | undefined) =>
  op === undefined
    ? null
    : op.outsideProcess !== null
      ? { code: "Outwork", description: op.outsideProcess }
      : { code: op.machineCode, description: op.machineDescription };

/**
 * Came from > you are here > goes to (Trello card 102), so the operator knows where the job's
 * work is coming from and where to send it. The full route is further down.
 */
function RouteStrip({ job, sheet }: { readonly job: FloorJob; readonly sheet: JobSheet | null }) {
  const ops = sheet?.operations ?? [];
  const at = ops.findIndex((o) => o.seq === job.seq);
  const before = at > 0 ? ops[at - 1] : undefined;
  const after = at >= 0 ? ops[at + 1] : undefined;
  const from =
    sheet === null
      ? job.previousMachineCode && { code: job.previousMachineCode, description: "" }
      : stepPlace(before);
  const next =
    sheet === null
      ? job.nextMachineCode !== undefined
        ? job.nextMachineCode === null
          ? null
          : {
              code: job.nextMachineCode === "outwork" ? "Outwork" : job.nextMachineCode,
              description: "",
            }
        : undefined
      : stepPlace(after);
  return (
    <nav
      aria-label="Where the job goes"
      className={cn(card, "grid grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch gap-2 p-3")}
    >
      <Place
        label="Came from"
        place={from || null}
        // Until the route has loaded only a first step is known to be one.
        empty={sheet === null && job.step?.no !== 1 ? "…" : "First step: the board"}
        detail={
          before
            ? before.completedAt !== null
              ? "Done"
              : `${formatInteger(before.bookedQty)} of ${formatInteger(before.plannedQty)} booked`
            : undefined
        }
      />
      <ArrowRightIcon className="text-muted-foreground size-7 self-center" aria-hidden />
      <Place
        label="You are here"
        place={{ code: job.machineCode, description: "" }}
        here
        detail={`${formatInteger(job.bookedQty)} of ${formatInteger(job.plannedQty)} booked`}
      />
      <ArrowRightIcon className="text-muted-foreground size-7 self-center" aria-hidden />
      <Place
        label="Goes to"
        place={next === undefined ? null : next}
        empty={next === undefined ? "…" : "Last step: book to stock"}
        detail={after?.plannedOn ? `Planned ${formatDate(after.plannedOn)}` : undefined}
      />
    </nav>
  );
}

function Place({
  label,
  place,
  empty = "—",
  detail,
  here = false,
}: {
  readonly label: string;
  readonly place: { readonly code: string; readonly description: string } | null;
  readonly empty?: string;
  readonly detail?: string | undefined;
  readonly here?: boolean;
}) {
  return (
    <div
      data-testid={`route-${label.toLowerCase().replaceAll(" ", "-")}`}
      className={cn("min-w-0 rounded-xl px-3 py-2", here && "bg-primary text-primary-foreground")}
    >
      <p className={cn("text-base", here ? "opacity-85" : "text-muted-foreground")}>{label}</p>
      {place ? (
        <p className="truncate text-2xl font-semibold">
          <span className="font-mono">{place.code}</span>
          {place.description && <span className="text-lg font-medium"> {place.description}</span>}
        </p>
      ) : (
        <p className="truncate text-lg font-medium">{empty}</p>
      )}
      {detail && (
        <p className={cn("truncate text-base", here ? "opacity-85" : "text-muted-foreground")}>
          {detail}
        </p>
      )}
    </div>
  );
}

/** The die and plates the job runs with, and where each is kept (Trello card 102). */
function ToolingCard({ sheet }: { readonly sheet: JobSheet }) {
  const tools = [
    ...(sheet.dieCut && sheet.dieRef
      ? [{ kind: "Die", number: sheet.dieRef, location: sheet.dieLocation }]
      : []),
    ...(sheet.printRef
      ? [{ kind: "Print plate", number: sheet.printRef, location: sheet.plateLocation }]
      : []),
  ];
  if (tools.length === 0) return null;
  return (
    <section aria-label="Die and plates" className={cn(card, "grid gap-4 p-5 sm:grid-cols-2")}>
      {tools.map((t) => (
        <div key={t.kind} className="min-w-0">
          <p className="text-muted-foreground text-base">{t.kind}</p>
          <p className="truncate font-mono text-3xl font-semibold">{t.number}</p>
          <p
            className={cn(
              "mt-1 flex items-center gap-2 text-xl font-medium",
              t.location === null && "text-warning-ink",
            )}
          >
            <MapPinIcon className="size-6 shrink-0" />
            {t.location ?? "Where it is kept is not recorded: ask the office"}
          </p>
        </div>
      ))}
    </section>
  );
}

/** The next jobs on the machine, so their die, plates and board can be got ready. */
function UpNext({
  jobs,
  onOpen,
}: {
  readonly jobs: ReadonlyArray<FloorJob>;
  readonly onOpen: ((job: FloorJob) => void) | undefined;
}) {
  return (
    <section aria-label="Up next" className={cn(card, "space-y-2 p-5")}>
      <h3 className="text-xl font-semibold">Up next: get them ready</h3>
      <ol className="space-y-2">
        {jobs.map((j) => (
          <li key={j.operationId}>
            <button
              type="button"
              disabled={onOpen === undefined}
              onClick={() => onOpen?.(j)}
              className={cn(pressCard, "bg-muted/40 flex w-full items-center gap-3 p-3")}
            >
              <span className="min-w-0 flex-1 space-y-0.5">
                <span className="flex flex-wrap items-center gap-x-3">
                  <span className="font-mono text-xl font-semibold">{j.woNo}</span>
                  <span className="truncate text-lg font-medium">
                    {j.customerName ?? "Stock job"}
                  </span>
                  <ItemFlags ids={j.flagIds} />
                </span>
                <JobFacts job={j} />
              </span>
              <ChevronRightIcon className="text-muted-foreground size-6 shrink-0" />
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function JobSheetCards({ job, sheet }: { readonly job: FloorJob; readonly sheet: JobSheet }) {
  return (
    <>
      <MakeCard sheet={sheet} />
      <div className="grid gap-4 sm:grid-cols-2">
        <BoardCard sheet={sheet} />
        <PackingCard sheet={sheet} />
      </div>
      <RouteCard operations={sheet.operations} here={job.seq} waitsFor={job.step?.waitsFor?.no} />
    </>
  );
}

function Card({
  title,
  aside,
  children,
}: {
  readonly title: string;
  readonly aside?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section aria-label={title} className={cn(card, "p-5")}>
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h3 className="text-xl font-semibold">{title}</h3>
        {aside && <span className="text-muted-foreground text-base">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

function Fact({
  label,
  detail,
  children,
}: {
  readonly label: string;
  readonly detail?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-base">{label}</dt>
      <dd className="text-xl font-semibold tabular">
        {children}
        {detail && (
          <span className="text-muted-foreground block text-base font-normal">{detail}</span>
        )}
      </dd>
    </div>
  );
}

/**
 * The drawings' sizes on the tablet: bigger, to read at arm's length, and in inches only (the
 * millimetres are in the numbers under the drawing).
 */
const floorDrawing =
  "[&_[data-mm]]:hidden [&_[data-dim=size]]:text-[20px] [&_[data-dim=small]]:text-[17px]";

/**
 * The drawing and the numbers the machine is set to. The drawing zooms where it is and over
 * the whole screen (Trello card 102).
 */
function MakeCard({ sheet }: { readonly sheet: JobSheet }) {
  const [enlarged, setEnlarged] = useState(false);
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const drawings = <DocketDrawings sheet={sheet} docket={sheet.docketType} />;
  return (
    <Card
      title="What to make"
      aside={[style, sheet.fluteCode && `${sheet.fluteCode} flute`].filter(Boolean).join(" · ")}
    >
      <ZoomPane
        label="drawing"
        onFullScreen={() => setEnlarged(true)}
        className={cn(
          "shadow-card max-h-[28rem] overflow-hidden rounded-xl [&_figcaption]:text-base [&_figure>svg]:max-h-72!",
          floorDrawing,
        )}
      >
        <div className="p-3 pr-18">{drawings}</div>
      </ZoomPane>
      <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 xl:grid-cols-3">
        {specFacts(sheet).map((fact) => (
          <Fact key={fact.key} label={fact.label} detail={fact.detail}>
            {fact.value || "—"}
          </Fact>
        ))}
      </dl>
      {enlarged && (
        <FloorDialog
          title={`Job ${sheet.woNo}`}
          description={sheet.description}
          onClose={() => setEnlarged(false)}
          className="h-[calc(100dvh-2rem)] grid-rows-[auto_1fr] sm:max-w-[calc(100%-2rem)]"
        >
          {/* Upright, the drawings stand one above the other so each gets the full width. */}
          <ZoomPane label="drawing" className="h-full min-h-0">
            <div
              className={cn(
                "flex min-h-full items-center justify-center p-4 pr-18 [&>div]:w-full [&_figcaption]:text-lg [&_figure>svg]:max-h-[calc(100dvh-14rem)]! portrait:[&>div]:flex-col portrait:[&>div]:items-stretch portrait:[&_figure]:flex-none! portrait:[&_figure>svg]:max-h-[22dvh]!",
                floorDrawing,
              )}
            >
              {drawings}
            </div>
          </ZoomPane>
        </FloorDialog>
      )}
    </Card>
  );
}

/** What board the job runs on, how many sheets, and where it is. */
function BoardCard({ sheet }: { readonly sheet: JobSheet }) {
  const { board } = sheet;
  const { canCall } = useAccess();
  if (!board) {
    return (
      <Card title="Board">
        <p className="text-muted-foreground text-lg">No board on the item.</p>
      </Card>
    );
  }
  const size = [board.sheetDeckle16ths, board.sheetChop16ths];
  const waiting = sheet.boardOrders.filter((o) => o.receivedQty < o.quantity);
  return (
    <Card title="Board" aside={board.fluteCode && `${board.fluteCode} flute`}>
      <dl className="space-y-4">
        <Fact label="Sheet (W × L)">{board.sheetDeckle16ths > 0 ? sizeInches(size) : "—"}</Fact>
        <div className="grid grid-cols-2 gap-4">
          <Fact label="Grade">{board.grade}</Fact>
          <Fact
            label="Sheets needed"
            detail={
              [
                board.numberUp > 1 ? `${board.numberUp} out of each` : "",
                board.rest ? `and ${restBoardText(board.rest)}` : "",
              ]
                .filter((text) => text !== "")
                .join(", ") || undefined
            }
          >
            {sheet.gaps.includes("pieces") && board.sheetsRequired === 0
              ? "Not known: ask the office"
              : formatInteger(board.sheetsRequired)}
          </Fact>
        </div>
      </dl>
      <ul className="mt-4 space-y-2 text-lg empty:hidden">
        {sheet.issuedQty > 0 && (
          <li className="text-success-ink flex items-center gap-3 font-medium">
            <CheckIcon className="size-6 shrink-0" />
            {formatInteger(sheet.issuedQty)} issued to the job
          </li>
        )}
        {canCall("listPallets") && <BoardPallets woNo={sheet.woNo} />}
        {waiting.map((o) => (
          <li key={`${o.poNo}-${o.lineNo}`} className="text-warning-ink flex gap-3 font-medium">
            <TruckIcon className="mt-0.5 size-6 shrink-0" />
            <span>
              {formatInteger(o.quantity - o.receivedQty)} still to come
              {o.dueOn && <>, due {formatDate(o.dueOn)}</>} (PO {o.poNo})
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Where the job's board stands: pallets kept for it, not issued yet and not set aside. */
function BoardPallets({ woNo }: { readonly woNo: number }) {
  const pallets = lastKnown(useAtomValue(jobPalletsQuery(woNo)))?.value ?? [];
  return pallets
    .filter((p) => parseBoardPartNo(p.partNo) !== null && p.quantity > 0 && p.notAsOrdered === null)
    .map((p) => (
      <li key={p.id} className="flex items-center gap-3 font-medium">
        <MapPinIcon className="size-6 shrink-0" />
        {formatInteger(p.quantity)} at {p.locationCode}
      </li>
    ));
}

function PackingCard({ sheet }: { readonly sheet: JobSheet }) {
  const pallets = sheet.palletQty > 0 ? Math.ceil(sheet.quantity / sheet.palletQty) : null;
  return (
    <Card title="Packing">
      <dl className="space-y-4">
        <Fact
          label="On a pallet"
          detail={
            pallets === null ? undefined : `${pallets} ${pallets === 1 ? "pallet" : "pallets"}`
          }
        >
          {sheet.palletQty > 0 ? formatInteger(sheet.palletQty) : "—"}
        </Fact>
        <Fact label="Pallet">{sheet.palletTypeDescription || sheet.palletTypeCode || "—"}</Fact>
        {sheet.bundled && (
          <Fact label="Bundles">
            {sheet.bundleQty > 0 ? `${formatInteger(sheet.bundleQty)} each` : "Bundled"}
          </Fact>
        )}
      </dl>
    </Card>
  );
}

/** Where the job has been and where it goes next, with this machine's step marked. */
function RouteCard({
  operations,
  here,
  waitsFor,
}: {
  readonly operations: ReadonlyArray<JobSheetOperation>;
  readonly here: number;
  /** The step, counted from 1, that has to run before this machine's. */
  readonly waitsFor: number | undefined;
}) {
  const done = operations.filter((o) => o.completedAt !== null).length;
  return (
    <Card title="Route" aside={`${done} of ${operations.length} done`}>
      <ol className="space-y-1">
        {operations.map((op, i) => {
          const current = op.seq === here;
          const complete = op.completedAt !== null;
          return (
            <li
              key={op.seq}
              aria-current={current ? "step" : undefined}
              className={cn(
                "flex min-h-16 items-center gap-4 rounded-xl px-3 py-2",
                current && "bg-muted",
              )}
            >
              <span
                className={cn(
                  "flex size-9 shrink-0 items-center justify-center rounded-full border-2",
                  complete
                    ? "border-success-ink bg-success-ink text-background"
                    : current
                      ? "border-foreground"
                      : "border-border",
                )}
              >
                {complete ? (
                  <CheckIcon className="size-5 stroke-3" aria-label="Done" />
                ) : (
                  current && <span className="bg-foreground size-3.5 rounded-full" />
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-lg font-semibold">
                  {op.outsideProcess !== null ? (
                    <>Outwork: {op.outsideProcess}</>
                  ) : (
                    <>
                      <span className="font-mono">{op.machineCode}</span>{" "}
                      <span className="font-medium">{op.machineDescription}</span>
                      {/* Two steps on one machine: only what each does tells them apart. */}
                      {op.operationDescription &&
                        operations.some((o) => o !== op && o.machineCode === op.machineCode) && (
                          <span className="font-medium"> · {op.operationDescription}</span>
                        )}
                    </>
                  )}
                </span>
                <span className="text-muted-foreground block text-base">
                  {current
                    ? "This machine"
                    : op.completedAt !== null
                      ? `Done ${dateTime(op.completedAt)}`
                      : op.plannedOn
                        ? formatDate(op.plannedOn)
                        : "Not planned"}
                  {waitsFor === i + 1 && " · runs before this machine"}
                </span>
              </span>
              <span className="shrink-0 text-lg tabular">
                <span className="font-semibold">{formatInteger(op.bookedQty)}</span>
                <span className="text-muted-foreground"> / {formatInteger(op.plannedQty)}</span>
              </span>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/** What has been booked on this step, so a count is not entered twice. */
function Booked({ operationId }: { readonly operationId: number }) {
  const bookings = lastKnown(useAtomValue(operationBookingsQuery(operationId)))?.value ?? [];
  const operators = lastKnown(useAtomValue(operatorsAtom))?.value ?? [];
  if (bookings.length === 0) return null;
  const latest = [...bookings].sort((a, b) => b.bookedAt.getTime() - a.bookedAt.getTime());
  return (
    <Card title="Booked here" aside="Ask the office to correct a mistake">
      <ul className="divide-border divide-y">
        {latest.map((b) => {
          const hours = [
            b.setupHours > 0 && `${minutesText(b.setupHours * 60)} setup`,
            b.runHours > 0 && `${minutesText(b.runHours * 60)} run`,
            b.downHours > 0 && `${minutesText(b.downHours * 60)} down`,
          ].filter(Boolean);
          const by = bookedBy(
            b,
            (code) => operators.find((o) => o.code === code)?.description || code,
          );
          return (
            <li key={b.id} className="flex items-baseline justify-between gap-4 py-3 text-lg">
              <span>
                <span className="font-semibold tabular">
                  {b.goodQty !== 0 || b.scrapQty !== 0
                    ? `${formatInteger(b.goodQty)} good${
                        b.scrapQty !== 0 ? `, ${formatInteger(b.scrapQty)} scrap` : ""
                      }`
                    : hours.join(", ") || "Finished"}
                </span>
                {(b.goodQty !== 0 || b.scrapQty !== 0) && hours.length > 0 && (
                  <span className="text-muted-foreground"> in {hours.join(", ")}</span>
                )}
              </span>
              <span className="text-muted-foreground shrink-0 text-base">
                {by && `${by} · `}
                {dateTime(b.bookedAt)}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
