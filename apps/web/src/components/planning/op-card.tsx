import { Link } from "@tanstack/react-router";
import { BanIcon, CheckIcon, LockIcon } from "lucide-react";
import type { ReactNode } from "react";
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
import { BoardStockFlag, boardSummaryText } from "@/components/production/job-board";
import { HoldLine } from "@/components/production/job-hold";
import { holdText } from "@/components/production/job-hold-text";
import { sampleText } from "@/components/production/job-sample";
import { StepLine } from "@/components/production/job-step";
import { shownStep, stepSentence } from "@/components/production/job-step-text";
import { RedoTag } from "@/components/production/redo";
import { OrderShippedTag } from "@/components/production/status";
import { RushTag } from "@/components/rush";
import { formatCompact, formatDate, formatInteger, formatNumber } from "@/lib/format";
import { orderText } from "@/lib/order-ref";
import { cn } from "@/lib/utils";
import {
  dueIn,
  type Flag,
  fitWarning,
  flagLabel,
  flagsOf,
  hasNoSpeed,
  type PlanItem,
} from "./model";

/** The customer's PO and the part, as much of them as the card shows. */
const cardPart = (item: PlanItem) =>
  [item.customerPo && `PO ${item.customerPo}`, item.partNo].filter(Boolean).join(" · ");

const hours = (value: number) => `${formatNumber(Math.round(value * 10) / 10)}h`;

/** On a card whose run counts no hours, for its machine or step has no speed. */
export function NoSpeedLine({
  item,
  className,
}: {
  readonly item: PlanItem;
  readonly className?: string;
}) {
  if (!hasNoSpeed(item)) return null;
  return (
    <span
      className={cn("text-warning-ink block truncate font-medium", className)}
      title="The step has no run speed, so its hours are setup only"
    >
      No speed set
    </span>
  );
}

/** On a card whose customer is on stop: what is made for them can't ship. */
export function OnStopLine({
  item,
  className,
}: {
  readonly item: PlanItem;
  readonly className?: string;
}) {
  if (!item.customerOnStop) return null;
  return (
    <span
      className={cn("text-critical-ink block truncate font-semibold", className)}
      title="The customer is on stop, so nothing ships to them: ask accounts before making it"
    >
      <BanIcon className="mr-1 inline size-3 align-[-2px]" aria-hidden />
      Customer on stop
    </span>
  );
}

/** The coloured edge: red when something is wrong, blue once started, amber when planned. */
function Edge({ item, flags }: { readonly item: PlanItem; readonly flags: ReadonlyArray<Flag> }) {
  return (
    <span
      aria-hidden
      className={cn(
        "absolute inset-y-0 left-0 w-[3px]",
        flags.length > 0 ? "bg-critical" : item.bookedQty > 0 ? "bg-info" : "bg-brand/70",
      )}
    />
  );
}

/** A card whose job has an earlier step to run first: drawn back, so the current ones stand out. */
const waitsItsTurn = (item: PlanItem) => shownStep(item.step)?.state === "later";
const laterCard = "bg-muted/50 border-dashed shadow-none";

/** When the step before it is planned, said after its machine on a card that waits for it. */
const previousDay = (item: PlanItem) =>
  item.previousPlannedOn ? ` · ${formatDate(item.previousPlannedOn)}` : " (unplanned)";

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
 * it is, and what is wrong with where it sits. `showMachine` adds the machine code (rows carry more than one machine).
 */
export function BoardCard({
  item,
  today,
  showMachine,
  className,
}: {
  readonly item: PlanItem;
  readonly today: string;
  readonly showMachine: boolean;
  readonly className?: string;
}) {
  const flags = flagsOf(item, today);
  const board = useBoardStatus(item.woNo);
  const progress = item.plannedQty > 0 ? item.bookedQty / item.plannedQty : 0;
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-md border py-1 pr-1.5 pl-2 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.02)]",
        item.jobStatus === "in_progress" && "border-info/40",
        waitsItsTurn(item) && laterCard,
        className,
      )}
    >
      <Edge item={item} flags={flags} />
      <span className="flex flex-wrap items-center justify-between gap-x-1.5">
        <span className="flex min-w-0 items-center gap-1">
          <span className="font-mono text-[11.5px] font-semibold">{item.woNo}</span>
          <RushTag rush={item.rush} />
          <RedoTag redo={item.redo} />
          <OrderShippedTag shipped={item.orderShipped} />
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
        </span>
        <span className="text-muted-foreground shrink-0 text-[11px] tabular">
          {formatCompact(item.remainingQty > 0 ? item.remainingQty : item.plannedQty)} ·{" "}
          {hours(item.estimatedHours)}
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
      <HoldLine hold={item.hold} className="text-[10px] leading-tight" />
      <OnStopLine item={item} className="text-[10px] leading-tight" />
      <CadReadyLine cad={item.cadReady} className="text-[10px] leading-tight" />
      <NoSpeedLine item={item} className="text-[10px] leading-tight" />
      {board && (
        <BoardStatusLine
          status={board}
          board={item.board}
          late={flags.includes("board-late")}
          className="text-[10px] leading-tight"
        />
      )}
      {flags[0] && (
        <span className="text-critical-ink mt-0.5 block text-[10px] font-semibold tracking-wide uppercase">
          {flagLabel[flags[0]]}
        </span>
      )}
      {progress > 0 && (
        <span aria-hidden className="bg-muted absolute inset-x-0 bottom-0 h-[2px]">
          <span
            className="bg-info block h-full"
            style={{ width: `${Math.min(1, progress) * 100}%` }}
          />
        </span>
      )}
    </span>
  );
}

/** An operation in the drawer: what it is, when it is due and what has to run first. */
export function DrawerCard({
  item,
  today,
  className,
}: {
  readonly item: PlanItem;
  readonly today: string;
  readonly className?: string;
}) {
  const late = item.jobDueOn < today;
  const soon = !late && item.jobDueOn <= addWorkingWeek(today);
  const board = useBoardStatus(item.woNo);
  return (
    <span
      className={cn(
        "bg-card relative block overflow-hidden rounded-lg border py-2 pr-2.5 pl-3 text-left shadow-[0_1px_0_0_rgb(0_0_0/0.03)]",
        waitsItsTurn(item) && laterCard,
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
          <RushTag rush={item.rush} />
          <RedoTag redo={item.redo} />
          <OrderShippedTag shipped={item.orderShipped} />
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
          {formatInteger(item.remainingQty > 0 ? item.remainingQty : item.plannedQty)} ·{" "}
          {hours(item.estimatedHours)} · due {formatDate(item.jobDueOn)}
        </span>
      </span>
      <StepLine
        step={item.step}
        detail={previousDay(item)}
        title={stepSentence(item.step)}
        className="mt-1 text-[11px]"
      />
      <HoldLine hold={item.hold} className="mt-1 text-[11px]" />
      <OnStopLine item={item} className="mt-1 text-[11px]" />
      <CadReadyLine cad={item.cadReady} className="mt-1 text-[11px]" />
      <NoSpeedLine item={item} className="mt-1 text-[11px]" />
      {board && (
        <BoardStatusLine
          status={board}
          board={item.board}
          className="mt-1 text-[11px] font-medium"
        />
      )}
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

const addWorkingWeek = (iso: string) => {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + 7);
  return date.toISOString().slice(0, 10);
};

/** The hover card on the board: everything about the operation in a few lines. */
export function CardDetails({ item, today }: { readonly item: PlanItem; readonly today: string }) {
  const flags = flagsOf(item, today);
  const board = useBoardStatus(item.woNo);
  const rows: Array<ReactNode> = [
    <div key="head" className="flex items-center gap-2">
      <Code className="text-background text-xs">Job {item.woNo}</Code>
      <span className="opacity-70">
        op {item.seq} · {item.machineCode}
        {item.operationCode ? ` ${item.operationCode}` : ""}
      </span>
    </div>,
    <div key="customer" className="font-medium">
      {item.sample && `${sampleText(item.sample)} · `}
      {item.customerName ?? "Stock job"}
      {item.orderNo !== null && ` · ${orderText({ ...item, orderNo: item.orderNo })}`}
    </div>,
    <div key="part" className="opacity-80">
      <ItemFlags ids={item.flagIds} className="mr-1.5" />
      {item.partNo}
      {item.description ? ` — ${item.description}` : ""}
      {item.customerRef ? ` · ref ${item.customerRef}` : ""}
    </div>,
    <div key="qty" className="tabular opacity-80">
      {formatInteger(item.bookedQty)} / {formatInteger(item.plannedQty)} booked ·{" "}
      {hours(item.estimatedHours)} left
    </div>,
    <div key="dates" className="opacity-80">
      {item.plannedOn ? `Planned ${formatDate(item.plannedOn)} · ` : ""}due{" "}
      {formatDate(item.jobDueOn)}
      {item.dateLocked ? " · locked" : ""}
    </div>,
  ];
  if (item.hold) {
    rows.push(
      <div key="hold" className="font-semibold">
        {holdText(item.hold)}
      </div>,
    );
  }
  if (item.customerOnStop) {
    rows.push(
      <div key="stop" className="font-semibold">
        Customer on stop: nothing ships to them
      </div>,
    );
  }
  rows.push(
    <div key="cad" className="opacity-90">
      {item.cadReady ? `CAD ready: ${cadReadyBy(item.cadReady)}` : "CAD not marked ready"}
    </div>,
  );
  if (hasNoSpeed(item)) {
    rows.push(
      <div key="speed" className="opacity-90">
        No run speed set for this step, so its hours are setup only
      </div>,
    );
  }
  const step = stepSentence(item.step);
  if (step) {
    rows.push(
      <div key="step" className="font-medium">
        {step}
        {item.step?.waitsFor &&
          (item.previousPlannedOn
            ? ` (planned ${formatDate(item.previousPlannedOn)})`
            : " (not planned)")}
      </div>,
    );
  }
  if (board && board.state !== "not_needed") {
    rows.push(
      <div key="board" className="opacity-90">
        {boardShortText(item.board) ?? boardPlanText(board)}
      </div>,
    );
  }
  for (const [i, t] of (board?.tooling ?? []).entries()) {
    rows.push(
      <div key={`tooling-${i}`} className="opacity-90">
        {toolingStatusText(t)}
      </div>,
    );
  }
  for (const [i, ink] of (board?.ink ?? []).entries()) {
    rows.push(
      <div key={`ink-${i}`} className="opacity-90">
        {inkStatusText(ink)}
      </div>,
    );
  }
  if (item.board) {
    rows.push(
      <div key="board-stock" className="opacity-90">
        {item.board.inStock ? "Board in stock" : "Board short"}: {boardSummaryText(item.board)}
      </div>,
    );
  }
  if (item.route) {
    rows.push(
      <div key="route" className="opacity-80">
        Route {item.route}
      </div>,
    );
  }
  const fit = fitWarning(item);
  if (fit) {
    rows.push(
      <div key="fit" className="opacity-90">
        {fit}
      </div>,
    );
  }
  if (flags.length > 0) {
    rows.push(
      <div key="flags" className="font-semibold">
        {flags.map((f) => flagLabel[f]).join(" · ")}
      </div>,
    );
  }
  return <div className="space-y-1 py-0.5">{rows}</div>;
}
