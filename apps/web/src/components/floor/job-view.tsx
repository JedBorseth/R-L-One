import { useAtomValue } from "@effect/atom-react";
import type { FloorJob, FloorLineMachine, JobSheet, JobSheetOperation } from "@rl-one/domain";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import {
  ArrowLeftIcon,
  CheckIcon,
  MapPinIcon,
  Maximize2Icon,
  StickyNoteIcon,
  TruckIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { DocketDrawings } from "@/components/production/docket-drawings";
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
import { FloorJobActions } from "./job-actions";
import { JobFiles } from "./job-files";
import { JobFlags } from "./job-flags";
import { lastKnown } from "./live";
import { minutesText } from "./pace";
import { RequestSheetsButton } from "./request-sheets";
import { bigButton, card, FloorDialog, pressCard } from "./touch";

/**
 * Everything on the job sheet that the machine is set up from, most needed first: how many,
 * the notes, the drawing and its sizes, the board, packing, the route, and what has been
 * booked here. What `floorMachine` already knows shows at once; the rest follows.
 */
export function JobView({
  job,
  today,
  size,
  runningWoNo,
  onBack,
  onShowRunning,
}: {
  readonly job: FloorJob;
  readonly today: string;
  /** Which of the line's machines it runs on, on a line of several (the Jumbo's sizes). */
  readonly size: FloorLineMachine | null;
  /** Another job's timer is running, so this one is only being looked at. */
  readonly runningWoNo: number | null;
  readonly onBack: () => void;
  readonly onShowRunning: () => void;
}) {
  const result = useAtomValue(jobSheetQuery(job.woNo));
  const sheet = lastKnown(result)?.value ?? null;
  const tone = dueTone(job.jobDueOn, job.jobStatus, today);
  const notes = [
    job.specialRequirements,
    job.jobNotes,
    sheet?.sampleNotes ?? "",
    sheet?.orderInstructions ? `Order: ${sheet.orderInstructions}` : "",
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
          <div className="min-w-0 flex-1">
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
            <p className="truncate text-xl font-medium">{job.customerName ?? "Stock job"}</p>
            <p className="text-muted-foreground text-lg">
              <span className="text-foreground font-mono">{job.partNo}</span>
              {job.description && <> · {job.description}</>}
              {sheet?.customerPo && <> · PO {sheet.customerPo}</>}
              {sheet?.customerRef && <> · {sheet.customerRef}</>}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-muted-foreground text-base">Due {formatDate(job.jobDueOn)}</p>
            <p
              className={cn(
                "text-xl font-semibold",
                tone === "critical" && "text-critical-ink",
                tone === "warning" && "text-warning-ink",
              )}
            >
              {formatDue(job.jobDueOn, today)}
            </p>
          </div>
        </div>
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
            <Meter
              value={job.plannedQty > 0 ? job.bookedQty / job.plannedQty : 0}
              tone="success"
              label="Quantity booked"
              className="h-3"
            />
          </div>
        </div>
      </header>

      {/* The CAD comes before everything else the machine is set up from. */}
      {(sheet !== null || AsyncResult.isFailure(result)) && (
        <JobFiles woNo={job.woNo} specNo={sheet?.specNo ?? null} />
      )}

      <RequestSheetsButton job={job} />
      <FloorJobActions woNo={job.woNo} kitJob={job.kitJob} />
      {job.printRef !== "" && <JobInksPanel woNo={job.woNo} status={job.jobStatus} floor />}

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
    </article>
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

/** The drawing and the numbers the machine is set to. Press the drawing to fill the screen. */
function MakeCard({ sheet }: { readonly sheet: JobSheet }) {
  const [enlarged, setEnlarged] = useState(false);
  const style = [sheet.styleNo, sheet.styleDescription].filter(Boolean).join(" ");
  const drawings = <DocketDrawings sheet={sheet} docket={sheet.docketType} />;
  return (
    <Card
      title="What to make"
      aside={[style, sheet.fluteCode && `${sheet.fluteCode} flute`].filter(Boolean).join(" · ")}
    >
      <button
        type="button"
        aria-label="Enlarge the drawing"
        onClick={() => setEnlarged(true)}
        className={cn(
          pressCard,
          "relative block w-full bg-white p-3 pr-18 active:bg-white [&_figcaption]:text-[13px] [&_figure>svg]:max-h-72",
        )}
      >
        {drawings}
        <span className="absolute top-2 right-2 flex size-12 items-center justify-center rounded-xl bg-black/70 text-white">
          <Maximize2Icon className="size-6" />
        </span>
      </button>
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
          <div className="flex min-h-0 items-center justify-center overflow-hidden rounded-xl bg-white p-4 [&>div]:w-full [&_figcaption]:text-lg [&_figure>svg]:max-h-[calc(100dvh-14rem)] portrait:[&>div]:flex-col portrait:[&>div]:items-stretch portrait:[&_figure]:flex-none! portrait:[&_figure>svg]:max-h-[22dvh]">
            {drawings}
          </div>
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
            detail={board.numberUp > 1 ? `${board.numberUp} out of each` : undefined}
          >
            {formatInteger(board.sheetsRequired)}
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

/** Where the job's board stands in the warehouse: pallets kept for it and not issued yet. */
function BoardPallets({ woNo }: { readonly woNo: number }) {
  const pallets = lastKnown(useAtomValue(jobPalletsQuery(woNo)))?.value ?? [];
  return pallets
    .filter((p) => parseBoardPartNo(p.partNo) !== null && p.quantity > 0)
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
          const operator = operators.find((o) => o.code === b.operatorCode);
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
                {operator?.description || b.operatorCode} · {dateTime(b.bookedAt)}
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
