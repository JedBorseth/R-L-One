import { Link } from "@tanstack/react-router";
import { BanIcon, CalendarIcon, CheckIcon, LockIcon, PackageIcon } from "lucide-react";
import { Code } from "@/components/app/page";
import { ItemFlags } from "@/components/item-flags";
import {
  BoardStatusLine,
  boardPlanText,
  boardShortText,
  inkStatusText,
  toolingStatusText,
  useBoardStatus,
} from "@/components/production/board-status";
import { CadReadyLine, cadReadyBy } from "@/components/production/cad-ready";
import {
  BoardStockFlag,
  boardGradeText,
  boardSummaryText,
} from "@/components/production/job-board";
import { HoldLine } from "@/components/production/job-hold";
import { holdText } from "@/components/production/job-hold-text";
import { sampleText } from "@/components/production/job-sample";
import { StepLine } from "@/components/production/job-step";
import { shownStep, stepSentence } from "@/components/production/job-step-text";
import { RedoTag } from "@/components/production/redo";
import { OrderShippedTag } from "@/components/production/status";
import { RushTag } from "@/components/rush";
import { formatCompact, formatDate, formatInteger, weekAhead } from "@/lib/format";
import { given } from "@/lib/given";
import { orderText } from "@/lib/order-ref";
import { cn } from "@/lib/utils";
import { hours, useBoard } from "./board-context";
import {
  dueIn,
  type Flag,
  fitWarning,
  flagLabel,
  flagsOf,
  hasNoSpeed,
  type PlanItem,
  sheetText,
} from "./model";

interface CardProps {
  readonly item: PlanItem;
  /** Adds the machine's code: a line can carry more than one. */
  readonly showMachine: boolean;
  readonly className?: string;
}

/** The customer's PO and the part, as much of them as the card shows. */
const cardPart = (item: PlanItem) =>
  [item.customerPo && `PO ${item.customerPo}`, item.partNo].filter(Boolean).join(" · ");

const toMake = (item: PlanItem) => (item.remainingQty > 0 ? item.remainingQty : item.plannedQty);

/** The edge's colour: red when something is wrong, blue once started, amber when planned. */
const edge = (item: PlanItem, flags: ReadonlyArray<Flag>) =>
  flags.length > 0 ? "bg-critical" : item.bookedQty > 0 ? "bg-info" : "bg-brand/70";

/** A card whose job has an earlier step to run first is drawn back: the current ones stand out. */
const laterCard = (item: PlanItem) =>
  shownStep(item.step)?.state === "later" && "bg-muted/50 border-dashed shadow-none";

function JobTags({ item }: { readonly item: PlanItem }) {
  return (
    <>
      <RushTag rush={item.rush} />
      <RedoTag redo={item.redo} />
      <OrderShippedTag shipped={item.orderShipped} />
    </>
  );
}

/** What stands beside the job's number on a planned card. */
function PlannedTags({ item, showMachine }: Omit<CardProps, "className">) {
  return (
    <>
      <JobTags item={item} />
      {showMachine && (
        <span className="bg-muted text-muted-foreground rounded px-1 font-mono text-[10px] font-medium">
          {item.machineCode}
        </span>
      )}
      {item.dateLocked && (
        <LockIcon className="text-muted-foreground size-3 shrink-0" aria-label="Date locked" />
      )}
      {item.board && item.board.state !== "not_needed" && (
        <BoardStockFlag board={item.board} className="size-3.5" />
      )}
    </>
  );
}

/** What holds the step back, or what it is ready for, a line each. */
function StateLines({
  item,
  late,
  className,
  boardClass,
}: {
  readonly item: PlanItem;
  /** Its board comes after the day it runs; undefined when it has no day. */
  readonly late?: boolean;
  readonly className: string;
  readonly boardClass?: string;
}) {
  const status = useBoardStatus(item.woNo);
  return (
    <>
      <HoldLine hold={item.hold} className={className} />
      {item.customerOnStop && (
        <span
          className={cn("text-critical-ink block truncate font-semibold", className)}
          title="The customer is on stop, so nothing ships to them: ask accounts before making it"
        >
          <BanIcon className="mr-1 inline size-3 align-[-2px]" aria-hidden />
          Customer on stop
        </span>
      )}
      <CadReadyLine cad={item.cadReady} className={className} />
      {hasNoSpeed(item) && (
        <span
          className={cn("text-warning-ink block truncate font-medium", className)}
          title="The step has no run speed, so its hours are setup only"
        >
          No speed set
        </span>
      )}
      {status && (
        <BoardStatusLine
          status={status}
          board={item.board}
          {...given({ late })}
          className={cn(className, boardClass)}
        />
      )}
    </>
  );
}

/** How much is booked, along the card's foot. */
function Progress({ item, className }: { readonly item: PlanItem; readonly className: string }) {
  if (item.plannedQty <= 0 || item.bookedQty <= 0) return null;
  return (
    <span aria-hidden className={cn("bg-muted absolute inset-x-0 bottom-0", className)}>
      <span
        className="bg-info block h-full"
        style={{ width: `${Math.min(1, item.bookedQty / item.plannedQty) * 100}%` }}
      />
    </span>
  );
}

/** A finished step on the day it was planned: for the record, so it opens its job and stays put. */
export function DoneCard({ item }: { readonly item: PlanItem }) {
  return (
    <Link
      to="/production/$woNo"
      params={{ woNo: String(item.woNo) }}
      data-done-operation={item.operationId}
      aria-label={`Job ${item.woNo} on ${item.machineCode}, done`}
      title={`${item.customerName ?? "Stock"} · ${item.partNo} · ${formatInteger(item.bookedQty)} of ${formatInteger(item.plannedQty)} booked`}
      className="bg-muted/40 text-muted-foreground hover:text-foreground focus-visible:ring-ring/50 flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] outline-none focus-visible:ring-[3px]"
    >
      <CheckIcon className="text-success-ink size-3 shrink-0" aria-hidden />
      <span className="font-mono font-semibold">{item.woNo}</span>
      <span className="min-w-0 truncate">{item.customerName ?? "Stock"}</span>
      <span className="ml-auto shrink-0 font-medium">Done</span>
    </Link>
  );
}

/**
 * An operation as a card on the board: job, quantity left, customer, which of the job's steps
 * it is, and what is wrong with where it sits.
 */
export function BoardCard({ item, showMachine, className }: CardProps) {
  const { today } = useBoard();
  const flags = flagsOf(item, today);
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-md border py-1 pr-1.5 pl-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.02)]",
        item.jobStatus === "in_progress" && "border-info/40",
        laterCard(item),
        className,
      )}
    >
      <span aria-hidden className={cn("absolute inset-y-0 left-0 w-[3px]", edge(item, flags))} />
      <span className="flex flex-wrap items-center justify-between gap-x-1.5">
        <span className="flex min-w-0 items-center gap-1">
          <span className="font-mono text-[11.5px] font-semibold">{item.woNo}</span>
          <PlannedTags item={item} showMachine={showMachine} />
        </span>
        <span className="text-muted-foreground shrink-0 text-[11px] tabular">
          {formatCompact(toMake(item))} · {hours(item.estimatedHours)}h
        </span>
      </span>
      <span className="text-muted-foreground block truncate text-[11px] leading-tight">
        {item.customerName ?? "Stock"}
      </span>
      <span
        className="text-muted-foreground block truncate text-[10.5px] leading-tight"
        title={cardPart(item)}
      >
        {cardPart(item)}
      </span>
      <span
        className={cn(
          "block text-[10.5px] leading-tight tabular",
          item.jobDueOn < today ? "text-critical-ink font-medium" : "text-muted-foreground",
        )}
      >
        Due {formatDate(item.jobDueOn)}
      </span>
      <StepLine step={item.step} className="mt-0.5" />
      <StateLines
        item={item}
        late={flags.includes("board-late")}
        className="text-[10px] leading-tight"
      />
      {flags[0] && (
        <span className="text-critical-ink mt-0.5 block text-[10px] font-semibold tracking-wide uppercase">
          {flagLabel[flags[0]]}
        </span>
      )}
      <Progress item={item} className="h-[2px]" />
    </span>
  );
}

/**
 * What a lane card shows: customer and PO, the job and part, its day and due date, quantity
 * and hours, board grade and sheet size, its step, and what is wrong with where it sits.
 */
export function LaneCard({ item, showMachine, className }: CardProps) {
  const { today } = useBoard();
  const flags = flagsOf(item, today);
  const lateDay = flags.includes("behind") || flags.includes("after-due");
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-lg border px-2.5 pt-2 pb-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.04)]",
        item.jobStatus === "in_progress" && "border-info/40",
        laterCard(item),
        className,
      )}
    >
      {/* Labels along the top, as on a Trello card. */}
      <span className="mb-1.5 flex flex-wrap gap-1" aria-hidden>
        <span className={cn("h-1.5 w-8 rounded-full", edge(item, flags))} />
        {item.sample && <span className="bg-info/60 h-1.5 w-6 rounded-full" />}
        {item.dateLocked && <span className="bg-foreground/40 h-1.5 w-6 rounded-full" />}
      </span>
      <span className="block text-[13px] leading-snug font-semibold">
        {item.sample && <span className="text-info-ink">{sampleText(item.sample)} · </span>}
        {item.customerName ?? "Stock job"}
      </span>
      {item.customerPo && (
        <span className="text-muted-foreground block truncate text-[12px] leading-snug">
          PO: {item.customerPo}
        </span>
      )}
      <span className="mt-1 flex items-center gap-1.5">
        <span className="font-mono text-[11.5px] font-semibold">Job {item.woNo}</span>
        <PlannedTags item={item} showMachine={showMachine} />
      </span>
      {(item.partNo || item.description) && (
        <span className="text-muted-foreground block truncate text-[11.5px]">
          {item.partNo}
          {item.description ? ` · ${item.description}` : ""}
        </span>
      )}
      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular">
        {item.plannedOn && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium",
              lateDay ? "bg-critical-soft text-critical-ink" : "bg-muted text-foreground/80",
            )}
          >
            <CalendarIcon className="size-3" />
            Runs {formatDate(item.plannedOn)}, due {formatDate(item.jobDueOn)}
          </span>
        )}
        <span
          className={
            item.jobDueOn < today ? "text-critical-ink font-medium" : "text-muted-foreground"
          }
        >
          {dueIn(item.jobDueOn, today)}
        </span>
      </span>
      <span className="text-muted-foreground mt-1 block text-[11px] leading-relaxed tabular">
        Qty {formatInteger(toMake(item))} · {hours(item.estimatedHours)}h
        {item.board && (
          <>
            {" · "}
            <PackageIcon className="inline size-3 align-[-2px]" /> {boardGradeText(item.board)}
          </>
        )}
        {item.sheet && <span className="block">Sheet {sheetText(item.sheet)}</span>}
      </span>
      <StepLine step={item.step} className="mt-1 text-[11px]" />
      <StateLines item={item} late={flags.includes("board-late")} className="mt-0.5 text-[11px]" />
      {flags[0] && (
        <span className="text-critical-ink mt-1 block text-[10px] font-semibold tracking-wide uppercase">
          {flags.map((f) => flagLabel[f]).join(" · ")}
        </span>
      )}
      <Progress item={item} className="h-[3px]" />
    </span>
  );
}

/** An operation in the drawer: what it is, when it is due and what has to run first. */
export function DrawerCard({ item, className }: Omit<CardProps, "showMachine">) {
  const { today } = useBoard();
  const late = item.jobDueOn < today;
  const soon = !late && item.jobDueOn <= weekAhead(today);
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-lg border py-2 pr-2.5 pl-3 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.03)]",
        laterCard(item),
        className,
      )}
    >
      <span
        aria-hidden
        className={cn(
          "absolute inset-y-0 left-0 w-[3px]",
          late ? "bg-critical" : soon ? "bg-warning" : "bg-brand/70",
        )}
      />
      <span className="block flex items-center justify-between gap-2">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="font-mono text-xs font-semibold">{item.woNo}</span>
          <JobTags item={item} />
          <span className="bg-foreground text-background rounded px-1 font-mono text-[10px] font-semibold">
            {item.machineCode}
          </span>
          {item.operationCode && (
            <span className="text-muted-foreground font-mono text-[10px]">
              {item.operationCode}
            </span>
          )}
        </span>
        <span
          className={cn(
            "shrink-0 text-[11px] font-medium tabular",
            late ? "text-critical-ink" : soon ? "text-warning-ink" : "text-muted-foreground",
          )}
        >
          {dueIn(item.jobDueOn, today)}
        </span>
      </span>
      <span className="block mt-0.5 truncate text-[13px] font-medium">
        {item.sample && <span className="text-info-ink">{sampleText(item.sample)} · </span>}
        {item.customerName ?? "Stock job"}
      </span>
      <span className="block text-muted-foreground truncate text-xs">
        <ItemFlags ids={item.flagIds} className="mr-1" />
        {item.partNo}
        {item.description ? ` · ${item.description}` : ""}
      </span>
      <span className="block text-muted-foreground mt-1 flex items-center justify-between gap-2 text-[11px] tabular">
        <span>
          {formatInteger(toMake(item))} · {hours(item.estimatedHours)}h · due{" "}
          {formatDate(item.jobDueOn)}
        </span>
      </span>
      <StepLine
        step={item.step}
        detail={
          item.previousPlannedOn ? ` · ${formatDate(item.previousPlannedOn)}` : " (unplanned)"
        }
        title={stepSentence(item.step)}
        className="mt-1 text-[11px]"
      />
      <StateLines item={item} className="mt-1 text-[11px]" boardClass="font-medium" />
      {item.misfits.length > 0 && (
        <span
          className="text-critical-ink mt-1 block text-[11px] font-medium"
          title={fitWarning(item) ?? undefined}
        >
          Sheet doesn't fit {item.machineCode}
          {item.fitsOn.length > 0 ? ` · fits ${item.fitsOn.join(", ")}` : ""}
        </span>
      )}
    </span>
  );
}

/** The hover card on the board: everything about the operation in a few lines. */
export function CardDetails({ item }: { readonly item: PlanItem }) {
  const { today } = useBoard();
  const flags = flagsOf(item, today);
  const status = useBoardStatus(item.woNo);
  const step = stepSentence(item.step);
  const fit = fitWarning(item);
  return (
    <div className="space-y-1 py-0.5">
      <div className="flex items-center gap-2">
        <Code className="text-background text-xs">Job {item.woNo}</Code>
        <span className="opacity-70">
          op {item.seq} · {item.machineCode}
          {item.operationCode ? ` ${item.operationCode}` : ""}
        </span>
      </div>
      <div className="font-medium">
        {item.sample && `${sampleText(item.sample)} · `}
        {item.customerName ?? "Stock job"}
        {item.orderNo !== null && ` · ${orderText({ ...item, orderNo: item.orderNo })}`}
      </div>
      <div className="opacity-80">
        <ItemFlags ids={item.flagIds} className="mr-1.5" />
        {item.partNo}
        {item.description ? ` — ${item.description}` : ""}
        {item.customerRef ? ` · ref ${item.customerRef}` : ""}
      </div>
      <div className="tabular opacity-80">
        {formatInteger(item.bookedQty)} / {formatInteger(item.plannedQty)} booked ·{" "}
        {hours(item.estimatedHours)}h left
      </div>
      <div className="opacity-80">
        {item.plannedOn ? `Planned ${formatDate(item.plannedOn)} · ` : ""}due{" "}
        {formatDate(item.jobDueOn)}
        {item.dateLocked ? " · locked" : ""}
      </div>
      {item.hold && <div className="font-semibold">{holdText(item.hold)}</div>}
      {item.customerOnStop && (
        <div className="font-semibold">Customer on stop: nothing ships to them</div>
      )}
      <div className="opacity-90">
        {item.cadReady ? `CAD ready: ${cadReadyBy(item.cadReady)}` : "CAD not marked ready"}
      </div>
      {hasNoSpeed(item) && (
        <div className="opacity-90">
          No run speed set for this step, so its hours are setup only
        </div>
      )}
      {step && (
        <div className="font-medium">
          {step}
          {item.step?.waitsFor &&
            (item.previousPlannedOn
              ? ` (planned ${formatDate(item.previousPlannedOn)})`
              : " (not planned)")}
        </div>
      )}
      {status && status.state !== "not_needed" && (
        <div className="opacity-90">{boardShortText(item.board) ?? boardPlanText(status)}</div>
      )}
      {[
        ...(status?.tooling ?? []).map(toolingStatusText),
        ...(status?.ink ?? []).map(inkStatusText),
      ].map((text, i) => (
        <div key={`${i}-${text}`} className="opacity-90">
          {text}
        </div>
      ))}
      {item.board && (
        <div className="opacity-90">
          {item.board.inStock ? "Board in stock" : "Board short"}: {boardSummaryText(item.board)}
        </div>
      )}
      {item.route && <div className="opacity-80">Route {item.route}</div>}
      {fit && <div className="opacity-90">{fit}</div>}
      {flags.length > 0 && (
        <div className="font-semibold">{flags.map((f) => flagLabel[f]).join(" · ")}</div>
      )}
    </div>
  );
}
